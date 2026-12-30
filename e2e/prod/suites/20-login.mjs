// O login de verdade (#611): o oauth2-proxy da produção, com a imagem e a configuração do deploy/compose.yaml, e o
// Google de mentira de lib/google.mjs. Só roda no CI, onde o e2e/ci.sh sobe os dois; contra a produção o login é o do
// Google e a jornada é pulada. As outras suítes continuam pelo proxy do roteiro (lib/proxy.mjs).
import { assert } from "../lib/harness.mjs";
import { byType, canvasReady, closeStartCard, drag, purge, saved, scene, tool } from "../lib/app.mjs";

const OUTSIDE = "carla-e2e@exemplo.test"; // fora da lista de e-mails do proxy
const WEEK = 7 * 24 * 3600;

/** Os endereços do login do CI: com a lista fechada, com o login aberto e o do provedor falso. */
const addresses = (t, run) => {
  if (!run.cfg.local) t.skip("O login do Google de verdade fica fora do roteiro; o proxy com o Google de mentira só existe no CI.");
  if (!run.twoAccounts) t.skip("No app local (modo dev) não há proxy de login.");
  const { loginUrl: closed, loginOpenUrl: open, googleUrl: google } = run.cfg;
  assert.ok(closed && open && google, "o proxy de login do CI não está no ar: quem o sobe é o e2e/ci.sh");
  return { closed, open, google };
};

/** Na página do provedor falso, escolhe quem entra. */
const choose = async (page, google, email, { verified = true } = {}) => {
  await page.waitForURL((u) => u.origin === google && u.pathname === "/auth");
  await page.getByRole("textbox", { name: "E-mail", exact: true }).fill(email);
  await page.getByRole("checkbox", { name: "E-mail verificado" }).setChecked(verified);
  await page.getByRole("button", { name: "Continuar" }).click();
};

/** A pessoa pede um endereço sem sessão, clica em "Entrar com Google" e escolhe a conta. */
const signIn = async (t, run, { base, path, email = run.cfg.identity, ctx }) => {
  const { google } = addresses(t, run);
  const page = await t.open(null, { ctx });
  await page.goto(`${base}/login?rd=${encodeURIComponent(path)}`);
  await page.getByRole("button", { name: "Entrar com Google" }).click();
  await choose(page, google, email);
  return page;
};

const me = (page) =>
  page.evaluate(async () => {
    const r = await fetch("/api/me", { headers: { Accept: "application/json" } });
    return { status: r.status, body: await r.text() };
  });

/** O cookie da sessão do proxy (o do pedido de login, `_csrf`, não é sessão). */
const sessionCookies = async (ctx) => (await ctx.cookies()).filter((c) => c.name.startsWith("__Host-") && !c.name.endsWith("_csrf"));

const refused = async (t, page, ctx, google, base) => {
  assert.deepEqual((await sessionCookies(ctx)).map((c) => c.name), [], "ficou um cookie de sessão");
  await page.goto(`${base}/`);
  assert.equal((await me(page)).status, 401, "a API respondeu a quem foi recusado");
};

/** Quem escolhe a conta e é recusado na volta: o status que o proxy deu. */
const callbackStatus = async (page, submit) => {
  const [response] = await Promise.all([page.waitForResponse((r) => new URL(r.url()).pathname === "/oauth2/callback"), submit()]);
  return response.status();
};

export default {
  id: "20-login",
  title: "Login: o proxy da produção com um Google de mentira",
  tests: {
    "“Entrar com Google” volta ao endereço pedido e abre o app": async (t, run) => {
      const { closed, google } = addresses(t, run);
      const ctx = await t.guest();
      await t.step("pedir o workspace sem sessão, clicar em “Entrar com Google” e escolher a conta", async () => {
        let callback;
        ctx.on("request", (r) => new URL(r.url()).pathname === "/oauth2/callback" && (callback = r));
        const page = await signIn(t, run, { base: closed, path: `/w/${run.slug}`, ctx });
        await page.waitForURL(`${closed}/w/${run.slug}`);
        // Como com o Google: a volta vem de outro site, e um cookie que o navegador não manda assim quebra o login.
        assert.equal((await callback.allHeaders())["sec-fetch-site"], "cross-site", "a volta do provedor não vem de outro site");
        await t.see(page.getByRole("heading", { level: 1, name: "Todos os desenhos" }));
        const r = await me(page);
        assert.equal(r.status, 200, "a API não reconheceu quem entrou");
        assert.equal(JSON.parse(r.body).user.email, run.cfg.identity);
        await t.shot(page, "entrou pelo login");
      });
      await t.step("o cookie da sessão é `__Host-`, só por HTTPS, e vale 7 dias", async () => {
        const [cookie, ...rest] = await sessionCookies(ctx);
        assert.ok(cookie, "não há cookie de sessão");
        assert.equal(rest.length, 0);
        assert.equal(cookie.secure, true);
        assert.equal(cookie.httpOnly, true);
        const left = cookie.expires - Date.now() / 1000;
        assert.ok(left > WEEK - 600 && left <= WEEK + 600, `o cookie vale ${Math.round(left)} s`);
      });
      await t.step("quem digita um endereço protegido vai direto ao provedor e volta para ele", async () => {
        const other = await t.guest();
        const page = await t.open(null, { ctx: other });
        await page.goto(`${closed}/w/${run.slug}/membros`);
        await choose(page, google, run.cfg.identity);
        await page.waitForURL(`${closed}/w/${run.slug}/membros`);
        await t.see(page.getByRole("row").filter({ hasText: "você" }));
      });
    },
    "A sessão se mantém ao recarregar e numa segunda aba, e o desenho anda ao vivo": async (t, run) => {
      const { closed } = addresses(t, run);
      const ctx = await t.guest();
      const s = await scene(run, "E2E do login", { elements: [] });
      const path = `/w/${run.slug}/scene/${s.id}`;
      const editor = async (page) => {
        await t.see(page.getByRole("textbox", { name: "Título do desenho" }));
        await canvasReady(t, page);
        await closeStartCard(page);
      };
      const first = await signIn(t, run, { base: closed, path, ctx });
      await t.step("recarregar continua dentro", async () => {
        await first.waitForURL(`${closed}${path}`);
        await first.reload();
        await editor(first);
        assert.equal((await me(first)).status, 200);
      });
      const second = await t.open(null, { ctx });
      const received = [];
      await t.step("uma segunda aba abre o desenho sem pedir login, com a conexão ao vivo", async () => {
        second.on("websocket", (ws) => ws.on("framereceived", (f) => received.push({ url: ws.url(), data: String(f.payload) })));
        await second.goto(`${closed}${path}`);
        assert.equal(second.url(), `${closed}${path}`);
        await editor(second);
        await t.until(async () => received.length > 0, "a segunda aba não recebeu nada pela conexão ao vivo");
        assert.ok(received[0].url.startsWith(closed.replace(/^http/, "ws")), "a conexão ao vivo não passa pelo proxy de login");
      });
      await t.step("o que uma aba desenha chega à outra pela conexão ao vivo", async () => {
        await first.bringToFront();
        await tool(first, "Retângulo").click();
        await drag(first, 500, 250, 660, 340);
        await t.until(async () => received.some((f) => f.data.includes('"rectangle"')), "o retângulo não chegou à segunda aba");
        assert.equal(byType(await saved(t, first, s.id), "rectangle").length, 1);
        await t.shot(first, "desenho ao vivo com a sessão do login");
      });
      await purge(run, s.id);
      run.deleted(s.entry);
    },
    "“Sair” encerra: a página volta à home e a API responde 401": async (t, run) => {
      const { closed, google } = addresses(t, run);
      const ctx = await t.guest();
      const page = await signIn(t, run, { base: closed, path: `/w/${run.slug}`, ctx });
      await page.waitForURL(`${closed}/w/${run.slug}`);
      const other = await t.open(null, { ctx });
      await other.goto(`${closed}/w/${run.slug}`);
      assert.equal((await me(other)).status, 200);
      await t.step("clicar em “Sair” leva à home", async () => {
        await page.getByRole("complementary", { name: "Navegação" }).getByRole("link", { name: "Sair" }).click();
        await page.waitForURL(`${closed}/`);
        await t.see(page.getByRole("button", { name: "Entrar com Google" }));
        await t.shot(page, "depois de sair");
      });
      await t.step("a API responde 401, nesta aba e na outra, e o app pede login de novo", async () => {
        assert.equal((await me(page)).status, 401);
        assert.equal((await me(other)).status, 401);
        assert.deepEqual(await sessionCookies(ctx), []);
        await other.goto(`${closed}/w/${run.slug}`);
        await other.waitForURL((u) => u.origin === google);
      });
    },
    "Recusa: conta fora da lista, com o login fechado": async (t, run) => {
      const { closed, google } = addresses(t, run);
      const ctx = await t.guest();
      const page = await t.open(null, { ctx });
      await page.goto(`${closed}/oauth2/start?rd=%2F`);
      await t.step("o proxy responde 403 na volta do login", async () => {
        assert.equal(await callbackStatus(page, () => choose(page, google, OUTSIDE)), 403);
        await t.shot(page, "conta fora da lista");
      });
      await t.step("sem sessão", () => refused(t, page, ctx, google, closed));
    },
    "Recusa: e-mail não verificado": async (t, run) => {
      const { closed, google } = addresses(t, run);
      const ctx = await t.guest();
      const page = await t.open(null, { ctx });
      await page.goto(`${closed}/oauth2/start?rd=%2F`);
      await t.step("uma conta da lista, sem o e-mail verificado, não passa da volta do login", async () => {
        assert.equal(await callbackStatus(page, () => choose(page, google, run.cfg.identity, { verified: false })), 500);
      });
      await t.step("sem sessão", () => refused(t, page, ctx, google, closed));
    },
    "Recusa: cookie adulterado": async (t, run) => {
      const { closed, google } = addresses(t, run);
      const ctx = await t.guest();
      const page = await signIn(t, run, { base: closed, path: `/w/${run.slug}`, ctx });
      await page.waitForURL(`${closed}/w/${run.slug}`);
      assert.equal((await me(page)).status, 200);
      await t.step("mudar um caractere do cookie encerra a sessão", async () => {
        const [cookie] = await sessionCookies(ctx);
        const at = 10;
        const value = cookie.value.slice(0, at) + (cookie.value[at] === "A" ? "B" : "A") + cookie.value.slice(at + 1);
        await ctx.addCookies([{ ...cookie, value }]);
        assert.deepEqual((await sessionCookies(ctx)).map((c) => c.value), [value], "o cookie adulterado não entrou no lugar do bom");
        assert.equal((await me(page)).status, 401);
        await page.goto(`${closed}/w/${run.slug}`);
        await page.waitForURL((u) => u.origin === google);
      });
    },
    "Recusa: volta do login com o `state` trocado": async (t, run) => {
      const { closed, google } = addresses(t, run);
      const start = async () => {
        const ctx = await t.guest();
        const page = await t.open(null, { ctx });
        await page.goto(`${closed}/oauth2/start?rd=%2F`);
        await page.waitForURL((u) => u.origin === google && u.pathname === "/auth");
        return { ctx, page, state: new URL(page.url()).searchParams.get("state") };
      };
      const other = await start();
      const mine = await start();
      await t.step("o navegador de uma pessoa volta com o `state` do login de outra: 403", async () => {
        assert.notEqual(mine.state, other.state);
        await mine.page.locator('input[name="state"]').evaluate((input, value) => (input.value = value), other.state);
        assert.equal(await callbackStatus(mine.page, () => choose(mine.page, google, run.cfg.identity)), 403);
      });
      await t.step("sem sessão", () => refused(t, mine.page, mine.ctx, google, closed));
    },
    "Login aberto: uma conta nova chega a “Criar workspace” e não vê dado de outra conta": async (t, run) => {
      const { open } = addresses(t, run);
      const s = await scene(run, "E2E de outra conta");
      const ctx = await t.guest();
      const page = await signIn(t, run, { base: open, path: "/", email: OUTSIDE, ctx });
      await t.step("aceitar os termos leva a “Criar workspace”", async () => {
        await page.getByRole("button", { name: "Li e aceito" }).click();
        await t.see(page.getByRole("heading", { level: 1, name: "Criar workspace" }));
        await t.see(page.getByText(`Você entrou como ${OUTSIDE}.`));
        await t.shot(page, "conta nova em Criar workspace");
      });
      await t.step("a conta nova não tem workspace nem lê o da outra", async () => {
        const mine = await me(page);
        assert.equal(mine.status, 200);
        assert.deepEqual(JSON.parse(mine.body).workspaces, []);
        for (const path of [`/api/w/${run.slug}/scenes`, `/api/w/${run.slug}/scenes/${s.id}`, `/api/w/${run.slug}/users`]) {
          const r = await page.evaluate(async (p) => {
            const res = await fetch(p, { headers: { Accept: "application/json" } });
            return { status: res.status, body: await res.text() };
          }, path);
          assert.ok([403, 404].includes(r.status), `${path.replace(s.id, "<id>")} respondeu ${r.status} à conta nova`);
          assert.ok(!r.body.includes("E2E de outra conta") && !r.body.includes(run.cfg.identity), "a resposta traz dado de outra conta");
        }
        await page.goto(`${open}/w/${run.slug}`);
        await t.see(page.getByRole("heading", { level: 1, name: "Workspace não encontrado" }));
      });
      await purge(run, s.id);
      run.deleted(s.entry);
    },
  },
};
