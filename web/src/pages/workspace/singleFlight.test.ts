import assert from "node:assert/strict";
import { test } from "node:test";

import { singleFlight } from "./singleFlight.ts";

test("cliques repetidos enquanto o envio espera criam um só", async () => {
  const once = singleFlight();
  const states: boolean[] = [];
  let created = 0;
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => (release = resolve));
  const click = () =>
    once(
      async () => {
        await waiting;
        created++;
      },
      (on) => states.push(on),
    );
  const clicks = [click(), click(), click()];
  release();
  await Promise.all(clicks);
  assert.equal(created, 1);
  assert.deepEqual(states, [true, false]);
});

test("depois de terminar, mesmo com falha, dá para enviar de novo", async () => {
  const once = singleFlight();
  await assert.rejects(once(() => Promise.reject(new Error("x")), () => {}));
  let ran = false;
  await once(
    async () => void (ran = true),
    () => {},
  );
  assert.equal(ran, true);
});
