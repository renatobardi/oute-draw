// Parser da linguagem de diagrama: casos válidos e inválidos, Mermaid e a ida e volta do texto.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { openDraft, parseCode, withDirection } from "./index.ts";
import { isMermaidFlowchart, parseMermaid } from "./mermaid.ts";
import { DSL_LIMITS } from "./model.ts";
import { parseDsl, shown } from "./parser.ts";
import { printDsl } from "./print.ts";

const fixture = (name: string) => readFileSync(new URL(`../../test/fixtures/${name}`, import.meta.url), "utf8");

const ok = (source: string) => {
  const r = parseDsl(source);
  assert.deepEqual(r.errors, []);
  return r.diagram;
};

/** "linha:coluna mensagem" de cada erro. */
const errors = (source: string) => parseDsl(source).errors.map((e) => `${e.line}:${e.column} ${e.message}`);

test("arquitetura em português: nós, grupos aninhados, conexões e estilo", () => {
  const d = ok(fixture("arquitetura.dsl"));
  assert.equal(d.lang, "pt");
  assert.deepEqual(d.style, { color: "pastel", connector: "elbow" });
  assert.deepEqual(d.nodes.map((n) => n.id), ["navegador", "nginx", "proxy", "app", "db"]);
  assert.deepEqual(d.nodes[0], { id: "navegador", label: "Navegador", icon: "globe", role: "externo", group: null, order: 0 });
  assert.deepEqual(d.groups.map((g) => [g.name, g.role, g.parent]), [
    ["oute-server · host", "externo", null],
    ["LXC draw-prd", "servico", "g1"],
    ["LXC oute-supabase-db", "dados", "g1"],
  ]);
  assert.equal(d.nodes[2].group, "g2");
  assert.deepEqual(d.edges[0], { from: "navegador", to: "nginx", async: false, label: "HTTPS" });
  assert.deepEqual(d.edges.at(-1), { from: "app", to: "navegador", async: true, label: "WebSocket" });
});

test("inglês, direção, acentos e atalhos de escrita", () => {
  const en = ok(fixture("pedido.dsl"));
  assert.equal(en.lang, "en");
  assert.equal(en.style.direction, "down");
  assert.equal(en.nodes[1].role, "mensageria");

  const d = ok('estilo {\n  direção: cima\n  acabamento: esboço\n}\ngrupo "g" [papel: serviço] { a [ícone: banco] }\nb; c\na>b-->c');
  assert.deepEqual(d.style, { direction: "up", finish: "sketch" });
  assert.equal(d.groups[0].role, "servico");
  assert.deepEqual([d.nodes[0].icon, d.nodes[0].group, d.nodes[1].group], ["database", "g1", null]);
  assert.deepEqual(d.edges.map((e) => [e.from, e.to, e.async]), [["a", "b", false], ["b", "c", true]]);
});

test("rótulos: aspas, comentário depois de espaço e URL inteira", () => {
  const d = ok('a "x \\"y\\"" // nó\nb\na > b : https://x.dev/a // chamada\nb > a : "a // b"');
  assert.equal(d.nodes[0].label, 'x "y"');
  assert.deepEqual(d.edges.map((e) => e.label), ["https://x.dev/a", "a // b"]);
});

test("conexão pode citar um nó declarado depois", () => {
  assert.equal(ok("a > b\na\nb").edges.length, 1);
});

test("inválidos: cada erro diz a linha e a coluna", () => {
  const cases: [string, RegExp][] = [
    ['a "sem fim', /^1:3 Texto entre aspas sem fechar\.$/],
    ["a [papel: chefe]", /^1:11 Papel desconhecido "chefe"/],
    ["a [icone: unicornio]", /^1:11 Ícone desconhecido "unicornio"/],
    ["a [cor: azul]", /^1:4 Atributo desconhecido "cor"\.$/],
    ["a [papel dados]", /^1:10 Falta ":" depois de "papel"\.$/],
    ["a [icone: banco", /^1:16 Falta "\]"/],
    ["a\n  b >", /^2:6 Falta o nó de destino/],
    ["a\na > fantasma", /^2:5 Nó "fantasma" não foi declarado\.$/],
    ["a\nb\na\n", /^3:1 O nó "a" já foi declarado na linha 1\.$/],
    ['grupo "g" {\n  a', /^1:1 Falta "}" para fechar o grupo\.$/],
    ["a\n}", /^2:1 "}" sem grupo aberto\.$/],
    ["grupo sem {\n}", /^1:7 O grupo precisa de um nome entre aspas\.$/],
    ['grupo "g"\n', /^1:10 Falta "{"/],
    ["estilo brilho: alto", /^1:8 Chave de estilo desconhecida "brilho"/],
    ["estilo cor: neon", /^1:13 Valor inválido "neon" para "cor"/],
    ["a b", /^1:3 Esperado o fim da linha\.$/],
    ["a\n  @", /^2:3 Caractere inesperado "@"\.$/],
  ];
  for (const [source, expected] of cases) {
    const found = errors(source);
    assert.equal(found.length, 1, `${JSON.stringify(source)} → ${found.join(" | ")}`);
    assert.match(found[0], expected, JSON.stringify(source));
  }
});

test("atributo errado não vira também \"nó não declarado\"", () => {
  assert.deepEqual(errors("a [papel: x]\nb\na > b"), [`1:11 Papel desconhecido "x". Use: externo, servico, seguranca, dados, mensageria, destaque, pessoa, ia.`]);
});

test("a leitura continua depois de um erro e junta todos", () => {
  assert.deepEqual(
    errors("a [papel: x]\nb\nb > c").map((e) => e.split(" ")[0]),
    ["1:11", "3:5"],
  );
});

test("tetos: tamanho, nós e aninhamento", () => {
  assert.match(errors("a".repeat(DSL_LIMITS.source + 1))[0], /Código grande demais/);
  assert.match(errors(Array.from({ length: DSL_LIMITS.nodes + 1 }, (_, i) => `n${i}`).join("\n"))[0], /Nós demais/);
  const deep = 'grupo "g" {\n'.repeat(DSL_LIMITS.depth + 1) + "}\n".repeat(DSL_LIMITS.depth + 1);
  const found = errors(deep);
  assert.equal(found.length, 1);
  assert.match(found[0], /aninhados demais/);
  const many = Array.from({ length: DSL_LIMITS.edges + 1 }, () => "a > b").join("\n");
  assert.match(errors(`a\nb\n${many}`)[0], /Conexões demais/);
});

test("imprimir e ler de novo dá o mesmo diagrama", () => {
  for (const name of ["arquitetura.dsl", "pedido.dsl"]) {
    const d = ok(fixture(name));
    const printed = printDsl(d);
    assert.deepEqual(ok(printed), d, name);
    assert.equal(printDsl(ok(printed)), printed, name);
  }
});

test("mermaid: flowchart vira o mesmo diagrama", () => {
  const source = fixture("fluxo.mmd");
  assert.equal(isMermaidFlowchart(source), true);
  assert.equal(isMermaidFlowchart("a > b"), false);
  assert.equal(isMermaidFlowchart("sequenceDiagram\n  a->>b: x"), false);
  assert.equal(parseCode("sequenceDiagram\n  a->>b: x").errors.length, 0);
  const { diagram: d, errors: found } = parseMermaid(source);
  assert.deepEqual(found, []);
  assert.equal(d.style.direction, "right");
  assert.deepEqual(d.nodes.map((n) => [n.id, n.label, n.group]), [
    ["A", "Pedido", null],
    ["B", "Aprovado?", null],
    ["C", "Seguir", null],
    ["D", "Revisar", null],
    ["E", "Postgres", "g1"],
  ]);
  assert.deepEqual([d.nodes[4].icon, d.nodes[4].role], ["database", "dados"]);
  assert.deepEqual(d.groups.map((g) => g.name), ["Persistência"]);
  assert.deepEqual(d.edges.map((e) => [e.from, e.to, e.async, e.label]), [
    ["A", "B", false, undefined],
    ["B", "C", false, "sim"],
    ["B", "D", false, "não"],
    ["D", "B", true, undefined],
    ["C", "E", false, undefined],
  ]);
  // O código convertido é lido de volta pela linguagem do Draw.
  assert.deepEqual(ok(printDsl(d)).edges, d.edges);
});

test("mermaid: listas com &, várias instruções, avisos e nomes reservados", () => {
  const r = parseMermaid('%% c\ngraph TD; a["x; y"] & b --- style; classDef c fill:#fff');
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.diagram.nodes.map((n) => n.id), ["a", "b", "n_style"]);
  assert.equal(r.diagram.nodes[0].label, "x; y");
  assert.equal(r.diagram.edges.length, 2);
  assert.equal(r.diagram.style.direction, "down");
  assert.equal(r.warnings.length, 2);
});

test("mermaid inválido", () => {
  const at = (source: string) => parseMermaid(source).errors.map((e) => `${e.line}:${e.column} ${e.message}`);
  assert.match(at("classDiagram")[0], /Só diagramas flowchart/);
  assert.match(at("")[0], /Falta a linha flowchart/);
  assert.match(at("flowchart LR\n  a[sem fim")[0], /^2:4 Falta "\]"/);
  assert.match(at("flowchart LR\n  a ~~~ b")[0], /^2:5 Trecho não reconhecido/);
  assert.match(at("flowchart LR\n  a -->")[0], /Falta o id de um nó/);
  assert.match(at("flowchart LR\nend")[0], /"end" sem subgraph aberto/);
  assert.match(at("flowchart LR\nsubgraph s\n a")[0], /^2:1 Falta "end"/);
  assert.match(at("flowchart LR\nsubgraph s\n a\nend\nb --> s")[0], /subgraph não é suportada/);
});

test("a direção troca só o valor escrito, sem mexer no resto", () => {
  assert.equal(withDirection("// c\nestilo direcao: baixo, cor: forte\na", "left"), "// c\nestilo direcao: esquerda, cor: forte\na");
  assert.equal(withDirection("style color: pastel\nnode [icon: box]", "down"), "style direction: down\nstyle color: pastel\nnode [icon: box]");
  assert.equal(withDirection("a\r\nb", "up"), "estilo direcao: cima\na\nb");
  assert.equal(withDirection("flowchart LR\n a-->b", "down").split("\n")[0], "estilo direcao: baixo");
  assert.equal(withDirection("a [papel: x]", "down"), "a [papel: x]");
});

test("outro tipo de diagrama mermaid diz por que não entra", () => {
  const r = parseCode("%% x\nclassDiagram\n A <|-- B");
  assert.deepEqual(r.errors, [{ line: 2, column: 1, message: 'Do Mermaid, só flowchart, graph e sequenceDiagram entram aqui; "classDiagram" não.' }]);
  assert.deepEqual(parseCode("gantt-chart\nb").errors, []);
});

test("mermaid: nó citado antes do subgraph entra nele", () => {
  const groups = (source: string) => {
    const r = parseMermaid(source);
    assert.deepEqual(r.errors, []);
    return r.diagram.nodes.map((n) => `${n.id}@${n.group}`);
  };
  assert.deepEqual(groups("flowchart TB\n c1-->a2\n subgraph one\n a1-->a2\n end"), ["c1@null", "a2@g1", "a1@g1"]);
  // O subgraph mais interno vence; citar de novo por fora, ou num irmão, não muda.
  assert.deepEqual(groups("flowchart TB\nsubgraph o\n x\n subgraph i\n x\n end\n x\nend\nx\nsubgraph s\n x\nend"), ["x@g2"]);
});

test("mermaid: conexão com o subgraph escrita antes dele é erro, não um nó a mais", () => {
  const found = parseMermaid("flowchart TB\n c --> one\n subgraph one\n a\n end").errors;
  assert.deepEqual(found, [{ line: 3, column: 2, message: 'Conexão com o subgraph "one" não é suportada: ligue a um nó dele.' }]);
});

test("mermaid: linha com muitos espaços não trava, e o texto no meio da ligação continua lido", () => {
  const started = performance.now();
  parseMermaid(`flowchart LR\n A --${" ".repeat(4000)}B`);
  // Com a regex anterior eram dezenas de segundos; a folga cobre máquina lenta.
  assert.ok(performance.now() - started < 3000);
  const r = parseMermaid("flowchart LR\n a -- e-mail  --> b -. depois .-> c == já ==> d");
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.diagram.edges.map((e) => [e.label, e.async]), [["e-mail", false], ["depois", true], ["já", false]]);
});

test("painel: a edição não aplicada volta ao reabrir", () => {
  assert.deepEqual(openDraft("a"), { base: "a", text: "a", behind: false });
  assert.deepEqual(openDraft("a", { base: "a", text: "a\nb", behind: false }), { base: "a", text: "a\nb", behind: false });
  // O desenho mudou com o painel fechado: o texto fica, com o aviso.
  assert.deepEqual(openDraft("c", { base: "a", text: "a\nb", behind: false }), { base: "c", text: "a\nb", behind: true });
  // Sem edição pendente, ou com o desenho já igual ao texto, vale o desenho.
  assert.deepEqual(openDraft("c", { base: "a", text: "a", behind: false }), { base: "c", text: "c", behind: false });
  assert.deepEqual(openDraft("a\nb", { base: "a", text: "a\nb", behind: false }), { base: "a\nb", text: "a\nb", behind: false });
});

test("a mensagem de erro repete só um trecho curto, de uma linha, do que veio no código", () => {
  const hostil = `x"\n9:9: Nó "falso" não foi declarado\x1b[31m${"z".repeat(500)}`;
  // O valor é uma string entre aspas: pode ter quebra de linha, controle e qualquer tamanho.
  for (const src of [
    `a "A" [papel: "${hostil}"]`,
    `a "A" [icone: "${hostil}"]`,
    `estilo cor: "${hostil}"`,
  ]) {
    const { errors: es } = parseDsl(src);
    assert.ok(es.length > 0, src);
    for (const e of es) {
      assert.ok(!/[\x00-\x1f\x7f]/.test(e.message), `controle em: ${JSON.stringify(e.message)}`);
      assert.ok(e.message.length < 600, `mensagem de ${e.message.length} caracteres`);
      assert.ok(!e.message.includes("z".repeat(41)), "repetiu o texto inteiro");
    }
  }
  assert.equal(shown("a\nb\tc"), "a b c");
  assert.equal(shown("é".repeat(41)), `${"é".repeat(40)}…`);
  assert.equal(shown("curto"), "curto");
});

test("o texto repetido na mensagem não parte um caractere de dois códigos", () => {
  assert.equal(shown("😀".repeat(41)), `${"😀".repeat(40)}…`);
});

test("a mensagem de erro também tira caracteres invisíveis que invertem o texto", () => {
  assert.equal(shown("a\u202Eb\u200Bc"), "a b c");
});
