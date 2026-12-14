import assert from "node:assert/strict";
import { test } from "node:test";

import { arrangement, isElementMenu, keepThroughRelease, layerUnit } from "./selection.ts";

const box = (id: string, x: number, y: number, w: number, h: number, extra: Record<string, unknown> = {}) => ({
  id, type: "rectangle", x, y, width: w, height: h, frameId: null, containerId: null, isDeleted: false, ...extra,
});

test("ordem: elemento solto move só ele, com o texto preso", () => {
  const els = [box("a", 0, 0, 10, 10), box("t", 2, 2, 4, 4, { type: "text", containerId: "a" }), box("b", 50, 0, 10, 10)];
  assert.deepEqual([...layerUnit(els, ["a"])].sort(), ["a", "t"]);
});

test("ordem: slide selecionado leva o conteúdo dentro dele", () => {
  const els = [
    box("f", 0, 0, 100, 100, { type: "frame" }),
    box("c1", 10, 10, 10, 10, { frameId: "f" }),
    box("c2", 30, 30, 10, 10, { frameId: "f" }),
    box("out", 200, 0, 10, 10),
  ];
  assert.deepEqual([...layerUnit(els, ["f"])].sort(), ["c1", "c2", "f"]);
});

test("ordem: elemento dentro de slide se move só, sem o slide", () => {
  const els = [box("f", 0, 0, 100, 100, { type: "frame" }), box("c1", 10, 10, 10, 10, { frameId: "f" }), box("c2", 30, 30, 10, 10, { frameId: "f" })];
  assert.deepEqual([...layerUnit(els, ["c2"])].sort(), ["c2"]);
});

test("ordem: elemento apagado não entra", () => {
  const els = [box("a", 0, 0, 10, 10), box("x", 0, 0, 10, 10, { isDeleted: true, frameId: null })];
  assert.deepEqual([...layerUnit(els, ["a", "x"])].sort(), ["a"]);
});

test("clique direito: menu de elemento em edição e em somente leitura", () => {
  assert.equal(isElementMenu(["separator", { name: "cut" }, { name: "copy" }]), true);
  assert.equal(isElementMenu([{ name: "copy" }, { name: "copyAsPng" }, { name: "copyText" }]), true);
});

test("clique direito: menu do canvas não é de elemento", () => {
  assert.equal(isElementMenu([{ name: "paste" }, null, { name: "copyAsPng" }, { name: "copyText" }]), false);
  assert.equal(isElementMenu([{ name: "copyAsPng" }, { name: "gridMode" }]), false);
  assert.equal(isElementMenu(undefined), false);
});

const release = async (target: EventTarget) => {
  target.dispatchEvent(new Event("pointerup"));
  await new Promise((resolve) => setTimeout(resolve, 5));
};

test("somente leitura: a seleção de antes de soltar o botão direito é reposta depois", async () => {
  const target = new EventTarget();
  let selected = "a";
  const written: string[] = [];
  keepThroughRelease(target, 2, () => selected, (kept) => written.push(`${selected || "nada"}->${kept}`));
  // Como a biblioteca: limpa a seleção na soltura, depois da captura.
  target.addEventListener("pointerup", () => (selected = ""));
  await release(target);
  await release(target);
  assert.deepEqual(written, ["nada->a"]);
});

test("somente leitura: Ctrl+clique no Mac e toque (botão principal apertado) também repõem", async () => {
  const target = new EventTarget();
  const written: string[] = [];
  keepThroughRelease(target, 1, () => "a", (kept) => written.push(kept));
  await release(target);
  assert.deepEqual(written, ["a"]);
});

test("somente leitura: menu aberto com o botão já solto não espera o próximo clique", async () => {
  const target = new EventTarget();
  let runs = 0;
  keepThroughRelease(target, 0, () => runs++, () => runs++);
  await release(target);
  assert.equal(runs, 0);
});

const el = (id: string, more: Record<string, unknown> = {}) => ({ id, type: "rectangle", groupIds: [] as string[], ...more });

test("arranjo: um grupo conta como um bloco e o texto preso não conta", () => {
  const group = [el("a", { groupIds: ["g"] }), el("b", { groupIds: ["g"] }), el("t", { type: "text", containerId: "a", groupIds: ["g"] })];
  assert.deepEqual(arrangement(group), { units: 1, canGroup: false, canUngroup: true, locked: false, hasSlide: false });
  assert.equal(arrangement([...group, el("c")]).units, 2);
  assert.equal(arrangement([...group, el("c")]).canGroup, true);
});

test("arranjo: trava só quando tudo está travado, e slide é apontado", () => {
  assert.equal(arrangement([el("a", { locked: true }), el("b")]).locked, false);
  assert.equal(arrangement([el("a", { locked: true })]).locked, true);
  assert.equal(arrangement([]).locked, false);
  assert.equal(arrangement([el("f", { type: "frame" }), el("a")]).hasSlide, true);
});
