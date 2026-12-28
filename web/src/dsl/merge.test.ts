// As contas de três pontas da conversa (#561): as operações da IA sobre um desenho que mudou enquanto ela respondia, e o
// "desfaz" que tira só o que a mudança fez.
import assert from "node:assert/strict";
import { test } from "node:test";

import { parseCode, printDsl } from "./index.ts";
import { rebaseOps, revertDiagram } from "./merge.ts";

const BASE = `navegador "Navegador"
grupo "Servidor" papel: servico {
  api "API" [legenda: "Go"]
  auth "Auth"
}
db "Postgres" [papel: dados]

navegador > api : HTTPS
api > auth
api > db : SQL
`;
const d = (code: string) => {
  const r = parseCode(code);
  assert.deepEqual(r.errors, [], code);
  return r.diagram;
};
const edit = (code: string, ...pairs: [string, string][]) => pairs.reduce((c, [a, b]) => (assert.ok(c.includes(a), a), c.replace(a, b)), code);
const rebase = (now: string, ops: unknown[], asked = BASE) => {
  const r = rebaseOps(d(asked), d(now), { ops });
  return r.ok ? printDsl(r.diagram) : r.why;
};
const revert = (after: string, now: string, before = BASE) => printDsl(revertDiagram(d(before), d(after), d(now)));

test("sem ninguém mexer, as operações valem como no servidor", () => {
  assert.match(rebase(BASE, [{ op: "update_node", id: "api", label: "Gateway" }]), /api "Gateway"/);
  assert.equal(rebase(BASE, [{ op: "update_node", id: "nada", label: "x" }]), "refused");
  assert.equal(rebase(BASE, [{ op: "explode" }]), "refused");
});

test("o que outra pessoa mudou em outro lugar fica, e a mudança entra por cima do desenho novo", () => {
  const now = edit(BASE, ['db "Postgres"', 'db "MySQL"'], ["api > auth", "api > auth\nauth > db"]);
  const out = rebase(now, [{ op: "add_node", id: "redis", label: "Redis" }, { op: "add_edge", from: "api", to: "redis" }]);
  assert.match(out, /db "MySQL"/);
  assert.match(out, /auth > db/);
  assert.match(out, /api > redis/);
});

test("o que a operação muda ou tira foi mudado por alguém: nada é aplicado", () => {
  const cases: [string, unknown[]][] = [
    [edit(BASE, ['api "API"', 'api "Gateway"']), [{ op: "update_node", id: "api", label: "Porta" }]],
    [edit(BASE, ['db "Postgres" [papel: dados]', 'db "Postgres" [papel: externo]']), [{ op: "remove_node", id: "db" }]],
    // Alguém ligou outra coisa ao nó: tirá-lo levaria a ligação nova.
    [edit(BASE, ["api > auth", "api > auth\nauth > db"]), [{ op: "remove_node", id: "db" }]],
    [edit(BASE, ["api > db : SQL", "api > db : leitura"]), [{ op: "remove_edge", from: "api", to: "db" }]],
    [edit(BASE, ["api > auth\n", ""]), [{ op: "update_edge", from: "api", to: "auth", async: true }]],
    [edit(BASE, ["api > auth\n", ""]), [{ op: "remove_edge", from: "api", to: "db", index: 3 }]],
    [edit(BASE, ['grupo "Servidor"', 'grupo "Host"']), [{ op: "update_group", id: "g1", role: "externo" }]],
    [edit(BASE, ['  auth "Auth"\n', '  auth "Auth"\n  novo "Novo"\n']), [{ op: "remove_group", id: "g1" }]],
    [edit(BASE, ['db "Postgres" [papel: dados]\n', 'db "Postgres" [papel: dados]\nredis "Outro"\n']), [{ op: "add_node", id: "redis" }]],
    ['x "X"\n', [{ op: "add_edge", from: "api", to: "db" }]],
  ];
  for (const [now, ops] of cases) assert.equal(rebase(now, ops), "changed", JSON.stringify(ops));
});

test("entrou um grupo antes, e as chaves andaram: a operação acha o grupo pelo nome, não pela chave", () => {
  const now = `grupo "Novo" {\n  n "N"\n}\n${BASE}`;
  const out = d(rebase(now, [{ op: "update_group", id: "g1", name: "Host" }, { op: "add_node", id: "x", group: "g1" }]));
  assert.deepEqual(out.groups.map((g) => g.name), ["Novo", "Host"]);
  assert.equal(out.nodes.find((n) => n.id === "x")!.group, out.groups[1].key);
});

test("o nó posto entre dois entra no código antes do destino; o que só sai de um fica no fim", () => {
  const middle = [{ op: "remove_edge", from: "api", to: "db" }, { op: "add_node", id: "redis" }, { op: "add_edge", from: "api", to: "redis" }, { op: "add_edge", from: "redis", to: "db" }];
  assert.match(rebase('a "A"\nb "B"\nc "C"\na > b > c\n', [{ op: "add_node", id: "x" }, { op: "add_edge", from: "a", to: "x" }, { op: "add_edge", from: "x", to: "c" }], 'a "A"\nb "B"\nc "C"\na > b > c\n'), /a "A"\nb "B"\nx\nc "C"/);
  assert.match(rebase(BASE, [{ op: "add_node", id: "x" }, { op: "add_edge", from: "db", to: "x" }]), /db "Postgres".*\nx\n/);
  assert.match(rebase(BASE, middle), /\nredis\ndb "Postgres"/);
});

const REDIS = edit(BASE, ['db "Postgres" [papel: dados]\n', 'db "Postgres" [papel: dados]\nredis "Redis" [papel: dados]\n'], ["api > db : SQL", "api > redis\nredis > db"]);

test("desfazer sem ninguém no meio volta ao código de antes, em cada tipo de mudança", () => {
  for (const after of [
    REDIS,
    edit(BASE, ['  auth "Auth"\n', ""], ["api > auth\n", ""]),
    edit(BASE, ['api "API" [legenda: "Go"]', 'api "Gateway" [papel: externo]']),
    edit(BASE, ["api > db : SQL", "api --> db"]),
    edit(BASE, ['grupo "Servidor" papel: servico', 'grupo "Backend"']),
    `navegador "Navegador"\napi "API" [legenda: "Go"]\nauth "Auth"\ndb "Postgres" [papel: dados]\n\nnavegador > api : HTTPS\napi > auth\napi > db : SQL\n`,
    edit(BASE, ['db "Postgres" [papel: dados]\n', 'grupo "Dados" {\n  db "Postgres" [papel: dados]\n}\n']),
  ]) assert.equal(revert(after, after), printDsl(d(BASE)), after);
});

test("desfazer tira só o que a mudança fez: o que outra pessoa fez no meio fica", () => {
  // Outra pessoa renomeou o banco, criou um nó, ligou-o ao Redis e pôs um grupo antes.
  const now = `grupo "Fora" {\n  fila "Fila"\n}\n${edit(REDIS, ['db "Postgres"', 'db "MySQL"'], ["redis > db", "redis > db\nfila > redis\nfila > api"])}`;
  const out = revert(REDIS, now);
  assert.doesNotMatch(out, /redis/);
  for (const kept of [/db "MySQL"/, /fila "Fila"/, /fila > api/, /api > db : SQL/, /grupo "Fora"/, /grupo "Servidor" papel: servico/]) assert.match(out, kept);
});

test("o campo que outra pessoa mudou depois não volta; os outros voltam", () => {
  const after = edit(BASE, ['api "API" [legenda: "Go"]', 'api "Gateway" [papel: externo, legenda: "Rust"]']);
  const out = revert(after, edit(after, ['api "Gateway"', 'api "Porta de entrada"']));
  assert.match(out, /api "Porta de entrada" \[legenda: "Go"\]/);
});

test("o nó que a mudança tirou volta com as ligações dele, e o grupo que ela criou sai sem levar o que outra pessoa pôs nele", () => {
  const cut = edit(BASE, ['db "Postgres" [papel: dados]\n', ""], ["api > db : SQL\n", ""]);
  const out = revert(cut, edit(cut, ['navegador "Navegador"', 'navegador "Browser"']));
  assert.match(out, /db "Postgres" \[papel: dados\]/);
  assert.match(out, /api > db : SQL/);
  assert.match(out, /navegador "Browser"/);

  const grouped = edit(BASE, ['db "Postgres" [papel: dados]\n', 'grupo "Dados" {\n  db "Postgres" [papel: dados]\n}\n']);
  const free = d(revert(grouped, edit(grouped, ['  db "Postgres"', '  s3 "S3"\n  db "Postgres"'])));
  assert.deepEqual(free.groups.map((g) => g.name), ["Servidor"]);
  assert.equal(free.nodes.find((n) => n.id === "s3")!.group, null);
});

test("notas e destaques que saíram com o nó voltam com ele", () => {
  const before = `${BASE}\ndestaque db, api: Caminho\nnota db: Só leitura\nnota: Geral\n`;
  const after = `${edit(BASE, ['db "Postgres" [papel: dados]\n', ""], ["api > db : SQL\n", ""])}\ndestaque api: Caminho\nnota: Geral\n`;
  const out = d(revert(after, after, before));
  assert.deepEqual(out.notes?.map((n) => n.text).sort(), ["Geral", "Só leitura"]);
  assert.deepEqual(out.highlights?.map((h) => [...h.nodes].sort()), [["api", "db"]]);
});

test("desfazer o primeiro diagrama esvazia, menos o que outra pessoa fez", () => {
  const empty = { ...d(""), nodes: [] };
  assert.equal(printDsl(revertDiagram(empty, d(BASE), d(BASE))).trim(), "");
  const mine = printDsl(revertDiagram(empty, d(BASE), d(`${BASE.replace('db "', 'meu "Meu"\ndb "')}`))).trim();
  assert.equal(mine, 'meu "Meu"');
});

// A entrada maior que a linguagem aceita: 300 nós e 600 ligações, todas de pontas repetidas. O teto é folgado: a mesma
// conta leva dezenas de milissegundos, e um layout desse tamanho leva segundos.
test("no teto da linguagem, juntar e desfazer ficam bem abaixo do tempo de um layout", () => {
  const nodes = Array.from({ length: 300 }, (_, i) => `n${i} "Nó ${i}"`);
  const edges = Array.from({ length: 600 }, (_, i) => `n${i % 3} > n${(i % 3) + 1}`);
  const big = `${nodes.join("\n")}\n${edges.join("\n")}\n`;
  const now = big.replace('n7 "Nó 7"', 'n7 "Outro"');
  const after = `${nodes.map((n, i) => (i % 2 ? n : n.replace("Nó", "No"))).join("\n")}\n${edges.slice(1).join("\n")}\n`;
  const ops = Array.from({ length: 50 }, (_, i) => ({ op: "remove_node", id: `n${i + 100}` }));
  const t = performance.now();
  assert.equal(rebaseOps(d(big), d(now), { ops }).ok, true);
  revertDiagram(d(big), d(after), d(after));
  const took = performance.now() - t;
  console.log(`juntar e desfazer com 300 nós e 600 ligações: ${Math.round(took)} ms`);
  assert.ok(took < 4000, `${took} ms`);
});
