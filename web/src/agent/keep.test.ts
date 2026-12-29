// O que a API e o MCP mantêm do que foi posto à mão (#582).
import assert from "node:assert/strict";
import { test } from "node:test";

import { compileDiagram } from "../dsl/compile.ts";
import { OUTE_STYLE, applyTeamStyle, parseCode, restyleScene, withStyle, type SceneElement, type StyleChange } from "../dsl/index.ts";
import { FIELDS, TEXT_FIELDS, byPart, partOf } from "../dsl/keepHand.ts";
import { lookOf } from "../dsl/look.ts";
import type { TeamStyle } from "../dsl/team.ts";
import { toSceneElement } from "../engine/draw.ts";
import { applyCode } from "./apply.ts";
import type { KeepOptions } from "./keep.ts";

type El = SceneElement & Record<string, unknown>;

const CODE = 'titulo "Loja"\ngrupo "API" papel: servico {\n  api "API" [legenda: "v1"]\n}\nbanco "Banco" [papel: dados]\ncopia "Cópia" [papel: dados, forma: decisao]\napi > banco : SQL\nnota banco: "cuidado"\n';
const MORE = 'fila "Fila" [icone: fila]\napi --> fila\n';
const TEAM: TeamStyle = { ...OUTE_STYLE, name: "Time", palette: Object.fromEntries(Object.entries(OUTE_STYLE.palette).map(([role, c], i) => [role, { ...c, stroke: `#12340${i}`, soft: `#abcde${i}` }])) as TeamStyle["palette"] };
const STRONG: TeamStyle = { ...TEAM, color: "strong", finish: "sketch", font: "mono", text: "l" };

/** Desenhado no editor, com o estilo do time. */
const drawn = async (code: string, team: TeamStyle = OUTE_STYLE): Promise<El[]> => {
  applyTeamStyle(team);
  try {
    return (await compileDiagram(parseCode(code).diagram, code)).elements.map((el) => ({ isDeleted: false, version: 1, ...toSceneElement(el) })) as unknown as El[];
  } finally {
    applyTeamStyle(OUTE_STYLE);
  }
};
const paint = (scene: El[], patches: Record<string, object>): El[] => scene.map((el) => ({ ...el, ...patches[el.id] }));

/** O que entra, sem o que é sorteado a cada vez. */
const apply = async (code: string, scene: El[], keep: KeepOptions = {}) => {
  const out = await applyCode(code, scene, keep);
  assert.ok(out.ok);
  const live = out.elements.filter((el) => !el.isDeleted) as El[];
  return { ...out, live, get: (id: string) => live.find((el) => el.id === id)!, text: JSON.stringify(out.elements.map((el) => ({ ...el, seed: 0, versionNonce: 0, updated: 0 }))) };
};
/** O desenho como saía antes: a conta não chega a ser feita. */
const asBefore = (code: string, scene: El[]) => apply(code, scene, { within: 0 });

const HAND = { link: "https://exemplo.test/", locked: true, opacity: 40, strokeColor: "#ff0000", backgroundColor: "#00ff00", strokeWidth: 4 };
const pick = (el: El) => Object.fromEntries(Object.keys(HAND).map((k) => [k, el[k]]));

const VARIED = [
  CODE + MORE,
  withStyle(CODE + MORE, { view: "isometric" }, true),
  'sequencia\ncliente "Cliente"\napi "API"\ncliente > api : pede\napi --> cliente : responde\n',
  'raia\ngrupo "Venda" papel: dados {\n  a "A"\n}\ngrupo "Caixa" {\n  b "B" [papel: ia]\n}\na > b : vai\n',
  'tabela\ncliente "Cliente" [papel: dados] {\n  id: uuid chave\n  nome\n}\npedido "Pedido" {\n  cliente_id: uuid ref\n}\npedido > cliente : de\n',
  'grade\n\ncolunas: "Um", "Dois"\nlinhas: "Já"\n\na "A" [coluna: "Um", linha: "Já", papel: dados, icone: cubo]\nb "B" [coluna: "Dois", linha: "Já", legenda: "x"]\n',
  'tabela\n\ncolunas: "Atividade", "Ana"\nlinha: "Desenhar", "R"\nlinha: "Construir", ""\n',
];

test("a cara das peças sem o layout é a mesma do desenho de verdade", async () => {
  let seen = 0;
  for (const base of VARIED)
    for (const style of [{}, { color: "strong" }, { color: "outline", connector: "arc" }, { palette: "contraste" }, { finish: "sketch", font: "handwritten", text: "m", connector: "straight" }] as const)
      for (const team of [OUTE_STYLE, STRONG]) {
        const { diagram, errors } = parseCode(base);
        assert.deepEqual(errors, [], base);
        const d = { ...diagram, style: { ...diagram.style, ...style } };
        const look = (els: Iterable<El>) =>
          [...els].sort((a, b) => (a.id < b.id ? -1 : 1)).flatMap((el) => {
            const part = partOf(el);
            return part === null ? [] : [[part, el.id, el.type, ...[...FIELDS, ...TEXT_FIELDS].map((f) => el[f]), el.type === "text" ? el.width : 0]];
          });
        applyTeamStyle(team);
        const real = look(byPart((await compileDiagram(d, base)).elements.map((m) => toSceneElement(m) as El)).values());
        applyTeamStyle(OUTE_STYLE);
        assert.deepEqual(look(lookOf(d, team).values()), real);
        seen += real.length;
      }
  assert.ok(seen > 500);
});

test("o que a mão pôs num nó, num grupo e numa ligação fica; o campo que o código novo muda vale o do código", async () => {
  for (const team of [undefined, TEAM, STRONG]) {
    const scene = paint(await drawn(CODE, team), { "dsl-n-banco": HAND, "dsl-g-g1": { locked: true }, "dsl-e-0": { link: HAND.link, strokeWidth: 4 } });
    const more = await apply(CODE + MORE, scene, { team });
    assert.deepEqual(pick(more.get("dsl-n-banco")), HAND);
    assert.equal(more.get("dsl-g-g1").locked, true);
    assert.deepEqual([more.get("dsl-e-0").link, more.get("dsl-e-0").strokeWidth], [HAND.link, 4]);
    assert.deepEqual(more.warnings, []);
    // Outro papel, outra cor, e a de hoje; o resto continua.
    const other = CODE.replace('"Banco" [papel: dados]', '"Banco" [papel: ia]');
    const { strokeColor, backgroundColor } = (await asBefore(other, scene)).get("dsl-n-banco");
    assert.deepEqual(pick((await apply(other, scene, { team })).get("dsl-n-banco")), { ...HAND, strokeColor, backgroundColor });
  }
});

test("sem nada à mão, sai byte a byte o mesmo de antes, com e sem estilo do time", async () => {
  const strong: StyleChange = { style: { color: "strong" } };
  const contrast: StyleChange = { style: { palette: "contraste" } };
  for (const code of VARIED)
    for (const by of [OUTE_STYLE, TEAM, STRONG])
      for (const change of [undefined, strong, contrast]) {
        let scene = await drawn(code, by);
        if (change) {
          applyTeamStyle(by);
          const { patches } = restyleScene(scene, change);
          applyTeamStyle(OUTE_STYLE);
          scene = scene.map((el) => ({ ...el, ...patches.get(el.id) }));
        }
        // Desenhado por quem tem o estilo do time ou por um agente, que não tem: `team` é o do desenho nos dois.
        for (const team of by === OUTE_STYLE ? [undefined, TEAM, STRONG] : [by])
          for (const next of [code, withStyle(code, { color: "outline" }), withStyle(code, { direction: "down" }, true)]) {
            if (parseCode(next).errors.length) continue;
            const [now, before] = [await apply(next, scene, { team }), await asBefore(next, scene)];
            assert.equal(now.text, before.text, `${by.name} ${JSON.stringify(change)} ${next}`);
            assert.deepEqual(now.warnings, before.warnings.slice(0, -1));
          }
      }
});

test("o papel trocado no painel, com a cor do time, num desenho feito por um agente não é cor da mão", async () => {
  const c = TEAM.palette.ia;
  const scene = (await drawn(CODE)).map((el) => (el.id === "dsl-n-banco" ? { ...el, customData: { ...el.customData, role: "ia" }, strokeColor: `${c.stroke}40`, backgroundColor: c.soft } : el));
  const next = CODE.replace('"Banco" [papel: dados]', '"Banco" [papel: ia]') + MORE;
  assert.equal((await apply(next, scene, { team: TEAM })).text, (await asBefore(next, scene)).text);
});

test("valor hostil: link fora dos esquemas aceitos não é gravado, e campo sem sentido não derruba a mudança", async () => {
  for (const link of ["javascript:alert(1)", " javascript:alert(1)", "data:text/html,x", "/sair", "https:exemplo.test", "https://exemplo.test/ x", `https://exemplo.test/${"a".repeat(3000)}`, 7, { a: 1 }]) {
    const out = await apply(CODE + MORE, paint(await drawn(CODE), { "dsl-n-banco": { link, locked: true } }));
    assert.equal(out.get("dsl-n-banco").link, null, String(link));
    assert.equal(out.get("dsl-n-banco").locked, true);
  }
  const odd = await apply(CODE + MORE, paint(await drawn(CODE), { "dsl-n-banco": { groupIds: "abc" }, "dsl-n-banco-label": { fontSize: "x", width: null }, "dsl-n-copia": { strokeColor: { a: 1 } } }));
  assert.ok(odd.get("dsl-n-fila"));
  assert.ok(Array.isArray(odd.get("dsl-n-banco").groupIds));
});

test("sem prazo para a conta, o desenho entra como antes, com um aviso; sem diagrama no desenho, sem aviso", async () => {
  const scene = paint(await drawn(CODE), { "dsl-n-banco": HAND });
  const out = await asBefore(CODE + MORE, scene);
  assert.equal(out.get("dsl-n-banco").link, null);
  assert.match(out.warnings.at(-1)!.message, /sem manter o que tinha sido posto à mão/);
  for (const empty of [[], [{ id: "x", type: "rectangle", x: 0, y: 0, width: 9, height: 9, version: 1 } as El]]) assert.deepEqual((await asBefore(CODE, empty)).warnings, []);
});
