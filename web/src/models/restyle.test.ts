// Os seis modelos de antes no sistema de estilo (#415): trocar a cor pinta e não move nada, o texto fica preso e a
// seta presa. Os de código passam pelo mesmo compilador do "Aplicar". O Roadmap e o Retro de antes do #444 eram
// elementos montados à mão: os desenhos salvos com eles seguem no sistema de estilo, e ficam aqui como estavam.
import assert from "node:assert/strict";
import { before, test } from "node:test";

import { compileDiagram } from "../dsl/compile.ts";
import type { SceneElement } from "../dsl/decompile.ts";
import { loadBrands } from "../dsl/packs.ts";
import { parseCode, restyleScene, styleFromScene } from "../dsl/index.ts";
import { toSceneElement } from "../engine/draw.ts";
import { safeElements } from "../engine/safe.ts";
import { box, group, line, node, text, type Role } from "./build.ts";
import { MODELS } from "./index.ts";

const SIX = ["architecture", "flow", "sequence", "data-model", "roadmap", "retro"];
const column = (role: Role, title: string, x: number) => group([...node(role, title, x, 0, 200, 56), box(role, x, 56, 200, 264)]);
const SAVED: Record<string, () => object[]> = {
  "roadmap salvo": () => [
    ...node("servico", "Descoberta", 0, 0, 180, 40),
    ...node("destaque", "Construção", 150, 70, 240, 40),
    ...node("dados", "Entrega", 360, 140, 220, 40),
    ...group([line(0, 220, 580, 220), text("Fase 1", 90, 240), text("Fase 2", 270, 240), text("Fase 3", 470, 240)]),
  ],
  "retro salvo": () => [...column("dados", "Bom", 0), ...column("mensageria", "A melhorar", 224), ...column("destaque", "Ações", 448)],
};
const HAND = Object.keys(SAVED);

before(async () => {
  await loadBrands();
});

const model = (id: string) => MODELS.find((m) => m.id === id)!;
const elementsOf = async (id: string): Promise<SceneElement[]> => {
  if (Object.hasOwn(SAVED, id)) return safeElements(SAVED[id]()) as SceneElement[];
  const m = model(id);
  const { elements } = await compileDiagram(parseCode(m.code!).diagram, m.code!);
  return elements.map((e) => toSceneElement(e)) as unknown as SceneElement[];
};

const GEOMETRY = ["x", "y", "width", "height", "points", "angle"];

for (const id of [...SIX, ...HAND]) {
  test(`${id}: trocar a cor do estilo muda a pintura e não move elemento`, async () => {
    const elements = await elementsOf(id);
    for (const color of ["strong", "outline"] as const) {
      // O mesmo pedido do painel.
      const { patches } = restyleScene(elements, { style: { color } });
      const after = elements.map((e) => ({ ...e, ...patches.get(e.id) })) as SceneElement[];
      assert.equal(styleFromScene(after)?.color, color, "o painel mostra a cor escolhida");
      for (const [el, patch] of patches) for (const key of GEOMETRY) assert.ok(!(key in patch), `${color}: ${el} mudou ${key}`);
      // Toda forma muda de pintura. A lateral e o nome de grupo não são formas.
      const shapes = elements.filter((e) => ["rectangle", "ellipse", "diamond"].includes(e.type));
      assert.ok(shapes.length >= 3, `${id}: ${shapes.length} formas`);
      const painted = shapes.filter((e) => ["strokeColor", "backgroundColor"].some((k) => k in (patches.get(e.id) ?? {})));
      // A pílula do nome do grupo e a do rótulo da ligação trocam só a borda, ou nada.
      const plain = shapes.filter((e) => !["epill", "gpill"].includes((e.customData?.dsl as { k?: string } | undefined)?.k ?? ""));
      for (const e of plain) assert.ok(painted.includes(e), `${color}: a forma ${e.id} não mudou de pintura`);
    }
  });
}

test("desenhados à mão: toda forma tem papel, a fonte é a Inter e as ligações se fecham nos dois sentidos", async () => {
  for (const id of HAND) {
    const elements = (await elementsOf(id)) as (SceneElement & { boundElements?: { id: string; type: string }[] })[];
    const byId = new Map(elements.map((e) => [e.id, e]));
    assert.equal(byId.size, elements.length, `${id}: id repetido`);
    for (const e of elements) {
      if (e.type === "rectangle") assert.ok(e.customData?.role, `${id}: forma sem papel`);
      if (e.type === "text") assert.equal(e.fontFamily, 6, `${id}: ${String(e.text)}`);
      if (typeof e.containerId === "string") assert.ok(byId.get(e.containerId)?.boundElements?.some((b) => b.id === e.id), `${id}: texto preso só de um lado`);
    }
  }
});

test("desenhados à mão: o nome de cada caixa fica preso nela, e o modelo entra duas vezes sem id repetido", async () => {
  const bound = async (id: string) => (await elementsOf(id)).flatMap((e) => (typeof e.containerId === "string" ? [String(e.text)] : []));
  assert.deepEqual(await bound("roadmap salvo"), ["Descoberta", "Construção", "Entrega"]);
  assert.deepEqual(await bound("retro salvo"), ["Bom", "A melhorar", "Ações"]);
  for (const id of HAND) {
    const both = [...(await elementsOf(id)), ...(await elementsOf(id))];
    assert.equal(new Set(both.map((e) => e.id)).size, both.length, id);
  }
});

test("arquitetura e fluxo são código: o grupo, o losango e o início e o fim saem do layout, com as setas presas", async () => {
  const architecture = await elementsOf("architecture");
  assert.ok(architecture.some((e) => (e.customData?.dsl as { k?: string } | undefined)?.k === "group"));
  const flow = await elementsOf("flow");
  assert.equal(flow.filter((e) => e.type === "diamond").length, 1);
  assert.equal(flow.filter((e) => e.type === "ellipse").length, 2);
  for (const arrow of [...architecture, ...flow].filter((e) => e.type === "arrow")) assert.ok(arrow.startBinding && arrow.endBinding);
});

test("o painel de estilo aparece para os desenhados à mão, só com a Cor, e não para um desenho sem papel", async () => {
  for (const id of HAND) {
    const panel = styleFromScene(await elementsOf(id));
    assert.equal(panel?.hand, true, id);
    assert.equal(panel?.color, "pastel", id);
  }
  assert.equal(styleFromScene([{ id: "a", type: "rectangle" } as SceneElement]), null);
});

test("elemento hostil (de convidado) não derruba o painel nem ganha cor inventada", () => {
  // O `customData` e as cores vêm de quem escreve no desenho, inclusive convidado sem login.
  const shape = (id: string, role: unknown, color: unknown) => ({ id, type: "rectangle", customData: { role }, strokeColor: color, backgroundColor: color }) as unknown as SceneElement;
  const roles = ["__proto__", "constructor", "toString", "", 7, null, { toString: () => "dados" }, ["dados"]];
  const hostile = roles.map((role, i) => shape(`h${i}`, role, "url(javascript:alert(1))"));
  assert.equal(styleFromScene(hostile), null, "papel desconhecido não abre o painel");
  assert.equal(restyleScene(hostile, { style: { color: "strong" } }).patches.size, 0);
  // Muitos elementos com cor que não é texto, um objeto por campo, como sai do JSON.
  const many = Array.from({ length: 20_000 }, (_, i) => ({ ...shape(`n${i}`, "dados", { a: i }), backgroundColor: { a: i } }) as unknown as SceneElement);
  assert.equal(styleFromScene(many)?.color, "pastel");
});

test("pintura misturada não marca cor nenhuma, e Pastel repinta", async () => {
  const elements = await elementsOf("retro salvo");
  const paint = (els: SceneElement[], color: "pastel" | "strong") => {
    const { patches } = restyleScene(els, { style: { color } });
    return els.map((e) => ({ ...e, ...patches.get(e.id) })) as SceneElement[];
  };
  assert.equal(styleFromScene(elements)?.mixed, undefined);
  // Uma forma com cor livre, e outra que ganhou papel num desenho em "Forte" (nasce pastel).
  const free = elements.map((e, i) => (i === 0 ? { ...e, backgroundColor: "#ff00ff" } : e)) as SceneElement[];
  const strong = paint(elements, "strong");
  const added = [...strong, { ...elements.find((e) => e.type === "rectangle")!, id: "nova" }] as SceneElement[];
  for (const scene of [free, added]) {
    assert.equal(styleFromScene(scene)?.mixed, true);
    const after = styleFromScene(paint(scene, "pastel"));
    assert.deepEqual([after?.color, after?.mixed], ["pastel", undefined]);
  }
});
