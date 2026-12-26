import assert from "node:assert/strict";
import test from "node:test";

import { applyCode, codeOf } from "../agent/apply.ts";
import { wrap } from "./annotate.ts";
import { textWidth, type Box } from "./layout.ts";
import { DSL_LIMITS } from "./model.ts";
import { applyOps, parseOps } from "./ops.ts";
import { parseDsl } from "./parser.ts";
import { printDsl } from "./print.ts";

type El = Record<string, unknown> & Box & { id: string; type: string; isDeleted: boolean; customData?: { dsl?: { k: string } } };
const kind = (el: El) => el.customData?.dsl?.k;
const draw = async (code: string, before: unknown[] = []) => {
  const out = await applyCode(code, before);
  if (!out.ok) throw new Error(JSON.stringify(out.errors));
  return { ...out, els: out.elements as El[] };
};
const hits = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const BASE = `web "Site" [icone: globo]
grupo "Servidor" papel: servico {
  api "API" [icone: servidor]
  db "Postgres" [icone: banco]
}
web > api : HTTPS
api > db : SQL
`;
const FULL = `titulo: Arquitetura do site
${BASE}destaque "Servidor": atrás do login
nota db: É aqui o gargalo: uma escrita por vez.
nota "Servidor": Tudo na mesma máquina.
nota: Revisado em dezembro.
`;

test("título, nota e destaque são lidos, e a forma canônica volta a dizer o mesmo", () => {
  const { diagram, errors } = parseDsl(FULL);
  assert.deepEqual(errors, []);
  assert.equal(diagram.title, "Arquitetura do site");
  assert.deepEqual(diagram.notes, [{ text: "É aqui o gargalo: uma escrita por vez.", node: "db" }, { text: "Tudo na mesma máquina.", group: "g1" }, { text: "Revisado em dezembro." }]);
  assert.deepEqual(diagram.highlights, [{ nodes: [], groups: ["g1"], line: 9, label: "atrás do login" }]);
  const printed = printDsl(diagram);
  const again = parseDsl(printed);
  assert.deepEqual(again.errors, []);
  assert.equal(printDsl(again.diagram), printed);
  // Em inglês, vários alvos, texto com aspas e com "//", e grupo sozinho sem rótulo.
  const en = parseDsl('title: "A \\"b\\" // c"\na\nb\ngroup "G" {\n  c\n}\nhighlight a, b, "G": x\nhighlight "G":\nnote a: see https://x.test // comment\n');
  assert.deepEqual(en.errors, []);
  assert.equal(en.diagram.title, 'A "b" // c');
  assert.equal(en.diagram.notes![0].text, "see https://x.test");
  const back = parseDsl(printDsl(en.diagram));
  assert.deepEqual(back.errors, []);
  assert.deepEqual({ ...back.diagram.highlights!.map(({ line, ...h }) => h) }, { ...en.diagram.highlights!.map(({ line, ...h }) => h) });
});

test("código já escrito com nós chamados nota, titulo e destaque continua igual", () => {
  const old = 'titulo "Título"\nnota\ndestaque "Em destaque" [icone: globo]\nhighlight\nnote "x"\nnota > titulo > destaque : liga\n';
  const { diagram, errors } = parseDsl(old);
  assert.deepEqual(errors, []);
  assert.deepEqual(diagram.nodes.map((n) => n.id), ["titulo", "nota", "destaque", "highlight", "note"]);
  assert.equal(diagram.notes ?? diagram.highlights ?? diagram.title, undefined);
  assert.deepEqual(parseDsl(printDsl(diagram)).diagram.nodes.map((n) => n.label), diagram.nodes.map((n) => n.label));
});

test("destaque de grupo sem os dois-pontos é um nó, e avisa", () => {
  const { diagram, errors, warnings } = parseDsl('grupo "Back-end" {\n  a\n}\ndestaque "Back-end"\n');
  assert.deepEqual([errors.length, diagram.nodes.length, warnings.map((w) => w.line)], [0, 2, [4]]);
  assert.match(warnings[0].message, /destaque "Back-end":$/);
  assert.deepEqual(parseDsl('grupo "G" {\n  a\n}\ndestaque "Outro"\n').warnings, []);
});

test("o que está errado diz a linha, e nada passa do teto", () => {
  const bad = (code: string) => parseDsl(code).errors.map((e) => `${e.line}: ${e.message}`).join("|");
  assert.match(bad("a\nnota b: x"), /2: Nó "b" não foi declarado/);
  assert.match(bad('a\nnota "G": x'), /2: Grupo "G" não foi declarado/);
  assert.match(bad("a\nnota a x"), /2: Falta ":" antes do texto da nota/);
  assert.match(bad("a\nnota a:"), /2: Falta o texto da nota/);
  assert.match(bad("a\ntitulo:"), /2: Falta o texto do título/);
  assert.match(bad("a\ntitulo: x\ntitulo: y"), /3: O diagrama já tem um título/);
  assert.match(bad("a\ndestaque a,"), /2: Falta o id de um nó/);
  assert.match(bad("titulo: só isso"), /ao menos um nó/);
  assert.match(bad(`a\nnota a: ${"x".repeat(DSL_LIMITS.note + 1)}`), /Nota grande demais/);
  assert.match(bad(`a\n${"nota a: x\n".repeat(DSL_LIMITS.notes + 1)}`), /Notas demais/);
  assert.match(bad(`a\n${"destaque a\n".repeat(DSL_LIMITS.highlights + 1)}`), /Destaques demais/);
});

test("anotar não move nada do diagrama, e a nota não cobre nó, nome nem outra nota", async () => {
  const plain = await draw(BASE);
  const full = await draw(FULL, plain.els);
  const core = (els: El[]) => Object.fromEntries(els.filter((e) => !e.isDeleted && ["node", "group", "icon", "nlabel", "edge", "epill"].includes(kind(e)!)).map((e) => [e.id, [e.x, e.y, e.width, e.height].map((n) => Math.round(n * 10))]));
  assert.deepEqual(core(full.els), core(plain.els));
  const of = (...ks: string[]) => full.els.filter((e) => ks.includes(kind(e)!));
  const [title] = of("title");
  assert.ok(full.els.every((e) => e === title || e.y >= title.y + title.height), "algo está na altura do título");
  const notes = of("note");
  assert.equal(notes.length, 3);
  for (const n of notes) for (const other of [...of("node", "nlabel", "gpill", "epill", "mpill"), ...notes.filter((x) => x !== n)]) assert.ok(!hits(n, other), `${n.id} cobre ${other.id}`);
  // O destaque cerca o grupo inteiro; o texto cabe na nota.
  const [mark] = of("mark");
  const [group] = of("group");
  assert.ok(mark.x < group.x && mark.y < group.y && mark.x + mark.width > group.x + group.width && mark.y + mark.height > group.y + group.height);
  for (const [i, t] of of("ntext").entries()) assert.ok(t.x >= notes[i].x && t.x + t.width <= notes[i].x + notes[i].width + 0.1 && t.y + t.height <= notes[i].y + notes[i].height + 0.1);
  assert.equal(codeOf(full.els), FULL);
});

test("o destaque que cerca quem não foi citado avisa", async () => {
  const { warnings } = await draw("a\nb\nc\na > b > c\ndestaque a, c: pontas\n");
  assert.equal(warnings.length, 1);
  assert.match(warnings[0].message, /também cerca: b/);
  assert.equal(warnings[0].line, 5);
  assert.deepEqual((await draw("a\nb\nc\na > b > c\ndestaque a, b\n")).warnings, []);
});

test("o que a pessoa muda no desenho vai para o código, e o que ela apaga sai", async () => {
  const { els } = await draw(FULL);
  const edit = (f: (el: El) => Record<string, unknown> | undefined) => codeOf(els.map((el) => ({ ...el, ...f(el) })));
  assert.match(edit((el) => (kind(el) === "title" ? { text: "Outro", originalText: "Outro" } : undefined)), /^titulo: Outro$/m);
  assert.match(edit((el) => (el.id === "dsl-t-0-text" ? { text: "Novo\ntexto", originalText: "Novo\ntexto" } : undefined)), /^nota db: Novo texto$/m);
  assert.doesNotMatch(edit((el) => (el.id === "dsl-t-0" ? { isDeleted: true } : undefined)), /gargalo/);
  // Sem o nó, a nota dele não tem onde ficar.
  const without = edit((el) => (/^dsl-n-db/.test(el.id) ? { isDeleted: true } : undefined));
  assert.doesNotMatch(without, /gargalo/);
  assert.deepEqual(parseDsl(without).errors, []);
  // Aplicar sem as anotações tira todas as partes delas e nada mais.
  const cleared = await draw(BASE, els);
  const gone = cleared.els.filter((e) => e.isDeleted).map(kind);
  assert.deepEqual([...new Set(gone)].sort(), ["mark", "mlabel", "mpill", "nline", "note", "ntext", "title"]);
});

test("o que foi feito à mão, e a chamada não cita, fica como está", async () => {
  const { els } = await draw(FULL);
  const hand = { id: "mao", type: "rectangle", x: 5, y: 5, width: 10, height: 10, version: 3, isDeleted: false, groupIds: [] };
  const out = await draw(FULL.replace("gargalo", "ponto fraco"), [...els, hand]);
  assert.ok(out.els.every((e) => e.id !== "mao"));
});

test("metadados de fora não quebram a leitura nem inventam alvo", () => {
  const node = { id: "n", type: "rectangle", isDeleted: false, customData: { dsl: { k: "node", id: "a", group: null, order: 0, eff: "externo" } } };
  const evil = (dsl: unknown, extra = {}) => ({ id: Math.random().toString(), type: "rectangle", isDeleted: false, customData: { dsl }, ...extra });
  const code = codeOf([
    node,
    ...[{ k: "note" }, { k: "note", i: "0" }, { k: "note", i: 0, node: "__proto__" }, { k: "mark", i: 0, nodes: "a" }, { k: "mark", i: 1, nodes: [{}, null, "zz"], gids: 3 }, { k: "mark", i: 2, nodes: ["a", "a\nb > c"] }, { k: "constructor", i: 0 }].map((m) => evil(m)),
    evil({ k: "title" }, { type: "text", text: 'x\nnovo "Nó"\n// fim' }),
    evil({ k: "note", i: 9, node: "a" }),
    evil({ k: "ntext", i: 9 }, { type: "text", text: `a\nb > c ${"z".repeat(5000)}` }),
  ]);
  const { diagram, errors } = parseDsl(code);
  assert.deepEqual(errors, []);
  assert.deepEqual(diagram.nodes.map((n) => n.id), ["a"]);
  assert.equal(diagram.edges.length, 0);
  assert.equal(diagram.title, 'x novo "Nó" // fim');
  assert.deepEqual(diagram.highlights!.map((h) => h.nodes), [["a"]]);
  assert.equal(diagram.notes!.length, 1);
});

test("a edição da IA mantém as anotações, e tira a do nó que saiu", () => {
  const { diagram } = parseDsl(FULL);
  const run = (op: object) => {
    const ops = parseOps([op]);
    assert.ok(ops.ok, JSON.stringify(ops));
    const out = applyOps(diagram, ops.ops);
    assert.ok(out.ok);
    return printDsl(out.diagram);
  };
  assert.match(run({ op: "update_node", id: "api", label: "Gateway" }), /titulo: [^]*destaque "Servidor"[^]*nota db: /);
  const without = run({ op: "remove_node", id: "db" });
  assert.doesNotMatch(without, /gargalo/);
  assert.deepEqual(parseDsl(without).errors, []);
  assert.equal(diagram.notes!.length, 3);
});

test("a nota quebra por palavra, e corta a que não cabe", () => {
  for (const line of wrap(`uma frase comprida que precisa de mais de uma linha ${"W".repeat(200)}`)) assert.ok(textWidth(line, 12) <= 180, line);
  assert.equal(wrap("a  b\n c").join("|"), "a b c");
});
