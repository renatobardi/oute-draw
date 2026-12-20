import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { codeFromScene, compileDiagram, parseCode, restyleScene } from "./index.ts";
import { iconFile, isIconId } from "./icons.ts";
import { iconNode } from "./iconNode.ts";
import { loadBrands, registerTeamIcons } from "./packs.ts";
import { searchIcons } from "./search.ts";
import { toSceneElement } from "../engine/draw.ts";
import type { SceneElement } from "./decompile.ts";

await loadBrands();

const team = [
  { slug: "gateway-interno", name: "Gateway Interno", hash: "abc123", png: "UE5H" },
  { slug: "docker", name: "docker", hash: "def456", png: "UE5H" },
  { slug: "banco", name: "banco", hash: "0a0b0c", png: "UE5H" },
  { slug: "a-frame", name: "A-Frame", hash: "0d0e0f", png: "UE5H" },
];
beforeEach(() => registerTeamIcons(team));

const icons = (code: string) => {
  const { diagram, errors } = parseCode(code);
  assert.deepEqual(errors, []);
  return diagram.nodes.map((n) => n.icon);
};
const scene = async (code: string) => {
  const { elements, files } = await compileDiagram(parseCode(code).diagram, code);
  return { elements: elements.map((el) => toSceneElement(el)) as unknown as SceneElement[], files };
};

test("DSL: acha o ícone do time pelo nome ou slug, depois do genérico e da marca", () => {
  assert.deepEqual(icons('a [icone: gateway-interno]\nb [icone: "Gateway Interno"]\nc [icone: banco]\nd [icone: docker]\ne [icone: time-docker]\nf [icone: team-banco]\n'), [
    "team:gateway-interno",
    "team:gateway-interno",
    "database",
    "si:docker",
    "team:docker",
    "team:banco",
  ]);
  assert.match(parseCode("a [icone: time-nao-existe]").errors[0].message, /Ícone desconhecido/);
});

test("DSL: o ícone excluído deixa de ser conhecido", () => {
  registerTeamIcons([]);
  assert.match(parseCode("a [icone: gateway-interno]").errors[0].message, /Ícone desconhecido "gateway-interno"/);
  assert.equal(iconFile("team:gateway-interno", "#000000"), null);
  assert.equal(iconNode({ icon: "team:gateway-interno", name: "x", cx: 0, cy: 0, id: () => "i" }), null);
});

test("desenho → código: o ícone do time volta com o mesmo nome, com prefixo quando colide", async () => {
  for (const [written, id] of [
    ["gateway-interno", "team:gateway-interno"],
    ["time-docker", "team:docker"],
    ["time-banco", "team:banco"],
    ["time-a-frame", "team:a-frame"],
  ]) {
    const { elements } = await scene(`a [icone: ${written}]\nb\na > b\n`);
    // Sem o código guardado, o texto sai dos elementos.
    const stripped = elements.map((el) => {
      const dsl = el.customData?.dsl as { doc?: unknown } | undefined;
      return dsl?.doc ? { ...el, customData: { ...el.customData, dsl: { ...dsl, doc: undefined } } } : el;
    });
    assert.deepEqual(icons(codeFromScene(stripped)!)[0], id, written);
  }
});

test("o arquivo do ícone do time é o PNG, com o mesmo id em qualquer cor", () => {
  const file = { id: "dsl-icon-team-gateway-interno-abc123", mimeType: "image/png", dataURL: "data:image/png;base64,UE5H", created: 1 };
  assert.deepEqual(iconFile("team:gateway-interno", "#267b4c"), file);
  assert.deepEqual(iconFile("team:gateway-interno", "#000000"), file);
  // No servidor a lista vem sem a figura: o id sai igual, e quem chama põe os pontos.
  registerTeamIcons([]);
  registerTeamIcons([{ slug: "gateway-interno", name: "Gateway Interno", hash: "abc123" }]);
  assert.deepEqual(iconFile("team:gateway-interno", "#000000"), { ...file, dataURL: "data:image/png;base64," });
});

test("id de ícone do time vindo de um arquivo: só passa o que tem a forma de um", () => {
  assert.equal(isIconId("team:gateway-interno"), true);
  for (const bad of ["team:", "team:../x", 'team:x"\n> y', "team:X Y"]) assert.equal(isIconId(bad), false, bad);
});

test("cor forte: o quadrado do ícone do time continua suave", async () => {
  const { elements } = await scene("a [icone: gateway-interno]\nb [icone: banco]\n");
  const { patches } = restyleScene(elements, { style: { color: "strong" } });
  const fill = (id: string) => patches.get(id)?.backgroundColor ?? elements.find((e) => e.id === id)!.backgroundColor;
  assert.equal(fill("dsl-n-a"), elements.find((e) => e.id === "dsl-n-a")!.backgroundColor);
  assert.notEqual(fill("dsl-n-b"), elements.find((e) => e.id === "dsl-n-b")!.backgroundColor);
});

test("ícone excluído e reenviado com o mesmo nome: mudar o estilo não troca a figura do desenho antigo", async () => {
  const { elements } = await scene("a [icone: gateway-interno]\nb [icone: time-banco]\n");
  const fileOf = (id: string) => elements.find((e) => e.id === id)!.fileId;
  const [oldA, oldB] = [fileOf("dsl-n-a-icon"), fileOf("dsl-n-b-icon")];
  assert.equal(oldA, "dsl-icon-team-gateway-interno-abc123");
  // O time apagou o ícone e enviou outra figura com o mesmo nome: mesmo slug, outro hash.
  registerTeamIcons(team.map((i) => (i.slug === "gateway-interno" ? { ...i, hash: "999999" } : i)));
  const { patches, files } = restyleScene(elements, { style: { color: "strong" } });
  // A cor não muda a figura do time: o desenho continua com a que ele tinha, a nova não entra nos arquivos.
  assert.equal(patches.get("dsl-n-a-icon")?.fileId ?? oldA, oldA);
  assert.equal(patches.get("dsl-n-b-icon")?.fileId ?? oldB, oldB);
  assert.deepEqual(files.filter((f) => f.id.startsWith("dsl-icon-team-")), []);
});

test("repintar nó sem a figura no arquivo e sem a figura baixada: não cria arquivo vazio nem põe fileId (#192)", async () => {
  const { elements } = await scene("a [icone: gateway-interno]\nb [icone: time-banco]\n");
  // O desenho abriu sem a figura no arquivo e o download dela falhou: a lista do time vem sem `png`.
  const semFigura = elements.map(({ fileId: _f, ...el }) => (el.customData?.dsl && (el.customData.dsl as { k?: string }).k === "icon" ? el : { ...el, fileId: undefined })) as unknown as SceneElement[];
  registerTeamIcons([]);
  registerTeamIcons(team.map(({ png: _p, ...i }) => i));
  const { patches, files } = restyleScene(semFigura, { style: { color: "strong" } });
  assert.deepEqual(files.filter((f) => f.id.startsWith("dsl-icon-team-")), []);
  for (const id of ["dsl-n-a-icon", "dsl-n-b-icon"]) assert.equal(patches.get(id)?.fileId, undefined, id);
  // Com a figura baixada, o mesmo desenho ganha o arquivo (o caminho que já existia).
  registerTeamIcons(team);
  const ok = restyleScene(semFigura, { style: { color: "strong" } });
  assert.equal(ok.files.filter((f) => f.id.startsWith("dsl-icon-team-")).length, 2);
});

test("busca: os do time aparecem sem digitar e pelo nome", () => {
  assert.equal(searchIcons("").team.length, 4);
  assert.deepEqual(searchIcons("gateway").team, [{ icon: "team:gateway-interno", name: "Gateway Interno" }]);
  assert.deepEqual(searchIcons("zzzz-nada").team, []);
});

test("nó-ícone da biblioteca com ícone do time", () => {
  let n = 0;
  const node = iconNode({ icon: "team:gateway-interno", name: "Gateway Interno", cx: 100, cy: 100, id: () => `id${++n}` })!;
  assert.equal(node.file.mimeType, "image/png");
});
