// Ordem de pintura dos blocos da vista isométrica (#447): quem está mais perto da tela é pintado depois.
import assert from "node:assert/strict";
import { test } from "node:test";

import { isoPaintOrder, type PaintElement } from "./isoOrder.ts";

/** Um bloco como o compilador o faz: lateral esquerda, lateral direita, topo, nome. `y` é o do topo. */
const block = (id: string, y: number, x: number, first: number): PaintElement[] => {
  const base = { x, width: 100, height: 60, isDeleted: false, groupIds: [`g-${id}`] };
  const meta = (k: string, extra: Record<string, unknown> = {}) => ({ customData: { dsl: { k, id, ...extra } } });
  return [
    { ...base, id: `${id}-l`, type: "line", y, index: `a${first}`, ...meta("nside", { part: "left" }) },
    { ...base, id: `${id}-r`, type: "line", y, index: `a${first + 1}`, ...meta("nside", { part: "right" }) },
    { ...base, id: id, type: "diamond", y, index: `a${first + 2}`, ...meta("node", { iso: 1 }) },
    { ...base, id: `${id}-t`, type: "text", y: y + 20, height: 17, index: `a${first + 3}`, ...meta("nlabel") },
  ];
};

const paint = (els: PaintElement[]) => {
  const next = isoPaintOrder(els);
  return els
    .map((el) => ({ id: el.id, index: next.get(el.id) ?? el.index! }))
    .sort((a, b) => (a.index < b.index ? -1 : 1))
    .map((el) => el.id);
};

test("ordem certa: nada muda", () => {
  const els = [...block("a", 0, 0, 0), ...block("b", 100, 0, 4)];
  assert.equal(isoPaintOrder(els).size, 0);
});

test("depois de arrastar: o que ficou mais perto da tela passa a ser pintado por último, com as peças juntas", () => {
  // `a` desceu para y = 300, passando `b`.
  const a = block("a", 300, 0, 0);
  const b = block("b", 100, 0, 4);
  assert.deepEqual(paint([...a, ...b]), ["b-l", "b-r", "b", "b-t", "a-l", "a-r", "a", "a-t"]);
});

test("copia colada ou duplicada, com índices no topo: entra na posição dela, entre os blocos", () => {
  const a = block("a", 0, 0, 0);
  const b = block("b", 200, 0, 4);
  // A cópia está mais atrás que `b` mas foi para o topo da pilha (como cola e duplica fazem).
  const copy = block("c", 100, 0, 8);
  assert.deepEqual(paint([...a, ...b, ...copy]), ["a-l", "a-r", "a", "a-t", "c-l", "c-r", "c", "c-t", "b-l", "b-r", "b", "b-t"]);
});

test("o que não é bloco fica onde estava: piso embaixo, seta por cima", () => {
  const floor: PaintElement = { id: "piso", type: "line", index: "a00", x: 0, y: 0, width: 1, height: 1, customData: { dsl: { k: "group", gid: "g1" } } };
  const arrow: PaintElement = { id: "seta", type: "arrow", index: "b0", x: 0, y: 0, width: 1, height: 1, customData: { dsl: { k: "edge" } } };
  const a = block("a", 300, 0, 1);
  const b = block("b", 100, 0, 5);
  const order = paint([floor, ...a, ...b, arrow]);
  assert.equal(order[0], "piso");
  assert.equal(order.at(-1), "seta");
  assert.deepEqual(order.slice(1, -1), ["b-l", "b-r", "b", "b-t", "a-l", "a-r", "a", "a-t"]);
});

test("na mesma altura vale o x; apagado não conta; desenho sem bloco ou com um só não muda", () => {
  const left = block("l", 100, 0, 0);
  const right = block("r", 100, 400, 4);
  assert.equal(isoPaintOrder([...left, ...right]).size, 0);
  assert.deepEqual(paint([...right, ...left]), ["l-l", "l-r", "l", "l-t", "r-l", "r-r", "r", "r-t"]);
  const gone = block("g", 0, 0, 8).map((el) => ({ ...el, isDeleted: true }));
  assert.equal(isoPaintOrder([...block("a", 300, 0, 0), ...block("b", 100, 0, 4), ...gone]).size, 8);
  assert.equal(isoPaintOrder(block("a", 0, 0, 0)).size, 0);
  assert.equal(isoPaintOrder([{ id: "x", type: "rectangle", index: "a0", x: 0, y: 0, width: 1, height: 1 }]).size, 0);
});

test("desenho que veio de fora com metadado torto, sem índice ou sem grupo: não quebra", () => {
  const odd: PaintElement[] = [
    { id: "n1", type: "diamond", index: null, x: 0, y: 0, width: 1, height: 1, customData: { dsl: { k: "node", iso: 1 } } },
    { id: "n2", type: "diamond", index: "a1", x: 0, y: 5, width: 1, height: 1, customData: { dsl: { k: "node", iso: 1 } } },
    { id: "n3", type: "diamond", index: "a2", x: 0, y: 5, width: 1, height: 1, customData: { dsl: 7 as never } },
  ];
  assert.equal(isoPaintOrder(odd).size, 0);
});

// O servidor aceita até 50.000 elementos por desenho (`internal/scene/document.go`, `LIMITS.elements`): a função roda a cada
// mudança no navegador de quem abre, então o custo tem de ser linear no tamanho da cena.
const scene = (blocks: number, group: (i: number) => string) =>
  Array.from({ length: blocks }, (_, i) => block(`b${i}`, (blocks - i) * 10, i, 0).map((el) => ({ ...el, groupIds: [group(i)] }))).flat();

test("teto: 50.000 elementos, todos peças de bloco, dentro do prazo", () => {
  // Blocos fora de ordem (o primeiro é o mais à frente) em grupos separados, e todos no mesmo grupo do canvas (entrada hostil).
  const cases = { "12.500 blocos de 4 peças, cada um no seu grupo": scene(12_500, (i) => `g${i}`), "12.500 blocos no mesmo grupo do canvas": scene(12_500, () => "unico") };
  for (const [name, els] of Object.entries(cases)) {
    // Índices distintos e crescentes na ordem da lista, como o motor os dá.
    els.forEach((el, i) => (el.index = `a${String(i).padStart(6, "0")}`));
    assert.equal(els.length, 50_000);
    const start = performance.now();
    const next = isoPaintOrder(els);
    const ms = performance.now() - start;
    // Folga larga para a máquina do CI: o laço é linear na cena.
    assert.ok(ms < 3_000, `${name}: ${Math.round(ms)} ms`);
    console.log(`${name}: ${Math.round(ms)} ms, ${next.size} índices novos`);
  }
});
