import assert from "node:assert/strict";
import { test } from "node:test";

import { orderKeys } from "./order.ts";

// Aplica os índices novos e devolve os ids na ordem de desenho (do fundo para o topo).
const apply = (els: { id: string; index: string; frameId?: string | null; type?: string }[], unit: string[], toFront: boolean) => {
  const moved = orderKeys(els as never, new Set(unit), toFront);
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

test("slide abaixo dos filhos: o fundo fica abaixo dos irmãos e acima do slide", () => {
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

// Ordem em que a biblioteca grava o que se desenha dentro de um slide: os filhos antes do slide.
const drawn = () => [
  base("r1", "a0"),
  base("c1", "a1", { frameId: "f" }),
  base("c2", "a2", { frameId: "f" }),
  base("c3", "a3", { frameId: "f" }),
  base("f", "a4", { type: "frame" }),
  base("r2", "a5"),
];

test("slide acima dos filhos: fundo fica abaixo de todos os irmãos, sem passar do que está fora", () => {
  assert.deepEqual(apply(drawn(), ["c3"], false), ["r1", "c3", "c1", "c2", "f", "r2"]);
  assert.deepEqual(apply(drawn(), ["c2"], false), ["r1", "c2", "c1", "c3", "f", "r2"]);
});

test("slide acima dos filhos: topo fica acima dos irmãos e abaixo do que está fora", () => {
  assert.deepEqual(apply(drawn(), ["c1"], true), ["r1", "c2", "c3", "f", "c1", "r2"]);
});

test("slide: sem irmãos, o fundo não muda a ordem", () => {
  const els = [base("c1", "a0", { frameId: "f" }), base("f", "a1", { type: "frame" }), base("r2", "a2")];
  assert.equal(orderKeys(els as never, new Set(["c1"]), false).size, 0);
});

test("dois slides: cada elemento reordena no próprio slide", () => {
  const els = () => [
    base("c1", "a0", { frameId: "f" }),
    base("c2", "a1", { frameId: "f" }),
    base("f", "a2", { type: "frame" }),
    base("d1", "a3", { frameId: "g" }),
    base("d2", "a4", { frameId: "g" }),
    base("g", "a5", { type: "frame" }),
  ];
  assert.deepEqual(apply(els(), ["c2", "d2"], false), ["c2", "c1", "f", "d2", "d1", "g"]);
  assert.deepEqual(apply(els(), ["c1", "d1"], true), ["c2", "f", "c1", "d2", "g", "d1"]);
});

test("elemento de slide junto com um solto: cada um no seu lugar", () => {
  assert.deepEqual(apply(drawn(), ["c3", "r2"], false), ["r2", "r1", "c3", "c1", "c2", "f"]);
});

test("slide apagado ou ausente: o elemento reordena na tela inteira", () => {
  const els = [base("a", "a0"), base("f", "a1", { type: "frame", isDeleted: true }), base("c1", "a2", { frameId: "f" })];
  assert.deepEqual(apply(els, ["c1"], false), ["c1", "a", "f"]);
});
