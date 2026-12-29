// Chave de vista (#447), critério "os 17 primeiros modelos saem nas duas vistas": todo modelo com código do catálogo e os 17
// códigos das issues #419 e #420 (`test/fixtures/modelos-419-420.json`, ainda fora do catálogo) saem em plano e em
// isométrico, com o mesmo conteúdo, e o código volta igual depois do desenho isométrico.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { before, test } from "node:test";

import { toSceneElement } from "../engine/draw.ts";
import { MODELS } from "../models/index.ts";
import { compileDiagram } from "./compile.ts";
import type { SceneElement } from "./decompile.ts";
import { codeFromScene, decompile, parseCode, printDsl, withStyle } from "./index.ts";
import { loadBrands, loadClouds } from "./packs.ts";

type El = SceneElement & Record<string, any>;

before(async () => {
  await loadBrands();
  await loadClouds().catch(() => undefined);
});

const fixtures: { issue: number; title: string; code: string }[] = JSON.parse(readFileSync(new URL("../../test/fixtures/modelos-419-420.json", import.meta.url), "utf8"));
const catalog = MODELS.flatMap((m) => (m.code !== undefined ? [{ title: `catálogo: ${m.name}`, code: m.code }] : []));
const all = [...catalog, ...fixtures.map((f) => ({ title: `#${f.issue}: ${f.title}`, code: f.code }))];

const scene = async (code: string) => {
  const parsed = parseCode(code);
  assert.deepEqual(parsed.errors, [], code);
  const out = await compileDiagram(parsed.diagram, code);
  return { parsed, out, scene: out.elements.map(toSceneElement) as unknown as El[] };
};
const content = (s: El[]) => {
  const d = decompile(s)!.diagram;
  return JSON.stringify({ nodes: d.nodes, groups: d.groups, edges: d.edges, title: d.title, notes: d.notes, highlights: d.highlights });
};

test("o catálogo e as duas issues trazem os 17 modelos, mais os do catálogo", () => {
  assert.equal(fixtures.length, 17);
  assert.equal(fixtures.filter((f) => f.issue === 419).length, 8);
  assert.equal(fixtures.filter((f) => f.issue === 420).length, 9);
  // Hoje só o modelo de sequência do catálogo tem código; os outros são elementos montados à mão e não passam pela linguagem.
  assert.ok(catalog.length >= 1);
});

for (const model of all) {
  test(`${model.title}: sai nas duas vistas com o mesmo conteúdo, e o código volta igual`, async () => {
    const flat = await scene(model.code);
    const kind = flat.parsed.diagram.kind;
    const isoCode = withStyle(model.code, { view: "isometric" }, true);
    if (kind) {
      // Sequência, raia, tabela e grade têm layout próprio: a vista isométrica é recusada, com mensagem.
      assert.match(parseCode(isoCode).errors[0]?.message ?? "", /A vista isométrica não vale na (sequência|raia|tabela|grade)/);
      return;
    }
    const iso = await scene(isoCode);
    // O mesmo conteúdo: nós, grupos, ligações, título, notas e destaques; só a vista muda.
    assert.equal(content(iso.scene), content(flat.scene));
    // Todo nó é um bloco e todo grupo, um piso.
    const nodes = flat.parsed.diagram.nodes.length;
    assert.equal(iso.scene.filter((e) => e.customData?.dsl?.k === "node").length, nodes);
    assert.ok(iso.scene.filter((e) => e.customData?.dsl?.k === "node").every((e) => e.customData.dsl.iso === 1));
    assert.equal(iso.scene.filter((e) => e.customData?.dsl?.k === "group" && e.type === "line").length, flat.parsed.diagram.groups.length);
    // Código → desenho isométrico → código.
    assert.equal(codeFromScene(iso.scene), isoCode);
    assert.equal(printDsl(decompile(iso.scene)!.diagram), printDsl(parseCode(isoCode).diagram));
    // Aviso de muitos blocos só acima de 15.
    assert.equal(iso.out.warnings?.some((w) => /blocos/.test(w.message)) ?? false, nodes > 15);
    // Voltar para plano devolve o desenho de antes.
    const back = await scene(withStyle(isoCode, { view: "flat" }, true));
    const noSource = (els: unknown) => JSON.parse(JSON.stringify(els, (k, v) => (k === "source" ? undefined : v)));
    assert.deepEqual(noSource(back.out.elements), noSource(flat.out.elements));
  });
}
