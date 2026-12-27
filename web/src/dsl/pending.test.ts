import assert from "node:assert/strict";
import { test } from "node:test";
import { peekPending, pendingCode, settlePending } from "./pending.ts";

test("o código fica na fila até ser tratado: fechar o editor antes não o perde", () => {
  pendingCode.set("cena-a", "a -> b");
  // O editor abre e lê; fecha antes de o painel desenhar (sem settlePending).
  assert.equal(peekPending("cena-a"), "a -> b");
  // Abrir o mesmo desenho de novo ainda acha o código.
  assert.equal(peekPending("cena-a"), "a -> b");
  settlePending("cena-a");
  assert.equal(peekPending("cena-a"), undefined);
});

test("tratar o código de um desenho não mexe no de outro", () => {
  pendingCode.set("cena-b", "x -> y");
  pendingCode.set("cena-c", "p -> q");
  settlePending("cena-b");
  assert.equal(peekPending("cena-b"), undefined);
  assert.equal(peekPending("cena-c"), "p -> q");
  settlePending("cena-c");
  settlePending("cena-c");
  assert.equal(pendingCode.size, 0);
});
