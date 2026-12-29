// O proxy de login do E2E no CI (#604): faz o papel do oauth2-proxy da produção (deploy/compose.yaml) diante do app em
// DRAW_AUTH_MODE=proxy, sem Google e sem segredo. Quem tem o cookie `e2e_identidade` entra com aquele e-mail: o proxy o
// põe em X-Forwarded-Email. Sem o cookie, vale a lista de rotas livres do compose.yaml (a mesma regex da produção); o
// resto é recusado como o oauth2-proxy recusa (302 ao login para uma página, 401 para uma chamada de API).
// Com DRAW_PROXY_SECRET, quem entrou leva também a prova de que o pedido veio do proxy, como na produção (#611).
// Só escuta em loopback. Uso: node proxy.mjs <porta> <porta do app> [compose.yaml]
import { readFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { fileURLToPath, pathToFileURL } from "node:url";
import { IDENTITY_COOKIE as COOKIE } from "./harness.mjs";

/** Os cabeçalhos que só o proxy escreve: o que o cliente mandar deles é descartado, como faz o nginx da produção. */
const IDENTITY = ["x-forwarded-email", "x-forwarded-user", "x-forwarded-preferred-username", "x-forwarded-groups"];
const HOP = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding"]);
const EMAIL = /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/;

/** As rotas livres do oauth2-proxy, lidas do compose.yaml: `MÉTODO=regex` ou só a regex, separadas por vírgula. */
export const skipRoutes = (composeText) => {
  const line = /OAUTH2_PROXY_SKIP_AUTH_ROUTES:\s*"(.*)"\s*$/m.exec(composeText);
  if (!line) throw new Error("o compose.yaml não tem OAUTH2_PROXY_SKIP_AUTH_ROUTES");
  const raw = line[1].replaceAll("$$", "$").replaceAll("\\\\", "\\");
  return raw.split(",").map((r) => {
    const m = /^([A-Z]+)=(.*)$/.exec(r);
    return { method: m?.[1] ?? "", re: new RegExp(m ? m[2] : r) };
  });
};

export const isFree = (routes, method, path) => routes.some((r) => (!r.method || r.method === method) && r.re.test(path));

/** O e-mail do cookie de identidade, ou "" se não houver ou não for um e-mail. */
export const identityOf = (cookieHeader = "") => {
  for (const part of cookieHeader.split(/;\s*/)) {
    if (!part.startsWith(`${COOKIE}=`)) continue;
    let v;
    try {
      v = decodeURIComponent(part.slice(COOKIE.length + 1)).toLowerCase();
    } catch {
      return ""; // um cookie malformado vale como sem login, e não derruba o proxy
    }
    return EMAIL.test(v) ? v : "";
  }
  return "";
};

/**
 * Os cabeçalhos que seguem ao app: sem os de identidade do cliente, sem o cookie do proxy, com a identidade certa. Com
 * o segredo, a credencial Basic que o oauth2-proxy acrescenta depois do que o cliente mandou em Authorization.
 */
export const upstreamHeaders = (headers, email, secret = "") => {
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    // O Host segue como veio, como no nginx da produção: o app confere o Origin contra ele.
    if (IDENTITY.includes(k) || HOP.has(k)) continue;
    out[k] = k === "cookie" ? v.split(/;\s*/).filter((c) => !c.startsWith(`${COOKIE}=`)).join("; ") : v;
  }
  if (out.cookie === "") delete out.cookie;
  if (email) {
    out["x-forwarded-email"] = email;
    out["x-forwarded-preferred-username"] = email.split("@")[0];
    if (secret) out.authorization = [out.authorization, `Basic ${Buffer.from(`${email}:${secret}`).toString("base64")}`].filter(Boolean).join(", ");
  }
  return out;
};

export const start = ({ port, upstream, routes, secret = "" }) => {
  /** Quem pode seguir: com identidade, tudo; sem ela, só as rotas livres. */
  const decide = (req) => {
    const email = identityOf(req.headers.cookie);
    const path = new URL(req.url, "http://x").pathname;
    return { email, free: isFree(routes, req.method, path), path };
  };
  const server = http.createServer((req, res) => {
    const { email, free, path } = decide(req);
    if (path === "/ping") return void res.writeHead(200, { "Content-Type": "text/plain" }).end("OK");
    if (path.startsWith("/oauth2/")) return void res.writeHead(501, { "Content-Type": "text/plain" }).end("O login do Google não existe no E2E do CI");
    if (!email && !free) {
      if ((req.headers.accept ?? "").includes("text/html")) return void res.writeHead(302, { Location: `/oauth2/start?rd=${encodeURIComponent(req.url)}` }).end();
      return void res.writeHead(401, { "Content-Type": "application/json" }).end('{"error":"unauthorized"}');
    }
    const up = http.request({ host: "127.0.0.1", port: upstream, method: req.method, path: req.url, headers: upstreamHeaders(req.headers, free ? "" : email, secret) }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    up.on("error", () => (res.headersSent ? res.destroy() : res.writeHead(502).end("o app não respondeu")));
    res.on("close", () => up.destroy());
    req.pipe(up);
  });
  // A conexão ao vivo (WebSocket) leva a mesma identidade.
  server.on("upgrade", (req, socket, head) => {
    const { email, free } = decide(req);
    if (!email && !free) return void socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
    const up = net.connect(upstream, "127.0.0.1", () => {
      const h = upstreamHeaders(req.headers, free ? "" : email, secret);
      up.write(`${req.method} ${req.url} HTTP/1.1\r\nConnection: Upgrade\r\n${Object.entries(h).map(([k, v]) => `${k}: ${v}\r\n`).join("")}\r\n`);
      if (head?.length) up.write(head);
      socket.pipe(up).pipe(socket);
    });
    up.on("error", () => socket.destroy());
    socket.on("error", () => up.destroy());
  });
  return new Promise((ok) => server.listen(port, "127.0.0.1", () => ok(server)));
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [port, upstream, compose = fileURLToPath(new URL("../../../deploy/compose.yaml", import.meta.url))] = process.argv.slice(2);
  await start({ port: Number(port), upstream: Number(upstream), routes: skipRoutes(readFileSync(compose, "utf8")), secret: process.env.DRAW_PROXY_SECRET });
  console.log(`proxy do E2E em 127.0.0.1:${port}, app em 127.0.0.1:${upstream}`);
}
