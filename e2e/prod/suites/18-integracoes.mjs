// Integrações: conectar um agente com token, e autorizar um aplicativo por OAuth. O "aplicativo" é o próprio
// roteiro: ele se registra, manda a pessoa à tela de autorização e troca o código pelo acesso.
import { createHash, randomBytes } from "node:crypto";
import { assert } from "../lib/harness.mjs";
import { purge, scene, sidebar } from "../lib/app.mjs";

const tokens = async (run) => (await run.api("GET", run.w("/api/tokens"))).json ?? [];
const revoke = async (run, id) => {
  const r = await run.api("DELETE", run.w(`/api/tokens/${id}`));
  assert.ok([204, 200, 404].includes(r.status), `revogar respondeu ${r.status}`);
};
const b64url = (buf) => buf.toString("base64url");

/** Uma ferramenta do MCP, chamada como um agente chama. */
const mcp = (run, ctx, token, name, args = {}) =>
  run.api("POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, {
    ctx,
    headers: { Accept: "application/json, text/event-stream", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });

// O endereço de volta do aplicativo: nesta máquina, e o navegador nem chega a sair, porque a rota responde aqui.
const BACK = "http://127.0.0.1:9/e2e-volta";

export default {
  id: "18-integracoes",
  title: "Integrações: conectar um agente e autorizar um aplicativo",
  tests: {
    "Página Integrações: passo a passo, teste de conexão e revogar": async (t, run) => {
      const page = await t.open();
      const anon = await t.guest();
      const main = page.getByRole("main");
      const NAME = "E2E integração";
      await t.step("abrir pela barra lateral: como funciona, formas de conectar e nenhuma conexão", async () => {
        await sidebar(page, "Integrações").click();
        await page.waitForURL(/\/integracoes$/);
        await t.see(page.getByRole("heading", { level: 1, name: "Integrações" }));
        for (const name of ["Como funciona", "Formas de conectar", "Passo a passo", "Suas conexões"]) await t.see(main.getByRole("heading", { level: 2, name }));
        await t.see(main.getByText("Nenhum agente conectado ainda."));
        await t.shot(page, "integrações, sem conexão");
      });
      const agent = main.getByRole("combobox", { name: "Qual é o seu agente?" });
      const way = main.getByRole("combobox", { name: "Como conectar" });
      await t.step("cada agente da lista mostra passos com o endereço deste Draw", async () => {
        const options = await agent.locator("option").allInnerTexts();
        assert.ok(options.length >= 5, `a lista tem só ${options.length} agentes`);
        for (const label of options) {
          await agent.selectOption({ label });
          const steps = main.getByRole("listitem").filter({ has: page.locator("code") });
          await t.see(steps);
          const text = await main.innerText();
          assert.ok(text.includes(`${run.cfg.base}/mcp`) || text.includes(`${run.cfg.base}/llms.txt`), `os passos de ${label} não citam o endereço deste Draw`);
        }
      });
      await t.step("“Agente sem MCP” só oferece a API REST", async () => {
        await agent.selectOption({ label: "Agente sem MCP" });
        assert.ok(await way.isDisabled());
        assert.deepEqual(await way.locator("option").allInnerTexts(), ["Token na API REST"]);
      });
      let token;
      await t.step("Claude Code com token: criar o token no próprio passo a passo", async () => {
        await agent.selectOption({ label: "Claude Code" });
        await way.selectOption({ label: "Token no MCP" });
        await main.getByRole("button", { name: "Criar token", exact: true }).click();
        const d = page.getByRole("dialog", { name: "Novo token de API" });
        await d.getByRole("textbox", { name: "Nome" }).fill(NAME);
        await d.getByRole("combobox", { name: "Validade" }).selectOption({ label: "7 dias" });
        await d.getByRole("button", { name: "Criar token" }).click();
        const made = page.getByRole("dialog", { name: "Token criado" });
        const secret = run.secret((await made.locator("code").first().innerText()).trim());
        const row = (await tokens(run)).find((x) => x.name === NAME);
        token = { secret, id: row.id, entry: run.created("token de API", NAME, () => revoke(run, row.id)) };
        await made.getByRole("button", { name: "Já copiei" }).click();
        await t.see(main.getByText(`Criado: ${NAME}.`));
      });
      const start = async (name) => {
        // O teste compara com as chamadas que já havia: só vale chamar depois que ele as leu.
        const first = page.waitForResponse((r) => r.url().includes("/tokens/calls") && r.ok());
        await main.getByRole("button", { name, exact: true }).click();
        await t.see(main.getByText("Aguardando a primeira chamada…"));
        await first;
        await page.waitForTimeout(300);
      };
      await t.step("“Parar de esperar” diz o que conferir", async () => {
        await start("Começar o teste");
        await main.getByRole("button", { name: "Parar de esperar" }).click();
        await t.see(main.getByText("Nenhuma chamada chegou. Confira:"));
        await t.shot(page, "teste de conexão sem chamada");
      });
      await t.step("o agente chama pelo MCP, e a página diz “Conectado”", async () => {
        await start("Testar de novo");
        const r = await mcp(run, anon, token.secret, "list_scenes");
        assert.equal(r.status, 200, `a chamada pelo MCP respondeu ${r.status}: ${r.text.slice(0, 200)}`);
        await t.see(main.getByText("Conectado."), "a página não reconheceu a chamada");
        await t.see(main.getByText(new RegExp(`${NAME} chamou: ferramenta list_scenes`)));
        await t.shot(page, "agente conectado");
      });
      await t.step("a conexão aparece em “Suas conexões”, com a última chamada aceita", async () => {
        await t.see(main.getByRole("listitem").filter({ hasText: NAME }).filter({ hasText: /Última chamada: aceita/ }));
      });
      await t.step("“Ver tokens, chamadas e revogar” leva à lista; revogar vale na hora", async () => {
        await main.getByRole("button", { name: "Ver tokens, chamadas e revogar" }).click();
        await page.waitForURL(/\/tokens$/);
        await page.getByRole("button", { name: `Revogar ${NAME}` }).click();
        await page.getByRole("dialog").getByRole("button", { name: "Revogar token" }).click();
        await t.until(async () => (await mcp(run, anon, token.secret, "list_scenes")).status === 401, "o token continua valendo no MCP depois de revogado");
        run.deleted(token.entry);
        await sidebar(page, "Integrações").click();
        await t.see(main.getByText("Nenhum agente conectado ainda."));
      });
    },
    "Autorizar um aplicativo por OAuth: recusar, permitir só leitura, renovar e revogar": async (t, run) => {
      const app = await t.guest();
      const s = await scene(run, "E2E visto pelo aplicativo");
      const form = (path, fields) => run.api("POST", path, undefined, { ctx: app, raw: new URLSearchParams(fields).toString(), headers: { "Content-Type": "application/x-www-form-urlencoded" } });
      let meta;
      await t.step("sem acesso, o MCP recusa e diz onde pedir a conexão", async () => {
        const r = await mcp(run, app, "", "list_scenes");
        assert.equal(r.status, 401, `o MCP sem acesso respondeu ${r.status}`);
        assert.match(r.headers["www-authenticate"] ?? "", /resource_metadata=/);
        meta = (await run.api("GET", "/.well-known/oauth-authorization-server", undefined, { ctx: app })).json;
        assert.equal(meta?.issuer, run.cfg.base);
        assert.deepEqual(meta.code_challenge_methods_supported, ["S256"]);
        const resource = (await run.api("GET", "/.well-known/oauth-protected-resource", undefined, { ctx: app })).json;
        assert.equal(resource?.resource, `${run.cfg.base}/mcp`);
      });
      const path = (url) => new URL(url).pathname;
      const register = (body) => run.api("POST", path(meta.registration_endpoint), body, { ctx: app });
      const NAME = "E2E aplicativo";
      let clientId;
      await t.step("o aplicativo se registra; um endereço de volta perigoso é recusado", async () => {
        const bad = await register({ client_name: "E2E hostil", redirect_uris: ["javascript:alert(1)"] });
        assert.equal(bad.status, 400, `o registro com javascript: respondeu ${bad.status}`);
        const r = await register({ client_name: `${NAME} <img src=x onerror=window.__e2e_xss=1>`, redirect_uris: [BACK] });
        assert.equal(r.status, 201, `o registro respondeu ${r.status}: ${r.text.slice(0, 200)}`);
        clientId = r.json.client_id;
      });

      /** A tela de autorização, aberta como o aplicativo a abre, e a resposta que volta para ele. */
      const ask = async (over = {}) => {
        const verifier = b64url(randomBytes(32));
        const state = b64url(randomBytes(12));
        const q = new URLSearchParams({ client_id: clientId, redirect_uri: BACK, response_type: "code", state, code_challenge: b64url(createHash("sha256").update(verifier).digest()), code_challenge_method: "S256", scope: "read write", ...over });
        const page = await t.open(null);
        let back;
        const answered = new Promise((ok) => (back = ok));
        await page.route(`${BACK}**`, (route) => {
          back(new URL(route.request().url()).searchParams);
          return route.fulfill({ contentType: "text/html", body: "<title>Aplicativo do teste</title><p>De volta ao aplicativo do teste.</p>" });
        });
        await page.goto(run.url(`${path(meta.authorization_endpoint)}?${q}`), { waitUntil: "domcontentloaded" });
        const answer = () => t.until(() => Promise.race([answered, new Promise((ok) => setTimeout(ok, 200))]), "a resposta não voltou para o aplicativo");
        return { page, verifier, state, answer };
      };
      const heading = (page) => page.getByRole("heading", { level: 1, name: "Conectar um aplicativo ao Draw" });
      /** Antes de escolher o workspace do teste, a tela pode mostrar o nome de outro: sem captura até aí. */
      const choose = async (page) => {
        const select = page.getByRole("combobox", { name: "Workspace" });
        if (await select.count()) await select.selectOption(run.slug);
        else await t.see(page.getByText(run.workspaceName));
        t.allowShots();
      };

      await t.step("pedido com endereço de volta que não foi registrado não abre, e nada volta para ele", async () => {
        t.noShots();
        const { page } = await ask({ redirect_uri: "https://example.com/outro-lugar" });
        await t.see(page.getByRole("heading", { level: 1, name: "Este pedido de conexão não abre" }));
        assert.ok(page.url().startsWith(run.cfg.base), "a tela levou a um endereço não registrado");
        await page.close();
      });
      await t.step("a tela diz quem pede e para onde volta; o nome do aplicativo é só texto", async () => {
        const { page, state, answer } = await ask();
        await t.see(heading(page));
        await choose(page);
        await t.see(page.getByText(new RegExp(`${NAME} <img`)));
        assert.equal(await page.evaluate(() => window.__e2e_xss), undefined, "o nome do aplicativo rodou na página");
        assert.equal(await page.locator('img[src="x"]').count(), 0, "o nome do aplicativo virou HTML");
        await t.see(page.getByText("127.0.0.1:9"));
        assert.equal(await page.getByRole("checkbox", { name: /^Comentar/ }).count(), 0, "a tela oferece um acesso que o aplicativo não pediu");
        await t.shot(page, "autorizar um aplicativo");
        for (const name of [/^Ler/, /^Escrever/]) await page.getByRole("checkbox", { name }).uncheck();
        assert.ok(await page.getByRole("button", { name: "Autorizar", exact: true }).isDisabled(), "Autorizar está ligado sem nenhum acesso marcado");
        await page.getByRole("button", { name: "Recusar", exact: true }).click();
        const got = await answer();
        assert.equal(got.get("error"), "access_denied");
        assert.equal(got.get("code"), null, "a recusa entregou um código");
        assert.equal(got.get("state"), state);
        assert.equal((await tokens(run)).filter((x) => x.client && !x.revokedAt).length, 0, "a recusa criou uma conexão");
        await page.close();
      });

      const redeem = (code, verifier) => form(path(meta.token_endpoint), { grant_type: "authorization_code", code, client_id: clientId, redirect_uri: BACK, code_verifier: verifier });
      const allow = async () => {
        t.noShots();
        const a = await ask();
        await t.see(heading(a.page));
        await choose(a.page);
        await a.page.getByRole("checkbox", { name: /^Escrever/ }).uncheck();
        await a.page.getByRole("button", { name: "Autorizar", exact: true }).click();
        const got = await a.answer();
        assert.equal(got.get("state"), a.state);
        assert.equal(got.get("iss"), run.cfg.base);
        await a.page.close();
        return { code: run.secret(got.get("code")), verifier: a.verifier };
      };
      await t.step("quem pega o código sem ser o aplicativo que pediu não ganha acesso", async () => {
        const { code } = await allow();
        assert.ok(code, "a autorização não trouxe um código");
        const r = await redeem(code, b64url(randomBytes(32)));
        assert.equal(r.status, 400, `a troca com a prova errada respondeu ${r.status}`);
        assert.equal(r.json?.error, "invalid_grant");
      });
      let grant;
      let entry;
      let id;
      await t.step("autorizar só a leitura: o aplicativo troca o código pelo acesso", async () => {
        const { code, verifier } = await allow();
        const r = await redeem(code, verifier);
        assert.equal(r.status, 200, `a troca do código respondeu ${r.status}`);
        grant = r.json;
        run.secret(grant.access_token);
        run.secret(grant.refresh_token);
        assert.equal(grant.scope, "read", `o acesso entregue foi “${grant.scope}”, e não só leitura`);
        id = (await tokens(run)).find((x) => x.client && !x.revokedAt)?.id;
        assert.ok(id, "a conexão não aparece na lista de tokens");
        entry = run.created("conexão de aplicativo", NAME, () => revoke(run, id));
      });
      await t.step("o aplicativo lê os desenhos deste workspace, e não cria", async () => {
        const list = await mcp(run, app, grant.access_token, "list_scenes");
        assert.equal(list.status, 200);
        assert.ok(list.text.includes(s.id), "o aplicativo não vê o desenho do workspace autorizado");
        const w = await run.api("POST", "/api/v1/scenes", { title: "E2E não devia existir" }, { ctx: app, headers: { Authorization: `Bearer ${grant.access_token}` } });
        assert.equal(w.status, 403, `o aplicativo só de leitura criou um desenho (status ${w.status})`);
      });
      await t.step("renovar troca o acesso, e o anterior deixa de valer", async () => {
        const old = grant.access_token;
        const r = await form(path(meta.token_endpoint), { grant_type: "refresh_token", refresh_token: grant.refresh_token, client_id: clientId });
        assert.equal(r.status, 200, `renovar respondeu ${r.status}`);
        grant = r.json;
        run.secret(grant.access_token);
        run.secret(grant.refresh_token);
        assert.notEqual(grant.access_token, old);
        assert.equal((await mcp(run, app, grant.access_token, "list_scenes")).status, 200);
        assert.equal((await mcp(run, app, old, "list_scenes")).status, 401, "o acesso anterior continua valendo depois de renovar");
      });
      const page = await t.open("/integracoes");
      await t.step("Integrações mostra o aplicativo como “autorizado”, e a auditoria registra", async () => {
        const row = page.getByRole("main").getByRole("listitem").filter({ hasText: NAME });
        await t.see(row.getByText("autorizado", { exact: true }));
        await t.shot(page, "aplicativo autorizado em integrações");
        const events = (await run.api("GET", run.w("/api/audit"))).json.events;
        assert.ok(events.some((e) => e.action === "oauth.authorized"), "a trilha não tem a autorização do aplicativo");
      });
      await t.step("revogar pela tela tira o acesso na hora, e renovar não o traz de volta", async () => {
        await page.getByRole("button", { name: "Ver tokens, chamadas e revogar" }).click();
        await page.getByRole("button", { name: new RegExp(`^Revogar ${NAME}`) }).click();
        await page.getByRole("dialog").getByRole("button", { name: "Revogar conexão" }).click();
        await t.until(async () => (await mcp(run, app, grant.access_token, "list_scenes")).status === 401, "o aplicativo continua com acesso depois de revogado");
        run.deleted(entry);
        const r = await form(path(meta.token_endpoint), { grant_type: "refresh_token", refresh_token: grant.refresh_token, client_id: clientId });
        assert.equal(r.status, 400, `renovar uma conexão revogada respondeu ${r.status}`);
      });
      await purge(run, s.id);
      run.deleted(s.entry);
      run.note("O registro do aplicativo de teste (nome e endereço de volta, sem acesso nenhum) não tem como ser apagado pela tela: o servidor o remove sozinho, até 30 dias depois de a última conexão dele sair.");
    },
  },
};
