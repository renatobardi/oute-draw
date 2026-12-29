import assert from "node:assert/strict";
import { test } from "node:test";

import { found, pickCollections, pickMembers, pickTokens, tokenState } from "./search.ts";

test("a busca ignora acento e caixa, nos dois sentidos", () => {
  for (const [text, query] of [
    ["Arquitetura de Integração", "integracao"],
    ["Arquitetura de Integracao", "INTEGRAÇÃO"],
    ["ÁGUA", "agua"],
    ["agua", "Água"],
    ["João Pão", "joao pao"],
    ["Zürich", "zurich"],
    // Acento escrito à parte (NFD), como um nome colado do macOS.
    ["Jose\u0301", "josé"],
    ["Qualquer coisa", ""],
    ["Qualquer coisa", "   "],
    ["  com espaço em volta da busca", "  espaço  "],
  ]) {
    assert.ok(found(query, text), `${JSON.stringify(query)} em ${JSON.stringify(text)}`);
  }
  assert.ok(!found("x", "Arquitetura"));
  assert.ok(!found(".*", "Arquitetura"), "o que se digita é texto, não expressão");
  assert.ok(!found("a", ""));
});

test("coleções: por nome, na ordem em que vieram", () => {
  const list = [{ name: "Produção" }, { name: "Arquitetura" }, { name: "PRODUTO" }];
  assert.deepEqual(pickCollections(list, "produ"), [{ name: "Produção" }, { name: "PRODUTO" }]);
  assert.deepEqual(pickCollections(list, "cao"), [{ name: "Produção" }]);
  assert.deepEqual(pickCollections(list, ""), list);
  assert.deepEqual(pickCollections(list, "nada"), []);
});

const member = (name: string, email: string, role: "owner" | "admin" | "editor" | "viewer", joinedAt: string) => ({ name, email, role, joinedAt });
const members = [
  member("Érica", "erica@exemplo.test", "editor", "2026-03-01T00:00:00Z"),
  member("bruno", "bruno@exemplo.test", "owner", "2026-01-01T00:00:00Z"),
  member("Ana", "ana.souza@exemplo.test", "viewer", "2026-02-01T00:00:00Z"),
];
const names = (l: { name: string }[]) => l.map((m) => m.name);

test("membros: busca por nome e por e-mail, sem acento nem caixa", () => {
  assert.deepEqual(names(pickMembers(members, { query: "ERICA", role: "", sort: "name" })), ["Érica"]);
  assert.deepEqual(names(pickMembers(members, { query: "Souza", role: "", sort: "name" })), ["Ana"]);
  assert.deepEqual(names(pickMembers(members, { query: "exemplo", role: "", sort: "name" })), ["Ana", "bruno", "Érica"]);
  assert.deepEqual(pickMembers(members, { query: "zzz", role: "", sort: "name" }), []);
});

test("membros: filtro por papel e ordem por nome ou por entrada", () => {
  assert.deepEqual(names(pickMembers(members, { query: "", role: "editor", sort: "name" })), ["Érica"]);
  assert.deepEqual(names(pickMembers(members, { query: "", role: "admin", sort: "name" })), []);
  assert.deepEqual(names(pickMembers(members, { query: "", role: "", sort: "name" })), ["Ana", "bruno", "Érica"]);
  assert.deepEqual(names(pickMembers(members, { query: "", role: "", sort: "joined" })), ["Érica", "Ana", "bruno"]);
  assert.deepEqual(names(members), ["Érica", "bruno", "Ana"], "a lista de quem chama não muda de ordem");
  // Sem nome, o e-mail vale como nome na ordem.
  const unnamed = [member("Zeca", "zeca@x.test", "viewer", ""), member("", "bia@x.test", "viewer", "")];
  assert.deepEqual(pickMembers(unnamed, { query: "", role: "", sort: "name" }).map((m) => m.email), ["bia@x.test", "zeca@x.test"]);
});

const now = Date.parse("2026-12-29T12:00:00Z");
const token = (name: string, createdAt: string, lastUsedAt: string | null, extra: { revokedAt?: string; expiresAt?: string } = {}) => ({
  name,
  createdAt,
  lastUsedAt,
  revokedAt: extra.revokedAt ?? null,
  expiresAt: extra.expiresAt ?? "2027-06-01T00:00:00Z",
});
const tokens = [
  token("Cópia noturna", "2026-10-01T00:00:00Z", "2026-12-20T00:00:00Z"),
  token("agente", "2026-12-01T00:00:00Z", null),
  token("Antigo", "2026-01-01T00:00:00Z", "2026-12-28T00:00:00Z", { expiresAt: "2026-06-01T00:00:00Z" }),
  token("Revogado e vencido", "2026-11-01T00:00:00Z", "2026-02-01T00:00:00Z", { revokedAt: "2026-11-02T00:00:00Z", expiresAt: "2026-11-03T00:00:00Z" }),
];

test("tokens: o estado é revogado antes de vencido, e vencido no instante do fim", () => {
  assert.deepEqual(tokens.map((t) => tokenState(t, now)), ["ativo", "ativo", "vencido", "revogado"]);
  assert.equal(tokenState(token("x", "", null, { expiresAt: "2026-12-29T12:00:00Z" }), now), "vencido");
  assert.equal(tokenState(token("x", "", null, { expiresAt: "2026-12-29T12:00:01Z" }), now), "ativo");
});

test("tokens: busca por nome, filtro por estado e ordem por criação ou último uso", () => {
  const pick = (query: string, state: "" | "ativo" | "revogado" | "vencido", sort: "created" | "used") => names(pickTokens(tokens, { query, state, sort }, now));
  assert.deepEqual(pick("copia", "", "created"), ["Cópia noturna"]);
  assert.deepEqual(pick("ANT", "", "created"), ["Antigo"]);
  // O revogado continua no fim da lista, como o servidor já mandava.
  assert.deepEqual(pick("", "", "created"), ["agente", "Cópia noturna", "Antigo", "Revogado e vencido"]);
  // Nunca usado vai depois dos usados.
  assert.deepEqual(pick("", "", "used"), ["Antigo", "Cópia noturna", "agente", "Revogado e vencido"]);
  assert.deepEqual(pick("", "ativo", "created"), ["agente", "Cópia noturna"]);
  assert.deepEqual(pick("", "vencido", "created"), ["Antigo"]);
  assert.deepEqual(pick("", "revogado", "created"), ["Revogado e vencido"]);
  assert.deepEqual(pick("agente", "revogado", "created"), []);
});
