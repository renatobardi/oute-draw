// O que abre sem sessão: a home, o login, os documentos e as recusas.
import { assert, loginTarget } from "../lib/harness.mjs";

const anon = async (t, run, opts) => {
  // No app local em modo dev todo pedido já chega com sessão. Atrás do proxy do E2E (lib/proxy.mjs) quem não leva o cookie é convidado.
  if (run.cfg.local && !run.twoAccounts) t.skip("No app local (modo dev) todo pedido já chega com sessão.");
  return t.guest(opts);
};

export default {
  id: "01-sem-login",
  title: "Páginas e recusas sem login",
  needsWorkspace: false,
  needsSession: false,
  tests: {
    "Home abre sem sessão, nos dois temas e nas duas larguras": async (t, run) => {
      for (const [width, theme] of [[1280, "light"], [390, "dark"]]) {
        const ctx = await anon(t, run, { width, theme });
        const page = await t.open("/", { ctx, absolute: true });
        await t.step(`home a ${width} px, tema ${theme === "dark" ? "escuro" : "claro"}`, async () => {
          await t.see(page.getByRole("heading", { level: 1, name: /Desenhe, discuta e apresente/ }));
          await t.see(page.getByRole("button", { name: "Entrar com Google" }));
          await t.shot(page, `home ${theme === "dark" ? "escuro" : "claro"}`);
        });
      }
    },
    "“Entrar” e “Entrar com Google” levam ao login do Google, com volta para o Draw": async (t, run) => {
      const target = loginTarget(run.cfg);
      if (!target) t.skip("No app local (modo dev) não há proxy de login.");
      const { base, provider } = target;
      for (const [path, where, name] of [["/", "banner", "Entrar"], ["/", "body", "Entrar com Google"], ["/login", "body", "Entrar com Google"]]) {
        const ctx = await anon(t, run);
        const page = await t.open(null, { ctx });
        await page.goto(base + path, { waitUntil: "domcontentloaded" });
        await t.step(`${name} em ${path}`, async () => {
          const scope = where === "banner" ? page.getByRole("banner") : page;
          await scope.getByRole("button", { name, exact: true }).first().click();
          await page.waitForURL(provider);
          assert.ok(decodeURIComponent(decodeURIComponent(page.url())).includes(`${base}/oauth2/callback`), "o login não volta para o Draw");
        });
      }
    },
    "Tema escuro do login troca e volta": async (t, run) => {
      const ctx = await anon(t, run);
      const page = await t.open("/login", { ctx, absolute: true });
      const scheme = () => page.evaluate(() => document.documentElement.getAttribute("data-theme") ?? document.documentElement.className);
      const before = await scheme();
      await t.step("ligar o tema escuro", async () => {
        await page.getByRole("button", { name: "Tema escuro" }).click();
        await t.until(async () => (await scheme()) !== before, "o tema não mudou");
        await t.shot(page, "login escuro");
      });
      await t.step("voltar ao claro", async () => {
        await page.getByRole("button", { name: "Tema claro" }).click();
        await t.until(async () => (await scheme()) === before, "o tema não voltou");
      });
    },
    "Privacidade e Termos abrem e se ligam um ao outro": async (t, run) => {
      const ctx = await anon(t, run);
      const page = await t.open("/privacidade", { ctx, absolute: true });
      await t.step("política de privacidade", async () => {
        await t.see(page.getByRole("heading", { level: 1, name: "Política de privacidade" }));
        await t.see(page.getByText(/Versão de \d{2}\/\d{2}\/\d{4}/));
      });
      await t.step("link para os termos", async () => {
        await page.getByRole("link", { name: "Termos de uso" }).first().click();
        await t.see(page.getByRole("heading", { level: 1, name: "Termos de uso" }));
      });
      await t.step("link de volta ao início", async () => {
        await page.getByRole("link", { name: "Início" }).click();
        await t.see(page.getByRole("button", { name: "Entrar com Google" }));
      });
    },
    "security.txt responde com o contato": async (t, run) => {
      const ctx = await anon(t, run);
      const r = await run.api("GET", "/.well-known/security.txt", undefined, { ctx });
      assert.equal(r.status, 200);
      assert.match(r.text, /^Contact:/m);
    },
    "API sem sessão é recusada": async (t, run) => {
      const ctx = await anon(t, run);
      for (const path of ["/api/me", "/api/profile", "/api/w/qualquer-coisa/scenes"]) {
        await t.step(`GET ${path}`, async () => {
          const r = await run.api("GET", path, undefined, { ctx });
          assert.ok([401, 403].includes(r.status), `esperava 401 ou 403, veio ${r.status}`);
          assert.ok(!/"email"/.test(r.text), "a resposta traz dado de conta");
        });
      }
    },
    "Endereço de workspace sem sessão pede login": async (t, run) => {
      const ctx = await anon(t, run);
      const r = await run.api("GET", "/w/qualquer-coisa", undefined, { ctx, headers: { Accept: "text/html" } });
      assert.ok([302, 401, 403].includes(r.status), `esperava redirecionar ao login, veio ${r.status}`);
      assert.ok(!/Todos os desenhos/.test(r.text));
    },
    "Convite sem sessão manda entrar primeiro": async (t, run) => {
      const ctx = await anon(t, run);
      const page = await t.open("/convite", { ctx, absolute: true });
      await page.waitForURL(/\/login\?rd=/);
      await t.see(page.getByRole("heading", { level: 1, name: "Entrar" }));
    },
    "Link que não existe mostra a página de indisponível": async (t, run) => {
      const ctx = await anon(t, run);
      const page = await t.open("/s/naoexiste0000000000000000000000", { ctx, absolute: true });
      await t.see(page.getByRole("heading", { level: 1, name: "Este link não está disponível" }));
      await t.shot(page, "link indisponível");
      const r = await run.api("GET", "/api/public/s/naoexiste0000000000000000000000/info", undefined, { ctx });
      assert.equal(r.status, 404);
    },
  },
};
