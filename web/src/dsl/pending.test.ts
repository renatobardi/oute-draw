import assert from "node:assert/strict";
import { test } from "node:test";
import { claimPending, pendingCode, sceneStamp, settlePending } from "./pending.ts";

const code = (id: string, stamp = "0:0") => {
  const c = claimPending(id, stamp);
  return c.kind === "code" ? c.code : c.kind;
};

test("o código fica na fila até ser tratado: fechar o editor antes não o perde", () => {
  pendingCode.set("cena-a", "a -> b");
  // O editor abre e lê; fecha antes de o painel desenhar (sem settlePending).
  assert.equal(code("cena-a"), "a -> b");
  // Abrir o mesmo desenho de novo ainda acha o código.
  assert.equal(code("cena-a"), "a -> b");
  settlePending("cena-a");
  assert.equal(code("cena-a"), "none");
});

test("tratar o código de um desenho não mexe no de outro", () => {
  pendingCode.set("cena-b", "x -> y");
  pendingCode.set("cena-c", "p -> q");
  settlePending("cena-b");
  assert.equal(code("cena-b"), "none");
  assert.equal(code("cena-c"), "p -> q");
  settlePending("cena-c");
  settlePending("cena-c");
  assert.equal(pendingCode.size, 0);
});

test("desenho editado por outro meio antes de reabrir: o código da fila não o troca (#477)", () => {
  pendingCode.set("cena-d", "a -> b");
  // Primeira abertura: lê e fecha antes de o painel tratar.
  assert.equal(code("cena-d", sceneStamp([])), "a -> b");
  // Reabre sem mudança: ainda vale.
  assert.equal(code("cena-d", sceneStamp([])), "a -> b");
  // Alguém desenhou um elemento enquanto o editor estava fechado.
  assert.deepEqual(claimPending("cena-d", sceneStamp([{ versionNonce: 7 }])), { kind: "stale" });
  // O código saiu da fila: a abertura seguinte não o aplica.
  assert.equal(pendingCode.has("cena-d"), false);
  assert.equal(code("cena-d", sceneStamp([{ versionNonce: 7 }])), "none");
});

test("a marca ignora elemento apagado e muda quando um elemento é editado", () => {
  assert.equal(sceneStamp([{ isDeleted: true, versionNonce: 5 }]), sceneStamp([]));
  assert.notEqual(sceneStamp([{ versionNonce: 5 }]), sceneStamp([{ versionNonce: 6 }]));
});
