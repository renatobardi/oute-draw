import assert from "node:assert/strict";
import { test } from "node:test";

import { orderKeys } from "./order.ts";

// Aplica os índices novos e devolve os ids na ordem de desenho (do fundo para o topo).
const apply = (els: { id: string; index: string; frameId?: string | null; type?: string }[], unit: string[], toFront: boolean) => {
  const keys = orderKeys(els as never, new Set(unit), toFront);
  const moved = new Map(unit.map((id, i) => [id, keys[i]]));
  return els
    .map((el) => ({ ...el, index: moved.get(el.id) ?? el.index }))
    .sort((a, b) => (a.index < b.index ? -1 : 1))
    .map((el) => el.id);
};

const base = (id: string, index: string, extra: Record<string, unknown> = {}) => ({ id, index, type: "rectangle", frameId: null, isDeleted: false, ...extra });

test("tela: topo vai para cima de tudo, fundo para baixo de tudo", () => {
  const els = [base("a", "a0"), base("b", "a1"), base("c", "a2")];
  assert.deepEqual(apply(els, ["a"], true), ["b", "c", "a"]);
  assert.deepEqual(apply(els, ["c"], false), ["c", "a", "b"]);
});

test("slide: topo do elemento de dentro reordena entre os irmãos, não sai do slide", () => {
  // f (slide) > c1 > c2 ; r2 está fora, acima do slide.
  const els = [
    base("f", "a0", { type: "frame", frameId: null }),
    base("c1", "a1", { frameId: "f" }),
    base("c2", "a2", { frameId: "f" }),
    base("r2", "a3"),
  ];
  // c1 vai para o topo: fica acima de c2, e r2 continua acima do slide.
  assert.deepEqual(apply(els, ["c1"], true), ["f", "c2", "c1", "r2"]);
});

test("slide: fundo do elemento de dentro fica logo acima do próprio slide", () => {
  const els = [
    base("f", "a0", { type: "frame", frameId: null }),
    base("c1", "a1", { frameId: "f" }),
    base("c2", "a2", { frameId: "f" }),
    base("r2", "a3"),
  ];
  assert.deepEqual(apply(els, ["c2"], false), ["f", "c2", "c1", "r2"]);
});

test("slide selecionado: o slide e o que está dentro sobem juntos, na ordem interna", () => {
  const els = [
    base("f", "a0", { type: "frame", frameId: null }),
    base("c1", "a1", { frameId: "f" }),
    base("c2", "a2", { frameId: "f" }),
    base("r2", "a3"),
  ];
  assert.deepEqual(apply(els, ["f", "c1", "c2"], true), ["r2", "f", "c1", "c2"]);
});

test("elemento de dentro sem irmãos: vai para cima do slide, sem sair dele", () => {
  const els = [base("f", "a0", { type: "frame", frameId: null }), base("c1", "a1", { frameId: "f" }), base("r2", "a2")];
  assert.deepEqual(apply(els, ["c1"], true), ["f", "c1", "r2"]);
});
