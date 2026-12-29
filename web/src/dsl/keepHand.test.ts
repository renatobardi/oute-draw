// "Aplicar" do painel de código (#578): o que a mão pôs fica, e sem nada à mão sai o mesmo de sempre.
import assert from "node:assert/strict";
import { test } from "node:test";

import { toSceneElement } from "../engine/draw.ts";
import { drawParsed, type DrawTarget } from "./drawParsed.ts";
import { OUTE_STYLE, applyTeamStyle, codeFromScene, parseCode, restyleScene, withStyle, type SceneElement, type StyleChange } from "./index.ts";
import { compileDiagram } from "./compile.ts";
import { readDoc } from "./decompile.ts";
import { drawKeepingHand, keepHand } from "./keepHand.ts";
import { STYLE_PRESETS } from "./presets.ts";

type El = SceneElement & Record<string, unknown>;

/** Motor de mentira: guarda o que entrou e o texto do que foi entregue, para comparar byte a byte. */
const fakeEngine = () => {
  let scene: El[] = [];
  const sent: string[] = [];
  const target = {
    elements: () => scene,
    applyDiagram(model: readonly unknown[]) {
      sent.push(JSON.stringify(model));
      scene = model.map((el) => ({ isDeleted: false, ...toSceneElement(el as Record<string, unknown>) })) as unknown as El[];
    },
  } satisfies DrawTarget;
  return {
    ...target,
    sent,
    get: (id: string) => scene.find((e) => e.id === id)!,
    patch: (patches: ReadonlyMap<string, object>) => void (scene = scene.map((e) => ({ ...e, ...patches.get(e.id) }))),
  };
};

const draw = async (how: typeof drawParsed, engine: DrawTarget, code: string) => assert.ok(await how(engine, parseCode(code).diagram, code));

const CODE = 'titulo "Loja"\ngrupo "API" papel: servico {\n  api "API"\n}\nbanco "Banco" [papel: dados]\napi > banco : SQL\n';
const SEQUENCE = 'sequencia\ncliente "Cliente"\napi "API"\ncliente > api : pede\napi --> cliente : responde\n';
const MORE = 'fila "Fila"\napi > fila\n';

/** O código desenhado com a paleta que o desenho escolheu, como se a mão não tivesse posto nada. */
const drawChosen: typeof drawParsed = (engine, diagram, kept, ...rest) => {
  const palette = readDoc(engine.elements())?.doc.style.palette;
  return drawParsed(engine, palette ? { ...diagram, style: { ...diagram.style, palette } } : diagram, kept, ...rest);
};

/** O que "Aplicar" entrega, com e sem a preservação, partindo do mesmo desenho. */
const bothSend = async (before: string, after: string, restyle: StyleChange[] = []) => {
  const [plain, kept] = [fakeEngine(), fakeEngine()];
  for (const [engine, how] of [[plain, drawChosen], [kept, drawKeepingHand]] as const) {
    await draw(drawParsed, engine, before);
    for (const change of restyle) engine.patch(restyleScene(engine.elements(), change).patches);
    await draw(how, engine, after);
  }
  return [plain.sent.at(-1), kept.sent.at(-1)];
};

test("sem nada posto à mão, sai byte a byte o mesmo de antes", async () => {
  const cases: [string, string][] = [
    [CODE, CODE],
    [CODE, CODE + MORE],
    [CODE, CODE.replace("papel: dados", "papel: externo")],
    [CODE, withStyle(CODE, { direction: "down" }, true)],
    [CODE, withStyle(CODE, { view: "isometric" }, true)],
    [SEQUENCE, SEQUENCE + 'api > cliente : mais\n'],
    ...(["color", "finish", "font", "connector", "text"] as const).flatMap((key) =>
      ({ color: ["strong", "outline"], finish: ["sketch"], font: ["mono", "handwritten"], connector: ["straight", "arc"], text: ["m", "l"] })[key].flatMap((v): [string, string][] => [
        [CODE, withStyle(CODE, { [key]: v })],
        [withStyle(CODE, { [key]: v }), CODE + MORE],
      ]),
    ),
  ];
  for (const [before, after] of cases) {
    const [plain, kept] = await bothSend(before, after);
    assert.equal(kept, plain, `${before} → ${after}`);
  }
});

test("trocar o estilo ou a paleta no painel não deixa estilo velho grudado no próximo Aplicar", async () => {
  const changes: StyleChange[] = STYLE_PRESETS.map((p) => ({ style: { ...p.style, palette: p.palette } }));
  changes.push({ style: { palette: "oute" } });
  for (const first of changes)
    for (const second of changes) {
      const restyle = [first, second];
      const source = codeAfter(restyle);
      const [plain, kept] = await bothSend(CODE, (await source) + MORE, restyle);
      assert.equal(kept, plain, JSON.stringify(restyle));
    }
});

/** O código que o painel mostra depois das trocas de estilo. */
const codeAfter = async (restyle: StyleChange[]) => {
  const engine = fakeEngine();
  await draw(drawParsed, engine, CODE);
  for (const change of restyle) engine.patch(restyleScene(engine.elements(), change).patches);
  return codeFromScene(engine.elements())!;
};

for (const palette of ["oute", "contraste"] as const)
  test(`#583: a paleta "${palette}" escolhida no painel fica depois do Aplicar, com o mesmo código ou um nó a mais`, async () => {
    applyTeamStyle(OTHER);
    try {
      const preset = STYLE_PRESETS.find((p) => p.palette === "contraste")!;
      const change: StyleChange = { style: palette === "oute" ? { palette } : { ...preset.style, palette } };
      for (const more of ["", MORE]) {
        const engine = fakeEngine();
        await draw(drawParsed, engine, CODE);
        engine.patch(restyleScene(engine.elements(), change).patches);
        const { strokeColor, backgroundColor } = engine.get("dsl-n-banco");
        const code = codeFromScene(engine.elements())!;
        engine.patch(new Map([["dsl-n-api", { strokeColor: "#ff0000" }]]));
        await draw(drawKeepingHand, engine, code + more);
        assert.equal(readDoc(engine.elements())?.doc.style.palette, palette);
        assert.equal(engine.get("dsl-n-banco").strokeColor, strokeColor);
        assert.equal(engine.get("dsl-n-banco").backgroundColor, backgroundColor);
        assert.equal(engine.get("dsl-n-api").strokeColor, "#ff0000", "a cor à mão fica");
      }
    } finally {
      applyTeamStyle(OUTE_STYLE);
    }
  });

test("#583: o código diz outra cor ou outro estilo: vale o código, e só o Alto contraste, que não usa a cor, sai", async () => {
  for (const [change, after, palette] of [
    [{ style: { palette: "oute" } }, { color: "strong" }, "oute"],
    [{ style: { palette: "contraste", color: "pastel" } }, { color: "strong" }, undefined],
    [{ style: { palette: "contraste", color: "pastel" } }, { finish: "sketch" }, "contraste"],
  ] as const) {
    const [engine, fresh] = [fakeEngine(), fakeEngine()];
    await draw(drawParsed, engine, CODE);
    engine.patch(restyleScene(engine.elements(), change).patches);
    const code = withStyle(codeFromScene(engine.elements())!, after);
    await draw(drawKeepingHand, engine, code);
    assert.equal(readDoc(engine.elements())?.doc.style.palette, palette, JSON.stringify(after));
    const { diagram } = parseCode(code);
    assert.ok(await drawParsed(fresh, { ...diagram, style: { ...diagram.style, ...(palette ? { palette } : {}) } }, code));
    assert.equal(engine.sent.at(-1), fresh.sent.at(-1));
  }
});

const HAND = { link: "https://exemplo.test/", locked: true, opacity: 40, strokeColor: "#ff0000", backgroundColor: "#00ff00", strokeWidth: 4 };
const pick = (el: El) => Object.fromEntries(Object.keys(HAND).map((k) => [k, el[k]]));

test("o que a mão pôs num nó e numa ligação fica; o campo que o código novo muda vale o do código", async () => {
  const engine = fakeEngine();
  await draw(drawParsed, engine, CODE);
  const arrow = engine.elements().find((e) => e.type === "arrow")!.id;
  engine.patch(new Map([["dsl-n-banco", HAND], [arrow, { link: HAND.link, strokeWidth: 4 }]]));

  await draw(drawKeepingHand, engine, CODE + MORE);
  assert.equal(engine.sent.length, 2, "uma troca só: um passo para o Desfazer");
  assert.deepEqual(pick(engine.get("dsl-n-banco")), HAND);
  const line = engine.elements().find((e) => e.type === "arrow" && e.link === HAND.link)!;
  assert.equal(line.strokeWidth, 4);

  // Outro papel, outra cor: link, cadeado, opacidade e espessura continuam.
  await draw(drawKeepingHand, engine, (CODE + MORE).replace("papel: dados", "papel: externo"));
  const fresh = fakeEngine();
  await draw(drawParsed, fresh, (CODE + MORE).replace("papel: dados", "papel: externo"));
  const { strokeColor, backgroundColor } = fresh.get("dsl-n-banco");
  assert.deepEqual(pick(engine.get("dsl-n-banco")), { ...HAND, strokeColor, backgroundColor });
});

const TEAM_CODE = 'grupo "API" papel: servico {\n  api "API"\n}\nbanco "Banco" [papel: dados]\ncopia "Cópia" [papel: dados]\nfrio "Frio" [papel: dados]\napi > banco : SQL\n';
/** O time com outra cor em cada papel. */
const OTHER = { ...OUTE_STYLE, palette: Object.fromEntries(Object.entries(OUTE_STYLE.palette).map(([role, c], i) => [role, { ...c, stroke: `#12340${i}`, soft: `#abcde${i}` }])) as typeof OUTE_STYLE.palette };

/** Desenha com um estilo de time e aplica com outro; devolve o que entrou sem e com a preservação, e o motor desta. */
const restyledTeam = async (was: typeof OUTE_STYLE, is: typeof OUTE_STYLE, after: string, paint?: object) => {
  const [plain, kept] = [fakeEngine(), fakeEngine()];
  for (const [engine, how] of [[plain, drawParsed], [kept, drawKeepingHand]] as const) {
    applyTeamStyle(was);
    await draw(drawParsed, engine, TEAM_CODE);
    if (paint) engine.patch(new Map([["dsl-n-banco", paint]]));
    applyTeamStyle(is);
    await draw(how, engine, after);
  }
  applyTeamStyle(OUTE_STYLE);
  return { plain: plain.sent.at(-1), kept: kept.sent.at(-1), engine: kept, fresh: plain };
};

test("o time troca a paleta ou o modo da cor: Aplicar repinta", async () => {
  for (const is of [OTHER, { ...OUTE_STYLE, color: "strong" as const }, { ...OUTE_STYLE, color: "outline" as const }])
    for (const after of [TEAM_CODE, TEAM_CODE + MORE]) {
      const { plain, kept } = await restyledTeam(OUTE_STYLE, is, after);
      assert.equal(kept, plain);
    }
});

test("o time troca a paleta com um nó pintado à mão: ele destoa e fica, o resto repinta", async () => {
  const paint = { strokeColor: "#ff0000", backgroundColor: "#00ff00" };
  const { engine, fresh } = await restyledTeam(OUTE_STYLE, OTHER, TEAM_CODE + MORE, paint);
  assert.equal(engine.get("dsl-n-banco").strokeColor, paint.strokeColor);
  assert.equal(engine.get("dsl-n-banco").backgroundColor, paint.backgroundColor);
  for (const id of ["dsl-n-copia", "dsl-n-frio", "dsl-n-api", "dsl-g-g1"])
    for (const f of ["strokeColor", "backgroundColor"]) assert.equal(engine.get(id)[f], fresh.get(id)[f], `${id} ${f}`);
});

// Convidado não carrega o estilo do time: o "Aplicar" dele já repintava com o padrão, e continua.
test("sem o estilo do time, Aplicar repinta como antes", async () => {
  const { plain, kept } = await restyledTeam(OTHER, OUTE_STYLE, TEAM_CODE);
  assert.equal(kept, plain);
});

test("um nó só com outra cor é da mão", async () => {
  const engine = fakeEngine();
  await draw(drawParsed, engine, 'api "API"\n');
  engine.patch(new Map([["dsl-n-api", { strokeColor: "#ff0000", backgroundColor: "#00ff00" }]]));
  await draw(drawKeepingHand, engine, 'api "API"\n' + MORE.replace("api > fila\n", ""));
  assert.equal(engine.get("dsl-n-api").backgroundColor, "#00ff00");
});

const BLUE = { strokeColor: "#1971c2", backgroundColor: "#a5d8ff" };

test("tudo pintado de uma cor só (Ctrl+A) é da mão, não troca de estilo", async () => {
  const engine = fakeEngine();
  await draw(drawParsed, engine, TEAM_CODE);
  engine.patch(new Map(engine.elements().map((e) => [e.id, BLUE])));
  await draw(drawKeepingHand, engine, TEAM_CODE + MORE);
  for (const id of ["dsl-g-g1", "dsl-n-api", "dsl-n-banco", "dsl-n-copia", "dsl-n-frio"])
    for (const f of ["strokeColor", "backgroundColor"] as const) assert.equal(engine.get(id)[f], BLUE[f], `${id} ${f}`);
});

// Teto de tempo: nos limites da linguagem, "Aplicar" com o código mudado faz dois layouts. O prazo que o servidor dá a um é 20 s.
test("nos tetos da linguagem, Aplicar cabe no tempo", async () => {
  const nodes = Array.from({ length: 300 }, (_, i) => `n${i} "N${i}"\n`).join("");
  const edges = Array.from({ length: 599 }, (_, i) => `n${i % 300} > n${(i * 7 + 13 + Math.floor(i / 300)) % 300}\n`).join("");
  const loops = Array.from({ length: 599 }, (_, i) => `n${i % 300} > n${i % 300}\n`).join("");
  for (const code of [nodes + edges, nodes + loops]) {
    const engine = fakeEngine();
    await draw(drawParsed, engine, code);
    const start = performance.now();
    await draw(drawKeepingHand, engine, code + "n0 > n1\n");
    assert.ok(performance.now() - start < 20_000);
  }
});

// Um convidado com link de edição pode montar este desenho; contar os iguais de novo a cada peça levava 58 s e travava a aba.
test("teto de tempo: 300 nós e 600 ligações, a maioria de uma cor e o resto cada um de outra", async () => {
  const nodes = Array.from({ length: 300 }, (_, i) => `n${i} "N${i}" [papel: ${i % 2 ? "dados" : "servico"}]`);
  const links = Array.from({ length: 600 }, (_, i) => `n${i % 300} > n${(i * 7 + 1 + Math.floor(i / 300)) % 300}`);
  const code = [...nodes, ...links].join("\n");
  const { diagram } = parseCode(code);
  const drawn = (await compileDiagram(diagram, code)).elements;
  const scene = drawn.map((model, i) => {
    const el = toSceneElement(model) as SceneElement & Record<string, unknown>;
    const rare = `#${(0x100000 + i * 7919).toString(16)}`;
    const common = i % 5 < 3;
    return { ...el, strokeColor: common ? `${String(el.strokeColor).slice(0, 5)}77` : rare, backgroundColor: common ? `${String(el.strokeColor).slice(0, 5)}99` : rare, strokeWidth: common ? 7 : 10 + i };
  });
  const start = performance.now();
  keepHand(scene, diagram, drawn, diagram, drawn);
  const took = performance.now() - start;
  assert.ok(took < 5000, `${Math.round(took)} ms`);
});
