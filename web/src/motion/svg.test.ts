// O fluxo animado no SVG exportado (#385): só marcação declarativa, e nada do desenho além de números.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { composeSvg, darkSvg } from "../editor/exportImage.ts";
import { MAX_ARROWS, MAX_POINTS, type FlowElement } from "./order.ts";
import { momentAt, planOf, pointAt, stepMs, trackOf, type Plan } from "./path.ts";
import { flowOrder } from "./order.ts";
import { exportRefusal, flowRefusal, nodesAt, pulseStart } from "./start.ts";
import { tooHeavy } from "./weight.ts";
import { calmSvg, flowSvg } from "./svg.ts";

const arrow = (id: string, from: string | null, to: string | null, points: unknown, extra = {}) =>
  ({ id, type: "arrow", x: 0, y: 0, width: 100, height: 0, strokeColor: "#1c1917", endArrowhead: "triangle", startBinding: from && { elementId: from }, endBinding: to && { elementId: to }, points, ...extra }) as FlowElement;
const box = (id: string, x: number, extra = {}) => ({ id, type: "rectangle", x, y: 0, width: 80, height: 40, ...extra }) as FlowElement;

const TAGS = /<\/?([\w:-]+)/g;
/** Falha com qualquer marcação, atributo ou endereço fora da lista. */
const declared = (svg: string) => {
  assert.deepEqual([...new Set([...svg.matchAll(TAGS)].map((m) => m[1]))].filter((t) => !["style", "g", "circle", "animateMotion", "animate", "clipPath", "rect"].includes(t)), []);
  assert.doesNotMatch(svg, /\son\w+=|href|\/\/|javascript:|NaN|Infinity|undefined|e[+]\d/);
  for (const [, url] of svg.matchAll(/url\(([^)]*)\)/g)) assert.match(url, /^#fluxo-\d+$/);
};

test("um ponto por seta, com os tempos em ordem", () => {
  const svg = flowSvg([box("a", 0), box("b", 200), arrow("ab", "a", "b", [[0, 0], [100, 0]]), arrow("bc", "b", null, [[100, 0], [200, 50]])], [10, 20]);
  declared(svg);
  assert.equal(svg.match(/<animateMotion /g)?.length, 2);
  assert.match(svg, /translate\(10 20\)/);
  assert.match(svg, /path="M0 0L100 0"/);
  assert.match(svg, /@media \(prefers-reduced-motion:reduce\)\{\.fluxo\{display:none\}\}/);
  for (const [, values, times] of svg.matchAll(/(?:keyPoints|values)="([^"]*)" keyTimes="([^"]*)"/g)) {
    const t = times.split(";").map(Number);
    assert.equal(values.split(";").length, t.length);
    assert.ok(t[0] === 0 && t.every((v, i) => v <= 1 && (i === 0 || v >= t[i - 1])), times);
  }
});

test("entrada hostil: ids, textos, links e números não saem do lugar", () => {
  const evil = `"/><script>alert(1)</script><a href="https://fora.example" onclick="alert(1)`;
  const slide = { id: evil, type: "frame", x: 0, y: -10, width: 50, height: 50 } as FlowElement;
  const scene = [
    slide,
    box(evil + "n", 0, { link: evil, customData: { dsl: { k: "node", id: evil } } }),
    arrow(evil + "s", evil + "n", "x", [[0, 0], [100, 0]], { frameId: evil, link: evil, strokeColor: evil, endArrowhead: evil }),
    arrow("m", null, null, [[0, 0], [9, 9]], { customData: { dsl: { k: "msg", i: 1e308, from: evil, to: evil } } }),
    arrow("giro", "a", "b", [[0, 0], [5, 5]], { angle: evil, roundness: evil, elbowed: evil }),
  ];
  const svg = flowSvg(scene, [Infinity, NaN]);
  declared(svg);
  assert.doesNotMatch(svg, /alert|fora\.example/);
  assert.equal(svg.match(/<animateMotion /g)?.length, 3);
  // Um número fora de escala, ou que não é número, deixa o arquivo inteiro parado.
  for (const points of [[[0, 0], [1e300, 1]], [[0, 0], [NaN, 1]], [[0, 0], ['"><script>', 1]]]) assert.equal(flowSvg([...scene, arrow("x", "a", "b", points)], [0, 0]), "");
});

test("acima do teto não há animação, e a recusa diz por quê", () => {
  const many = Array.from({ length: MAX_ARROWS + 1 }, (_, i) => arrow(`e${i}`, `n${i}`, `n${i + 1}`, [[0, 0], [1, 1]]));
  assert.equal(flowSvg(many, [0, 0]), "");
  assert.match(flowRefusal(many), /demais/);
  assert.equal(pulseStart(many, ["n0"]), null);
  const long = [arrow("l", "a", "b", Array.from({ length: MAX_POINTS + 1 }, (_, i) => [i, i]))];
  assert.equal(flowSvg(long, [0, 0]), "");
  assert.equal(flowSvg(long, [0, 0], { id: "s", x: 0, y: 0, width: 9, height: 9 }), "");
  assert.match(flowRefusal([box("a", 0)]), /Não há setas/);
  assert.equal(flowRefusal(many.slice(1)), "");
  assert.ok(flowSvg(many.slice(1), [0, 0]).length > 0);
});

test("o que custa caro repintar a cada quadro sai parado; os casos são os do servidor", () => {
  const cases = JSON.parse(readFileSync(new URL("../../../internal/render/testdata/peso-do-fluxo.json", import.meta.url), "utf8")) as { name: string; base: FlowElement[]; groups: { count: number; element: FlowElement }[]; heavy: boolean }[];
  for (const c of cases) {
    const scene = [...c.base, ...c.groups.flatMap((g, k) => Array.from({ length: g.count }, (_, i) => ({ ...g.element, id: `g${k}-${i}` })))];
    assert.equal(tooHeavy(scene), c.heavy, c.name);
  }
  const line = arrow("a", "x", "y", [[0, 0], [900, 500]]);
  const veil = Array.from({ length: 100 }, (_, i) => box(`v${i}`, 0, { width: 900, height: 500, backgroundColor: "#ddedff", opacity: 50 }));
  assert.equal(flowSvg([line, ...veil], [0, 0]), "");
  assert.match(exportRefusal([line, ...veil], null), /pesado demais/);
  assert.equal(flowRefusal([line, ...veil]), "", "no editor a camada é outra, e nada do desenho é repintado");
  // O slide pesa só o que mostra.
  const slide = { id: "s", type: "frame", x: 2000, y: 0, width: 400, height: 300 } as FlowElement;
  const inside = arrow("b", null, null, [[2010, 10], [2100, 90]], { frameId: "s" });
  assert.equal(exportRefusal([slide, inside, ...veil], slide), "");
  assert.notEqual(exportRefusal([slide, inside, ...veil], null), "");
});

test("seta que não se vê não corre", () => {
  for (const extra of [{ opacity: 0 }, { strokeColor: "transparent" }, { strokeColor: "#1c191700" }, { strokeColor: "#0000" }, { isDeleted: true }]) assert.equal(flowSvg([arrow("a", "x", "y", [[0, 0], [9, 0]], extra)], [0, 0]), "");
});

test("sem o fluxo a composição é a de sempre, e o fundo escuro só converte cor", () => {
  const base = { content: "<svg><path/></svg>", width: 10, height: 10, padding: 0, background: "paper" as const, footer: null };
  assert.doesNotMatch(composeSvg(base).svg, /animate|fluxo/);
  const dots = flowSvg([arrow("a", "x", "y", [[0, 0], [9, 0]])], [0, 0]);
  const plain = (s: string) => s.replace(/#[0-9a-f]{6}/gi, "#").replace(/^<svg[^>]*>/, "<svg>");
  assert.equal(plain(darkSvg(`<svg>${dots}</svg>`)), plain(`<svg>${dots}</svg>`));
});

test("a prévia de quem pede menos movimento esconde os pontos, e só eles", () => {
  const dots = flowSvg([arrow("a", "x", "y", [[0, 0], [9, 0]])], [0, 0]);
  assert.equal(calmSvg(`<svg><g/>${dots}</svg>`).replace(' display="none"', ""), `<svg><g/>${dots}</svg>`);
  assert.match(calmSvg(dots), /<g class="fluxo" display="none"/);
  assert.equal(calmSvg("<svg/>"), "<svg/>");
});

test("o ponto anda pelo traço, na direção da seta, e some fora do slide", () => {
  const elbow = trackOf(arrow("a", "x", "y", [[0, 0], [100, 0], [100, 100]]), false)!;
  assert.deepEqual([pointAt(elbow, 0), pointAt(elbow, 0.25), pointAt(elbow, 0.5), pointAt(elbow, 1), pointAt(elbow, 7)], [[0, 0], [50, 0], [100, 0], [100, 100], [100, 100]]);
  assert.deepEqual(pointAt(trackOf(arrow("a", "x", "y", [[0, 0], [100, 0]]), true)!, 0.25), [75, 0]);
  const cut = trackOf(arrow("a", "x", "y", [[0, 0], [100, 0]]), false, { id: "s", x: 0, y: -5, width: 50, height: 10 })!;
  assert.deepEqual([pointAt(cut, 0.4), pointAt(cut, 0.6)], [[40, 0], null]);
  // Curva: passa pelos pontos. Girada em 180°: começa onde terminava.
  const curve = trackOf(arrow("a", "x", "y", [[0, 0], [50, 40], [100, 0]], { roundness: { type: 2 } }), false)!;
  assert.ok(curve.points.some(([x, y]) => Math.abs(x - 50) < 1e-9 && Math.abs(y - 40) < 1e-9) && curve.points.length > 20);
  const [x, y] = pointAt(trackOf(arrow("a", "x", "y", [[0, 0], [100, 0]], { angle: Math.PI }), false)!, 0)!;
  assert.ok(Math.abs(x - 100) < 1e-9 && Math.abs(y) < 1e-9);
});

test("um passo de cada vez, e o caminho longo não passa de meio minuto enquanto o passo couber", () => {
  const scene = [arrow("ab", "a", "b", [[0, 0], [9, 0]]), arrow("bc", "b", "c", [[0, 0], [9, 0]])];
  const plan: Plan = planOf(flowOrder(scene), scene);
  assert.deepEqual([momentAt(plan, 0), momentAt(plan, 350), momentAt(plan, 700), momentAt(plan, 1400), momentAt(plan, -1), momentAt(plan, NaN)], [{ step: 0, t: 0 }, { step: 0, t: 0.5 }, { step: 1, t: 0 }, null, null, null]);
  assert.deepEqual([stepMs(0), stepMs(3), stepMs(100), stepMs(1000)], [700, 700, 300, 40]);
});

test("o nó sob o ponto: o menor primeiro, girado inclusive; o pulso sai do primeiro com seta", () => {
  const scene = [box("grupo", -50, { y: -50, width: 400, height: 200 }), box("a", 0), box("b", 200), box("fino", 500, { y: 500, width: 200, height: 10, angle: Math.PI / 2 }), arrow("ab", "a", "b", [[80, 20], [200, 20]])];
  assert.deepEqual(nodesAt(scene, [10, 10]), ["a", "grupo"]);
  assert.deepEqual(nodesAt(scene, [600, 590]), ["fino"]);
  assert.deepEqual(nodesAt(scene, [510, 505]), []);
  assert.equal(pulseStart(scene, nodesAt(scene, [10, 10])), "a");
  assert.equal(pulseStart(scene, nodesAt(scene, [210, 10])), null);
});
