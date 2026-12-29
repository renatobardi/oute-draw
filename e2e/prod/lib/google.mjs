// O "Google de mentira" do E2E no CI (#611): o oauth2-proxy real, configurado como na produção, manda a pessoa para cá
// em vez de accounts.google.com. Aqui estão a página que autoriza (quem entra é escolhido pelo teste, sem senha), a
// troca do código pelo token e a conferência do token. O proxy não confere a assinatura do id_token do provedor
// "google", por isso ele sai sem assinatura. Como o Google, só devolve a pessoa a um endereço de volta registrado, e só
// manda o e-mail a quem pediu o escopo `email`. Só escuta em 127.0.0.1 e só registra volta para esta máquina.
// Uso: E2E_GOOGLE_CLIENT_ID=… E2E_GOOGLE_CLIENT_SECRET=… E2E_GOOGLE_REDIRECT_URIS="<url> <url>" node google.mjs <porta>
import { randomBytes } from "node:crypto";
import http from "node:http";
import { pathToFileURL } from "node:url";

const HOST = "127.0.0.1";

const escape = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");

/** Só o proxy desta máquina recebe a pessoa de volta. */
const loopback = (address) => {
  try {
    const u = new URL(address);
    return u.protocol === "http:" && u.hostname === HOST;
  } catch {
    return false;
  }
};

const page = (redirectUri, scope, state) => `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Google de mentira</title></head>
<body>
<h1>Google de mentira (E2E)</h1>
<form method="post" action="/auth">
  <input type="hidden" name="redirect_uri" value="${escape(redirectUri)}">
  <input type="hidden" name="scope" value="${escape(scope)}">
  <input type="hidden" name="state" value="${escape(state)}">
  <p><label>E-mail <input type="email" name="email" required autofocus></label></p>
  <p><label><input type="checkbox" name="verificado" value="1" checked> E-mail verificado</label></p>
  <p><button type="submit">Continuar</button></p>
</form>
</body></html>`;

const read = async (req) => {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    if ((size += c.length) > 64 * 1024) throw new Error("corpo grande demais");
    chunks.push(c);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
};

export const start = async ({ port, clientId, clientSecret, redirectUris }) => {
  if (!redirectUris.every(loopback)) throw new Error("o Google de mentira só registra volta para 127.0.0.1");
  const registered = new Set(redirectUris);
  const codes = new Map(); // código → { email, verified, scope, redirectUri }, vale uma vez
  const tokens = new Set();
  const send = (res, status, body, type = "application/json") => res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" }).end(typeof body === "string" ? body : JSON.stringify(body));

  const routes = {
    "GET /ping": (req, res) => send(res, 200, "OK", "text/plain"),
    "GET /auth": (req, res, url) => {
      const q = url.searchParams;
      if (q.get("client_id") !== clientId || !registered.has(q.get("redirect_uri"))) return send(res, 400, { error: "invalid_request" });
      send(res, 200, page(q.get("redirect_uri"), q.get("scope") ?? "", q.get("state") ?? ""), "text/html; charset=utf-8");
    },
    "POST /auth": async (req, res) => {
      const form = await read(req);
      const redirectUri = form.get("redirect_uri");
      const email = (form.get("email") ?? "").trim().toLowerCase();
      if (!registered.has(redirectUri) || !email.includes("@")) return send(res, 400, { error: "invalid_request" });
      const code = randomBytes(24).toString("base64url");
      codes.set(code, { email, verified: form.get("verificado") === "1", scope: (form.get("scope") ?? "").split(" "), redirectUri });
      const back = new URL(redirectUri);
      back.searchParams.set("code", code);
      back.searchParams.set("state", form.get("state") ?? "");
      res.writeHead(302, { Location: back.href }).end();
    },
    "POST /token": async (req, res) => {
      const form = await read(req);
      if (form.get("client_id") !== clientId || form.get("client_secret") !== clientSecret) return send(res, 401, { error: "invalid_client" });
      const grant = codes.get(form.get("code"));
      codes.delete(form.get("code"));
      if (!grant || form.get("grant_type") !== "authorization_code" || form.get("redirect_uri") !== grant.redirectUri) return send(res, 400, { error: "invalid_grant" });
      const access = randomBytes(24).toString("base64url");
      tokens.add(access);
      const now = Math.floor(Date.now() / 1000);
      const email = grant.scope.includes("email") ? { email: grant.email, email_verified: grant.verified } : {};
      const claims = { iss: "https://accounts.google.com", aud: clientId, sub: `e2e-${grant.email}`, ...email, iat: now, exp: now + 3600 };
      send(res, 200, { access_token: access, id_token: `${b64({ alg: "none", typ: "JWT" })}.${b64(claims)}.e2e`, expires_in: 3600, token_type: "Bearer" });
    },
    "GET /tokeninfo": (req, res, url) => (tokens.has(url.searchParams.get("access_token")) ? send(res, 200, { expires_in: 3600 }) : send(res, 400, { error: "invalid_token" })),
  };

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://x");
      const route = routes[`${req.method} ${url.pathname}`];
      if (!route) return send(res, 404, { error: "not_found" });
      await route(req, res, url);
    } catch {
      if (!res.headersSent) send(res, 400, { error: "invalid_request" });
    }
  });
  return new Promise((ok) => server.listen(port, HOST, () => ok(server)));
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { E2E_GOOGLE_CLIENT_ID: clientId, E2E_GOOGLE_CLIENT_SECRET: clientSecret, E2E_GOOGLE_REDIRECT_URIS: uris } = process.env;
  if (!clientId || !clientSecret || !uris) throw new Error("defina E2E_GOOGLE_CLIENT_ID, E2E_GOOGLE_CLIENT_SECRET e E2E_GOOGLE_REDIRECT_URIS");
  const port = Number(process.argv[2]);
  await start({ port, clientId, clientSecret, redirectUris: uris.split(" ") });
  console.log(`Google de mentira em ${HOST}:${port}`);
}
