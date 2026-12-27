import assert from "node:assert/strict";
import { test } from "node:test";

import { toSceneElement } from "../engine/draw.ts";
import { compileDiagram } from "./compile.ts";
import { decompile, type SceneElement } from "./decompile.ts";
import { ICONS, iconFile, iconSvg, isIconId } from "./icons.ts";
import { freeSlot, iconNode, iconNodeSize, SLOT_GAP } from "./iconNode.ts";
import { codeFromScene, parseCode, restyleScene } from "./index.ts";
import { cloud, cloudPack as cloudPackOf, loadBrands, loadClouds } from "./packs.ts";
import { searchIcons } from "./search.ts";
import { fold, ICON_WORDS, iconFrom, iconWord } from "./vocab.ts";
import { brandEntries, cloudEntries } from "./packs.ts";

await loadBrands();
await loadClouds();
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

test("DSL: acha o ícone pelo nome ou slug, com o genérico antes da marca", () => {
  assert.deepEqual(iconsOf('a [icone: banco]\nb [icone: PostgreSQL]\nc [icone: "Google Cloud"]\nd [icon: docker]\ne [icone: marca-docker]\n'), [
    "database",
    "si:postgresql",
    "si:googlecloud",
    "si:docker",
    "si:docker",
  ]);
  assert.match(parseCode("a [icone: nao-existe]").errors[0].message, /Ícone desconhecido "nao-existe".*marca/);
});

test("o pacote deixa de fora a biblioteca de canvas e marcas com licença própria", () => {
  assert.equal(parseCode("a [icone: excalidraw]").errors.length, 1);
  assert.deepEqual(searchIcons("excalidraw").brands, []);
});

test("o desenho volta a ser o mesmo código", async () => {
  const code = 'a [icone: docker, legenda: "imagens"]\nb [icone: PostgreSQL]\nc [icone: banco]\n';
  const { elements } = await scene(code);
  assert.equal(codeFromScene(elements), code);
  // Sem o texto escrito, a forma canônica usa o slug e diz a mesma coisa.
  const stripped = elements.map((el) => ({ ...el, customData: el.customData?.dsl ? { ...el.customData, dsl: { ...(el.customData.dsl as object), doc: undefined } } : el.customData }));
  assert.deepEqual(iconsOf(codeFromScene(stripped)!), ["si:docker", "si:postgresql", "database"]);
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

test("cor forte: a marca vira papel no quadrado cheio", async () => {
  const { elements } = await scene("a [icone: docker]\n");
  const { patches, files } = restyleScene(elements, { style: { color: "strong" } });
  assert.equal(patches.get("dsl-n-a")!.backgroundColor, "#69625d");
  assert.match(svgOf(files.find((f) => f.id.startsWith("dsl-icon-si-docker-"))!.dataURL), /fill="#fbfaf8"/);
});

test("marca que o pacote carregado não tem: o arquivo que existe fica", async () => {
  const { elements } = await scene("a [icone: docker]\n");
  const gone = elements.map((el) => (el.id === "dsl-n-a" ? { ...el, customData: { ...el.customData, dsl: { ...(el.customData!.dsl as object), icon: "si:sumiu" } } } : el));
  const { patches, files } = restyleScene(gone, { style: { color: "outline" } });
  assert.equal(patches.get("dsl-n-a-icon")?.fileId, undefined);
  assert.deepEqual(files, []);
  // Continua sendo um nó-ícone: o quadrado não vira caixa.
  assert.equal(patches.get("dsl-n-a")!.backgroundColor, "#fbfaf8");
  assert.equal(iconFile("si:sumiu", "#000000"), null);
});

test("id de ícone vindo de um arquivo: só passa o que tem a forma de um", () => {
  for (const ok of ["database", "si:docker"]) assert.equal(isIconId(ok), true, ok);
  for (const bad of ["toString", "si:", "si:../x", 'x"\n> y', "http:x", 1, null]) assert.equal(isIconId(bad), false, String(bad));
});

test("busca: exato antes de começo e meio; sem texto não lista as marcas", () => {
  const all = searchIcons("");
  assert.equal(all.generic.length, 55);
  assert.deepEqual([all.brands, all.more], [[], 0]);
  assert.equal(searchIcons("docker").brands[0].icon, "si:docker");
  assert.equal(searchIcons("POSTGRES").brands[0].icon, "si:postgresql");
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
  assert.equal(iconNode({ icon: "si:sumiu", name: "x", cx: 0, cy: 0, id: () => "i" }), null);
});

test("nuvem: aws-, azure- e gcp- acham o ícone oficial, e o código volta igual", async () => {
  const code = 'a [icone: aws-lambda]\nb [icone: azure-function-apps]\nc [icone: gcp-bigquery]\nd [icone: nuvem-aws-lambda]\ne [icone: "Google Cloud BigQuery"]\n';
  assert.deepEqual(iconsOf(code), ["cloud:aws-lambda", "cloud:azure-function-apps", "cloud:gcp-bigquery", "cloud:aws-lambda", "cloud:gcp-bigquery"]);
  assert.match(parseCode("a [icone: aws-nao-existe]").errors[0].message, /Ícone desconhecido "aws-nao-existe"/);
  const own = 'a [icone: aws-lambda]\nb [icone: azure-function-apps]\nc [icone: gcp-bigquery]\n';
  const { elements } = await scene(own);
  assert.equal(codeFromScene(elements), own);
  const stripped = elements.map((el) => ({ ...el, customData: el.customData?.dsl ? { ...el.customData, dsl: { ...(el.customData.dsl as object), doc: undefined } } : el.customData }));
  assert.deepEqual(iconsOf(codeFromScene(stripped)!), ["cloud:aws-lambda", "cloud:azure-function-apps", "cloud:gcp-bigquery"]);
});

test("nuvem: o genérico vence a marca, que vence a nuvem, e a forma com prefixo escolhe a nuvem", () => {
  // O título "Google Cloud Storage" existe nos dois pacotes: sem prefixo, vale a marca.
  assert.deepEqual(iconsOf('a [icone: "Google Cloud Storage"]\nb [icone: gcp-cloud-storage]\nc [icone: nuvem-gcp-cloud-storage]\nd [icone: cloud-gcp-cloud-storage]\n'), [
    "si:googlecloudstorage",
    "cloud:gcp-cloud-storage",
    "cloud:gcp-cloud-storage",
    "cloud:gcp-cloud-storage",
  ]);
  assert.equal(iconsOf("a [icone: nuvem]\n")[0], "cloud");
});

test("nuvem: o ícone sai do pacote como veio, na cor dele, nos dois temas", async () => {
  for (const slug of ["aws-lambda", "azure-function-apps", "gcp-bigquery"]) {
    const original = cloud(slug)![1];
    const file = iconFile(`cloud:${slug}`, "#123456")!;
    // A cor do papel não entra: o arquivo é o mesmo para qualquer cor, e o texto é o do original.
    assert.deepEqual(file, iconFile(`cloud:${slug}`, "#abcdef"));
    assert.equal(svgOf(file.dataURL), original);
  }
  const { elements, files } = await scene("a [icone: aws-lambda]\n");
  const image = elements.find((e) => e.type === "image")!;
  assert.equal(svgOf(files.find((f) => f.id === (image as unknown as { fileId: string }).fileId)!.dataURL), cloud("aws-lambda")![1]);
  // Cor forte (quadrado cheio), papel e cor do quadro não repintam o ícone: o arquivo é o mesmo.
  const before = (image as unknown as { fileId: string }).fileId;
  for (const change of [{ style: { color: "strong" } }, { style: { color: "outline" } }, { role: { ids: elements.map((e) => e.id), role: "dados" } }] as const) {
    const out = restyleScene(elements, change as never);
    for (const f of out.files) assert.equal(svgOf(f.dataURL), cloud("aws-lambda")![1]);
    for (const [, patch] of out.patches) if (patch.fileId) assert.equal(patch.fileId, before);
  }
  const strong = restyleScene(elements, { style: { color: "strong" } });
  const tile = elements.find((e) => e.type === "rectangle")!;
  // O quadrado fica no suave: o ícone tem cores próprias e sumiria no cheio.
  assert.equal(strong.patches.get(tile.id)!.backgroundColor, restyleScene(elements, { style: { color: "pastel" } }).patches.get(tile.id)!.backgroundColor);
});

test("nuvem: id vindo de um arquivo só passa com a forma de um, e o pacote não leva script", () => {
  assert.equal(isIconId("cloud:aws-lambda"), true);
  assert.equal(isIconId("cloud:../x"), false);
  assert.equal(isIconId("aws:lambda"), false);
  for (const [slug, [, svg]] of Object.entries(cloudPackOf())) {
    assert.match(svg, /<svg[\s>]/, slug);
    assert.doesNotMatch(svg, /<script|<foreignObject|\son[a-z]+\s*=|javascript:/i, slug);
  }
});

test("nuvem: busca na Biblioteca por nome, com o fornecedor no título", () => {
  assert.deepEqual(searchIcons("").clouds, []);
  assert.equal(searchIcons("aws-lambda").clouds[0].icon, "cloud:aws-lambda");
  assert.equal(searchIcons("function apps").clouds[0].icon, "cloud:azure-function-apps");
  assert.equal(searchIcons("bigquery").clouds[0].icon, "cloud:gcp-bigquery");
  const many = searchIcons("a", 5);
  assert.equal(many.clouds.length, 5);
  assert.ok(many.moreClouds > 0);
  const vendors = new Set(Object.keys(cloudPackOf()).map((s) => s.split("-")[0]));
  assert.deepEqual([...vendors].sort(), ["aws", "azure", "gcp"]);
});

test("nó-ícone novo cai fora do rótulo do vizinho, de nome longo ou curto (#204)", () => {
  const nomes = ["AWS Lambda", "Azure Function Apps", "Google Cloud BigQuery"];
  const caixas: { x: number; y: number; width: number; height: number }[] = [];
  const centros: number[] = [];
  let cx = 464;
  for (const nome of nomes) {
    // O passo de 120 px do Editor: o primeiro cai no centro, os outros dois a 120 px do anterior.
    cx = freeSlot(caixas, centros.length ? centros.at(-1)! + 120 : cx, 350, nome);
    const { width, height } = iconNodeSize(nome);
    caixas.push({ x: cx - width / 2, y: 350 - height / 2, width, height });
    centros.push(cx);
  }
  for (let i = 1; i < caixas.length; i++) {
    const folga = caixas[i].x - (caixas[i - 1].x + caixas[i - 1].width);
    assert.ok(folga >= SLOT_GAP - 1e-9, `${nomes[i - 1]} × ${nomes[i]}: folga ${folga}`);
  }
  // Nomes curtos seguem a 120 px: nada mudou para quem já cabia.
  assert.equal(freeSlot([{ x: 442, y: 331, width: 44, height: 44 }], 464 + 120, 353, "AWS"), 584);
  // Outra faixa (bem abaixo) não empurra o nó.
  assert.equal(freeSlot([{ x: 400, y: 900, width: 300, height: 20 }], 464, 353, "Azure Function Apps"), 464);
});

test("iconSvg: nenhum ícone genérico sai com currentColor, a parte que o usa vai na cor do papel", () => {
  for (const nome of Object.keys(ICONS)) {
    const svg = iconSvg(nome, "#102030");
    assert.ok(svg !== null && !/currentcolor/i.test(svg), `${nome} sai com currentColor`);
  }
  // O ponto da chave (o `currentColor` do Lucide) fica na cor do resto do ícone.
  assert.match(iconSvg("key", "#102030")!, /<circle [^>]*fill="#102030"/);
});

// Os 25 genéricos de antes dos ícones de processo (#424). Os outros são os novos.
const ANTIGOS = new Set("globe server shield box database user users cloud queue key lock mail file folder network phone monitor code terminal clock gear ai function disk container".split(" "));

test("ícones de processo: um nome por ícone, nas duas línguas, e todos desenham", () => {
  const novos = ICON_WORDS.filter(([id]) => !ANTIGOS.has(id));
  assert.equal(novos.length, 30);
  assert.deepEqual(ICON_WORDS.map(([id]) => id).sort(), Object.keys(ICONS).sort());
  for (const [id, pt, en] of novos) {
    assert.equal(iconFrom(pt), id, pt);
    assert.equal(iconFrom(en), id, en);
    assert.equal(iconWord(id, "pt"), pt);
    assert.equal(iconWord(id, "en"), en);
    const svg = iconSvg(id, "#102030");
    assert.ok(svg !== null && svg.includes('stroke="#102030"') && !/currentcolor/i.test(svg), `${id} sai sem a cor do papel`);
    assert.ok(isIconId(id));
  }
});

test("ícones de processo: nenhum nome novo toma o lugar de uma marca ou de um ícone de nuvem", () => {
  const novos = ICON_WORDS.filter(([id]) => !ANTIGOS.has(id));
  const marcas = new Map<string, string>();
  for (const [slug, [titulo]] of brandEntries()) for (const n of [slug, titulo]) marcas.set(fold(n), `si:${slug}`);
  for (const [slug, [titulo]] of cloudEntries()) for (const n of [slug, titulo]) if (!marcas.has(fold(n))) marcas.set(fold(n), `cloud:${slug}`);
  assert.ok(marcas.size > 1000, "os pacotes de marca e de nuvem não carregaram");
  const tomados = novos.flatMap(([id, pt, en]) => [pt, en].filter((n) => marcas.has(fold(n))).map((n) => `${n} (${id}) toma ${marcas.get(fold(n))}`));
  assert.deepEqual(tomados, []);
  // Código salvo que já usava a marca ou o ícone de nuvem continua achando o mesmo ícone.
  for (const [nome, icon] of marcas) assert.ok(!novos.some(([, pt, en]) => pt === nome || en === nome), `${nome} → ${icon}`);
  assert.equal(iconFrom("docker"), "si:docker");
  assert.equal(iconFrom("aws-lambda"), "cloud:aws-lambda");
  // "meta" é uma marca: o objetivo, em português, é "objetivo".
  assert.equal(iconFrom("meta"), "si:meta");
  assert.equal(iconFrom("objetivo"), "goal");
});

test("ícones de processo: a Biblioteca acha cada um pelo nome", () => {
  for (const [id, pt, en] of ICON_WORDS.filter(([id]) => !ANTIGOS.has(id))) {
    assert.ok(searchIcons(pt).generic.some((h) => h.icon === id), pt);
    assert.ok(searchIcons(en).generic.some((h) => h.icon === id), en);
  }
});
