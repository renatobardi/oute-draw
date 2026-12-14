import assert from "node:assert/strict";
import { test } from "node:test";

import { toSceneElement } from "../engine/draw.ts";
import { compileDiagram } from "./compile.ts";
import { decompile, type SceneElement } from "./decompile.ts";
import { iconFile, isIconId } from "./icons.ts";
import { iconNode } from "./iconNode.ts";
import { codeFromScene, parseCode, restyleScene } from "./index.ts";
import { loadBrands, registerTeamIcons } from "./packs.ts";
import { searchIcons } from "./search.ts";

await loadBrands();
const SVG = '<svg xmlns="x" width="24" height="24" viewBox="0 0 24 24"><text>ação ✓</text></svg>';
registerTeamIcons([
  { slug: "meu-servico", name: "Meu Serviço", svg: SVG },
  { slug: "docker", name: "docker", svg: SVG },
  { slug: "banco", name: "banco", svg: SVG },
]);

const iconsOf = (code: string) => {
  const { diagram, errors } = parseCode(code);
  assert.deepEqual(errors, []);
  return diagram.nodes.map((n) => n.icon);
};
const scene = async (code: string) => {
  const { elements, files } = await compileDiagram(parseCode(code).diagram, code);
  return { elements: elements.map(toSceneElement) as unknown as SceneElement[], files };
};
const svgOf = (dataURL: string) => Buffer.from(dataURL.split(",")[1], "base64").toString("utf8");

test("DSL: acha o ícone pelo nome ou slug, na ordem genérico, marca, time", () => {
  assert.deepEqual(
    iconsOf('a [icone: banco]\nb [icone: PostgreSQL]\nc [icone: "Google Cloud"]\nd [icone: "meu serviço"]\ne [icon: meu-servico]\nf [icone: docker]\ng [icone: time-docker]\nh [icone: time-banco]\ni [icone: marca-docker]\n'),
    ["database", "si:postgresql", "si:googlecloud", "team:meu-servico", "team:meu-servico", "si:docker", "team:docker", "team:banco", "si:docker"],
  );
  assert.match(parseCode("a [icone: nao-existe]").errors[0].message, /Ícone desconhecido "nao-existe".*marca/);
});

test("o pacote deixa de fora a biblioteca de canvas e marcas com licença própria", () => {
  assert.equal(parseCode("a [icone: excalidraw]").errors.length, 1);
  assert.deepEqual(searchIcons("excalidraw").brands, []);
});

test("o desenho volta a ser o mesmo código, com o prefixo quando o nome é de dois pacotes", async () => {
  const code = 'a [icone: docker, legenda: "imagens"]\nb [icone: time-docker]\nc [icone: time-banco]\nd [icone: meu-servico]\n';
  const { elements } = await scene(code);
  assert.equal(codeFromScene(elements), code);
  // Sem o texto escrito, a forma canônica diz a mesma coisa.
  const stripped = elements.map((el) => ({ ...el, customData: el.customData?.dsl ? { ...el.customData, dsl: { ...(el.customData.dsl as object), doc: undefined } } : el.customData }));
  assert.equal(codeFromScene(stripped), code);
});

test("a legenda fica embaixo do nome, é lida de volta e acompanha o tamanho do texto", async () => {
  const code = 'a [icone: docker, legenda: "Go · API"]\nb [legenda: "sem ícone"]\n';
  const { elements } = await scene(code);
  const byId = (id: string, list = elements) => list.find((e) => e.id === id) as SceneElement & { y: number; height: number };
  for (const n of ["a", "b"]) {
    const name = byId(`dsl-n-${n}-label`);
    const caption = byId(`dsl-n-${n}-caption`);
    assert.ok(Math.abs(caption.y - (name.y + name.height)) < 0.2, n);
  }
  // Na caixa, nome e legenda juntos ficam no meio.
  const box = byId("dsl-n-b");
  const top = byId("dsl-n-b-label").y - box.y;
  const bottom = box.y + box.height - (byId("dsl-n-b-caption").y + byId("dsl-n-b-caption").height);
  assert.ok(top > 0 && Math.abs(top - bottom) < 0.5, `${top} ${bottom}`);

  const { patches } = restyleScene(elements, { style: { text: "l", font: "handwritten" } });
  const after = elements.map((e) => ({ ...e, ...patches.get(e.id) }) as SceneElement);
  for (const n of ["a", "b"]) {
    const name = byId(`dsl-n-${n}-label`, after);
    assert.ok(Math.abs(byId(`dsl-n-${n}-caption`, after).y - (name.y + name.height)) < 0.2, n);
  }

  // Renomear a legenda no desenho muda o código; apagar tira a chave.
  const edit = (patch: Record<string, unknown>) => elements.map((e) => (e.id === "dsl-n-a-caption" ? { ...e, ...patch } : e));
  assert.match(codeFromScene(edit({ text: "outra", originalText: "outra" }))!, /legenda: "outra"/);
  assert.doesNotMatch(codeFromScene(edit({ isDeleted: true }))!.split("\n")[0], /legenda/);
  assert.equal(decompile(elements)!.owned.includes("dsl-n-a-caption"), true);
});

test("cor forte: a marca vira papel no quadrado cheio; o ícone do time fica no suave", async () => {
  const { elements } = await scene("a [icone: docker]\nb [icone: meu-servico]\n");
  const { patches, files } = restyleScene(elements, { style: { color: "strong" } });
  assert.equal(patches.get("dsl-n-a")!.backgroundColor, "#69625d");
  assert.match(svgOf(files.find((f) => f.id.startsWith("dsl-icon-si-docker-"))!.dataURL), /fill="#fbfaf8"/);
  assert.equal(patches.get("dsl-n-b")?.backgroundColor, undefined);
});

test("ícone que este navegador não tem (do time, sem login): o arquivo que existe fica", async () => {
  const { elements } = await scene("a [icone: meu-servico]\n");
  registerTeamIcons([]);
  try {
    const { patches, files } = restyleScene(elements, { style: { color: "outline" } });
    assert.equal(patches.get("dsl-n-a-icon")?.fileId, undefined);
    assert.deepEqual(files, []);
    // Continua sendo um nó-ícone: o quadrado não vira caixa.
    assert.equal(patches.get("dsl-n-a")!.backgroundColor, "#fbfaf8");
    assert.equal(iconFile("team:meu-servico", "#000000"), null);
    assert.match(codeFromScene(elements)!, /icone: meu-servico/);
  } finally {
    registerTeamIcons([{ slug: "meu-servico", name: "Meu Serviço", svg: SVG }]);
  }
});

test("id de ícone vindo de um arquivo: só passa o que tem a forma de um", () => {
  for (const ok of ["database", "si:docker", "team:meu-servico"]) assert.equal(isIconId(ok), true, ok);
  for (const bad of ["toString", "si:", "si:../x", 'x"\n> y', "http:x", 1, null]) assert.equal(isIconId(bad), false, String(bad));
});

test("busca: exato antes de começo e meio; sem texto não lista as marcas", () => {
  const all = searchIcons("");
  assert.equal(all.generic.length, 25);
  assert.deepEqual([all.brands, all.more], [[], 0]);
  assert.equal(searchIcons("docker").brands[0].icon, "si:docker");
  assert.equal(searchIcons("POSTGRES").brands[0].icon, "si:postgresql");
  assert.deepEqual(searchIcons("servico").team, [{ icon: "team:meu-servico", name: "Meu Serviço" }]);
  assert.deepEqual(searchIcons("banco").generic[0], { icon: "database", name: "banco" });
  const many = searchIcons("a", 5);
  assert.equal(many.brands.length, 5);
  assert.ok(many.more > 0);
});

test("nó-ícone da biblioteca: quadrado, ícone, nome e legenda num grupo, fora do código", () => {
  let n = 0;
  const node = iconNode({ icon: "si:docker", name: "Docker", caption: " imagens ", cx: 100, cy: 100, id: () => `id${++n}` })!;
  const els = node.elements as unknown as (SceneElement & { fileId?: string; text?: string })[];
  assert.deepEqual(els.map((e) => e.type), ["rectangle", "image", "text", "text"]);
  assert.equal(new Set(els.map((e) => (e.groupIds as string[])[0])).size, 1);
  assert.equal(els[1].fileId, node.file.id);
  assert.deepEqual([els[2].text, els[3].text], ["Docker", "imagens"]);
  assert.equal(codeFromScene(els), null);
  // Trocar o papel troca a cor do quadrado e do ícone.
  const { patches, files } = restyleScene(els, { role: { ids: els.map((e) => e.id), role: "dados" } });
  assert.equal(patches.get(els[0].id)!.backgroundColor, "#daf3e1");
  assert.match(svgOf(files[0].dataURL), /fill="#267b4c"/);
  assert.equal(patches.get(els[1].id)!.fileId, files[0].id);
  assert.equal(iconNode({ icon: "team:sumiu", name: "x", cx: 0, cy: 0, id: () => "i" }), null);
});

test("ícone do time com o título de uma marca não vira a marca ao reescrever o código", async () => {
  registerTeamIcons([
    { slug: "a-frame", name: "A-Frame", svg: SVG },
    { slug: "coca-cola", name: "Coca-Cola", svg: SVG },
  ]);
  try {
    assert.deepEqual(iconsOf("a [icone: a-frame]\nb [icone: time-a-frame]\nc [icone: time-coca-cola]\n"), ["si:aframe", "team:a-frame", "team:coca-cola"]);
    const { elements } = await scene("a [icone: time-a-frame]\nb [icone: time-coca-cola]\n");
    // Sem o texto escrito, como depois de editar o nó no desenho.
    const stripped = elements.map((el) => ({ ...el, customData: el.customData?.dsl ? { ...el.customData, dsl: { ...(el.customData.dsl as object), doc: undefined } } : el.customData }));
    const code = codeFromScene(stripped)!;
    assert.deepEqual(iconsOf(code), ["team:a-frame", "team:coca-cola"]);
  } finally {
    registerTeamIcons([{ slug: "meu-servico", name: "Meu Serviço", svg: SVG }]);
  }
});
