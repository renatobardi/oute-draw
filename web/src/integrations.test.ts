import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import type { ApiCall } from "./api.ts";
import { CAUSES, CLIENTS, WAYS, baseline, callText, outcomeOf, refusalText, verdict, waysOf } from "./integrations.ts";

const guide = readFileSync(new URL("../../docs/agentes.md", import.meta.url), "utf8");
const call = (over: Partial<ApiCall>): ApiCall => ({ at: "2026-12-26T10:00:00.123456Z", tokenId: "t1", tokenName: "Kubo", userEmail: "", method: "POST", route: "/mcp", tool: "", sceneId: "", status: 200, durationMs: 1, ...over }) as ApiCall;
const any = () => true;

test("cada cliente tem ao menos uma forma, e cada passo é o do guia", () => {
  const flat = (s: string) => s.replace(/\s+/g, "");
  for (const c of CLIENTS) {
    assert.ok(waysOf(c).length, c.id);
    for (const way of c.checked) assert.ok(c.steps[way], `${c.id} diz que conferiu ${way}, que não tem passos`);
    for (const way of waysOf(c))
      for (const s of c.steps[way]!("https://draw.oute.pro"))
        // O pedido em português e o cabeçalho com token literal são escritos de outro jeito no guia.
        if (s.code && way !== "rest" && !s.code.includes("Bearer draw_…") && !s.code.includes("${env:")) assert.ok(flat(guide).includes(flat(s.code)), `${c.id}/${way}: o guia não tem ${s.code}`);
  }
  assert.deepEqual(WAYS.map((w) => w.id).sort(), Object.keys(CAUSES).sort());
});

test("o que a tela chama de conferido é o que a matriz do guia diz", () => {
  const row = (name: string) => guide.split("\n").find((l) => l.startsWith(`| ${name}`))!.split("|").map((x) => x.trim());
  for (const [id, name] of [["claude-code", "Claude Code |"], ["codex", "Codex (CLI)"], ["pi", "Pi |"], ["claude", "Claude (app e web)"], ["antigravity", "Antigravity"], ["manus", "Manus"], ["cursor", "Cursor"], ["devin-cli", "Devin (CLI)"], ["devin-desktop", "Devin Desktop"]]) {
    const [, , , oauth, token] = row(name);
    const checked = CLIENTS.find((c) => c.id === id)!.checked;
    assert.equal(checked.includes("oauth"), oauth.startsWith("Sim"), `${id} oauth`);
    assert.equal(checked.includes("token"), token.startsWith("Sim"), `${id} token`);
  }
});

test("nenhum trecho traz um token: só a variável ou o marcador", () => {
  for (const c of CLIENTS)
    for (const way of waysOf(c)) for (const s of c.steps[way]!("https://x.test")) assert.doesNotMatch(s.code ?? "", /draw_[A-Za-z0-9_-]{5,}/, c.id);
});

test("o teste espera, conecta com a primeira chamada aceita e diz o que foi chamado", () => {
  const old = [call({ at: "2026-12-26T09:00:00Z", tool: "list_scenes" })];
  const before = baseline(old);
  assert.deepEqual(verdict(old, before, any), { state: "waiting" });
  assert.deepEqual(verdict([], before, any), { state: "waiting" });
  const hello = call({});
  assert.deepEqual(verdict([hello, ...old], before, any), { state: "connected", call: hello });
  // A ferramenta diz mais que o primeiro contato.
  const tool = call({ at: "2026-12-26T10:00:01Z", tool: "list_scenes" });
  const got = verdict([call({ at: "2026-12-26T10:00:02Z" }), tool, hello, ...old], before, any);
  assert.equal(got.state === "connected" && got.call, tool);
  // O pedido que falhou com a credencial valendo também prova a conexão.
  assert.equal(verdict([call({ route: "/api/v1/scenes/{id}", method: "GET", status: 404 })], before, any).state, "connected");
});

test("recusada por escopo ou papel aparece com o motivo, e deixa de aparecer quando uma vale", () => {
  const no = call({ route: "/api/v1/scenes", status: 403 });
  assert.deepEqual(verdict([no], new Set(), any), { state: "refused", call: no });
  assert.match(refusalText(403), /escopo/);
  assert.match(refusalText(401), /vencido|revogado/);
  assert.equal(verdict([no, call({ tool: "whoami" })], new Set(), any).state, "connected");
});

test("chamada de outra conexão, e a pergunta por eventos do MCP, não contam", () => {
  assert.equal(verdict([call({ tokenId: "outro" })], new Set(), (c) => c.tokenId === "t1").state, "waiting");
  assert.equal(verdict([call({ method: "GET", status: 405 })], new Set(), any).state, "waiting");
});

test("o que cada resposta quer dizer, e o nome de cada chamada", () => {
  assert.deepEqual([200, 202, 401, 403, 404, 409, 422, 500].map(outcomeOf), ["accepted", "accepted", "refused", "refused", "failed", "failed", "failed", "failed"]);
  assert.equal(callText(call({ tool: "create_scene" })), "ferramenta create_scene");
  assert.equal(callText(call({})), "primeiro contato pelo MCP");
  assert.equal(callText(call({ method: "GET", route: "/api/v1/me" })), "GET /api/v1/me");
  assert.equal(callText(call({ route: "(none)" })), "endereço que não existe na API");
});

test("Devin Desktop é app de janela: o passo da variável não manda usar o terminal do cliente", () => {
  const steps = CLIENTS.find((c) => c.id === "devin-desktop")!.steps.token!("https://x.test");
  const env = steps.find((s) => s.code?.startsWith("export DRAW_TOKEN"))!;
  assert.doesNotMatch(env.text, /terminal em que o cliente roda/);
  assert.match(env.text, /app/);
  assert.match(env.text, /documentação não diz/);
  assert.doesNotMatch(env.text, /por exemplo|a partir deste terminal/);
  assert.doesNotMatch(guide.split("## Devin Desktop")[1].split("\n## ")[0].replace(/\s+/g, " "), /por exemplo, abra o app/);
  assert.match(guide.split("## Devin Desktop")[1].split("\n## ")[0].replace(/\s+/g, " "), /documentação não diz de onde ele lê a variável/);
});
