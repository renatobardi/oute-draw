import assert from "node:assert/strict";
import { test } from "node:test";

import { backTarget, readOrigin } from "./backTarget.ts";

const live = (collectionId: string | null) => ({ collectionId, deletedAt: null });
const trashed = (collectionId: string | null) => ({ collectionId, deletedAt: "2026-12-27T10:00:00Z" });
const from = (f: unknown) => ({ from: f });

test("veio de uma coleção: volta para ela", () => {
  assert.deepEqual(backTarget(from({ kind: "collection", id: "c1" }), live("c1")), { kind: "collection", id: "c1" });
});

test("veio de Sem coleção, de Todos e da Lixeira", () => {
  assert.deepEqual(backTarget(from({ kind: "none" }), live(null)), { kind: "none" });
  assert.deepEqual(backTarget(from({ kind: "all" }), live("c1")), { kind: "all" });
  assert.deepEqual(backTarget(from({ kind: "trash" }), trashed("c1")), { kind: "trash" });
});

test("sem tela anterior: a coleção do desenho, ou Todos sem coleção", () => {
  assert.deepEqual(backTarget(null, live("c9")), { kind: "collection", id: "c9" });
  assert.deepEqual(backTarget(undefined, live(null)), { kind: "all" });
  assert.deepEqual(backTarget(null, null), { kind: "all" });
});

test("coleção apagada ou desenho que mudou de coleção: Todos", () => {
  // Apagar a coleção deixa o desenho sem coleção; a origem não vale mais.
  assert.deepEqual(backTarget(from({ kind: "collection", id: "c1" }), live(null)), { kind: "all" });
  assert.deepEqual(backTarget(from({ kind: "collection", id: "c1" }), live("c2")), { kind: "all" });
  assert.deepEqual(backTarget(from({ kind: "none" }), live("c2")), { kind: "all" });
  assert.deepEqual(backTarget(from({ kind: "trash" }), live("c1")), { kind: "all" });
});

test("desenho não carregado (tela de erro): a origem que não depende dele vale; coleção cai em Todos", () => {
  for (const kind of ["all", "none", "trash"]) assert.deepEqual(backTarget(from({ kind }), null), { kind });
  assert.deepEqual(backTarget(from({ kind: "collection", id: "c1" }), null), { kind: "all" });
});

test("estado hostil do histórico não vira caminho", () => {
  for (const bad of ["x", 7, [], { from: "all" }, { from: { kind: "members" } }, { from: { kind: "collection" } }, { from: { kind: "collection", id: "../admin" } }, { from: { kind: "collection", id: {} } }, { from: { kind: "scene", id: "a" } }]) {
    assert.equal(readOrigin(bad), null);
    assert.deepEqual(backTarget(bad, live("c1")), { kind: "collection", id: "c1" });
  }
  assert.deepEqual(backTarget(null, live("../x")), { kind: "all" });
});
