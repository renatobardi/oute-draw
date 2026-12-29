// Colar parte de um diagrama em outro (#595): o que é de outro modo fica fora do código, e "Aplicar" não o apaga nem o mistura.
import assert from "node:assert/strict";
import { test } from "node:test";

import { readFileSync } from "node:fs";

import { applyCode, codeOf } from "../agent/apply.ts";
import { toSceneElement } from "../engine/draw.ts";
import { MODELS } from "../models/index.ts";
import { compileDiagram } from "./compile.ts";
import type { SceneElement } from "./decompile.ts";
import { codeFromScene, decompile, parseCode, styleFromScene } from "./index.ts";
import { drawKeepingHand } from "./keepHand.ts";
import { loadBrands, loadClouds } from "./packs.ts";

type El = SceneElement & Record<string, any>;
const read = (source: string) => {
  const r = parseCode(source);
  assert.deepEqual(r.errors, [], source);
  return r.diagram;
};
const scene = async (source: string) => (await compileDiagram(read(source), source)).elements.map(toSceneElement) as unknown as El[];
const kindOf = (el: El) => el.customData?.dsl?.k as string | undefined;
const retag = (els: El[], updated: number) =>
  els.map((e) => {
    const bind = (b: any) => (b ? { ...b, elementId: `c-${b.elementId}` } : b);
    const meta = e.customData?.dsl;
    const customData = meta?.edge ? { ...e.customData, dsl: { ...meta, edge: `c-${meta.edge}` } } : e.customData;
    return { ...e, customData, id: `c-${e.id}`, groupIds: (e.groupIds ?? []).map((g: string) => `c-${g}`), containerId: e.containerId ? `c-${e.containerId}` : e.containerId, startBinding: bind(e.startBinding), endBinding: bind(e.endBinding), updated } as El;
  });

/** Um de cada modo, sem título, nota nem destaque: é onde nada diz de que diagrama o desenho é. */
const MODES: Record<string, string> = {
  fluxo: 'a "A"\nb "B"\nc "C"\na > b : vai\nb > c\n',
  sequencia: 'sequencia\nu "Usuário"\ns "Servidor"\nu > s : pede\ns > u : responde\n',
  raia: 'raia\ngrupo "Faixa" {\n  p "Passo"\n  q "Outro"\n}\np > q\n',
  entidades: "tabela\nusuario { id: uuid chave }\nperfil { usuario: uuid ref }\nperfil > usuario\n",
  simples: 'tabela\ncolunas: "Atividade", "Ana"\nlinha: "Especificar", R\n',
  grade: 'grade\ncolunas: "Entrar", "Sair"\nlinhas: "R1"\nh1 "Login" [coluna: "Entrar", linha: "R1"]\nh2 "Logout" [coluna: "Sair", linha: "R1"]\n',
};

test("cada modo colado em cada outro, inteiro ou só a mensagem, fica fora do código e não é apagado", async () => {
  for (const [here, a] of Object.entries(MODES)) {
    for (const [there, b] of Object.entries(MODES)) {
      if (here === there) continue;
      // O que já estava no desenho (ids do código) é o que o código lê, mesmo que o colado seja mais novo; o colado fica como está.
      for (const newer of [true, false]) {
        const mine = (await scene(a)).map((e) => ({ ...e, updated: newer ? 2 : 1 }) as El);
        const guest = retag(await scene(b), newer ? 1 : 2);
        const where = `${there} em ${here}${newer ? "" : " (o colado é o mais novo)"}`;
        const all = [...mine, ...guest];
        // As faixas de uma raia são grupos de um fluxo: coladas num fluxo, entram no código e nada some. (Na raia, o passo sem faixa
        // fica de fora.)
        if (here === "fluxo" && there === "raia") {
          const ids = new Set(read(codeFromScene(all)!).nodes.map((n) => n.id));
          for (const id of [...read(a).nodes, ...read(b).nodes].map((n) => n.id)) assert.ok(ids.has(id), `${where}: ${id}`);
          continue;
        }
        const [expected, left] = [a, guest];
        assert.equal(codeFromScene(all), expected, where);
        const owned = new Set(decompile(all)!.owned);
        assert.deepEqual(left.filter((e) => owned.has(e.id)).map((e) => e.id), [], where);
        const applied = await applyCode(expected, all);
        assert.ok(applied.ok, where);
        assert.ok(left.every((e) => !(applied as any).elements.some((o: any) => o.id === e.id && o.isDeleted)), `${where}: Aplicar apagou`);
      }
    }
  }
  // Só a mensagem (seta e rótulo) de uma sequência, sem os participantes.
  const only = retag((await scene(MODES.sequencia)).filter((e) => ["msg"].includes(kindOf(e)!) || (kindOf(e) === "elabel" && String(e.customData.dsl.edge).includes("msg"))), 2);
  assert.ok(only.length, "mensagem copiada");
  for (const [here, a] of Object.entries(MODES)) {
    if (here === "sequencia") continue;
    const all = [...(await scene(a)).map((e) => ({ ...e, updated: 1 }) as El), ...only];
    assert.equal(codeFromScene(all), a, `mensagem em ${here}`);
    const owned = new Set(decompile(all)!.owned);
    assert.deepEqual(only.filter((e) => owned.has(e.id)).map((e) => e.id), [], `mensagem em ${here}`);
  }
});

// ------------------------------------------------------------------ duas grades, duas tabelas simples

const GRID = MODES.grade;
test("uma grade colada em outra não mistura os cartões: cada uma fica como estava, e Aplicar só troca a do código", async () => {
  const guestOf = async (dx: number, source = 'grade\ncolunas: "Entrar", "Sair"\nlinhas: "R1"\nh1 "Outro" [coluna: "Sair", linha: "R1"]\nh9 "Mais" [coluna: "Entrar", linha: "R1"]\n') =>
    retag(await scene(source), 1).map((e) => ({ ...e, x: Number(e.x) + dx }) as El);
  for (const dx of [1500, -1500, 0]) {
    const mine = (await scene(GRID)).map((e) => ({ ...e, updated: 2 }) as El);
    const guest = await guestOf(dx);
    const all = [...mine, ...guest];
    assert.equal(codeFromScene(all), GRID, `dx ${dx}`);
    const found = decompile(all)!;
    assert.deepEqual(found.diagram.nodes.map((n) => n.id), ["h1", "h2"]);
    assert.deepEqual(guest.filter((e) => found.owned.includes(e.id)).map((e) => e.id), [], `dx ${dx}`);
    // Aplicar troca só o que é desta grade.
    const next = GRID.replace('"Login"', '"Entrada"');
    const applied = await applyCode(next, all);
    assert.ok(applied.ok);
    assert.ok(!applied.elements.some((e: any) => e.isDeleted && e.id.startsWith("c-")), "Aplicar apagou a colada");
    assert.equal(codeOf(applied.elements.filter((e: any) => !e.isDeleted).concat(guest.map((e) => ({ ...e })) as never)), next);
  }
  // A colada, já com o quadro dela, vira a do código se for a única (arquivo aberto sozinho).
  const alone = await guestOf(0);
  assert.match(codeFromScene(alone)!, /h9 "Mais"/);
});

test("uma tabela simples colada em outra fica como estava", async () => {
  const [a, b] = ['tabela\ncolunas: "A", "B"\nlinha: 1, 2\n', 'tabela\ncolunas: "X", "Y"\nlinha: 3, 4\n'];
  const all = [...(await scene(a)).map((e) => ({ ...e, updated: 2 }) as El), ...retag(await scene(b), 1)];
  assert.equal(codeFromScene(all), a);
  assert.deepEqual(decompile(all)!.owned.filter((id) => id.startsWith("c-")), []);
});

// ------------------------------------------------------------------ o painel de estilo, a cor do nome da coluna

test("sem o quadro da grade, o painel de estilo não trata o desenho como grade", async () => {
  const els = await scene(GRID);
  assert.equal(styleFromScene(els)!.kind, "grid");
  const noBoard = els.map((e) => (kindOf(e) === "board" ? ({ ...e, isDeleted: true } as El) : e));
  assert.equal(styleFromScene(noBoard)!.kind, undefined);
  assert.equal(decompile(noBoard)!.diagram.kind, undefined);
  // Com um quadro de outra grade colada, vale ela.
  assert.equal(styleFromScene([...noBoard, ...retag(await scene(GRID), 1)])!.kind, "grid");
});

const reapply = async (els: El[], next: string) => {
  let out: El[] = [];
  const target = { elements: () => els, applyDiagram: (drawn: unknown[]) => void (out = drawn.map((m) => toSceneElement(m as never)) as unknown as El[]) };
  assert.ok(await drawKeepingHand(target as never, read(next), next));
  return new Map(out.map((e) => [e.id, e]));
};

test("trocar no código o nome de uma coluna ou linha da grade mantém a cor posta à mão nele", async () => {
  const code = 'grade\ncolunas: "Entrar", "Sair", "Voltar"\nlinhas: "R1", "R2"\nh1 "Login" [coluna: "Entrar", linha: "R1"]\n';
  const painted = (await scene(code)).map((e) => (["dsl-b-column-1", "dsl-b-row-0"].includes(e.id) ? ({ ...e, strokeColor: "#00aa00" } as El) : e));
  // Só o nome muda: a cor fica no mesmo lugar.
  const renamed = await reapply(painted, code.replace('"Sair"', '"Encerrar"').replace('"R1"', '"Primeira"').replace('"R1"', '"Primeira"'));
  assert.deepEqual([...renamed.values()].filter((e) => e.strokeColor === "#00aa00").map((e) => e.id).sort(), ["dsl-b-column-1", "dsl-b-row-0"]);
  // Um nome novo antes, mais um trocado: o par é ambíguo, e a cor não vai para a coluna errada.
  const unsure = await reapply(painted, code.replace('"Entrar", "Sair"', '"Novo", "Entrar", "Encerrar"'));
  assert.deepEqual([...unsure.values()].filter((e) => e.strokeColor === "#00aa00" && e.id.startsWith("dsl-b-column")).map((e) => e.id), []);
  // O nome que só mudou de lugar continua com a cor.
  const moved = await reapply(painted, code.replace('"Entrar", "Sair"', '"Sair", "Entrar"'));
  assert.deepEqual([...moved.values()].filter((e) => e.strokeColor === "#00aa00" && e.id.startsWith("dsl-b-column")).map((e) => e.id), ["dsl-b-column-0"]);
});

// ------------------------------------------------------------------ o que já era lido continua igual

test("um desenho com um diagrama só é lido como o código dele, em todos os modelos do catálogo", async () => {
  await loadBrands();
  await loadClouds().catch(() => undefined);
  const fixtures: { title: string; code: string }[] = JSON.parse(readFileSync(new URL("../../test/fixtures/modelos-419-420.json", import.meta.url), "utf8"));
  const all = [...MODELS.flatMap((m) => (m.code !== undefined ? [{ title: m.name, code: m.code }] : [])), ...fixtures];
  assert.ok(all.length >= 40, String(all.length));
  for (const { title, code } of all) {
    const els = await scene(code);
    const found = decompile(els)!;
    assert.equal(codeFromScene(els), code, title);
    // Tudo o que o código desenhou é dele: nada fica de fora.
    const meta = els.filter((e) => e.customData?.dsl).map((e) => e.id);
    assert.deepEqual(meta.filter((id) => !found.owned.includes(id)), [], title);
  }
});

// ------------------------------------------------------------------ entrada hostil

test("metadado forjado por convidado não faz Aplicar apagar o que o código não lê, e a leitura continua rápida", async () => {
  const forged = [
    { k: "msg", i: 0, from: "a", to: "b" },
    { k: "life", id: "a" },
    { k: "board", columns: 2 },
    { k: "bname", of: "column", i: 0 },
    { k: "brule", of: "row", i: 0 },
    { k: "cell", id: "x", r: 0, c: 0 },
    { k: "nfield", id: "x", i: 0, name: "n" },
    { k: "node", id: "z", group: null, order: 0, eff: "servico", at: [0, 0, 1] },
    { k: "node", id: "y", group: null, order: 1, eff: "servico", grid: [1, 1] },
    { k: "node", id: "w", group: null, order: 2, eff: "servico", table: 1 },
  ];
  const hostile = (id: string, dsl: object, type: string) => ({ id, type, x: 0, y: 0, width: 10, height: 10, customData: { dsl } }) as El;
  for (const [name, source] of Object.entries(MODES)) {
    const els = await scene(source);
    const mine = new Set(els.map((e) => e.id));
    const guest = forged.flatMap((dsl, i) => ["arrow", "rectangle", "text"].map((type) => hostile(`forjado-${i}-${type}`, dsl, type)));
    const before = decompile(els)!;
    const found = decompile([...els, ...guest])!;
    // O que sai no próximo "Aplicar" é o que já saía, mais, no máximo, o que o próprio modo lê (nó, campo, célula).
    const extra = found.owned.filter((id) => !before.owned.includes(id) && !mine.has(id));
    const reads = (id: string) => {
      const k = kindOf(guest.find((g) => g.id === id)!);
      return (["node", "nfield"].includes(k!) && ["fluxo", "raia", "entidades"].includes(name)) || (["msg", "life"].includes(k!) && name === "sequencia") || (k === "cell" && name === "simples");
    };
    assert.deepEqual(extra.filter((id) => !reads(id)), [], name);
    assert.ok(before.owned.every((id) => found.owned.includes(id)), name);
  }
  // Muitos elementos de outro modo, num grupo só e soltos: o tempo da leitura cresce com o tamanho, e não com o quadrado dele.
  const big = Array.from({ length: 4000 }, (_, i) => ({ ...hostile(`g-${i}`, i % 2 ? forged[0] : forged[1], i % 2 ? "arrow" : "line"), groupIds: ["mesmo"] }) as El);
  for (const source of [MODES.fluxo, MODES.grade, MODES.simples]) {
    const els = [...(await scene(source)), ...big];
    const t = performance.now();
    decompile(els);
    assert.ok(performance.now() - t < 1500, `${source.slice(0, 8)}: ${performance.now() - t} ms`);
  }
});
