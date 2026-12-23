// Desenho salvo antes do PR #134 abre com a legenda em contraste AA por qualquer porta de entrada
// (#153, achado do #142): `readSceneFile`, `settleImported` e a leitura de arquivo de fora
// (`readForeign`: draw.io e PlantUML, dentro de `readSceneFile`). A biblioteca de desenho não carrega
// no Node; entra uma de mentira que devolve os elementos como vieram, ou, quando o caso pede, com a
// legenda antiga junto.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { CAPTION, MUTED } from "../dsl/colors.ts";
import { compileDiagram } from "../dsl/compile.ts";
import { parseCode } from "../dsl/index.ts";
import { loadBrands } from "../dsl/packs.ts";
import { toSceneElement } from "./draw.ts";
import { createOpeners, type OpenLib } from "./open.ts";

await loadBrands();

type El = Record<string, any>;

const SOURCE = `grupo "G" papel: servico {
  a [icone: cubo, legenda: primeira]
  b "Caixa" [legenda: segunda]
}
a > b : rótulo`;

const kind = (e: El) => e.customData?.dsl?.k;
/** Como o PR #134 deixou gravado antes: a legenda em `MUTED`. */
const asBefore134 = (els: El[]) => els.map((e) => (kind(e) === "ncaption" ? { ...e, strokeColor: MUTED } : e));
const saved = async (): Promise<El[]> => {
  const { elements } = await compileDiagram(parseCode(SOURCE).diagram, SOURCE);
  return elements.map(toSceneElement) as El[];
};
const captions = (els: readonly El[]) => els.filter((e) => kind(e) === "ncaption");
const OLD_CAPTION: El = { id: "legenda-antiga", type: "text", strokeColor: MUTED, fontSize: 11, isDeleted: false, groupIds: [], customData: { dsl: { k: "ncaption" } } };

/** A biblioteca de mentira: devolve os elementos como vieram; `extra` entra junto, como a legenda antiga. */
const lib = (extra: El[] = []): OpenLib => ({
  restore: (raw) => [...raw, ...extra],
  loadScene: async (blob) => ({ type: "application/vnd.excalidraw+json", data: { elements: JSON.parse(await blob.text()).elements, files: {} } }),
  loadFonts: async () => {},
});

test("readSceneFile: o desenho salvo antes do #134 abre com a legenda em CAPTION, e o resto fica", async () => {
  const before = asBefore134(await saved());
  assert.equal(captions(before).length, 2);
  const file = new Blob([JSON.stringify({ type: "excalidraw", version: 2, elements: before, appState: {}, files: {} })]);
  const { elements } = await createOpeners(lib()).readSceneFile(file);
  assert.equal(captions(elements as El[]).length, 2);
  for (const e of captions(elements as El[])) assert.equal(e.strokeColor, CAPTION);
  const label = (elements as El[]).find((e) => kind(e) === "elabel")!;
  assert.equal(label.strokeColor, MUTED);
});

test("settleImported: os elementos importados com a legenda antiga saem com CAPTION", async () => {
  const before = asBefore134(await saved());
  const out = (await createOpeners(lib()).settleImported(before)) as unknown as El[];
  assert.equal(captions(out).length, 2);
  for (const e of captions(out)) assert.equal(e.strokeColor, CAPTION);
  assert.equal(out.find((e) => kind(e) === "elabel")!.strokeColor, MUTED);
});

test("readForeign, draw.io: a página do arquivo passa pela migração", async () => {
  const file = new Blob([readFileSync(new URL("../../test/fixtures/drawio/reference.drawio", import.meta.url))]);
  const { elements } = await createOpeners(lib([OLD_CAPTION])).readSceneFile(file);
  const found = (elements as unknown as El[]).find((e) => e.id === OLD_CAPTION.id)!;
  assert.equal(found.strokeColor, CAPTION);
});

test("readForeign, PlantUML: o diagrama compilado passa pela migração", async () => {
  const file = new Blob(["@startuml\nAlice -> Bob : oi\n@enduml\n"]);
  const { elements } = await createOpeners(lib([OLD_CAPTION])).readSceneFile(file);
  const found = (elements as unknown as El[]).find((e) => e.id === OLD_CAPTION.id)!;
  assert.equal(found.strokeColor, CAPTION);
});

test("readDropped: o arquivo solto no canvas só entrega elementos da lista, e a imagem comum não é um desenho", async () => {
  const elements = [
    { id: "a", type: "rectangle", link: "javascript:void(0)" },
    { id: "b", type: "iframe", customData: { generationData: { status: "done", html: "<p>x</p>" } } },
    { id: "c", type: "embeddable", link: "https://exemplo.test/" },
  ];
  const json = JSON.stringify({ type: "excalidraw", version: 2, elements, appState: {}, files: {} });
  const withScene: OpenLib = { ...lib(), loadScene: async () => ({ type: "application/vnd.excalidraw+json", data: { elements, files: {} } }) };
  for (const file of [
    new Blob([json], { type: "application/json" }),
    new Blob([json]),
    new File([json], "formas.excalidrawlib"), // o nome diz biblioteca; o conteúdo é um desenho
    new Blob(["\x89PNG tEXt application/vnd.excalidraw+json"], { type: "image/png" }),
    new Blob(["<svg><!-- payload-type:application/vnd.excalidraw+json --></svg>"], { type: "image/svg+xml" }),
  ]) {
    const scene = await createOpeners(withScene).readDropped(file);
    assert.deepEqual(scene?.elements.map((e) => [e.id, (e as El).link]), [["a", null]], file.type);
  }
  for (const type of ["image/png", "image/svg+xml", "image/jpeg"]) assert.equal(await createOpeners(withScene).readDropped(new Blob(["imagem"], { type })), null, type);
  await assert.rejects(createOpeners(lib()).readDropped(new Blob(["não é um desenho"])));
  const library = JSON.stringify({ type: "excalidrawlib", version: 2, libraryItems: [] });
  assert.equal(await createOpeners(withScene).readDropped(new File([library], "formas.excalidrawlib")), null);
});
