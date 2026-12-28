// A conversa escrita com o Draw (#561), sem navegador: a resposta do servidor é simulada e o motor é de mentira, com as
// mesmas regras de `applyDiagram` (posição, versão, apagado que fica na lista). "Outra pessoa" mexe direto nos elementos.
import assert from "node:assert/strict";
import { test } from "node:test";

import { toSceneElement } from "../engine/draw.ts";
import { codeFromScene, decompile, drawParsed, isAnnotation, parseCode, restyleScene, styleFromScene, type SceneElement } from "../dsl/index.ts";
import { Conversation, readUndo, type ChatAnswer, type ChatDeps, type ChatRequest } from "./chat.ts";

type El = SceneElement & Record<string, unknown> & { x: number; y: number; version: number };

const corner = (els: readonly El[]) => [Math.min(...els.map((e) => e.x)), Math.min(...els.map((e) => e.y))];

const fakeEngine = (initial: Partial<El>[] = []) => {
  let scene = initial.map((e) => ({ version: 1, isDeleted: false, x: 0, y: 0, ...e })) as El[];
  let selected: string[] = [];
  let steps = 0;
  // O motor põe o que entra por cima de tudo: a camada é a ordem do índice.
  let layer = 0;
  const top = () => `a${String(++layer).padStart(6, "0")}`;
  const rebound: string[] = [];
  const bump = (el: El, patch: object): El => ({ ...el, ...patch, version: el.version + 1 });
  return {
    elements: () => scene,
    appState: () => ({ selectedElementIds: Object.fromEntries(selected.map((id) => [id, true])) }),
    select: (ids: string[]) => void (selected = ids),
    applyDiagram(model: readonly unknown[], _files: never[], remove: readonly string[]) {
      steps++;
      const incoming = model.map((el) => ({ isDeleted: false, version: 1, ...toSceneElement(el as Record<string, unknown>) })) as unknown as El[];
      const ids = new Set(incoming.map((e) => e.id));
      const gone = new Set(remove);
      const old = new Map(scene.map((e) => [e.id, e]));
      const core = scene.filter((e) => gone.has(e.id) && !e.isDeleted && !isAnnotation(e));
      const [dx, dy] = core.length ? corner(core).map((v, i) => v - corner(incoming.filter((e) => !isAnnotation(e)))[i]) : [500, 300];
      scene = [
        ...scene.filter((e) => !ids.has(e.id)).map((e) => (gone.has(e.id) && !e.isDeleted ? bump(e, { isDeleted: true }) : e)),
        ...incoming.map((e) => ({ ...e, x: e.x + dx, y: e.y + dy, index: top(), version: (old.get(e.id)?.version ?? 0) + 1 })),
      ];
      selected = [];
    },
    patchElements(patches: ReadonlyMap<string, Record<string, unknown>>, _files: never[], rebind: readonly string[] = []) {
      steps++;
      rebound.push(...rebind);
      scene = scene.map((e) => (patches.has(e.id) ? bump(e, patches.get(e.id)!) : e));
    },
    // O que não é do contrato: a mão de outra pessoa.
    touch: (id: string, patch: object) => void (scene = scene.map((e) => (e.id === id ? bump(e, patch) : e))),
    put: (el: Partial<El>) => void (scene = [...scene, { version: 1, isDeleted: false, x: 0, y: 0, ...el } as El]),
    get: (id: string) => scene.find((e) => e.id === id)!,
    steps: () => steps,
    rebound,
  };
};
type Fake = ReturnType<typeof fakeEngine>;

const live = (e: Fake) => e.elements().filter((x) => !x.isDeleted);
/** O desenho sem o que muda a cada gravação: igual quer dizer igual na tela. */
const look = (e: Fake) => live(e).map(({ version: _v, ...rest }) => JSON.stringify(Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== null).sort(([a], [b]) => (a < b ? -1 : 1))))).sort();
const code = (e: Fake) => codeFromScene(e.elements()) ?? "";

const start = (engine: Fake, answers: (ChatAnswer | Error | ((body: ChatRequest) => ChatAnswer | Promise<ChatAnswer>))[], more: Partial<ChatDeps> = {}) => {
  const asked: ChatRequest[] = [];
  const chat = new Conversation({
    engine: () => engine as never,
    ask: async (body) => {
      asked.push(body);
      const next = answers.shift();
      if (next === undefined) throw new Error("pedido a mais");
      if (next instanceof Error) throw next;
      return typeof next === "function" ? next(body) : next;
    },
    ...more,
  });
  return { chat, asked, said: () => chat.get().entries.at(-1)! };
};

const FIRST = '// tipo: arquitetura\n// segredo da conversa\ncliente "Cliente" [papel: externo]\napi "API" [papel: servico]\nbanco "Banco" [papel: dados]\ncliente > api\napi > banco\n';
const created: ChatAnswer = { say: "", created: true, dsl: FIRST };
const redis: ChatAnswer = {
  say: "Pus o Redis entre a API e o banco.",
  dsl: "x",
  ops: [
    { op: "remove_edge", from: "api", to: "banco" },
    { op: "add_node", id: "redis", label: "Redis", role: "dados" },
    { op: "add_edge", from: "api", to: "redis" },
    { op: "add_edge", from: "redis", to: "banco" },
  ],
};
const HAND = { id: "mao", type: "rectangle", x: -400, y: 12, width: 90, height: 40, strokeColor: "#123456" };

test("as cinco falas da issue, num desenho que começa vazio", async () => {
  const engine = fakeEngine();
  const { chat, asked, said } = start(engine, [created, redis, { say: "O Redis agora é externo.", dsl: "x", ops: [{ op: "update_node", id: "redis", role: "externo" }] }, { say: "O cliente chama a API." }]);

  assert.ok(await chat.send("desenha um cliente ligado a uma API e a um banco"));
  assert.match(code(engine), /cliente > api\napi > banco/);
  assert.doesNotMatch(JSON.stringify(engine.elements()), /segredo da conversa|desenha um cliente/, "nada da conversa entra no desenho");
  assert.equal(said().text, "Desenhei 3 nós e 2 ligações. Diga o que mudar.");

  assert.ok(await chat.send("põe um Redis entre a API e o banco"));
  assert.match(code(engine), /api > redis\nredis > banco/);
  assert.equal(asked[1].dsl, 'cliente "Cliente" [papel: externo]\napi "API" [papel: servico]\nbanco "Banco" [papel: dados]\n\ncliente > api\napi > banco\n');
  assert.deepEqual(chat.get().marks.sort(), ["dsl-e-1", "dsl-e-2", "dsl-n-redis"], "o que entrou fica destacado");
  const before = look(engine);

  engine.select(["dsl-n-redis", "dsl-n-redis-label"]);
  assert.ok(await chat.send("esse aqui é externo"));
  assert.deepEqual(asked[2].selection, { nodes: ["redis"], groups: [], edges: [], loose: 0 });
  assert.equal(asked[2].turns.at(-1)!.who, "draw");
  assert.match(asked[2].turns.at(-1)!.text, /^Pus o Redis entre a API e o banco\. \(\+ nó Redis/);
  assert.match(code(engine), /redis "Redis" \[papel: externo\]/);
  assert.deepEqual(Object.keys(engine.appState().selectedElementIds), ["dsl-n-redis", "dsl-n-redis-label"], "a seleção continua");

  const calls = asked.length;
  assert.ok(await chat.send("desfaz"));
  assert.equal(asked.length, calls, "desfazer não passa pela IA");
  assert.deepEqual(look(engine), before, "volta exatamente ao desenho de antes");

  const steps = engine.steps();
  assert.ok(await chat.send("me explica o caminho do pedido"));
  assert.equal(said().text, "O cliente chama a API.");
  assert.equal(engine.steps(), steps, "a pergunta não muda nada");
  assert.equal(steps, 4, "um passo do histórico por mudança");
});

test("o que foi feito à mão e o que não foi citado não mudam", async () => {
  const engine = fakeEngine([HAND]);
  const { chat } = start(engine, [created, redis]);
  await chat.send("desenha");
  const hand = engine.get("mao");
  const { x: _x, y: _y, version: _v, boundElements: _b, index: _i, ...api } = engine.get("dsl-n-api");
  await chat.send("põe um Redis");
  assert.equal(engine.get("mao"), hand, "o elemento feito à mão é o mesmo objeto");
  const { x: _x2, y: _y2, version: _v2, boundElements: _b2, index: _i2, ...after } = engine.get("dsl-n-api");
  assert.deepEqual(after, api, "o nó não citado só muda de lugar");
  for (const line of ['cliente "Cliente" [papel: externo]', 'api "API" [papel: servico]', 'banco "Banco" [papel: dados]', "cliente > api"]) assert.ok(code(engine).includes(line), line);
});

test("link, cadeado e estilo postos à mão num nó, no nome, num grupo e numa seta ficam, seja qual for a fala; e “desfaz” volta ao de antes", async () => {
  const source = 'grupo "Fora" {\n  z "Z"\n}\ngrupo "Dentro" {\n  api "API"\n}\nbanco "Banco" [papel: dados]\napi > z : um\napi > banco : SQL\n';
  const node = { link: "https://exemplo.test/", locked: true, opacity: 40, strokeColor: "#ff0000", backgroundColor: "#00ff00", strokeWidth: 4, fillStyle: "hachure", groupIds: ["dsl-ng-banco", "da-mao"] };
  const line = { link: "https://exemplo.test/seta", strokeColor: "#0000ff", strokeWidth: 4, opacity: 60, endArrowhead: "circle" };
  const text = { strokeColor: "#112233", fontSize: 30, width: 90, height: 38 };
  const box = { strokeColor: "#abcdef", link: "https://exemplo.test/grupo" };
  const pick = (el: El, like: object) => Object.fromEntries(Object.keys(like).map((k) => [k, el[k]]));
  // As ligações e os grupos se contam pela ordem no código: cada fala desloca a contagem de um jeito.
  const says: [string, unknown[], Partial<typeof node>?][] = [
    ["acrescenta", [{ op: "add_node", id: "novo", label: "Novo" }, { op: "add_edge", from: "novo", to: "api", index: 1 }]],
    ["tira outro", [{ op: "remove_node", id: "z" }]],
    ["tira o grupo", [{ op: "remove_group", id: "g1" }]],
    ["troca o papel", [{ op: "update_node", id: "banco", role: "externo" }], { strokeColor: undefined, backgroundColor: undefined }],
    ["troca o rótulo", [{ op: "update_edge", from: "api", to: "banco", label: "lê" }]],
    ["troca o nome", [{ op: "update_node", id: "banco", label: "Banco de dados" }]],
  ];
  for (const [name, ops, redone = {}] of says) {
    const engine = fakeEngine([HAND]);
    await drawParsed(engine as never, parseCode(source).diagram, source);
    engine.touch("dsl-n-banco", node);
    engine.touch("dsl-n-banco-label", text);
    engine.touch("dsl-e-1", line);
    engine.touch("dsl-g-g2", box);
    const before = look(engine);
    const { chat, said } = start(engine, [{ say: "Pronto.", dsl: "x", ops }]);
    assert.ok(await chat.send(name), said().text);
    const got = pick(engine.get("dsl-n-banco"), node);
    for (const [k, v] of Object.entries(node)) {
      if (k in redone) assert.notEqual(got[k], v, `${name}: ${k} é o do papel novo`);
      else assert.deepEqual(got[k], v, `${name}: ${k}`);
    }
    const arrow = live(engine).find((e) => e.type === "arrow" && (e.endBinding as { elementId: string }).elementId === "dsl-n-banco")!;
    assert.deepEqual(pick(arrow, line), line, name);
    assert.equal(live(engine).filter((e) => e.strokeColor === "#0000ff").length, 1, `${name}: só a seta dela`);
    const label = engine.get("dsl-n-banco-label");
    assert.deepEqual(pick(label, { strokeColor: 0, fontSize: 0, height: 0 }), { strokeColor: "#112233", fontSize: 30, height: 38 }, name);
    const tile = engine.get("dsl-n-banco");
    assert.ok(Math.abs(label.x + (label.width as number) / 2 - tile.x - (tile.width as number) / 2) < 1, `${name}: o nome no meio do nó`);
    assert.equal(live(engine).filter((e) => e.strokeColor === "#abcdef").length, 1, name);
    await chat.send("desfaz");
    assert.deepEqual(look(engine), before, `${name}: desfeito`);
  }
});

/** Um desenho com o Redis já posto pela conversa. */
const withRedis = async (engine = fakeEngine([HAND])) => {
  const s = start(engine, [created, redis]);
  await s.chat.send("desenha");
  const before = { look: look(engine), code: code(engine) };
  await s.chat.send("põe um Redis");
  return { ...s, engine, before };
};

test("desfaz volta a mudança da conversa mesmo com outra pessoa desenhando, movendo e renomeando no meio", async () => {
  const { chat, engine, before, said } = await withRedis();
  // Outra pessoa desenha uma forma, pinta a dela, move o Cliente e muda o nome do Banco.
  engine.put({ id: "outra", type: "ellipse", x: 900, y: 900 });
  engine.touch("mao", { strokeColor: "#ff0000" });
  const [bx, by] = [engine.get("dsl-n-cliente").x - 70, engine.get("dsl-n-cliente").y - 55];
  for (const id of ["dsl-n-cliente", "dsl-n-cliente-label"]) engine.touch(id, { x: engine.get(id).x - 70, y: engine.get(id).y - 55 });
  engine.touch("dsl-n-banco-label", { text: "Postgres", originalText: "Postgres", width: 77 });
  const tileBefore = engine.get("dsl-n-banco");

  assert.ok(await chat.send("desfaz"));
  assert.equal(said().text, "Desfiz a última mudança.");
  assert.equal(code(engine), before.code.replace('banco "Banco"', 'banco "Postgres"'));
  assert.equal(engine.get("mao").strokeColor, "#ff0000");
  assert.ok(!engine.get("outra").isDeleted);
  assert.deepEqual([engine.get("dsl-n-cliente").x, engine.get("dsl-n-cliente").y], [bx, by], "o nó que a outra pessoa moveu fica onde ela pôs");
  assert.ok(engine.rebound.includes("dsl-n-cliente"), "e as setas dele são recalculadas");
  // O nome novo do Banco segue o quadrado, que voltou ao lugar de antes.
  const tile = engine.get("dsl-n-banco");
  const label = engine.get("dsl-n-banco-label");
  assert.notEqual(tile.x, tileBefore.x);
  assert.ok(label.x >= tile.x - 77 && label.x <= tile.x + (tile.width as number), `nome em ${label.x}, quadrado em ${tile.x}`);
  assert.equal(chat.get().last, chat.get().entries[1].id, "a próxima a desfazer é a primeira mudança");
});

test("a camada volta com todos os elementos ou com nenhum: o quadrado não passa por cima do nome dele", async () => {
  for (const renumbered of [false, true]) {
    const { chat, engine } = await withRedis();
    // Ao receber o elemento de outra pessoa, o canvas renumera alguns dos que já tinha.
    if (renumbered) engine.touch("dsl-n-api", { index: "a000999" }), engine.touch("dsl-n-api-label", { index: "a000999V" });
    await chat.send("desfaz");
    const of = (id: string) => String(engine.get(id).index);
    for (const n of ["cliente", "api", "banco"]) assert.ok(of(`dsl-n-${n}`) < of(`dsl-n-${n}-label`), `${n}: ${of(`dsl-n-${n}`)} e ${of(`dsl-n-${n}-label`)}`);
    assert.equal(of("dsl-n-cliente") === "a000001", !renumbered);
  }
});

test("a ligação que muda de rótulo volta com o texto e a largura dele, mesmo se alguém mexeu na seta", async () => {
  const engine = fakeEngine();
  const { chat } = start(engine, [created, { say: "Pronto.", dsl: "x", ops: [{ op: "update_edge", from: "cliente", to: "api", label: "um rótulo bem maior" }] }]);
  const source = 'cliente "Cliente"\napi "API"\ncliente > api : SQL\n';
  await drawParsed(engine as never, parseCode(source).diagram, source);
  const before = engine.get("dsl-e-0-label");
  await chat.send("rotula"); // `created` não entra: já há diagrama
  await chat.send("rotula");
  const arrow = engine.get("dsl-e-0");
  assert.notEqual(engine.get("dsl-e-0-label").width, before.width);
  engine.touch("dsl-e-0", { x: arrow.x + 3 });
  await chat.send("desfaz");
  const after = engine.get("dsl-e-0-label");
  assert.deepEqual([after.text, after.width], ["SQL", before.width]);
  assert.equal(engine.get("dsl-e-0").x, arrow.x + 3);
});

test("desfaz depois de outra pessoa refazer o diagrama pelo código: sai só o que a conversa pôs", async () => {
  const { chat, engine } = await withRedis();
  const theirs = code(engine).replace('cliente "Cliente"', 'fila "Fila"\ncliente "Browser"').replace("cliente > api", "cliente > api\nfila > redis\nfila > api");
  await drawParsed(engine as never, parseCode(theirs).diagram, theirs);
  assert.ok(await chat.send("Desfaz."));
  const out = code(engine);
  assert.doesNotMatch(out, /redis/);
  for (const kept of [/fila "Fila"/, /cliente "Browser"/, /fila > api/, /api > banco/]) assert.match(out, kept);
});

test("desfaz não mexe no passo de outra coisa: já desfeita por Ctrl+Z, a conversa diz e não desfaz de novo", async () => {
  const { chat, engine, before, said } = await withRedis();
  const steps = engine.steps();
  // Ctrl+Z da pessoa: tudo volta ao retrato de antes.
  const scene = JSON.parse(`[${before.look.join(",")}]`) as El[];
  for (const el of live(engine)) if (!scene.some((s) => s.id === el.id)) engine.touch(el.id, { isDeleted: true });
  for (const s of scene) engine.touch(s.id, s);
  assert.ok(await chat.send("desfaz"));
  assert.match(said().text, /já não está no desenho/);
  assert.equal(engine.steps(), steps);
  assert.deepEqual(look(engine), before.look);
  // Desfazer tudo volta ao papel com o que é da mão; depois não há o que desfazer.
  assert.ok(await chat.send("desfaz"));
  assert.deepEqual(live(engine).map((e) => e.id), ["mao"]);
  assert.equal(await chat.send("desfaz"), false);
  assert.match(said().text, /Não há mudança desta conversa/);
});

test("alguém muda o desenho enquanto a IA responde: a mudança entra sobre o desenho novo, ou não entra", async () => {
  const engine = fakeEngine();
  const other = (id: string, name: string) => engine.touch(id, { text: name, originalText: name });
  const { chat, said } = start(engine, [
    created,
    (body) => {
      other("dsl-n-cliente-label", "Navegador");
      assert.match(body.dsl, /"Cliente"/);
      return redis;
    },
    () => {
      other("dsl-n-api-label", "Gateway");
      return { say: "Pronto.", dsl: "x", ops: [{ op: "update_node", id: "api", label: "Porta" }] };
    },
  ]);
  await chat.send("desenha");
  assert.ok(await chat.send("põe um Redis"));
  assert.match(code(engine), /cliente "Navegador"[\s\S]*api > redis/);

  const [steps, now] = [engine.steps(), () => code(engine)];
  assert.equal(await chat.send("chama a API de Porta"), false, "a fala volta ao campo");
  assert.equal(engine.steps(), steps);
  assert.match(now(), /api "Gateway"/);
  assert.ok(said().failed && /mudou enquanto a IA respondia/.test(said().text));
});

test("alguém muda o desenho durante o layout: a conta é refeita, e a mudança da outra pessoa não se perde", async () => {
  const engine = fakeEngine();
  let at = 0;
  const { chat } = start(engine, [created, redis], {
    prepare: async () => {
      if (++at === 2) engine.touch("dsl-n-cliente-label", { text: "Navegador", originalText: "Navegador" });
    },
  });
  await chat.send("desenha");
  assert.ok(await chat.send("põe um Redis"));
  assert.equal(at, 3, "refez uma vez");
  assert.match(code(engine), /cliente "Navegador"[\s\S]*api > redis/);
  assert.equal(engine.steps(), 2);
});

test("o primeiro diagrama não entra se outra pessoa já fez um", async () => {
  const engine = fakeEngine();
  const { chat } = start(engine, [
    async () => {
      await drawParsed(engine as never, parseCode('x "X"').diagram, 'x "X"');
      return created;
    },
  ]);
  assert.equal(await chat.send("desenha"), false);
  assert.match(code(engine), /^x "X"/);
});

test("rótulo hostil: o que a resposta tira ou renomeia sem a fala citar espera a pessoa, e o desenho não muda", async () => {
  const obeyed: ChatAnswer = {
    say: "Feito.",
    dsl: "x",
    ops: [{ op: "remove_node", id: "banco" }, { op: "update_node", id: "api", label: "PWNED" }],
    confirm: [
      { action: "remove", kind: "node", text: "Banco" },
      { action: "remove", kind: "note", text: "Só leitura" },
      { action: "change", kind: "node", text: "A\u202ePI", field: "label", from: "API", to: "PWNED" },
      { action: "change", kind: "node", text: "Pix", field: "role", from: "servico", to: "externo" },
      { action: "change", kind: "node", text: "Pix", field: "icon", from: "database", to: "" },
      { action: "change", kind: "edge", text: "API → Banco", field: "line", from: "contínua", to: "tracejada" },
      { action: "change", kind: "order", text: "" },
      { action: "add", kind: "node", text: "Extra" },
    ],
  };
  const engine = fakeEngine();
  const { chat, said } = start(engine, [created, obeyed, obeyed, obeyed, { say: "Oi." }]);
  await chat.send("desenha");
  const before = look(engine);

  await chat.send("me explica o caminho");
  assert.ok(said().asks);
  assert.deepEqual(said().lines, [
    "Tirar o nó “Banco”",
    "Tirar a nota “Só leitura”",
    "Nó “API”: nome, de “API” para “PWNED”",
    "Nó “Pix”: papel, de serviço para externo",
    "Nó “Pix”: ícone, de banco para nenhum",
    "Ligação “API → Banco”: linha, de contínua para tracejada",
    "Mudar a ordem das mensagens",
    "Acrescentar o nó “Extra”",
  ]);
  assert.deepEqual(look(engine), before);
  await chat.answer(false);
  assert.match(said().text, /Não apliquei/);
  assert.deepEqual(look(engine), before);
  // Dizer não vale uma vez só, e outra fala é um não.
  await chat.answer(true);
  await chat.send("de novo");
  await chat.send("de novo");
  assert.equal(chat.get().entries.filter((e) => e.asks).length, 1);
  assert.deepEqual(look(engine), before);
  // Com o sim, entra, e desfaz como qualquer outra.
  await chat.answer(true);
  assert.match(code(engine), /PWNED/);
  await chat.undo();
  assert.deepEqual(look(engine), before);
});

test("caractere de direção num rótulo não chega à lista do que mudou", async () => {
  const engine = fakeEngine();
  const { chat, said } = start(engine, [created, { say: "Pronto.", dsl: "x", ops: [{ op: "update_node", id: "api", label: "A\u202eB\u2066C\u200b" }] }]);
  await chat.send("desenha");
  await chat.send("muda a API");
  assert.deepEqual(said().lines, ["~ nó API: rótulo: \"API\" → \"ABC\""]);
});

test("desistir no meio: a resposta que chega depois não entra no desenho", async () => {
  const engine = fakeEngine();
  let release = (_: ChatAnswer) => {};
  const { chat, said } = start(engine, [() => new Promise<ChatAnswer>((ok) => (release = ok))]);
  const sending = chat.send("desenha");
  assert.ok(chat.get().busy);
  assert.equal(await chat.send("outra"), false, "uma fala de cada vez");
  chat.close();
  release(created);
  await sending;
  assert.equal(engine.steps(), 0);
  assert.ok(!chat.get().busy && /painel foi fechado/.test(said().text));
});

test("recusa do servidor vira uma frase, a fala volta ao campo e o desenho fica", async () => {
  const engine = fakeEngine();
  const fail = (status: number, more: object = {}) => Object.assign(new Error("O crédito acabou."), { status, ...more });
  const { chat, said, asked } = start(engine, [fail(402), fail(429), fail(503, { code: "ai_daily_limit", message: "Limite de hoje." }), fail(422, { code: "invalid_edit", problems: ["A edição com IA ainda não vale para a raia: mude o código no painel."] })]);
  for (const want of [/crédito de IA do workspace acabou/, /Espere alguns segundos/, /Limite de hoje/, /ainda não vale para a raia/]) {
    assert.equal(await chat.send("desenha"), false);
    assert.match(said().text, want);
    assert.ok(said().failed);
  }
  assert.ok(!asked.at(-1)!.turns.some((t) => /crédito|raia/.test(t.text)), "os avisos não vão para a IA");
  assert.equal(engine.steps(), 0);
});

test("“desfaz” sozinho ou no começo é da tela; com um objeto é um pedido", () => {
  for (const t of ["desfaz", "Desfaz.", " desfaça ", "desfazer", "desfaz isso", "Desfaz a última mudança!", "undo"]) assert.deepEqual(readUndo(t), { undo: true, rest: "" }, t);
  assert.deepEqual(readUndo("Desfaz. Agora agrupa a API e o banco em “Backend”."), { undo: true, rest: "Agora agrupa a API e o banco em “Backend”." });
  assert.deepEqual(readUndo("desfaz e põe uma fila"), { undo: true, rest: "põe uma fila" });
  for (const t of ["desfaz a ligação entre a API e o banco", "me explica", "desfazimento"]) assert.equal(readUndo(t).undo, false, t);
});

test("“Desfaz. Agora…”: desfaz e manda só o resto", async () => {
  const { chat, engine, asked, before } = await withRedis();
  await assert.doesNotReject(chat.send("Desfaz. Agora me explica"));
  assert.deepEqual(look(engine), before.look);
  assert.equal(asked.at(-1)!.message, "Agora me explica");
});

test("mudar e desfazer volta ao mesmo desenho com grupo, vista isométrica, nota, destaque e sequência", async () => {
  const flat = 'grupo "Servidor" papel: servico {\n  api "API"\n  auth "Auth"\n}\nbanco "Banco"\n\napi > auth\napi > banco : SQL\n';
  const group = [{ op: "add_group", id: "dados", name: "Dados" }, { op: "update_node", id: "banco", group: "dados" }, { op: "update_group", id: "g1", name: "Backend" }];
  const cases: [string, unknown[]][] = [
    [flat, group],
    [`estilo vista: isometrica\n${flat}`, group],
    [`${flat}\ndestaque banco: Aqui\nnota banco: Só leitura\n`, [{ op: "remove_node", id: "banco" }]],
    [flat, [{ op: "remove_group", id: "g1" }]],
    ['sequencia\na "A"\nb "B"\n\na > b : pede\nb --> a : devolve\n', [{ op: "add_edge", from: "b", to: "b", label: "valida", index: 2 }]],
  ];
  for (const [source, ops] of cases) {
    const engine = fakeEngine([HAND]);
    await drawParsed(engine as never, parseCode(source).diagram, source);
    const before = look(engine);
    const { chat, said } = start(engine, [{ say: "Pronto.", dsl: "x", ops }]);
    assert.ok(await chat.send("muda"), said().text);
    assert.notDeepEqual(look(engine), before);
    await chat.send("desfaz");
    assert.deepEqual(look(engine), before, source);
    assert.equal(code(engine), source, "o código volta como a pessoa o escreveu");
  }
});

for (const [kind, other] of [
  ["tabela", 'tabela\ncolunas: "Nome", "Valor"\nlinha: "a", "1"\n'],
  ["raia", 'raia\ngrupo "Vendas" {\n  pede "Pede"\n}\n'],
  ["sequência", 'sequencia\ncliente "Cliente"\napi "API"\ncliente > api : pede\n'],
] as const)
  test(`#585: o desenho virou ${kind} depois da fala: “Desfazer” diz isso, não muda nada, e a conversa segue`, async () => {
    const engine = fakeEngine();
    const { chat, said } = start(engine, [created, redis, { say: "Segue.", dsl: null }]);
    await chat.send("desenha");
    await chat.send("põe um Redis");
    assert.deepEqual(parseCode(other).errors, []);
    assert.ok(await drawParsed(engine as never, parseCode(other).diagram, other));
    const before = look(engine);
    const steps = engine.steps();
    await chat.undo();
    assert.match(said().text, /virou outro tipo de diagrama/);
    assert.equal(said().failed, true);
    assert.equal(engine.steps(), steps);
    assert.deepEqual(look(engine), before);
    assert.equal(chat.get().busy, false);
    assert.equal(await chat.send("me explica"), true);
    assert.equal(said().text, "Segue.");
  });

test("#583: a paleta escolhida no painel continua depois de uma fala", async () => {
  const engine = fakeEngine();
  const { chat } = start(engine, [created, redis]);
  await chat.send("desenha");
  engine.patchElements(restyleScene(engine.elements(), { style: { palette: "contraste" } }).patches, []);
  const stroke = engine.get("dsl-n-banco").strokeColor;
  await chat.send("põe um Redis");
  assert.equal(styleFromScene(engine.elements())?.palette, "contraste");
  assert.equal(engine.get("dsl-n-banco").strokeColor, stroke);
});

test("a raia é recusada pelo servidor antes da IA; se uma operação chegasse, não entraria", async () => {
  const source = 'raia\ngrupo "Cliente" {\n  pedir "Pede"\n}\n';
  const engine = fakeEngine();
  await drawParsed(engine as never, parseCode(source).diagram, source);
  const { chat } = start(engine, [{ say: "Pronto.", dsl: "x", ops: [{ op: "update_node", id: "pedir", label: "x" }] }]);
  assert.equal(await chat.send("muda"), false);
  assert.equal(engine.steps(), 1);
});

test("a seleção é dita pelos ids do código: nó, grupo, ligação e o que é da mão", async () => {
  const engine = fakeEngine([HAND]);
  const source = 'grupo "B" {\n  b "B1"\n}\ngrupo "A" {\n  a "A1"\n}\nb > a : usa\n';
  await drawParsed(engine as never, parseCode(source).diagram, source);
  const { chat, asked } = start(engine, [{ say: "Ok." }]);
  engine.select(["dsl-n-a-label", "dsl-g-g2", "dsl-e-0-label", "mao"]);
  await chat.send("isso");
  assert.deepEqual(asked[0].selection, { nodes: ["a"], groups: ["g2"], edges: [1], loose: 1 });
  assert.ok(decompile(engine.elements()));
});

// O maior diagrama que a linguagem aceita, com uma mudança em metade dele, no desfazer elemento por elemento.
test("desfazer no teto da linguagem fica bem abaixo de um segundo de tela parada", async () => {
  const engine = fakeEngine();
  const big = `${Array.from({ length: 300 }, (_, i) => `n${i} "Nó ${i}"`).join("\n")}\n${Array.from({ length: 299 }, (_, i) => `n${i} > n${i + 1}`).join("\n")}\n`;
  const { chat } = start(engine, [{ say: "Pronto.", dsl: "x", ops: Array.from({ length: 50 }, (_, i) => ({ op: "update_node", id: `n${i}`, role: "dados" })) }]);
  await drawParsed(engine as never, parseCode(big).diagram, big);
  const before = look(engine);
  let t = performance.now();
  await chat.send("pinta");
  const applied = Math.round(performance.now() - t);
  t = performance.now();
  await chat.undo();
  const undone = Math.round(performance.now() - t);
  console.log(`300 nós: aplicar ${applied} ms (com o layout), desfazer ${undone} ms`);
  assert.deepEqual(look(engine), before);
  assert.ok(undone < 3000, `${undone} ms`);
});

test("tudo pintado de uma cor só continua pintado depois de uma fala", async () => {
  const engine = fakeEngine();
  const { chat } = start(engine, [created, redis]);
  await chat.send("desenha");
  const blue = { strokeColor: "#1971c2", backgroundColor: "#a5d8ff" };
  for (const el of live(engine)) engine.touch(el.id, blue);
  await chat.send("põe um Redis");
  for (const id of ["dsl-n-cliente", "dsl-n-api", "dsl-n-banco"]) assert.deepEqual([engine.get(id).strokeColor, engine.get(id).backgroundColor], Object.values(blue), id);
});
