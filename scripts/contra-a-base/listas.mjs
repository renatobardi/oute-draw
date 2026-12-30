// Roda dentro do listas.sh, com os dois apps prontos para subir.
//
// compara: sorteia (OUTE_SEMENTE) operações do uso real, aplica as mesmas na base e no PR e compara o que a
// pessoa vê: respostas, ordem das listas, a auditoria inteira, e para onde os endereços e o "Voltar aos
// desenhos" levam. Fica fora, porque a #497 manda mudar:
//   - os parâmetros novos (sort, owner; action, actor, from, to) e as escolhas no endereço: a base não os tem;
//   - os campos novos das respostas (joinedAt em membros, people na auditoria): só servem aos filtros;
//   - a lista de desenhos pedida com uma coleção que não é id, que o servidor passa a recusar (400): a tela
//     não faz mais esse pedido e mostra o vazio de antes (web/test/workspace-filters.test.mjs);
//   - a ordem dos membros na tela, que passa a ser por nome (item 3): o servidor segue por e-mail, comparado aqui.
// Também não se sorteia a busca com caractere nulo: a base responde 500, e o PR devolve a lista
// (internal/server/list_requests_test.go).
// carga: a mesma listagem com 5000 desenhos de título no limite e 100 mil linhas de auditoria.
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:net";
import { pathToFileURL } from "node:url";

const [mode, baseBin, prBin, baseDir] = process.argv.slice(2);
const PEOPLE = { ana: "ana@exemplo.test", bia: "bia@exemplo.test", caio: "caio@exemplo.test" };
const UUIDS = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const load = (dir, file) => import(pathToFileURL(`${dir}/web/src/${file}`).href);

const freePort = () =>
  new Promise((done) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => done(port));
    });
  });

const running = [];
process.on("exit", () => running.forEach((p) => p.kill()));

const start = async (bin, schema) => {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const env = {
    PATH: process.env.PATH,
    DRAW_LISTEN: `127.0.0.1:${port}`,
    DRAW_DATABASE_URL: process.env.DATABASE_URL,
    DRAW_DB_SCHEMA: schema,
    DRAW_SECRET: "segredo-de-teste-local-000000000000000000",
    DRAW_AUTH_MODE: "proxy",
    DRAW_SIGNUP: "open",
    DRAW_ADMIN_EMAILS: PEOPLE.ana,
    DRAW_PUBLIC_URL: url,
  };
  let log = "";
  const p = spawn(bin, [], { env, stdio: ["ignore", "pipe", "pipe"] });
  running.push(p);
  for (const out of [p.stdout, p.stderr]) out.on("data", (d) => (log = (log + d).slice(-4000)));
  for (let i = 0; ; i++) {
    if (await fetch(`${url}/healthz`).then((r) => r.ok, () => false)) break;
    if (i > 120 || p.exitCode !== null) throw new Error(`o app de ${schema} não subiu:\n${log}`);
    await new Promise((r) => setTimeout(r, 250));
  }
  const call = async (who, method, path, body) => {
    const r = await fetch(url + path, {
      method,
      headers: { "X-Forwarded-Email": PEOPLE[who], ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    return { status: r.status, json };
  };
  return { schema, call };
};

const must = (r, what) => {
  if (r.status >= 300) throw new Error(`preparo: ${what} → ${r.status} ${JSON.stringify(r.json)}`);
  return r.json;
};
const W = "/api/w/time-teste";

/** O workspace com três papéis: dona, editora e leitor. */
const prepare = async (app) => {
  for (const who of Object.keys(PEOPLE)) must(await app.call(who, "GET", "/api/me"), "me");
  must(await app.call("ana", "POST", "/api/workspaces", { name: "Time Teste", slug: "time-teste" }), "workspace");
  for (const [who, role] of [["bia", "editor"], ["caio", "viewer"]]) {
    const inv = must(await app.call("ana", "POST", `${W}/invites`, { email: PEOPLE[who], role }), "convite");
    must(await app.call(who, "POST", "/api/invites/accept", { token: inv.link.split("#")[1] }), "aceite");
  }
};

// ---------------------------------------------------------------- compara

const compare = async (base, pr) => {
  let seed = Number(process.env.OUTE_SEMENTE ?? 1) >>> 0;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const WORDS = ["Álbum", "album", "ALBUM", "Zona", "óculos", "Óculos", "esteira", "Çedilha", "cz", "mapa de serviços", "fluxo", "u", "Último", "  ", "a".repeat(300), "x%_", "<b>y</b>", "2 planos", "03 plano"];
  const title = () => `${pick(WORDS)} ${pick(WORDS)}`.slice(0, rand() < 0.1 ? 400 : 60);

  const sides = [base, pr];
  // O mesmo desenho (coleção, token) tem um id em cada app: a comparação usa o número da criação.
  for (const s of sides) Object.assign(s, { ids: { scene: [], collection: [], token: [] }, names: new Map() });
  const logical = (s, id) => (id ? (s.names.get(id) ?? id) : (id ?? null));
  const remember = (s, kind, id) => {
    s.names.set(id, `${kind}#${s.ids[kind].length}`);
    s.ids[kind].push(id);
  };
  const scrub = (s, value) => {
    let text = JSON.stringify(value ?? null);
    for (const [id, name] of s.names) if (text.includes(id)) text = text.replaceAll(id, name);
    return text;
  };

  const sceneRows = (s, list) => list.map((m) => [logical(s, m.id), m.title, logical(s, m.collectionId), m.ownerName, m.version, Boolean(m.deletedAt)]);
  const { pickTokens, pickCollections, pickMembers } = await load(process.cwd(), "pages/workspace/search.ts");

  /** A auditoria inteira, página a página. */
  const trail = async (s, who) => {
    const lines = [];
    for (let before = "", pages = 0; pages < 40; pages++) {
      const r = await s.call(who, "GET", `${W}/audit${before ? `?before=${encodeURIComponent(before)}` : ""}`);
      if (r.status !== 200) return [r.status];
      lines.push(...r.json.events.map((e) => [e.action, e.actor, e.actorEmail, e.targetKind, logical(s, e.targetId), e.target, scrub(s, e.detail)]));
      if (!(before = r.json.next)) break;
    }
    // Ids que o sorteio não criou (os dos convites): vale a ordem em que aparecem.
    const seen = new Map();
    return JSON.parse(JSON.stringify(lines).replace(UUIDS, (id) => seen.get(id) ?? seen.set(id, `id#${seen.size}`).get(id)));
  };

  // [peso, sorteio dos argumentos (um só para os dois apps), o que cada app faz]
  const some = (kind) => (base.ids[kind].length ? Math.floor(rand() * base.ids[kind].length) : -1);
  const idOf = (s, kind, n) => (n < 0 ? "00000000-0000-4000-8000-000000000000" : s.ids[kind][n]);
  const maybeCollection = () => (rand() < 0.5 ? some("collection") : -1);
  const writer = () => (rand() < 0.08 ? "caio" : pick(["ana", "bia"])); // quem só lê também tenta
  const created = (s, kind, r) => {
    if (r.status < 300) remember(s, kind, kind === "token" ? r.json.token.id : r.json.id);
    else if (kind !== "token") s.ids[kind].push("00000000-0000-4000-8000-000000000001");
    return [r.status, r.status < 300 ? "criado" : r.json];
  };
  const plain = (r, s) => [r.status, scrub(s, r.status < 300 ? null : r.json)];

  const OPS = {
    "criar desenho": [18, () => [writer(), title(), maybeCollection()], async (s, [who, t, c]) => created(s, "scene", await s.call(who, "POST", `${W}/scenes`, { title: t, ...(c < 0 ? {} : { collectionId: idOf(s, "collection", c) }) }))],
    "duplicar": [4, () => [writer(), some("scene")], async (s, [who, n]) => created(s, "scene", await s.call(who, "POST", `${W}/scenes/${idOf(s, "scene", n)}/duplicate`))],
    "renomear": [8, () => [writer(), some("scene"), title()], async (s, [who, n, t]) => plain(await s.call(who, "PATCH", `${W}/scenes/${idOf(s, "scene", n)}`, { title: t }), s)],
    "mover de coleção": [8, () => [writer(), some("scene"), maybeCollection()], async (s, [who, n, c]) => plain(await s.call(who, "PATCH", `${W}/scenes/${idOf(s, "scene", n)}`, { collectionId: c < 0 ? null : idOf(s, "collection", c) }), s)],
    "para a lixeira": [7, () => [writer(), some("scene")], async (s, [who, n]) => plain(await s.call(who, "DELETE", `${W}/scenes/${idOf(s, "scene", n)}`), s)],
    "restaurar": [5, () => [writer(), some("scene")], async (s, [who, n]) => plain(await s.call(who, "POST", `${W}/scenes/${idOf(s, "scene", n)}/restore`), s)],
    "excluir de vez": [2, () => [writer(), some("scene")], async (s, [who, n]) => plain(await s.call(who, "DELETE", `${W}/scenes/${idOf(s, "scene", n)}?permanent=1`), s)],
    "criar coleção": [3, () => [writer(), title()], async (s, [who, t]) => created(s, "collection", await s.call(who, "POST", `${W}/collections`, { name: t }))],
    "renomear coleção": [2, () => [writer(), some("collection"), title()], async (s, [who, n, t]) => plain(await s.call(who, "PATCH", `${W}/collections/${idOf(s, "collection", n)}`, { name: t }), s)],
    "excluir coleção": [1, () => [writer(), some("collection")], async (s, [who, n]) => plain(await s.call(who, "DELETE", `${W}/collections/${idOf(s, "collection", n)}`), s)],
    "criar token": [2, () => [pick(["ana", "bia", "caio"]), title().trim() || "token", pick([["read"], ["read", "write"], ["read", "comment"]]), pick([7, 30, 90])], async (s, [who, name, scopes, days]) => created(s, "token", await s.call(who, "POST", `${W}/tokens`, { name, scopes, days }))],
    "revogar token": [1, () => [pick(["ana", "bia"]), some("token")], async (s, [who, n]) => plain(await s.call(who, "DELETE", `${W}/tokens/${idOf(s, "token", n)}`), s)],
    "listar todos": [8, () => [pick(Object.keys(PEOPLE))], async (s, [who]) => sceneRows(s, (await s.call(who, "GET", `${W}/scenes`)).json)],
    "listar sem coleção ou coleção": [6, () => [pick(Object.keys(PEOPLE)), maybeCollection()], async (s, [who, c]) => sceneRows(s, (await s.call(who, "GET", `${W}/scenes?collection=${c < 0 ? "none" : idOf(s, "collection", c)}`)).json)],
    "listar lixeira": [4, () => [pick(Object.keys(PEOPLE))], async (s, [who]) => sceneRows(s, (await s.call(who, "GET", `${W}/scenes?trash=1`)).json)],
    "buscar": [6, () => [pick(Object.keys(PEOPLE)), pick(WORDS).trim().slice(0, 5), rand() < 0.2], async (s, [who, q, trash]) => sceneRows(s, (await s.call(who, "GET", `${W}/scenes?${new URLSearchParams({ q, ...(trash ? { trash: "1" } : {}) })}`)).json)],
    "ver coleções": [3, () => [pick(Object.keys(PEOPLE))], async (s, [who]) => {
      const { json } = await s.call(who, "GET", `${W}/collections`);
      // A barra lateral sem busca mostra o que veio, na ordem que veio.
      const shown = s === pr ? pickCollections(json, "") : json;
      return shown.map((c) => [logical(s, c.id), c.name, c.sceneCount]);
    }],
    "ver tokens": [3, () => [pick(Object.keys(PEOPLE))], async (s, [who]) => {
      const { json } = await s.call(who, "GET", `${W}/tokens`);
      // A tela da base mostrava a ordem do servidor; a do PR, sem escolha, tem de mostrar a mesma.
      const shown = s === pr ? pickTokens(json, { query: "", state: "", sort: "created" }, Date.now()) : json;
      return shown.map((t) => [logical(s, t.id), t.name, t.scopes, Boolean(t.revokedAt), Boolean(t.lastUsedAt)]);
    }],
    "ver membros": [2, () => [pick(Object.keys(PEOPLE))], async (s, [who]) => {
      const { json } = await s.call(who, "GET", `${W}/users`);
      const row = (u) => [u.email, u.name, u.role];
      // Na tela a ordem mudou por pedido da issue: ali só se confere que ninguém some.
      return [json.map(row), (s === pr ? pickMembers(json, { query: "", role: "", sort: "name" }) : json).map(row).sort()];
    }],
    "ver auditoria": [3, () => [pick(["ana", "ana", "bia"])], async (s, [who]) => trail(s, who)],
  };
  const deck = Object.entries(OPS).flatMap(([name, [weight]]) => Array(weight).fill(name));

  let ops = 0;
  let differences = 0;
  const same = (what, a, b) => {
    ops++;
    const [x, y] = [JSON.stringify(a), JSON.stringify(b)];
    if (x === y) return;
    if (differences++ < 5) {
      let at = 0;
      while (x[at] === y[at]) at++;
      console.log(`DIFERE na operação ${ops} (${what}):\n  base: …${x.slice(Math.max(0, at - 100), at + 200)}\n  PR:   …${y.slice(Math.max(0, at - 100), at + 200)}`);
    }
  };
  const count = {};
  for (let i = 0; i < 1500; i++) {
    const name = pick(deck);
    const [, draw, run] = OPS[name];
    const args = draw();
    count[name] = (count[name] ?? 0) + 1;
    same(`${name} ${JSON.stringify(args).slice(0, 120)}`, await run(base, args), await run(pr, args));
  }
  same("auditoria inteira no fim", await trail(base, "ana"), await trail(pr, "ana"));

  // Os endereços e a volta do editor, com o código de tela das duas árvores.
  const [was, now] = await Promise.all([baseDir, process.cwd()].map(async (dir) => ({ ...(await load(dir, "workspace.ts")), ...(await load(dir, "backTarget.ts")) })));
  const ID = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
  const PATHS = ["", "/", "/sem-colecao", "/lixeira", `/colecao/${ID[0]}`, `/colecao/x`, `/scene/${ID[1]}`, "/membros", "/tokens", "/auditoria", "/integracoes", "/configuracoes", "/perfil", "/nada"];
  const QUERIES = ["", "?x=1", "?sort=updated", "?sort=nada", "?owner=eu", "?collection=1", "?utm=%zz"];
  for (let i = 0; i < 700; i++) {
    const path = pick(["/w/time-teste", "/w/outro", "/w/XX", "/w/new", "", "/admin"]) + pick(PATHS);
    const query = pick(QUERIES);
    const route = (m) => {
      const r = m.parseRoute(path, query);
      return [r, r.kind === "workspace" ? m.appPath(r.slug, r.page) : null];
    };
    same(`endereço ${path}${query}`, route(was), route(now));
    const from = pick([undefined, null, { kind: "all" }, { kind: "none" }, { kind: "trash" }, { kind: "collection", id: pick(ID) }, { kind: "collection", id: "x" }, { kind: "members" }, { kind: "all", choice: null }]);
    const scene = pick([null, { collectionId: null, deletedAt: null }, { collectionId: pick(ID), deletedAt: null }, { collectionId: pick(ID), deletedAt: "2026-12-01T00:00:00Z" }, { collectionId: null, deletedAt: "2026-12-01T00:00:00Z" }]);
    const back = (m) => m.appPath("time-teste", m.backTarget({ from }, scene));
    same(`voltar aos desenhos de ${JSON.stringify(from)}`, back(was), back(now));
  }

  console.log(Object.entries(count).map(([k, v]) => `${k}: ${v}`).join(", "));
  console.log(`desenhos criados: ${base.ids.scene.length}, coleções: ${base.ids.collection.length}, tokens: ${base.ids.token.length}; endereços e voltas: 1400`);
  console.log(`oute-compara: ${ops} operações, ${differences} diferenças`);
};

// ---------------------------------------------------------------- carga

/** Roda SQL como superusuário no schema de um dos apps. */
const psql = (schema, sql) => execFileSync("psql", ["-q", "-v", "ON_ERROR_STOP=1", process.env.OUTE_PG_ADMIN, "-c", `SET search_path = ${schema}; ${sql}`], { stdio: ["ignore", "ignore", "inherit"] });

const load5000 = (schema) =>
  psql(
    schema,
    `INSERT INTO scenes (id, title, owner_id, workspace_id, text_content, created_at, updated_at)
      SELECT gen_random_uuid(), left(repeat(translate(md5(g::text), '0123456789abcdef', 'áàâãéêíóôõúüçABC'), 8), 200), u.id, w.id,
        repeat('texto do desenho ', 100), now() - g * interval '1 second', now() - g * interval '1 minute'
      FROM workspaces w, users u, generate_series(1, 5000) g WHERE w.slug = 'time-teste' AND u.email = '${PEOPLE.ana}';
    INSERT INTO audit_events (id, workspace_id, actor_id, action, created_at)
      SELECT gen_random_uuid(), w.id, u.id, CASE WHEN g = 100000 THEN 'token.revoked' ELSE 'link.created' END, now() - g * interval '1 second'
      FROM workspaces w, users u, generate_series(1, 100000) g WHERE w.slug = 'time-teste' AND u.email = '${PEOPLE.ana}';
    ANALYZE scenes; ANALYZE audit_events;`,
  );

/** Cada ordem da lista de desenhos e a auditoria filtrada pela linha mais antiga: o pior caso das duas. */
const REQUESTS = ["/scenes", "/scenes?sort=name", "/scenes?sort=name-desc", "/scenes?sort=created", "/scenes?sort=created-asc", "/scenes?collection=none", "/audit", "/audit?action=token.revoked"];

const measure = async (app) => {
  const times = [];
  for (let run = 0; run < 6; run++) {
    const took = [];
    for (const path of REQUESTS) {
      const start = performance.now();
      must(await app.call("ana", "GET", W + path), path);
      took.push(performance.now() - start);
    }
    if (run) times.push(took); // a primeira passada aquece
  }
  return REQUESTS.map((_, i) => times.map((t) => t[i]).sort((a, b) => a - b)[2]);
};

const heavy = async (base, pr) => {
  for (const s of [base, pr]) load5000(s.schema);
  const [was, now] = [await measure(base), await measure(pr)];
  REQUESTS.forEach((path, i) => console.log(`${path}: ${was[i].toFixed(1)} ms na base, ${now[i].toFixed(1)} ms no PR (mediana de 5)`));
  const total = (list) => (list.reduce((a, b) => a + b, 0) / 1000).toFixed(3);
  console.log(`oute-carga: 5000 desenhos com título de 200 letras e 100000 linhas de auditoria, ${total(was)} s na base, ${total(now)} s no PR`);
};

// ----------------------------------------------------------------

const base = await start(baseBin, "draw_base");
const pr = await start(prBin, "draw_pr");
for (const app of [base, pr]) {
  await prepare(app);
  // Sem o teto do plano gratuito (200 desenhos), que não muda aqui.
  psql(app.schema, "UPDATE workspaces SET plan = 'internal'");
}
await (mode === "carga" ? heavy : compare)(base, pr);
process.exit(0);
