// Vários estilos por workspace (#462): o desenho escolhe um da lista. Escolher repinta com a paleta e os
// padrões daquele estilo, sem mover nada, e o painel e o editor guardam a escolha no desenho.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";

import { toSceneElement } from "../engine/draw.ts";
import { ROLE_COLORS } from "./colors.ts";
import { compileDiagram } from "./compile.ts";
import type { SceneElement } from "./decompile.ts";
import { OUTE_STYLE, applyTeamStyle, aspectsOf, parseCode, restyleScene, setTeamStyleSource, styleFromScene, type TeamStyle } from "./index.ts";

type El = SceneElement & Record<string, any>;

const CODE = 'servico "API" [papel: servico]\ndb "Banco" [papel: dados]\nservico > db';
const CLIENT_A: TeamStyle = {
  ...OUTE_STYLE,
  name: "Cliente A",
  palette: { ...OUTE_STYLE.palette, servico: { name: "Azul A", stroke: "#0a5cad", soft: "#e0efff" } },
  color: "strong",
  connector: "straight",
  text: "m",
};
const CLIENT_B: TeamStyle = {
  ...OUTE_STYLE,
  name: "Cliente B",
  palette: { ...OUTE_STYLE.palette, servico: { name: "Verde B", stroke: "#1b7a3d", soft: "#dcf5e4" } },
  color: "outline",
  connector: "arc",
  text: "l",
};

const scene = async (): Promise<El[]> => {
  const { elements } = await compileDiagram(parseCode(CODE).diagram, CODE);
  return elements.map(toSceneElement) as unknown as El[];
};
const apply = (elements: El[], change: Parameters<typeof restyleScene>[1]) => {
  const { patches } = restyleScene(elements, change);
  return elements.map((e) => ({ ...e, ...patches.get(e.id) })) as El[];
};
const anchors = (elements: El[]) =>
  elements.filter((e) => ["node", "group", "gpill", "gname", "icon"].includes((e.customData?.dsl as any)?.k)).map((e) => [e.id, e.x, e.y, e.width, e.height]);
const tile = (elements: El[]) => elements.find((e) => e.id === "dsl-n-servico")!;

afterEach(() => {
  setTeamStyleSource(undefined);
  applyTeamStyle(OUTE_STYLE);
});

test("escolher outro estilo da lista repinta com a paleta e os padrões dele, e nada sai do lugar", async () => {
  applyTeamStyle(CLIENT_A);
  const a = await scene();
  const before = anchors(a);
  assert.equal(ROLE_COLORS.servico.stroke, "#0a5cad");

  // O que o editor faz ao escolher: o estilo passa a valer e o pedido leva as cinco chaves, sem paleta própria.
  applyTeamStyle(CLIENT_B);
  const b = apply(a, { style: { ...aspectsOf(CLIENT_B), palette: undefined } });
  assert.deepEqual(styleFromScene(b), aspectsOf(CLIENT_B));
  assert.equal(tile(b).strokeColor, "#1b7a3d");
  assert.notEqual(tile(b).strokeColor, tile(a).strokeColor);
  assert.deepEqual(anchors(b), before, "a troca moveu algo");

  // E de volta ao primeiro.
  applyTeamStyle(CLIENT_A);
  const again = apply(b, { style: { ...aspectsOf(CLIENT_A), palette: undefined } });
  assert.deepEqual(styleFromScene(again), aspectsOf(CLIENT_A));
  assert.equal(tile(again).strokeColor, tile(a).strokeColor);
});

test("o desenho novo nasce no estilo que o editor fixou como fonte, não no padrão do workspace", async () => {
  // O editor troca a fonte para o estilo do desenho; o compilador a lê uma vez e pinta com ela.
  setTeamStyleSource(async () => CLIENT_B);
  const out = await scene();
  assert.deepEqual(styleFromScene(out), aspectsOf(CLIENT_B));
  assert.equal(ROLE_COLORS.servico.stroke, "#1b7a3d");
});

// O editor e o painel não rodam no Node: o teste confere a ligação entre os dois e o servidor.
test("o painel lista os estilos do time; o editor guarda a escolha no desenho e a lê ao abrir", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const panel = read("../editor/DiagramStylePanel.tsx");
  assert.match(panel, /teamStyles\.find\(\(e\) => e\.default\)/, "sem escolha, vale o padrão");
  assert.match(panel, /entry \? onPick\(entry\)/, "escolher um estilo da lista chama onPick");
  const editor = read("../editor/Editor.tsx");
  assert.match(editor, /patchScene\(sceneId, \{ styleId: entry\.id \}\)/, "a escolha vai ao servidor");
  assert.match(editor, /loaded\.scene\.styleId/, "ao abrir, vale o estilo guardado no desenho");
  assert.match(editor, /<DiagramStylePanel [^>]*waiting=\{styleWaiting > 0\} teamStyles=\{teamStyles\} styleId=\{styleId\} onPick=\{pickStyle\}/);
  // Um só pedido ao repintor: as cinco chaves do estilo, com a paleta dele (a que está em vigor).
  assert.match(editor, /changeStyle\(\{ style: \{ \.\.\.aspectsOf\(entry\.style\), palette: undefined \} \}\)/);
});

test("a tela de configurações mostra a lista, o padrão e confirma antes de excluir um estilo em uso", () => {
  const settings = readFileSync(new URL("../pages/workspace/TeamStyle.tsx", import.meta.url), "utf8");
  assert.match(settings, /aria-label="Estilos do time"/);
  assert.match(settings, /<Badge variant="secondary">Padrão<\/Badge>/);
  assert.match(settings, /current && !current\.default && \(\s*<Button[^>]*onClick=\{\(\) => setRemoving\(true\)\}/, "o padrão não tem botão de excluir");
  assert.match(settings, /voltar a seguir o estilo padrão/, "a confirmação diz o que acontece com os desenhos");
  assert.match(settings, /\{admin && \(/, "só o admin vê os botões que escrevem");
});
