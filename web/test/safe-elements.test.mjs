// Leitura hostil no cliente (#287): um desenho com elementos de tipo fora da lista do app, vindo do
// servidor, de um arquivo importado e de uma mensagem ao vivo, passa pelo ponto único de filtro
// (`safeElements`, em `src/engine/safe.ts`) e nada dele chega à biblioteca de desenho. `npm test`.
//
// A biblioteca não carrega no Node. O teste exercita o filtro e o leitor de arquivo de verdade, com
// uma biblioteca de mentira que anota o que recebeu, e confere pelo código que o adaptador só entrega
// elementos de fora à biblioteca por esse ponto. O DOM de verdade é conferido no navegador.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { createOpeners } from "../src/engine/open.ts";
import { ELEMENT_TYPES, allowedType, hasForeign, safeElement, safeElements, safeLibrary, validLink } from "../src/engine/safe.ts";

const HTML = "<script>hostil()</script>";

/** Elementos que o app não desenha. Todos levam a palavra "hostil". */
const hostile = () => [
  { id: "h1", type: "iframe", x: 0, y: 0, width: 300, height: 200, name: "hostil", customData: { generationData: { status: "done", html: HTML } } },
  { id: "h2", type: "embeddable", x: 0, y: 0, width: 300, height: 200, name: "hostil", link: "https://example.com/hostil" },
  { id: "h3", type: "magicframe", name: "hostil" },
  { id: "h4", type: "selection", name: "hostil" },
  { id: "h5", type: "IFrame", name: "hostil" },
  { id: "h6", type: "iframe ", name: "hostil" },
  { id: "h7", type: ["iframe"], name: "hostil" },
  { id: "h8", type: { toString: () => "rectangle" }, name: "hostil" },
  { id: "h9", type: 7, name: "hostil" },
  { id: "h10", type: null, name: "hostil" },
  { id: "h11", name: "hostil" },
  // No formato do modelo, que a biblioteca não lê.
  { id: "h12", kind: "iframe", name: "hostil", custom: { generationData: { html: HTML } } },
  null,
  undefined,
  "iframe",
  7,
  ["hostil"],
];

/** Elementos de tipo aceito com o que tem de ser limpo. */
const dirty = () => [
  { id: "d1", type: "rectangle", customData: { role: "dados", generationData: { status: "done", html: HTML }, hostil: 1 } },
  { id: "d2", type: "rectangle", link: "javascript:hostil()" },
  { id: "d3", type: "text", text: "sair", link: "/oauth2/sign_out?rd=hostil" },
  { id: "d4", type: "rectangle", link: "https:/hostil/sign_out" },
  { id: "d5", type: "rectangle", link: "//hostil.example/x" },
  { id: "d6", type: "rectangle", link: " https://hostil.example/" },
  { id: "d7", type: "rectangle", link: "data:text/html,hostil" },
  { id: "d8", type: "rectangle", link: { href: "hostil" } },
  { id: "d9", type: "rectangle", customData: "hostil" },
  { id: "d10", type: "rectangle", customData: ["hostil"] },
  { id: "d11", type: "image", fileId: "f", customData: { icon: "team:x", generationData: { html: HTML } } },
];

const honest = () => [
  { id: "ok1", type: "rectangle", link: "https://example.com/a?b=c#d", customData: { role: "dados", dsl: { k: "node", id: "n" }, icon: "globo", drawio: { id: "1" } } },
  { id: "ok2", type: "text", text: "olá", link: null, customData: null },
  { id: "ok3", type: "arrow", link: "mailto:ana@example.com" },
  { id: "ok4", type: "frame", name: "Slide 1" },
  { id: "ok5", type: "freedraw", isDeleted: true },
];

const CUSTOM = new Set(["role", "dsl", "icon", "drawio"]);

/** Falha se algum elemento da lista não puder chegar ao canvas. */
const assertSafe = (elements, where) => {
  for (const el of elements) {
    assert.ok(el && typeof el === "object" && !Array.isArray(el), `${where}: não é um elemento`);
    assert.ok(ELEMENT_TYPES.has(el.type), `${where}: tipo ${JSON.stringify(el.type)}`);
    assert.ok(el.link == null || validLink(el.link), `${where}: link ${JSON.stringify(el.link)}`);
    for (const k of Object.keys(el.customData ?? {})) assert.ok(CUSTOM.has(k), `${where}: customData.${k}`);
    const text = JSON.stringify(el);
    assert.doesNotMatch(text, /hostil|generationData|<script/, where);
  }
};

const mixed = () => [...hostile(), ...honest(), ...dirty(), ...hostile()];
const wantIds = () => [...honest(), ...dirty()].map((el) => el.id);

test("a lista de tipos é a do servidor", () => {
  const go = readFileSync(new URL("../../internal/scene/safe.go", import.meta.url), "utf8");
  const block = go.slice(go.indexOf("var ElementTypes"), go.indexOf("}", go.indexOf("var ElementTypes")));
  const server = [...block.matchAll(/"([a-z]+)": true/g)].map((m) => m[1]).sort();
  assert.deepEqual(server, [...ELEMENT_TYPES].sort());
  for (const t of ["iframe", "embeddable", "magicframe", "selection"]) assert.equal(allowedType(t), false, t);
});

test("carga do servidor: só chegam ao canvas os tipos do app, sem dado extra e sem link fora do aceito", () => {
  // Como o servidor entrega: JSON.
  const payload = JSON.parse(JSON.stringify({ scene: { elements: mixed().filter((el) => el !== undefined) } }));
  const out = safeElements(payload.scene.elements);
  assertSafe(out, "carga");
  assert.deepEqual(out.map((el) => el.id), wantIds());
});

test("mensagem ao vivo: o mesmo filtro, e uma mensagem malformada não entrega nada", () => {
  const message = JSON.parse(JSON.stringify({ t: "update", elements: mixed().filter((el) => el !== undefined) }));
  const out = safeElements(message.elements);
  assertSafe(out, "ao vivo");
  assert.deepEqual(out.map((el) => el.id), wantIds());
  for (const bad of [null, undefined, "iframe", 7, { 0: hostile()[0], length: 1 }, { id: "x", type: "iframe" }]) {
    assert.deepEqual(safeElements(bad), []);
  }
});

test("arquivo importado: a biblioteca não recebe nem devolve elemento fora da lista", async () => {
  for (const format of ["excalidraw", "draw"]) {
    const received = [];
    const lib = {
      restore: (raw) => {
        received.push(...raw);
        return raw;
      },
      // A biblioteca de mentira ainda tenta devolver os hostis junto, como se os tivesse aceitado.
      loadScene: async (blob) => {
        const elements = JSON.parse(await blob.text()).elements;
        received.push(...elements);
        return { type: "application/vnd.excalidraw+json", data: { elements: [...elements, ...hostile()], files: {} } };
      },
      loadFonts: async () => {},
    };
    // O leitor já recusa o arquivo com elemento sem id ou sem tipo em texto; estes passam por ele.
    const wellFormed = hostile().filter((el) => el && typeof el.id === "string" && typeof el.type === "string" && el.type);
    assert.ok(wellFormed.some((el) => el.type === "iframe") && wellFormed.some((el) => el.type === "embeddable"));
    const elements = [...wellFormed, ...honest(), ...dirty()];
    const file =
      format === "excalidraw"
        ? { type: "excalidraw", version: 2, elements, appState: {}, files: {} }
        : {
            type: "oute-draw",
            version: 1,
            // No `.draw` o tipo vem em `kind`, e o dado extra em `custom` ou em `ext`.
            elements: [
              { id: "m1", kind: "iframe", name: "hostil", custom: { generationData: { html: HTML } } },
              { id: "m2", kind: "embeddable", name: "hostil", link: "https://example.com/hostil" },
              { id: "m4", kind: "rectangle", link: "javascript:hostil()", custom: { generationData: { html: HTML } }, role: "dados" },
              { id: "m5", kind: "rectangle", ext: { link: "/oauth2/sign_out?rd=hostil", customData: { generationData: { html: HTML } } } },
              { id: "m6", kind: "slide", name: "Slide 1" },
            ],
            files: {},
          };
    const { readSceneFile, settleImported } = createOpeners(lib);
    const read = await readSceneFile(new Blob([JSON.stringify(file)]));
    assertSafe(received, `${format}: o que a biblioteca recebeu`);
    assertSafe(read.elements, `${format}: o que o editor recebeu`);
    assert.deepEqual(read.elements.map((el) => el.id), format === "excalidraw" ? wantIds() : ["m4", "m5", "m6"]);

    // O `.draw` sem `kind`, com o tipo escondido em `ext`, é recusado inteiro pelo leitor.
    const hidden = { type: "oute-draw", version: 1, files: {}, elements: [{ id: "m3", kind: "", ext: { type: "iframe", customData: { generationData: { html: HTML } } } }] };
    await assert.rejects(readSceneFile(new Blob([JSON.stringify(hidden)])));

    // Os elementos de uma página importada (draw.io) passam pelo mesmo ponto.
    received.length = 0;
    const settled = await settleImported(mixed());
    assertSafe(received, `${format}: importado, o que a biblioteca recebeu`);
    assertSafe(settled, `${format}: importado, o que o editor recebeu`);
  }
});

test("biblioteca de formas e colagem: os itens só levam elementos da lista", () => {
  const items = safeLibrary([
    { id: "i1", status: "unpublished", created: 1, elements: mixed() },
    { id: "i2", status: "unpublished", created: 1, elements: hostile() },
    { id: "i3", status: "unpublished", created: 1, elements: "iframe" },
    null,
    "hostil",
  ]);
  assert.deepEqual(items.map((i) => i.id), ["i1"]);
  assertSafe(items[0].elements, "biblioteca");
  assert.deepEqual(safeLibrary(null), []);
  // Colagem: o adaptador troca `data.elements` pelo que o filtro devolve.
  assertSafe(safeElements(mixed()), "colagem");
});

test("o elemento que não precisa de mudança volta o mesmo objeto, e o de entrada não é alterado", () => {
  for (const el of honest()) assert.equal(safeElement(el), el);
  const input = dirty();
  const before = JSON.stringify(input);
  const out = safeElements(input);
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(out.find((el) => el.id === "d1").customData, { role: "dados" });
  assert.deepEqual(out.find((el) => el.id === "d11").customData, { icon: "team:x" });
  assert.equal("customData" in out.find((el) => el.id === "d9"), false);
  for (const id of ["d2", "d3", "d4", "d5", "d6", "d7", "d8"]) assert.equal(out.find((el) => el.id === id).link, null, id);
  assert.equal(hasForeign(mixed().filter((el) => el && typeof el === "object")), true);
  assert.equal(hasForeign(honest()), false);
});

// O adaptador não roda no Node: o teste confere pelo código que ele só entrega elementos à biblioteca
// pelo ponto único, e que o canvas está com o que embute página de terceiros desligado.
test("o adaptador só chama restoreElements pelo ponto único, e desliga o que embute página", () => {
  const adapter = readFileSync(new URL("../src/engine/excalidraw.tsx", import.meta.url), "utf8");
  const calls = adapter.match(/\brestoreElements\(/g) ?? [];
  assert.equal(calls.length, 1, "restoreElements é chamado fora do ponto único");
  assert.match(adapter, /const restore = \([^)]*\) =>\n\s*restoreElements\(safeElements\(raw\) as ExcalidrawElement\[\], null, options\);/);
  // Carregar, receber ao vivo, trocar a cena (restaurar versão, abrir arquivo), acrescentar (colar da
  // biblioteca de formas, Mermaid) e o diagrama do código: todos por `restore`.
  for (const entry of [
    /export const restoreScene = \(raw: unknown\[\]\): EngineElement\[\] =>\n\s*asElements\(migrateLegacyCaptions\(restore\(raw\)\)\);/,
    /addElements\(raw\) \{\n\s*const added = restore\(raw\);/,
    /applyRemote\(raw\) \{\n\s*const remote = restore\(raw\);/,
    /const incoming = restore\(raw\);\n\s*const incomingIds/,
    /restore: \(raw, options\) => restore\(raw, options\),/,
    /elements: restoreScene\(props\.initialData\.elements\)/,
    /libraryItems: safeLibrary\(props\.initialData\.libraryItems\)/,
    /if \(pasted\.elements\) pasted\.elements = safeElements\(pasted\.elements\);/,
    /onDropCapture=\{onDrop\}/,
    /const scene = readDropped\(files\[0\]\);/,
    /validateEmbeddable=\{false\}/,
    /renderEmbeddable=\{\(\) => null\}/,
    /if \(hasForeign\(els\)\) \{/,
  ]) {
    assert.match(adapter, entry);
  }
  // Fora do adaptador ninguém importa a biblioteca de desenho.
  assert.doesNotMatch(readFileSync(new URL("../src/engine/open.ts", import.meta.url), "utf8"), /@excalidraw/);
});
