import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { iconFile } from "../dsl/icons.ts";
import { registerTeamIcons, teamIcon } from "../dsl/packs.ts";
import { compileDiagram, parseCode, restyleScene } from "../dsl/index.ts";
import { toSceneElement } from "../engine/draw.ts";
import type { SceneElement } from "../dsl/decompile.ts";
import { makeTeamPngs, teamIconsOf, withoutEmptyTeamFiles, restyleForEditor } from "./teamPngs.ts";

// A lista do servidor: só os nomes, 200 ícones, nenhuma figura (#127).
const list = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `id-${i}`, slug: `icone-${i}`, name: `Ícone ${i}`, hash: `h${i}` }));

const requests: string[] = [];
const ensure = makeTeamPngs(async (id) => {
  requests.push(id);
  return `PNG-${id}`;
});

beforeEach(() => {
  requests.length = 0;
  registerTeamIcons([]);
  registerTeamIcons(list(200));
});


test("abrir o editor com 200 ícones do time não baixa nenhuma figura", async () => {
  assert.equal(requests.length, 0);
  // Um desenho sem ícone do time, e outro só com ícones genéricos e de marca.
  await ensure([]);
  await ensure(["database", "si:docker", "cloud:aws-lambda", undefined]);
  assert.deepEqual(requests, []);
});

test("baixa só as figuras que algo usa, uma vez cada, e guarda", async () => {
  await ensure(["team:icone-3", "team:icone-7", "team:icone-3", "database"]);
  assert.deepEqual([...requests].sort(), ["id-3", "id-7"]);
  assert.equal(teamIcon("icone-3")?.png, "PNG-id-3");
  assert.equal(teamIcon("icone-4")?.png, undefined);
  // De novo: nada a pedir.
  await ensure(["team:icone-3", "team:icone-7"]);
  assert.equal(requests.length, 2);
  // O arquivo do desenho sai com a figura baixada.
  assert.equal(iconFile("team:icone-3", "#000000")?.dataURL, "data:image/png;base64,PNG-id-3");
});

test("dois pedidos ao mesmo tempo para o mesmo ícone viram um", async () => {
  await Promise.all([ensure(["team:icone-1"]), ensure(["team:icone-1"])]);
  assert.deepEqual(requests, ["id-1"]);
});

test("reler a lista não baixa de novo; um ícone reenviado com outro hash baixa a figura nova", async () => {
  await ensure(["team:icone-1"]);
  registerTeamIcons(list(200));
  assert.equal(teamIcon("icone-1")?.png, "PNG-id-1");
  registerTeamIcons([{ id: "novo", slug: "icone-1", name: "Ícone 1", hash: "outro" }]);
  assert.equal(teamIcon("icone-1")?.png, undefined);
  await ensure(["team:icone-1"]);
  assert.deepEqual(requests, ["id-1", "novo"]);
  assert.equal(teamIcon("icone-1")?.png, "PNG-novo");
});

test("a figura que chega depois de o ícone ser trocado na lista não vale para o novo", async () => {
  let arrive!: (png: string) => void;
  const slow = makeTeamPngs(() => new Promise<string>((resolve) => (arrive = resolve)));
  const waiting = slow(["team:icone-2"]);
  registerTeamIcons([{ id: "novo", slug: "icone-2", name: "Ícone 2", hash: "outro" }]);
  arrive("PNG-VELHO");
  await waiting;
  assert.equal(teamIcon("icone-2")?.png, undefined);
});

test("figura que falha ao baixar: o erro sobe e o ícone continua sem figura, para tentar de novo", async () => {
  let calls = 0;
  const flaky = makeTeamPngs(async (id) => {
    if (++calls === 1) throw new Error("rede");
    return `PNG-${id}`;
  });
  await assert.rejects(flaky(["team:icone-5"]), /rede/);
  assert.equal(teamIcon("icone-5")?.png, undefined);
  await flaky(["team:icone-5"]);
  assert.equal(teamIcon("icone-5")?.png, "PNG-id-5");
});

test("dois ícones citados, um falha: o erro sobe, o outro fica com a figura e o que falhou tenta de novo", async () => {
  let calls = 0;
  let failed = false;
  const partial = makeTeamPngs(async (id) => {
    calls++;
    if (id === "id-6" && !failed) {
      failed = true;
      throw new Error("rede");
    }
    return `PNG-${id}`;
  });
  await assert.rejects(partial(["team:icone-6", "team:icone-8"]), /rede/);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(teamIcon("icone-8")?.png, "PNG-id-8");
  assert.equal(teamIcon("icone-6")?.png, undefined);
  await partial(["team:icone-6", "team:icone-8"]);
  assert.equal(teamIcon("icone-6")?.png, "PNG-id-6");
  // O ícone que já tinha a figura não foi pedido de novo: 2 pedidos na primeira vez, 1 na segunda.
  assert.equal(calls, 3);
});

test("repintar: só o nó de ícone do time que ainda não tem a figura no arquivo pede a dele", () => {
  const els = [
    { customData: { icon: "team:icone-1" } },
    { customData: { icon: "team:icone-2" }, fileId: "dsl-icon-team-icone-2-h2" },
    { customData: { icon: "team:icone-3" }, isDeleted: true },
    { customData: { icon: "database" } },
    {},
  ];
  assert.deepEqual(teamIconsOf(els), ["team:icone-1"]);
});

test("repintar sem a figura baixada: sem arquivo vazio nem fileId; com a figura, o arquivo entra (#192)", async () => {
  const two = [{ id: "id-1", slug: "time-banco", name: "banco", hash: "h1" }, { id: "id-2", slug: "time-fila", name: "fila", hash: "h2" }];
  registerTeamIcons(two);
  const code = "a [icone: time-banco]\nb [icone: time-fila]\n";
  const { elements } = await compileDiagram(parseCode(code).diagram, code);
  // O desenho abriu sem a figura no arquivo: sem `fileId` nos nós de ícone.
  const scene = elements.map((el) => ({ ...toSceneElement(el), fileId: undefined })) as unknown as SceneElement[];
  const noIcons = restyleScene(scene, { style: { color: "strong" } });
  // `restyle` continua devolvendo o arquivo vazio: é o que o servidor dos agentes preenche.
  assert.equal(noIcons.files.filter((f) => f.id.startsWith("dsl-icon-team-")).length, 2);
  const out = restyleForEditor(scene, { style: { color: "strong" } });
  assert.deepEqual(out.files, withoutEmptyTeamFiles(noIcons).files);
  assert.deepEqual(out.files.filter((f) => f.id.startsWith("dsl-icon-team-")), []);
  for (const [id, patch] of out.patches) assert.equal(patch.fileId, undefined, id);
  assert.ok(out.patches.size > 0, "a cor nova ainda repinta o resto");
  // Com a figura baixada o resultado passa intacto.
  registerTeamIcons(two.map((i) => ({ ...i, png: "UE5H" })));
  const ok = restyleForEditor(scene, { style: { color: "strong" } });
  assert.equal(ok.files.filter((f) => f.id.startsWith("dsl-icon-team-")).length, 2);
});
