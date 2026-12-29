import assert from "node:assert/strict";
import { test } from "node:test";

import { createSentLog, nextUpdate } from "./relay.ts";

/** Os tetos do servidor: `maxSize["update"]` em internal/hub/hub.go e `wsBytesPerSecond` e `wsBytesBurst` em internal/server/limits.go. */
const SERVER_MAX_UPDATE = 4 << 20;
const SERVER_BYTES_PER_SECOND = 1 << 20;
const SERVER_BURST = 8 << 20;

const el = (id: number, extra = "") => ({ id: `e${id}`, type: "rectangle", version: 2, extra });
const size = (batch: unknown[]) => new TextEncoder().encode(JSON.stringify({ t: "update", elements: batch })).length;

test("um elemento só sai inteiro, com a espera mínima", () => {
  const one = nextUpdate([el(1)]);
  assert.deepEqual(one, { batch: [el(1)], skipped: [], wait: 40 });
});

test("mexer sem parar em muitos elementos nunca passa dos tetos do servidor", () => {
  for (const [n, extra] of [[500, "x".repeat(500)], [3000, "x".repeat(500)], [30_000, "x".repeat(500)], [3000, "é".repeat(500)], [1, "1.25,2.5,".repeat(100_000)]] as const) {
    const all = Array.from({ length: n }, (_, i) => el(i, extra));
    // Tudo muda de novo a cada envio, por um minuto: a conta que o servidor faz.
    let tokens = SERVER_BURST;
    for (let t = 0; t < 60_000; ) {
      const { batch, wait } = nextUpdate(all);
      const sent = size(batch);
      assert.ok(batch.length > 0 && sent < SERVER_MAX_UPDATE, `${n} elementos: ${sent} bytes numa mensagem`);
      tokens -= sent;
      assert.ok(tokens >= 0, `${n} elementos: passou do orçamento de bytes em ${t} ms`);
      tokens = Math.min(SERVER_BURST, tokens + (wait / 1000) * SERVER_BYTES_PER_SECOND);
      t += wait;
    }
  }
});

test("o que não cabe numa mensagem vai na seguinte; o que não cabe em nenhuma fica de fora", () => {
  const big = el(0, "x".repeat(5 << 20));
  let rest: ReturnType<typeof el>[] = [big, ...Array.from({ length: 10 }, (_, i) => el(i + 1, "x".repeat(1 << 20)))];
  const sent: string[] = [];
  const left: string[] = [];
  while (rest.length) {
    const { batch, skipped } = nextUpdate(rest);
    sent.push(...batch.map((e) => e.id));
    left.push(...skipped.map((e) => e.id));
    rest = rest.filter((e) => !batch.includes(e) && !skipped.includes(e));
  }
  assert.deepEqual(left, ["e0"]);
  assert.deepEqual(sent, Array.from({ length: 10 }, (_, i) => `e${i + 1}`));
});

test("a cópia desta tela que venceu outra da mesma versão ainda sai; a que veio de fora, não", () => {
  const log = createSentLog();
  const mine = { id: "a", version: 3, versionNonce: 1 };
  assert.ok(log.pending(mine));
  log.mark(mine);
  assert.ok(!log.pending({ ...mine }));
  // Chega a mesma versão com outro desempate: se a daqui venceu, os outros ainda não a têm.
  log.mark({ ...mine, versionNonce: 9 });
  assert.ok(log.pending(mine));
  assert.ok(!log.pending({ ...mine, versionNonce: 9 }));
  // Ao abrir, o desempate pode ter sido completado aqui: abrir não manda o desenho a ninguém.
  log.load({ id: "b", version: 2 });
  assert.ok(!log.pending({ id: "b", version: 2, versionNonce: 5 }));
  assert.ok(log.pending({ id: "b", version: 3, versionNonce: 5 }));
  log.forget("b");
  assert.ok(log.pending({ id: "b", version: 2 }));
});
