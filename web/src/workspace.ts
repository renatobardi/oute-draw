// O workspace no navegador: o slug, os endereços do app e da API que o carregam, e a leitura do que o
// servidor diz dos workspaces da pessoa. Sem imports e sem DOM: o teste roda isto direto no Node.

/** O papel de verdade numa associação. As telas de antes dos workspaces só conhecem os três últimos. */
export type MemberRole = "owner" | "admin" | "editor" | "viewer";

export interface WorkspaceRef {
  id: string;
  slug: string;
  name: string;
  /** `active` ou `suspended` (só leitura). */
  status: string;
  role: MemberRole;
  /** `false`: quem administra desligou a IA no workspace. */
  aiEnabled: boolean;
}

// A mesma regra de `internal/store/workspaces.go` (`ValidSlug`): minúsculas, dígitos e hífen, de 3 a 40,
// sem hífen nas pontas, fora os nomes que são (ou podem virar) endereços do próprio app.
const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const RESERVED = new Set(["admin", "api", "app", "assets", "fonts", "healthz", "login", "mcp", "new", "oauth2", "s", "static", "w", "www"]);

/** O slug vem do endereço e de `/api/me`: só o que o servidor aceitaria entra num caminho. */
export const validSlug = (slug: unknown): slug is string => typeof slug === "string" && SLUG.test(slug) && !RESERVED.has(slug);

// Ids do servidor (desenho, coleção, pessoa, convite) são UUIDs; o que não tem essa cara não vira caminho.
const ID = /^[A-Za-z0-9_-]{1,64}$/;
export const validId = (id: unknown): id is string => typeof id === "string" && ID.test(id);

/**
 * O único ponto que monta um endereço da API dentro de um workspace: `/api/scenes` vira
 * `/api/w/<slug>/scenes`. Slug que o servidor não aceitaria é erro, nunca um caminho.
 */
export const apiPath = (slug: unknown, path: string): string => {
  if (!validSlug(slug)) throw new Error("workspace inválido");
  if (!path.startsWith("/api/")) throw new Error("caminho fora da API");
  return `/api/w/${slug}/${path.slice(5)}`;
};

// ---------------------------------------------------------------- o workspace em uso nesta aba

let current: string | null = null;

/** O workspace das chamadas daqui em diante. Slug inválido não entra: fica sem workspace. */
export const setWorkspace = (slug: string | null) => {
  current = validSlug(slug) ? slug : null;
};
export const currentWorkspace = (): string | null => current;

// ---------------------------------------------------------------- a ordem e o filtro de uma lista de desenhos

/** As ordens da lista de desenhos, na ordem em que a tela as oferece. A primeira é a de quem não escolhe. */
export const SCENE_SORTS = ["updated", "name", "name-desc", "created", "created-asc"] as const;
export type SceneSort = (typeof SCENE_SORTS)[number];

/** O que a pessoa escolheu numa tela de desenhos (#497). Vai no endereço; o que falta é o padrão. */
export interface ListChoice {
  sort?: SceneSort;
  /** O id de quem criou. */
  owner?: string;
  /** Só em "Todos": o id de uma coleção, ou "none" para os desenhos sem coleção. */
  collection?: string;
}

// Os ids que o servidor aceita num filtro (`store.SceneFilter.Listed`).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const listId = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

const LISTS = new Set(["all", "none", "collection", "trash"]);

/** A escolha como veio do endereço ou do histórico, só com valores conhecidos; `undefined` quando não sobra nada. */
export const readChoice = (raw: unknown, kind: Page["kind"]): ListChoice | undefined => {
  if (!LISTS.has(kind) || !raw || typeof raw !== "object") return undefined;
  const { sort, owner, collection } = raw as Record<string, unknown>;
  const out: ListChoice = {};
  if (sort !== SCENE_SORTS[0] && SCENE_SORTS.includes(sort as SceneSort)) out.sort = sort as SceneSort;
  if (listId(owner)) out.owner = owner;
  if (kind === "all" && (collection === "none" || listId(collection))) out.collection = collection;
  return Object.keys(out).length ? out : undefined;
};

// ---------------------------------------------------------------- endereços do app

export type Page =
  | { kind: "all"; choice?: ListChoice }
  | { kind: "none"; choice?: ListChoice }
  | { kind: "collection"; id: string; choice?: ListChoice }
  | { kind: "trash"; choice?: ListChoice }
  | { kind: "members" }
  | { kind: "integrations" }
  | { kind: "tokens" }
  | { kind: "settings" }
  | { kind: "audit" }
  | { kind: "profile" }
  | { kind: "scene"; id: string };

export type Route =
  | { kind: "root" }
  | { kind: "login" }
  | { kind: "share"; token: string }
  | { kind: "invite" }
  /** Um aplicativo pede para se conectar (OAuth). */
  | { kind: "authorize" }
  | { kind: "newWorkspace" }
  /** A administração da plataforma, fora de qualquer workspace. */
  | { kind: "admin" }
  | { kind: "workspace"; slug: string; page: Page }
  /** Endereço de antes dos workspaces: abre no workspace certo (`legacyTarget`). */
  | { kind: "legacy"; page: Page }
  | { kind: "notFound" }
  | { kind: "components" };

const PAGES: Record<string, Page["kind"]> = {
  "sem-colecao": "none",
  lixeira: "trash",
  membros: "members",
  integracoes: "integrations",
  tokens: "tokens",
  configuracoes: "settings",
  auditoria: "audit",
  perfil: "profile",
};

const pageSuffix = (page: Page): string => {
  if (page.kind === "all") return "";
  if (page.kind === "scene") return `/scene/${page.id}`;
  if (page.kind === "collection") return `/colecao/${page.id}`;
  return `/${Object.keys(PAGES).find((k) => PAGES[k] === page.kind)}`;
};

/** O endereço de uma tela de um workspace. */
export const appPath = (slug: string, page: Page = { kind: "all" }): string => {
  if (!validSlug(slug)) throw new Error("workspace inválido");
  if ((page.kind === "scene" || page.kind === "collection") && !validId(page.id)) throw new Error("id inválido");
  const query = "choice" in page ? new URLSearchParams({ ...page.choice }).toString() : "";
  return `/w/${slug}${pageSuffix(page)}${query && `?${query}`}`;
};

export const NEW_WORKSPACE_PATH = "/w/new";
export const INVITE_PATH = "/convite";
export const ADMIN_PATH = "/admin";
/** Onde um aplicativo manda a pessoa para autorizar a conexão; o servidor anuncia este endereço. */
export const AUTHORIZE_PATH = "/oauth/authorize";

const readPage = (parts: string[]): Page | null => {
  if (parts.length === 0) return { kind: "all" };
  if (parts.length === 1 && Object.hasOwn(PAGES, parts[0])) return { kind: PAGES[parts[0]] } as Page;
  if (parts.length === 2 && parts[0] === "scene" && validId(parts[1])) return { kind: "scene", id: parts[1] };
  if (parts.length === 2 && parts[0] === "colecao" && validId(parts[1])) return { kind: "collection", id: parts[1] };
  return null;
};

/**
 * O que um endereço do app abre. `pathname` e `search` vêm de `location`, como o navegador os dá (sem
 * decodificar): um slug com `%2f`, `..` ou maiúscula não é um workspace, é "não encontrado".
 */
export const parseRoute = (pathname: string, search = ""): Route => {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length === 0) {
    // Os dois endereços com `?view=` que o app já distribuiu (o link das Configurações na janela da IA).
    const view = new URLSearchParams(search).get("view");
    if (view === "configuracoes") return { kind: "legacy", page: { kind: "settings" } };
    if (view === "perfil") return { kind: "legacy", page: { kind: "profile" } };
    return { kind: "root" };
  }
  if (pathname === "/login") return { kind: "login" };
  if (pathname === INVITE_PATH) return { kind: "invite" };
  if (pathname === ADMIN_PATH) return { kind: "admin" };
  if (pathname === AUTHORIZE_PATH) return { kind: "authorize" };
  if (pathname === "/dev/components") return { kind: "components" };
  if (parts[0] === "s" && parts.length === 2) return { kind: "share", token: parts[1] };
  if (parts[0] === "scene" && parts.length === 2) return validId(parts[1]) ? { kind: "legacy", page: { kind: "scene", id: parts[1] } } : { kind: "notFound" };
  if (parts[0] === "w") {
    if (pathname === NEW_WORKSPACE_PATH) return { kind: "newWorkspace" };
    if (parts.length < 2 || !validSlug(parts[1])) return { kind: "notFound" };
    const page = readPage(parts.slice(2));
    if (!page) return { kind: "notFound" };
    const choice = readChoice(Object.fromEntries(new URLSearchParams(search)), page.kind);
    return { kind: "workspace", slug: parts[1], page: choice ? ({ ...page, choice } as Page) : page };
  }
  // Qualquer outro caminho sempre abriu os desenhos: continua abrindo.
  return { kind: "root" };
};

// ---------------------------------------------------------------- o que `/api/me` diz

const ROLES = new Set(["owner", "admin", "editor", "viewer"]);

/**
 * A lista de workspaces de `/api/me`, lida sem confiar no formato: item que não é um workspace (sem
 * slug válido, sem papel conhecido) fica de fora, e a falta da lista é uma lista vazia.
 */
export const readWorkspaces = (raw: unknown): WorkspaceRef[] => {
  if (!Array.isArray(raw)) return [];
  const out: WorkspaceRef[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const w = item as Record<string, unknown>;
    if (!validSlug(w.slug) || seen.has(w.slug) || typeof w.role !== "string" || !ROLES.has(w.role)) continue;
    seen.add(w.slug);
    out.push({
      id: typeof w.id === "string" ? w.id : "",
      slug: w.slug,
      name: typeof w.name === "string" && w.name.trim() ? w.name : w.slug,
      status: typeof w.status === "string" ? w.status : "active",
      role: w.role as MemberRole,
      aiEnabled: w.aiEnabled !== false,
    });
  }
  return out;
};

/** Um workspace da pessoa que está em exclusão e ainda pode ser mantido. */
export interface LeavingWorkspace {
  slug: string;
  name: string;
  /** Até quando dá para manter (ISO), ou "" se o servidor não disse. */
  keepUntil: string;
}

/** A lista `deleting` de `/api/me`, lida com o mesmo cuidado de `readWorkspaces`. */
export const readLeaving = (raw: unknown): LeavingWorkspace[] => {
  if (!Array.isArray(raw)) return [];
  const out: LeavingWorkspace[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const w = item as Record<string, unknown>;
    const slug = w.slug;
    if (!validSlug(slug) || out.some((o) => o.slug === slug)) continue;
    const until = typeof w.keepUntil === "string" && !Number.isNaN(Date.parse(w.keepUntil)) ? w.keepUntil : "";
    out.push({ slug, name: typeof w.name === "string" && w.name.trim() ? w.name : slug, keepUntil: until });
  }
  return out;
};

/** Um prazo em dias de `/api/me`: 0 (nunca) para tudo o que não é um número de dias. */
export const readDays = (raw: unknown): number => (typeof raw === "number" && Number.isInteger(raw) && raw > 0 && raw <= 3650 ? raw : 0);

export const daysLabel = (n: number): string => (n === 1 ? "1 dia" : `${n.toLocaleString("pt-BR")} dias`);

/** O workspace que "/" abre: o último usado, se a pessoa ainda está nele; senão o primeiro da lista. */
export const pickWorkspace = (list: readonly WorkspaceRef[], last: string | null): WorkspaceRef | null => list.find((w) => w.slug === last) ?? list[0] ?? null;

/**
 * Onde procurar o que um endereço antigo abre, em ordem: o último workspace usado e depois os outros.
 * Um desenho antigo (`/scene/<id>`) é testado em cada um até abrir; as outras telas abrem no primeiro.
 */
export const legacyCandidates = (list: readonly WorkspaceRef[], last: string | null): string[] => {
  const first = pickWorkspace(list, last);
  return first ? [first.slug, ...list.filter((w) => w.slug !== first.slug).map((w) => w.slug)] : [];
};

/** Papel como as telas de antes dos workspaces conhecem: para elas o dono é um admin. */
export const legacyRole = (role: MemberRole): "admin" | "editor" | "viewer" => (role === "owner" ? "admin" : role);

/** Quem administra o workspace, também com ele suspenso (quando `user.role` vira o de quem só lê). */
export const administers = (w: WorkspaceRef | undefined): boolean => w?.role === "owner" || w?.role === "admin";

/** Se a IA serve para algo aqui: configurada no servidor, e ligada no workspace aberto. */
export const aiWorks = (me: { features: { ai: boolean }; workspace?: Pick<WorkspaceRef, "aiEnabled"> } | null | undefined): boolean => !!me?.features.ai && me.workspace?.aiEnabled !== false;

export const ROLE_LABEL: Record<MemberRole, string> = { owner: "Dono", admin: "Admin", editor: "Editor", viewer: "Leitor" };

// ---------------------------------------------------------------- criar workspace

/** O endereço sugerido a partir do nome: sem acento, minúsculo, com hífen no lugar do resto. */
export const slugFromName = (name: string): string =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 40)
    .replace(/-+$/, "");

/** Por que um endereço não serve, ou "" quando serve. */
export const slugProblem = (slug: string): string => {
  if (validSlug(slug as unknown)) return "";
  if (RESERVED.has(slug)) return "Esse endereço é reservado. Escolha outro.";
  if (slug.length < 3) return "O endereço precisa ter ao menos 3 caracteres.";
  if (slug.length > 40) return "O endereço pode ter até 40 caracteres.";
  return "Use só letras minúsculas, números e hífen, sem hífen no começo nem no fim.";
};

// ---------------------------------------------------------------- convite

// O token do convite é base64 de URL (`store.NewToken`); o servidor aceita de 16 a 128 caracteres.
const INVITE_TOKEN = /^[A-Za-z0-9_-]{16,128}$/;

/** O token de um convite, lido do que vem depois do "#". Outra coisa ali não é um token. */
export const inviteToken = (hash: string): string | null => {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  return INVITE_TOKEN.test(raw) ? raw : null;
};

/** O link do convite como a pessoa copia: o servidor sem endereço público manda só o caminho. */
export const inviteLink = (link: string, origin: string): string => (link.startsWith("/") && !link.startsWith("//") ? origin + link : link);

// ---------------------------------------------------------------- cotas

const QUOTAS: Record<string, string> = {
  members: "O workspace atingiu o limite de pessoas do plano. Convites pendentes também contam: remova alguém ou cancele um convite.",
  invites: "O workspace atingiu o limite de pessoas do plano. Convites pendentes também contam: remova alguém ou cancele um convite.",
  scenes: "O workspace atingiu o limite de desenhos do plano. Exclua de vez algum desenho, inclusive da lixeira, para criar outro.",
  collections: "O workspace atingiu o limite de coleções do plano. Exclua uma coleção para criar outra.",
  file_bytes: "O workspace atingiu o limite de espaço para imagens do plano. Exclua de vez desenhos com imagens para liberar espaço.",
  scene_file_bytes: "Este desenho atingiu o limite de espaço para imagens do plano. Use uma imagem menor ou remova outra.",
  named_versions: "Este desenho atingiu o limite de versões com nome do plano. Exclua uma versão para salvar outra.",
  links: "Este desenho atingiu o limite de links do plano. Revogue um link para criar outro.",
  embeds: "Este desenho atingiu o limite de tokens de incorporação do plano. Revogue um para criar outro.",
};

/** O que a tela diz quando o servidor responde 402: qual limite do plano foi atingido. */
export const quotaMessage = (quota: unknown): string =>
  typeof quota === "string" && Object.hasOwn(QUOTAS, quota) ? QUOTAS[quota] : "O workspace atingiu um limite do plano. Veja o uso em Configurações.";

/** Bytes em texto: "512 B", "1,5 MB". */
export const bytesLabel = (n: number): string => {
  if (!Number.isFinite(n) || n < 0) return "—";
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString("pt-BR", { maximumFractionDigits: v < 10 ? 1 : 0 })} ${units[i]}`;
};

// ---------------------------------------------------------------- o que fica no navegador

/** O último workspace aberto neste navegador: é para onde "/" leva. */
export const LAST_WORKSPACE_KEY = "oute-draw:workspace";
/** Grade ou lista: uma escolha por workspace. */
export const layoutKey = (slug: string) => `oute-draw:layout:${slug}`;
/** O token do convite enquanto a pessoa faz login: só nesta aba, e sai dali ao ser lido. */
export const PENDING_INVITE_KEY = "oute-draw:convite";
