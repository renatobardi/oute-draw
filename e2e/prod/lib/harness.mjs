// Apoio do roteiro de ponta a ponta: contextos do navegador, a guarda que impede escrita fora do
// workspace descartável, o registro do que foi criado e apagado, e os passos que vão para o relatório.
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

export const IDENTITY_COOKIE = "e2e_identidade";
export const SLUG_RE = /^e2e-\d{8}-\d{6}$/;

/** Sem a variável, ou com ela vazia, vale o padrão (um input vazio do workflow chega como ""). */
const env = (key, def = "") => (process.env[key] ?? "").trim() || def;

export const config = () => {
  const base = env("E2E_BASE_URL", "https://draw.oute.pro").replace(/\/+$/, "");
  return {
    base,
    host: new URL(base).host,
    local: /^(127\.0\.0\.1|localhost)(:|$)/.test(new URL(base).host),
    cookie: env("E2E_SESSION_COOKIE"),
    cookieName: env("E2E_COOKIE_NAME", "_oute_draw"),
    // No CI o app sobe em DRAW_AUTH_MODE=proxy atrás de lib/proxy.mjs, que faz o papel do proxy de login: quem leva o
    // cookie de identidade entra com aquele e-mail. Só vale num app local; contra a produção entra a sessão do segredo.
    identity: env("E2E_IDENTITY_EMAIL").toLowerCase(),
    // A versão dos termos do app de teste: cada conta que o roteiro cria os aceita ao entrar, como a pessoa faria.
    legalVersion: env("E2E_LEGAL_VERSION"),
    // O login de verdade no CI (#611): o oauth2-proxy com a lista fechada e com o login aberto, e o Google de mentira.
    loginUrl: env("E2E_LOGIN_URL"),
    loginOpenUrl: env("E2E_LOGIN_OPEN_URL"),
    googleUrl: env("E2E_GOOGLE_URL"),
    expectEmail: env("E2E_EXPECT_EMAIL").toLowerCase(),
    suites: env("E2E_SUITES").split(",").map((s) => s.trim()).filter(Boolean),
    browser: env("E2E_BROWSER", "chromium"),
    out: env("E2E_OUT", "e2e-relatorio"),
    inviteEmail: env("E2E_INVITE_EMAIL"),
    timeout: Number(env("E2E_TIMEOUT_MS", "15000")),
    commit: env("GITHUB_SHA"),
    runUrl: process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : "",
  };
};

/**
 * O segredo da sessão é o cabeçalho Cookie inteiro ("nome=valor; nome_1=valor"), porque o proxy de
 * login parte um cookie grande em vários. Só o valor, sem nome, vale para o cookie de nome padrão.
 */
export const parseCookies = (raw, name, base) => {
  const u = new URL(base);
  const pairs = raw.includes("=") && /^[\w.-]+=/.test(raw) ? raw.split(/;\s*/).filter(Boolean).map((p) => [p.slice(0, p.indexOf("=")), p.slice(p.indexOf("=") + 1)]) : [[name, raw]];
  return pairs.map(([n, v]) => ({ name: n.trim(), value: v.trim(), domain: u.hostname, path: "/", secure: u.protocol === "https:", httpOnly: true, sameSite: "Lax" }));
};

/**
 * Onde "Entrar com Google" é clicado e para onde tem de levar. Contra a produção, sempre o Google. No CI, o oauth2-proxy
 * de verdade e o Google de mentira (#611): sem eles a jornada falha, em vez de pular calada. No app local em modo dev
 * não há proxy de login: null.
 */
export const loginTarget = (cfg) => {
  if (!cfg.local) return { base: cfg.base, provider: (u) => u.origin === "https://accounts.google.com" };
  if (!cfg.identity) return null;
  assert.ok(cfg.loginUrl && cfg.googleUrl, "o proxy de login do CI não está no ar: quem o sobe é o e2e/ci.sh");
  return { base: cfg.loginUrl, provider: (u) => u.origin === cfg.googleUrl };
};

export class Skip extends Error {}

export class Run {
  constructor(cfg) {
    this.cfg = cfg;
    this.startedAt = new Date();
    this.slug = "";
    this.workspaceName = "";
    this.me = null;
    this.results = [];
    this.ledger = [];
    this.notes = [];
    this.blocked = [];
    this.secrets = new Set();
    this.gatewayErrors = 0;
  }

  /** 502, 503 e 504 vêm da frente do app: é o que se vê quando um deploy recria um container no meio do roteiro. */
  noteStatus(status) {
    if ([502, 503, 504].includes(status)) this.gatewayErrors++;
  }

  /** Espera o Draw responder de novo, várias vezes seguidas; falso se não voltar no prazo. */
  async backOnline(ms = 90000) {
    const end = Date.now() + ms;
    for (let good = 0; Date.now() < end; ) {
      const r = await this.api("GET", "/api/me").catch(() => null);
      good = r?.status === 200 ? good + 1 : 0;
      if (good >= 3) return true;
      await new Promise((ok) => setTimeout(ok, 2000));
    }
    return false;
  }

  /** Apaga o que uma tentativa deixou pela metade, para a segunda começar do zero. */
  async undoSince(index) {
    for (const e of this.ledger.slice(index).reverse()) {
      if (e.state !== "criado" || !e.undo) continue;
      await e.undo();
      e.state = "apagado antes de repetir a jornada";
    }
  }

  async launch() {
    const pw = require("playwright");
    const type = pw[this.cfg.browser];
    assert.ok(type, `navegador desconhecido: ${this.cfg.browser}`);
    this.browser = await type.launch();
    this.browserVersion = this.browser.version();
    this.member = await this.newContext({ member: true });
  }

  async newContext({ member = false, width = 1280, theme = "light", as = member ? this.cfg.identity : "" } = {}) {
    const ctx = await this.browser.newContext({
      viewport: { width, height: width < 500 ? 844 : 800 },
      colorScheme: theme,
      locale: "pt-BR",
      timezoneId: "America/Sao_Paulo",
      acceptDownloads: true,
    });
    ctx.setDefaultTimeout(this.cfg.timeout);
    if (as) {
      await ctx.addCookies([this.identityCookie(as)]);
      if (this.cfg.legalVersion) {
        const r = await this.api("POST", "/api/legal/accept", { version: this.cfg.legalVersion }, { ctx });
        assert.equal(r.status, 204, `aceitar os termos do app de teste respondeu ${r.status}`);
      }
    }
    if (member && this.cfg.cookie) await ctx.addCookies(parseCookies(this.cfg.cookie, this.cfg.cookieName, this.cfg.base));
    ctx.on("response", (r) => this.noteStatus(r.status()));
    await ctx.route(/\/api\//, (route) => {
      const why = this.forbidden(route.request().method(), new URL(route.request().url()).pathname, route.request().postData());
      if (!why) return route.fallback();
      this.blocked.push(`${route.request().method()} ${this.mask(new URL(route.request().url()).pathname)}: ${why}`);
      return route.abort("blockedbyclient");
    });
    return ctx;
  }

  /**
   * Por que este pedido não pode sair; "" quando pode. Vale para a tela e para o apoio. Ler passa
   * sempre. Escrever só passa no que está nesta lista; o resto é barrado, inclusive o que o app
   * ganhar depois e o roteiro ainda não conhecer.
   */
  forbidden(method, path, body) {
    if (method === "GET" || method === "HEAD") return "";
    if (path === "/api/account") return "excluir a conta nunca faz parte do roteiro";
    if (path.startsWith("/api/admin/")) return "ações de admin da plataforma ficam fora do roteiro";
    if (path === "/api/legal/accept") return this.twoAccounts ? "" : "o aceite dos termos é da pessoa, não do roteiro";
    if (path === "/api/invites/accept") return this.twoAccounts ? "" : "aceitar convite pede uma segunda conta";
    if (path === "/api/workspaces") {
      let slug = "";
      try {
        slug = JSON.parse(typeof body === "string" ? body : JSON.stringify(body ?? {})).slug;
      } catch {
        /* corpo que não é JSON não cria workspace */
      }
      return SLUG_RE.test(slug ?? "") ? "" : "o roteiro só cria workspace com o nome e2e-<data>-<hora>";
    }
    const keep = /^\/api\/workspaces\/([^/]*)\/keep$/.exec(path);
    if (keep) return SLUG_RE.test(keep[1]) ? "" : "só um workspace do roteiro é mantido";
    const inWorkspace = /^\/api\/w\/([^/]*)\//.exec(path);
    if (inWorkspace) return inWorkspace[1] === this.slug && SLUG_RE.test(inWorkspace[1]) ? "" : "escrita fora do workspace descartável";
    // Autorizar um aplicativo dá acesso a um workspace: só ao descartável. Recusar não dá nada.
    if (path === "/api/oauth/consent") {
      let ask = {};
      try {
        ask = JSON.parse(typeof body === "string" ? body : JSON.stringify(body ?? {})) ?? {};
      } catch {
        return "resposta de autorização que não é JSON";
      }
      if (ask.allow === false) return "";
      return ask.workspace === this.slug && SLUG_RE.test(ask.workspace ?? "") ? "" : "o roteiro só autoriza aplicativo no workspace descartável";
    }
    // Da conta, e devolvido ao que era no fim: o perfil. Só leitura, apesar do POST: a prévia do convite.
    if (path === "/api/profile" || path === "/api/profile/avatar" || path === "/api/invites/preview") return "";
    // Pelo link ou pelo token que o próprio roteiro criou, dentro do workspace descartável.
    if (path.startsWith("/api/public/") || path.startsWith("/api/v1/") || path === "/mcp") return "";
    return "escrita que o roteiro não conhece";
  }

  /** O cookie que o proxy do E2E troca pela identidade. Nunca sai para um endereço que não é local. */
  identityCookie(email) {
    assert.ok(this.cfg.local, "a identidade posta pelo roteiro só vale contra um app local");
    return { name: IDENTITY_COOKIE, value: encodeURIComponent(email), domain: new URL(this.cfg.base).hostname, path: "/", httpOnly: true, sameSite: "Lax" };
  }

  /** Há como entrar com outra conta: o app é local e quem decide a identidade é o roteiro. */
  get twoAccounts() {
    return Boolean(this.cfg.local && this.cfg.identity);
  }

  url(path) {
    return this.cfg.base + path;
  }
  w(path) {
    assert.ok(this.slug, "o workspace descartável não foi criado");
    return path.replace(/^\/api\//, `/api/w/${this.slug}/`);
  }
  app(path = "") {
    assert.ok(this.slug, "o workspace descartável não foi criado");
    return this.url(`/w/${this.slug}${path}`);
  }

  /** A API pelo contexto de quem fez login: preparo e limpeza. Passa pela mesma guarda da tela. */
  async api(method, path, body, { ctx = this.member, headers = {}, raw } = {}) {
    const why = this.forbidden(method, path.split("?")[0], body);
    assert.equal(why, "", `pedido recusado pela guarda: ${method} ${path} (${why})`);
    const r = await ctx.request.fetch(this.url(path), {
      method,
      headers: { Accept: "application/json", ...headers },
      data: raw ?? body,
      maxRedirects: 0,
      failOnStatusCode: false,
    });
    this.noteStatus(r.status());
    const text = await r.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* não é JSON */
    }
    return { status: r.status(), json, text, headers: r.headers() };
  }

  secret(value) {
    if (value && String(value).length >= 6) this.secrets.add(String(value));
    return value;
  }

  /** Tira do texto do relatório o que não pode ir para um artefato público. */
  mask(text) {
    let s = String(text ?? "");
    for (const v of this.secrets) s = s.split(v).join("•••");
    const email = this.me?.user?.email;
    if (email) s = s.split(email).join("pessoa@•••");
    return s.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, (m) => (/@(exemplo\.com|example\.(com|org)|localhost)$/.test(m) ? m : "pessoa@•••"));
  }

  /** Registra o que foi criado; `undo` apaga se o próprio teste não apagou. */
  created(kind, label, undo) {
    const e = { kind, label: this.mask(label), undo, state: "criado", at: new Date() };
    this.ledger.push(e);
    return e;
  }
  deleted(entry, how = "pelo roteiro") {
    if (entry) entry.state = `apagado ${how}`;
  }
  note(text) {
    this.notes.push(this.mask(text));
  }
}

/** O que um teste recebe: a página, os passos e os atalhos de conferência. */
export class T {
  constructor(run, suite, name) {
    this.run = run;
    this.suite = suite;
    this.name = name;
    this.steps = [];
    this.shots = [];
    this.pages = [];
  }

  async open(path = "", { ctx = this.run.member, absolute = false } = {}) {
    const page = await ctx.newPage();
    this.pages.push(page);
    page.on("pageerror", (e) => this.steps.push({ name: `erro na página: ${this.run.mask(e.message).slice(0, 300)}`, status: "aviso", ms: 0 }));
    if (path !== null) await page.goto(absolute ? this.run.url(path) : this.run.app(path), { waitUntil: "domcontentloaded" });
    return page;
  }

  /** Um contexto sem sessão: o convidado de um link. */
  async guest(opts = {}) {
    const ctx = await this.run.newContext(opts);
    this.contexts = [...(this.contexts ?? []), ctx];
    return ctx;
  }

  async step(name, fn) {
    const s = { name, status: "ok", ms: 0 };
    const t0 = Date.now();
    this.steps.push(s);
    try {
      return await fn();
    } catch (e) {
      s.status = e instanceof Skip ? "pulado" : "falhou";
      throw e;
    } finally {
      s.ms = Date.now() - t0;
    }
  }

  /**
   * Daqui em diante a jornada pode passar por uma tela de fora do workspace descartável (os outros
   * workspaces da conta): nenhuma captura é tirada, nem a do momento da falha.
   */
  noShots() {
    this.private = true;
  }

  /** A tela voltou a mostrar só o workspace descartável. */
  allowShots() {
    this.private = false;
  }

  /** O que merece ser visto mas não derruba a jornada: vai para o relatório como aviso. */
  warn(text) {
    this.steps.push({ name: text, status: "aviso", ms: 0 });
    this.run.note(`${this.suite.id} · ${this.name}: ${text}`);
  }

  skip(reason) {
    throw new Skip(reason);
  }

  /** Captura da tela para o relatório, com o nome e o e-mail de quem fez login cobertos. */
  async shot(page, label) {
    if (this.private) return;
    try {
      const me = this.run.me?.user;
      const mask = [page.locator('[aria-label^="Perfil de"]'), page.locator('img[src*="/avatar"]')];
      for (const v of [me?.email, me?.name]) if (v && v.length > 2) mask.push(page.getByText(v, { exact: false }));
      const buf = await page.screenshot({ type: "jpeg", quality: 55, mask, maskColor: "#8a8a8a", animations: "disabled", timeout: 10000 });
      this.shots.push({ label, data: buf.toString("base64"), width: page.viewportSize()?.width });
    } catch (e) {
      this.steps.push({ name: `captura "${label}" não saiu: ${String(e.message).slice(0, 120)}`, status: "aviso", ms: 0 });
    }
  }

  async see(locator, msg) {
    try {
      await locator.first().waitFor({ state: "visible" });
    } catch (e) {
      throw new Error(`${msg ?? "não apareceu"}: ${locator}`, { cause: e });
    }
  }
  async gone(locator, msg) {
    try {
      await locator.first().waitFor({ state: "hidden" });
    } catch (e) {
      throw new Error(`${msg ?? "não sumiu"}: ${locator}`, { cause: e });
    }
  }
  /** Espera até `fn` devolver verdadeiro; falha com `msg` se o prazo acabar. */
  async until(fn, msg, ms = this.run.cfg.timeout) {
    const end = Date.now() + ms;
    let last;
    for (;;) {
      try {
        last = await fn();
        if (last) return last;
      } catch (e) {
        last = e;
      }
      if (Date.now() > end) throw new Error(`${msg} (último valor: ${last instanceof Error ? last.message : JSON.stringify(last)})`);
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  async close() {
    for (const p of this.pages) await p.close().catch(() => {});
    for (const c of this.contexts ?? []) await c.close().catch(() => {});
  }
}

export { assert };
