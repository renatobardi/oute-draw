// Estilo do time (#24): o desenho novo e o gerado pela IA nascem no estilo do time, o que o código
// escreve vale mais, e a troca por desenho repinta com a paleta de um ou do outro.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { toSceneElement } from "../engine/draw.ts";
import { ROLE_COLORS } from "./colors.ts";
import { compileDiagram } from "./compile.ts";
import type { SceneElement } from "./decompile.ts";
import { OUTE_STYLE, applyTeamStyle, parseCode, restyleScene, setTeamStyleSource, styleFromScene, type TeamStyle } from "./index.ts";
import { ensureTeamStyle, inkFor } from "./team.ts";

type El = SceneElement & Record<string, any>;

const CODE = 'servico "API" [papel: servico]\ndb "Banco" [papel: dados]\nservico > db';
const TEAM: TeamStyle = {
  ...OUTE_STYLE,
  name: "Estilo da casa",
  palette: { ...OUTE_STYLE.palette, servico: { name: "Azul da casa", stroke: "#0a5cad", soft: "#e0efff" } },
  color: "strong",
  connector: "straight",
  text: "m",
};

const scene = async (source: string): Promise<El[]> => {
  const { elements } = await compileDiagram(parseCode(source).diagram, source);
  return elements.map(toSceneElement) as unknown as El[];
};
const apply = (elements: El[], change: Parameters<typeof restyleScene>[1]) => {
  const { patches } = restyleScene(elements, change);
  return elements.map((e) => ({ ...e, ...patches.get(e.id) })) as El[];
};
/** O que não pode sair do lugar: quadrados e caixas de grupo, com as etiquetas e os ícones. */
const anchors = (elements: El[]) =>
  elements.filter((e) => ["node", "group", "gpill", "gname", "icon"].includes((e.customData?.dsl as any)?.k)).map((e) => [e.id, e.x, e.y, e.width, e.height]);
const tile = (elements: El[]) => elements.find((e) => e.id === "dsl-n-servico")!;

afterEach(() => {
  setTeamStyleSource(undefined);
  applyTeamStyle(OUTE_STYLE);
});

test("sem estilo do time salvo, o desenho novo sai no Padrão do Draw", async () => {
  const out = await scene(CODE);
  assert.equal(styleFromScene(out)!.color, "pastel");
  assert.equal(tile(out).backgroundColor, OUTE_STYLE.palette.servico.soft);
});

test("desenho novo e geração por IA usam o estilo do time por padrão", async () => {
  applyTeamStyle(TEAM);
  const out = await scene(CODE);
  assert.deepEqual(styleFromScene(out), { color: "strong", finish: "clean", font: "inter", connector: "straight", text: "m" });
  // A paleta do time pinta o quadrado do papel Serviço (traço cheio no modo forte).
  assert.equal(tile(out).backgroundColor, ROLE_COLORS.servico.ink);
  assert.equal(ROLE_COLORS.servico.stroke, "#0a5cad");
});

test("o código de uma resposta da IA, com o estilo do time vindo do servidor, nasce no estilo do time", async () => {
  // A forma que o servidor devolve em /api/ai/diagram (linha "// tipo:" e papéis): é o que o diálogo entrega ao editor.
  const answer = '// tipo: fluxo\nservico "API" [papel: servico]\ndb "Banco" [papel: dados]\nservico > db';
  setTeamStyleSource(async () => TEAM);
  const out = await scene(answer);
  assert.deepEqual(styleFromScene(out), { color: "strong", finish: "clean", font: "inter", connector: "straight", text: "m" });
  assert.equal(tile(out).backgroundColor, ROLE_COLORS.servico.ink);
  // Se a resposta já traz a linha "estilo", ela vale mais que o time, e o resto continua do time.
  const own = await scene(`// tipo: fluxo\nestilo cor: contorno\n${answer.split("\n").slice(1).join("\n")}`);
  assert.equal(styleFromScene(own)!.color, "outline");
  assert.equal(styleFromScene(own)!.connector, "straight");
});

test("o que o código escreve vale mais que o padrão do time", async () => {
  applyTeamStyle(TEAM);
  const out = await scene(`estilo cor: contorno, texto: p\n${CODE}`);
  const style = styleFromScene(out)!;
  assert.equal(style.color, "outline");
  assert.equal(style.text, "s");
  // O que o código não escreveu vem do time.
  assert.equal(style.connector, "straight");
});

test("o estilo chega do servidor antes de desenhar; falhar não trava o desenho", async () => {
  let calls = 0;
  setTeamStyleSource(async () => {
    calls++;
    if (calls === 1) throw new Error("fora do ar");
    return TEAM;
  });
  assert.equal(styleFromScene(await scene(CODE))!.color, "pastel");
  // A próxima chamada tenta de novo e passa a valer.
  assert.equal(styleFromScene(await scene(CODE))!.color, "strong");
  await ensureTeamStyle();
  assert.equal(calls, 2, "o estilo que chegou é lido uma vez só");
});

test("a troca por desenho: Padrão do Draw e estilo do time repintam, sem mover nem mexer nos outros desenhos", async () => {
  applyTeamStyle(TEAM);
  const team = await scene(CODE);
  const before = anchors(team);

  const oute = apply(team, { style: { color: "pastel", finish: "clean", font: "inter", connector: "elbow", text: "s", palette: "oute" } });
  assert.equal(tile(oute).backgroundColor, OUTE_STYLE.palette.servico.soft);
  assert.equal(tile(oute).strokeColor, `${OUTE_STYLE.palette.servico.stroke}40`);
  assert.equal(styleFromScene(oute)!.connector, "elbow");
  assert.deepEqual(anchors(oute), before, "a troca moveu algo");
  // Repintar um desenho no Padrão do Draw não muda a paleta que os outros usam.
  assert.equal(ROLE_COLORS.servico.stroke, "#0a5cad");

  // Um papel trocado nesse desenho continua na paleta dele; voltar ao time repinta de volta.
  const recolored = apply(oute, { role: { ids: ["dsl-n-db"], role: "servico" } });
  assert.equal(recolored.find((e) => e.id === "dsl-n-db")!.backgroundColor, OUTE_STYLE.palette.servico.soft);
  const back = apply(oute, { style: { color: "strong", finish: "clean", font: "inter", connector: "straight", text: "m", palette: undefined } });
  assert.equal(tile(back).backgroundColor, ROLE_COLORS.servico.ink);
  assert.equal(styleFromScene(back)!.color, "strong");
});

test("a cor do texto de uma paleta nova tem contraste AA sobre o papel e sobre o suave", () => {
  for (const [stroke, soft] of [["#f4c9d4", "#ffffff"], ["#ffee00", "#fffbe0"], ["#0a5cad", "#e0efff"]]) {
    const ink = inkFor(stroke, soft, "#fbfaf8");
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    for (const bg of [soft, "#fbfaf8"]) {
      const [hi, lo] = [lum(ink), lum(bg)].sort((a, b) => b - a);
      assert.ok((hi + 0.05) / (lo + 0.05) >= 4.5, `${ink} sobre ${bg}`);
    }
  }
});

test("cor que não é #rrggbb não entra na paleta", () => {
  const before = { ...ROLE_COLORS.dados };
  applyTeamStyle({ ...TEAM, palette: { ...TEAM.palette, dados: { name: "x", stroke: "red;}", soft: "#ffffff" } } });
  assert.deepEqual(ROLE_COLORS.dados, before);
});
