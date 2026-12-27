import assert from "node:assert/strict";
import { test } from "node:test";
import { claimPending, peekPending, queuePending, sceneStamp, settlePending } from "./pending.ts";

/** O `sessionStorage` do navegador, de mentira: guarda por chave, como a aba. */
const fakeStorage = () => {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
};
const session = fakeStorage();
Object.defineProperty(globalThis, "sessionStorage", { value: session, configurable: true, writable: true });

const code = (id: string, stamp = "0:0") => {
  const c = claimPending(id, stamp);
  return c.kind === "code" ? c.code : c.kind;
};

test("o código fica na fila até ser tratado: fechar o editor antes não o perde", () => {
  queuePending("cena-a", "a -> b");
  // O editor abre e lê; fecha antes de o painel desenhar (sem settlePending).
  assert.equal(code("cena-a"), "a -> b");
  // Abrir o mesmo desenho de novo ainda acha o código.
  assert.equal(code("cena-a"), "a -> b");
  settlePending("cena-a");
  assert.equal(code("cena-a"), "none");
});

test("tratar o código de um desenho não mexe no de outro", () => {
  queuePending("cena-b", "x -> y");
  queuePending("cena-c", "p -> q");
  settlePending("cena-b");
  assert.equal(code("cena-b"), "none");
  assert.equal(code("cena-c"), "p -> q");
  settlePending("cena-c");
  settlePending("cena-c");
  assert.equal(session.map.size, 0, "a fila não deixa chave para trás");
});

test("desenho editado por outro meio antes de reabrir: o código da fila não o troca (#477)", () => {
  queuePending("cena-d", "a -> b");
  // Primeira abertura: lê e fecha antes de o painel tratar.
  assert.equal(code("cena-d", sceneStamp([])), "a -> b");
  // Reabre sem mudança: ainda vale.
  assert.equal(code("cena-d", sceneStamp([])), "a -> b");
  // Alguém desenhou um elemento enquanto o editor estava fechado.
  assert.deepEqual(claimPending("cena-d", sceneStamp([{ versionNonce: 7 }])), { kind: "stale" });
  // O código saiu da fila: a abertura seguinte não o aplica.
  assert.equal(peekPending("cena-d"), undefined);
  assert.equal(code("cena-d", sceneStamp([{ versionNonce: 7 }])), "none");
});

test("a marca ignora elemento apagado e muda quando um elemento é editado", () => {
  assert.equal(sceneStamp([{ isDeleted: true, versionNonce: 5 }]), sceneStamp([]));
  assert.notEqual(sceneStamp([{ versionNonce: 5 }]), sceneStamp([{ versionNonce: 6 }]));
});

// Uma página nova é um módulo novo: a memória some e só o `sessionStorage` da aba fica.
const reloaded = (): Promise<typeof import("./pending.ts")> => import(`./pending.ts?recarga=${Math.random()}`);

test("recarregar a página antes de o painel desenhar não perde o código (#414)", async () => {
  queuePending("cena-e", "a -> b");
  const page = await reloaded();
  const claim = page.claimPending("cena-e", "0:0");
  assert.deepEqual(claim, { kind: "code", code: "a -> b" });
  // O painel trata o código na página nova: a fila esvazia, inclusive no armazenamento.
  page.settlePending("cena-e");
  assert.equal(session.getItem("oute-draw:pending:cena-e"), null);
  assert.deepEqual((await reloaded()).claimPending("cena-e", "0:0"), { kind: "none" });
});

test("a marca da primeira leitura também sobrevive ao recarregar: desenho editado nesse meio-tempo não é trocado", async () => {
  queuePending("cena-f", "a -> b");
  assert.equal(code("cena-f", "0:0"), "a -> b");
  const page = await reloaded();
  assert.deepEqual(page.claimPending("cena-f", sceneStamp([{ versionNonce: 9 }])), { kind: "stale" });
  assert.equal(session.getItem("oute-draw:pending:cena-f"), null);
});

test("a fila é por id do desenho: o código de um não aparece no outro", async () => {
  queuePending("cena-g", "g");
  queuePending("cena-h", "h");
  const page = await reloaded();
  assert.equal(page.peekPending("cena-g"), "g");
  assert.equal(page.peekPending("cena-h"), "h");
  assert.equal(page.peekPending("cena-i"), undefined);
  page.settlePending("cena-g");
  assert.equal((await reloaded()).peekPending("cena-h"), "h");
  settlePending("cena-g");
  settlePending("cena-h");
});

test("armazenamento ilegível ou cheio: a fila vale na memória da página, sem erro", async () => {
  session.map.set("oute-draw:pending:cena-j", "{isto não é json");
  assert.equal((await reloaded()).peekPending("cena-j"), undefined);
  session.map.set("oute-draw:pending:cena-j", JSON.stringify({ code: 5 }));
  assert.equal((await reloaded()).peekPending("cena-j"), undefined);
  session.map.delete("oute-draw:pending:cena-j");
  const real = session.setItem;
  session.setItem = () => {
    throw new Error("QuotaExceededError");
  };
  try {
    queuePending("cena-k", "k");
    assert.equal(code("cena-k"), "k");
    assert.equal(session.getItem("oute-draw:pending:cena-k"), null);
  } finally {
    session.setItem = real;
    settlePending("cena-k");
  }
});

test("sem sessionStorage (modo privado): a fila vale na memória da página", () => {
  Object.defineProperty(globalThis, "sessionStorage", { get() { throw new Error("SecurityError"); }, configurable: true });
  try {
    queuePending("cena-l", "l");
    assert.equal(code("cena-l"), "l");
    settlePending("cena-l");
    assert.equal(code("cena-l"), "none");
  } finally {
    Object.defineProperty(globalThis, "sessionStorage", { value: session, configurable: true, writable: true });
  }
});
