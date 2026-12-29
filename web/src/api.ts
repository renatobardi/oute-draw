import { knownMessage, serverMessage } from "./apiMessages.ts";
import { ifNoneMatch, readAnswer } from "./conditional.ts";
import { NEEDS_ACCEPTANCE, askAcceptance, readLegal, type Legal } from "./legal.ts";
import { liveProtocols } from "./live.ts";
import { apiPath, currentWorkspace, listId, quotaMessage, readDays, readLeaving, readWorkspaces, validSlug, type LeavingWorkspace, type MemberRole, type WorkspaceRef } from "./workspace.ts";
import type { Preview } from "./dsl/ops.ts";
import type { ChatAnswer, ChatRequest } from "./editor/chat.ts";
import type { AuditPage } from "./pages/workspace/auditText.ts";
import type { TeamStyle } from "./dsl/team.ts";

// Typed access to the Go API. Everything the UI knows about the server is here.

/** O papel como as telas de antes dos workspaces conhecem: nelas o dono aparece como admin. */
export type Role = "admin" | "editor" | "viewer";
export type { MemberRole, WorkspaceRef };

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  lastSeenAt: string;
  /** Do perfil: o que a pessoa mostra de si às outras. */
  title: string;
  team: string;
  avatarKind: AvatarKind;
  avatarColor: AvatarColor;
  avatarVersion: number;
}

/** De onde vem o avatar. Gravatar, GitHub e imagem enviada têm uma figura guardada no servidor. */
export type AvatarKind = "initials" | "generated" | "gravatar" | "github" | "upload";
export type AvatarColor = "" | "azul" | "sakura" | "verde" | "ambar" | "violeta" | "grafite";

/** O perfil da própria pessoa. `name` é o nome mostrado: o apelido, ou o nome do login sem ele. */
export interface Profile {
  email: string;
  name: string;
  loginName: string;
  alias: string;
  title: string;
  team: string;
  bio: string;
  timezone: string;
  avatarKind: AvatarKind;
  avatarColor: AvatarColor;
  avatarGithub: string;
  avatarVersion: number;
}
export type ProfileText = Pick<Profile, "alias" | "title" | "team" | "bio" | "timezone" | "avatarColor">;

export interface Me {
  /** Dentro de um workspace (`meIn`), `role` é o papel da pessoa nele, como as telas antigas o conhecem. */
  user: User;
  features: { ai: boolean; email: boolean };
  /** Os workspaces da pessoa, já conferidos (`readWorkspaces`). */
  workspaces: WorkspaceRef[];
  /** Os workspaces de que a pessoa é dona e que estão em exclusão: ainda dá para manter. */
  leaving: LeavingWorkspace[];
  /** Depois de quantos dias o servidor exclui de vez o que ninguém pediu para guardar; 0 é nunca. */
  retention: { trashDays: number; autoVersionDays: number };
  /** O aceite dos termos e da política de privacidade; `null` quando não há o que aceitar. */
  legal: Legal | null;
  /** Se `/admin` abre para esta pessoa. */
  platformAdmin: boolean;
  /** O workspace aberto, com o papel de verdade ("owner" incluído). Só existe dentro de um (`meIn`). */
  workspace?: WorkspaceRef;
}

/** Uma pessoa do workspace, com o papel de verdade. */
export type Member = Omit<User, "role"> & { role: MemberRole; /** Quando entrou neste workspace. */ joinedAt?: string };

/** Convite à espera. O token não vem aqui: só o link, e só na resposta de quem cria. */
export interface Invite {
  id: string;
  email: string;
  role: Role;
  /** O nome de quem convidou (não o id). */
  invitedBy: string;
  createdAt: string;
  expiresAt: string;
}
export interface NewInvite {
  invite: Invite;
  link: string;
  emailed: boolean;
}

/** Um workspace como quem administra a plataforma o vê: só metadado, nada do que está dentro dele. */
export interface PlatformWorkspace {
  id: string;
  slug: string;
  name: string;
  status: string;
  plan: string;
  createdAt: string;
  suspendedAt: string | null;
  deletingAt: string | null;
  /** O dono mais antigo no workspace, e quantos são. Vazio quando não há dono. */
  ownerName: string;
  ownerEmail: string;
  owners: number;
  members: number;
  scenes: number;
  fileBytes: number;
  maxMembers: number | null;
  maxScenes: number | null;
  maxFileBytes: number | null;
  /** Quando alguém do workspace usou o Draw pela última vez, nele ou em outro. */
  lastSeenAt: string | null;
  /** O workspace da própria instalação: não é excluído pela tela. */
  first: boolean;
}
export type PlatformAction = "suspend" | "reactivate" | "delete";

/** O que o workspace guarda e o que o plano deixa guardar. Limite `null`: sem limite. */
export interface Usage {
  plan: string;
  members: number;
  invites: number;
  scenes: number;
  collections: number;
  fileBytes: number;
  maxMembers: number | null;
  maxScenes: number | null;
  maxCollections: number | null;
  maxFileBytes: number | null;
  maxSceneFileBytes: number | null;
  maxNamedVersions: number | null;
  maxLinks: number | null;
  maxEmbeds: number | null;
}

/** O que o navegador sabe da IA. A chave própria nunca vem: só se existe e seus 4 últimos caracteres. */
export interface AiStatus {
  enabled: boolean;
  /** `false`: quem administra o workspace desligou a IA nele. */
  workspaceEnabled?: boolean;
  creditEnabled: boolean;
  /** Micro-dólares (1 US$ = 1 000 000). */
  balanceMicro: number;
  /** O que o workspace recebeu uma vez, para todos os membros; 0 quando não recebeu. */
  grantedMicro: number;
  ownKeyAvailable: boolean;
  hasOwnKey: boolean;
  ownKeyHint: string;
  /** A chave em uso: o provedor, o nome dele e o modelo ("" = o padrão do provedor). Vazios sem chave. */
  activeProvider: string;
  activeName: string;
  activeModel: string;
  /** Todos os provedores aceitos, com a chave da pessoa em cada um, quando há. */
  providers: AiProvider[];
  /** `DRAW_AI_VISION_MODEL` está preenchida: foto e PDF podem virar diagrama (#149). */
  visionEnabled: boolean;
}

/** Um provedor de IA nas Configurações. A chave nunca vem: só se existe e os 4 últimos caracteres. */
export interface AiProvider {
  id: string;
  name: string;
  keyExample: string;
  hasKey: boolean;
  hint: string;
}

/** Presets de IA do workspace: entram no prompt de toda chamada (#24). */
export interface AiPresets {
  rules: string;
  examples: { title: string; code: string }[];
  references: { title: string; text: string }[];
}

export interface TeamStyleView {
  style: TeamStyle;
  presets: AiPresets;
  default: TeamStyle;
}

/** Um estilo da lista do workspace: o nome, se é o padrão e quantos desenhos o escolheram. */
export interface TeamStyleEntry {
  id: string;
  name: string;
  default: boolean;
  style: TeamStyle;
  scenes: number;
  updatedAt: string;
}

export interface TeamStylesView {
  styles: TeamStyleEntry[];
  /** "Padrão do Draw", para começar um estilo novo a partir dele. */
  default: TeamStyle;
  max: number;
  /** Só na resposta de excluir: quantos desenhos usavam o estilo e voltaram a seguir o padrão. */
  released?: number;
}

export interface Collection {
  id: string;
  name: string;
  sceneCount: number;
}

export interface SceneMeta {
  id: string;
  title: string;
  collectionId: string | null;
  /** O estilo do time que o desenho escolheu; nulo = segue o padrão do workspace. */
  styleId: string | null;
  ownerName: string;
  version: number;
  hasThumbnail: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface SceneData extends SceneMeta {
  elements: unknown[];
  appState: Record<string, unknown>;
  slideOrder: string[];
  fileIds: string[];
}

export interface Access {
  canEdit: boolean;
  canComment: boolean;
  guest: boolean;
  name: string;
  /** O servidor diz se esta pessoa participa de chamadas de voz. */
  canCall?: boolean;
}

export interface SceneResponse {
  scene: SceneData;
  access: Access;
  iceServers: RTCIceServer[];
}

export interface Version {
  id: string;
  label: string;
  auto: boolean;
  authorName: string;
  createdAt: string;
  /** O servidor diz se quem a deixou entrou por um link, sem conta; `null` quando não dá para saber. */
  guest?: boolean | null;
}

export interface VersionContent extends Version {
  elements: unknown[];
  appState: Record<string, unknown>;
}

/** O que quem foi convidado vê antes de aceitar. */
export interface InvitePreview {
  workspace: string;
  role: MemberRole;
  /** Vazio quando a conta de quem convidou não existe mais. */
  invitedBy: string;
}

/** Token que só entrega a imagem do desenho, para incorporar em outra página. */
export interface Embed {
  id: string;
  token: string;
  createdAt: string;
}

export interface ShareLink {
  id: string;
  token: string;
  mode: "view" | "edit";
  hasPassword: boolean;
  expiresAt: string | null;
  createdAt: string;
}

export interface Comment {
  id: string;
  threadId: string | null;
  authorId: string | null;
  authorName: string;
  /** O servidor diz se quem escreveu entrou por um link, sem conta; `null` quando não dá para saber. */
  guest?: boolean | null;
  x: number;
  y: number;
  body: string;
  resolvedAt: string | null;
  createdAt: string;
  /** Quem o comentário menciona (#150). */
  mentions: { id: string; name: string }[];
}

/** Uma linha do sino: a menção, o desenho e o começo do comentário. */
export interface Notice {
  commentId: string;
  sceneId: string;
  sceneTitle: string;
  authorName: string;
  excerpt: string;
  createdAt: string;
  readAt: string | null;
}

export interface NoticePrefs {
  inApp: boolean;
  email: boolean;
}

export type Scope = "read" | "write" | "comment" | "delete";

export interface ApiToken {
  id: string;
  userEmail: string;
  name: string;
  hint: string;
  scopes: Scope[];
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  /** Como a última chamada foi respondida (status HTTP). Ausente quando não há nenhuma no registro. */
  lastStatus?: number;
  /** Conexão feita por OAuth: o nome que o aplicativo deu a si mesmo. Ausente num token criado aqui. */
  client?: string;
}

/** O que um aplicativo pede em `/oauth/authorize`, como veio no endereço. */
export type ConnectionRequest = Record<"client_id" | "redirect_uri" | "response_type" | "state" | "code_challenge" | "code_challenge_method" | "scope" | "resource", string>;

/** O que a tela de autorização mostra: quem pede, para onde vai a resposta e o que a pessoa pode dar. */
export interface ConnectionAsk {
  /** O nome foi escrito pelo aplicativo: é texto de fora. */
  client: { name: string };
  redirectTo: string;
  scopes: Scope[];
  workspaces: { slug: string; name: string; role: string; scopes: Scope[] }[];
  days: number;
}

/** `secret` só vem nesta resposta. */
export interface NewToken {
  token: ApiToken;
  secret: string;
}

export interface ApiCall {
  at: string;
  tokenId: string;
  tokenName: string;
  userEmail: string;
  method: string;
  route: string;
  tool: string;
  status: number;
}

/** O que a IA devolve: código na linguagem do Draw (docs/dsl.md), o tipo que ela escolheu e quantos quadros. */
export interface TextToDiagram {
  dsl: string;
  type: string;
  frames: number;
}

/** O que uma revisão de arquitetura e segurança fez (#27): os achados, os comentários criados e os que já estavam em aberto. */
export interface ReviewResult {
  findings: { rule: string; severity: "alta" | "media" | "baixa"; node: string; message: string }[];
  created: Comment[];
  skipped: number;
}

/** A edição que a IA propôs: o código novo, as operações e a prévia (o que entra, muda e sai). Nada foi aplicado ainda. */
export interface EditDiagram {
  dsl: string;
  ops: unknown[];
  preview: Preview;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Por que um link compartilhado morreu; só as rotas do link mandam. */
    public reason?: string,
    /** A IA devolveu código que a linguagem não aceita: o que há de errado, linha a linha. */
    public problems?: string[],
    /** O código de máquina do erro, quando o servidor manda um (`invalid_diagram`). */
    public code?: string,
    /** A frase do servidor, em inglês, como veio. Para quem decide pela frase; nunca para a tela. */
    public detail?: string,
    /** Resposta 402: o nome do limite do plano que a escrita passaria (`scenes`, `file_bytes`…). */
    public quota?: string,
    /** O workspace de que o erro fala: o que impede a pessoa de excluir a conta. */
    public workspace?: { slug: string; name: string },
    /** Pedido de conexão recusado (`/oauth/authorize`): o endereço do aplicativo, já com o motivo, quando é ele quem deve saber. */
    public redirect?: string,
  ) {
    super(message);
  }
}

const NO_WORKSPACE = "Nenhum workspace aberto. Volte ao início e escolha um.";

/**
 * Todo endereço da API que é de um workspace passa por aqui: `/api/scenes` vira `/api/w/<slug>/scenes`,
 * com o workspace aberto nesta aba. Sem workspace devolve "", que `request` recusa sem ir à rede.
 */
const w = (path: string): string => {
  try {
    return apiPath(currentWorkspace(), path);
  } catch {
    return "";
  }
};
/** O mesmo, para o que não passa por `request`: o `src` de uma imagem (miniatura, avatar, ícone do time). */
export const workspaceUrl = w;

/** O que a tela diz de uma resposta de erro: a frase conhecida do servidor, a da cota, ou a do status. */
const errorMessage = (status: number, detail: string, quota?: string): string => {
  if (status === 402) return quotaMessage(quota);
  return knownMessage(detail) ?? messages[status] ?? serverMessage(status);
};

const messages: Record<number, string> = {
  401: "Sessão expirada. Recarregue a página para entrar de novo.",
  403: "Você não tem permissão para isso.",
  404: "Não encontrado.",
  413: "Grande demais para enviar.",
};

/** O corpo de um envio `keepalive`, somado aos outros em andamento, tem teto de 64 KiB no navegador, que recusa na hora o que passa. */
export const KEEPALIVE_BYTES = 60_000;

const fitsKeepalive = (body: BodyInit | undefined) => body === undefined || new Blob([body as BlobPart]).size <= KEEPALIVE_BYTES;

export async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  init: { headers?: Record<string, string>; keepalive?: boolean; raw?: BodyInit; have?: T } = {},
): Promise<T> {
  // Asking for JSON makes the login proxy answer 401 instead of redirecting a
  // background request to the identity provider.
  const headers: Record<string, string> = { Accept: "application/json", ...ifNoneMatch(init.have), ...init.headers };
  let payload: BodyInit | undefined = init.raw;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  if (!path) throw new ApiError(0, NO_WORKSPACE);
  let res: Response;
  try {
    // Grande demais para `keepalive`, vai como envio comum: ao sair da página ele pode não chegar, mas o outro nunca chegaria (`SceneSync.leaving`).
    res = await fetch(path, { method, headers, body: payload, keepalive: init.keepalive && fitsKeepalive(payload) });
  } catch {
    throw new ApiError(0, "Sem conexão com o servidor.");
  }
  if (!res.ok && res.status !== 304) {
    let detail = "";
    let reason: string | undefined;
    let problems: string[] | undefined;
    let code: string | undefined;
    let quota: string | undefined;
    let about: { slug: string; name: string } | undefined;
    let redirect: string | undefined;
    try {
      const answer = await res.json();
      quota = typeof answer.quota === "string" ? answer.quota : undefined;
      detail = answer.error ?? "";
      if (validSlug(answer.workspace)) about = { slug: answer.workspace, name: typeof answer.name === "string" && answer.name ? answer.name : answer.workspace };
      reason = answer.reason;
      code = typeof answer.code === "string" ? answer.code : undefined;
      redirect = typeof answer.redirect === "string" ? answer.redirect : undefined;
      problems = Array.isArray(answer.problems) ? answer.problems.filter((p: unknown) => typeof p === "string") : undefined;
    } catch {
      /* not JSON: the proxy answered, not the app */
    }
    if (code === NEEDS_ACCEPTANCE) askAcceptance();
    throw new ApiError(res.status, errorMessage(res.status, detail, quota), reason, problems, code, detail, quota, about, redirect);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  return readAnswer(res, init.have, () => res.json() as Promise<T>);
}

const send = request;

/** `have` é a lista que já está na tela: se o servidor disser que nada mudou (304), volta ela mesma. */
const get = <T>(path: string, have?: T) => request<T>("GET", path, undefined, { have });

/** Ícone do time: o servidor pinta o SVG enviado e só guarda e devolve o PNG (base64). */
export interface TeamIcon {
  id: string;
  slug: string;
  name: string;
  hash: string;
  /** Só a resposta do envio traz a figura; a lista não (#127). */
  png?: string;
}

/** A figura de um ícone do time. O navegador revalida pelo ETag (o hash dela): figura que ele já tem custa um 304. */
async function iconPng(id: string): Promise<ArrayBuffer> {
  const url = w(`/api/icons/${encodeURIComponent(id)}/png`);
  if (!url) throw new ApiError(0, NO_WORKSPACE);
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new ApiError(0, "Sem conexão com o servidor.");
  }
  if (!res.ok) throw new ApiError(res.status, messages[res.status] ?? serverMessage(res.status));
  return res.arrayBuffer();
}

export const api = {
  icons: () => get<Omit<TeamIcon, "png">[]>(w("/api/icons")),
  iconPng,
  addIcon: (name: string, svg: string) => request<TeamIcon>("POST", w("/api/icons"), { name, svg }),
  deleteIcon: (id: string) => request<void>("DELETE", w(`/api/icons/${id}`)),

  /** A lista de workspaces sai conferida: o resto do app não relê o formato. */
  me: async (): Promise<Me> => {
    const me = await get<Me>("/api/me");
    const raw = me as { platformAdmin?: unknown; workspaces?: unknown; deleting?: unknown; legal?: unknown; retention?: { trashDays?: unknown; autoVersionDays?: unknown } };
    return {
      ...me,
      workspaces: readWorkspaces(raw.workspaces),
      leaving: readLeaving(raw.deleting),
      legal: readLegal(raw.legal),
      platformAdmin: raw.platformAdmin === true,
      retention: { trashDays: readDays(raw.retention?.trashDays), autoVersionDays: readDays(raw.retention?.autoVersionDays) },
    };
  },
  /** Uma página dos workspaces da plataforma; `before` é o `next` da página anterior. */
  platformWorkspaces: (q: string, before: string) => get<{ workspaces: PlatformWorkspace[]; next: string }>(`/api/admin/workspaces?${new URLSearchParams({ q, before })}`),
  platformAct: (id: string, action: PlatformAction, reason: string, confirm: string) =>
    request<void>("POST", `/api/admin/workspaces/${encodeURIComponent(id)}/${action}`, { reason, confirm }),
  /** Só um dono; o endereço do workspace não muda. */
  renameWorkspace: (name: string) => request<void>("PATCH", w("/api/workspace"), { name }),
  /** Um dono pede; o servidor confere o endereço digitado. Durante o prazo dá para voltar atrás (`keepWorkspace`). */
  deleteWorkspace: (confirm: string) => request<unknown>("DELETE", w("/api/workspace"), { confirm }),
  keepWorkspace: (slug: string) => request<WorkspaceRef>("POST", `/api/workspaces/${encodeURIComponent(slug)}/keep`),
  /** Diz se a exportação pode começar; quem baixa é o navegador, em `exportWorkspaceUrl`, sem passar pela memória da aba. */
  canExportWorkspace: () => request<void>("GET", w("/api/workspace/export?check=1")),
  exportWorkspaceUrl: () => w("/api/workspace/export"),
  canExportAccount: () => request<void>("GET", "/api/account/export?check=1"),
  exportAccountUrl: () => "/api/account/export",
  deleteAccount: (confirm: string) => request<void>("DELETE", "/api/account", { confirm }),
  /** Aceita a versão que a pessoa leu; 409 quando já há outra. */
  acceptLegal: (version: string) => request<void>("POST", "/api/legal/accept", { version }),
  createWorkspace: (name: string, slug: string) => request<WorkspaceRef>("POST", "/api/workspaces", { name, slug }),
  /** O que o convite diz antes do aceite. POST, para o token não ir no endereço. */
  previewInvite: (token: string) => request<InvitePreview>("POST", "/api/invites/preview", { token }),
  acceptInvite: (token: string) => request<WorkspaceRef>("POST", "/api/invites/accept", { token }),

  /** As pessoas do workspace, com o papel de verdade. */
  users: (have?: Member[]) => get<Member[]>(w("/api/users"), have),
  removeMember: (id: string) => request<void>("DELETE", w(`/api/users/${id}`)),
  leave: () => request<void>("POST", w("/api/leave")),
  usage: () => get<Usage>(w("/api/usage")),
  invites: (have?: Invite[]) => get<Invite[]>(w("/api/invites"), have),
  createInvite: (email: string, role: Role) => request<NewInvite>("POST", w("/api/invites"), { email, role }),
  deleteInvite: (id: string) => request<void>("DELETE", w(`/api/invites/${id}`)),
  profile: () => get<Profile>("/api/profile"),
  saveProfile: (p: ProfileText) => request<Profile>("PUT", "/api/profile", p),
  setAvatar: (kind: Exclude<AvatarKind, "upload">, github = "") => request<Profile>("PUT", "/api/profile/avatar", { kind, github }),
  /** A figura vai como está; o servidor lê o tipo dos bytes e guarda só o PNG que ele mesmo pinta. */
  uploadAvatar: (file: Blob) => request<Profile>("POST", "/api/profile/avatar", undefined, { raw: file, headers: { "Content-Type": "application/octet-stream" } }),
  notices: () => get<{ items: Notice[]; unread: number }>(w("/api/notifications")),
  markNoticesRead: (commentId?: string) => request<void>("POST", w("/api/notifications/read"), commentId ? { commentId } : {}),
  noticePrefs: () => get<NoticePrefs>(w("/api/notification-prefs")),
  saveNoticePrefs: (p: NoticePrefs) => request<NoticePrefs>("PUT", w("/api/notification-prefs"), p),
  setRole: (id: string, role: MemberRole) => request<void>("PATCH", w(`/api/users/${id}`), { role }),

  library: () => get<unknown[]>(w("/api/library")),
  saveLibrary: (items: unknown) => request<void>("PUT", w("/api/library"), items),

  collections: (have?: Collection[]) => get<Collection[]>(w("/api/collections"), have),
  createCollection: (name: string) => request<Collection>("POST", w("/api/collections"), { name }),
  renameCollection: (id: string, name: string) => request<void>("PATCH", w(`/api/collections/${id}`), { name }),
  deleteCollection: (id: string) => request<void>("DELETE", w(`/api/collections/${id}`)),

  scenes: (f: { collection?: string; q?: string; trash?: boolean; owner?: string; sort?: string }, have?: SceneMeta[]) => {
    // O endereço de uma coleção aceita um id que o servidor recusa na lista; desenho nenhum está nele.
    if (f.collection && f.collection !== "none" && !listId(f.collection)) return Promise.resolve(have ?? []);
    const p = new URLSearchParams();
    if (f.sort) p.set("sort", f.sort);
    if (f.owner) p.set("owner", f.owner);
    if (f.collection) p.set("collection", f.collection);
    if (f.q) p.set("q", f.q);
    if (f.trash) p.set("trash", "1");
    return get<SceneMeta[]>(w(`/api/scenes?${p}`), have);
  },
  createScene: (s: { title: string; collectionId?: string | null; elements?: unknown[]; appState?: unknown }) =>
    request<{ id: string }>("POST", w("/api/scenes"), s),
  patchScene: (id: string, patch: { title?: string; collectionId?: string | null; styleId?: string | null; slideOrder?: string[] }) =>
    request<void>("PATCH", w(`/api/scenes/${id}`), patch),
  trashScene: (id: string) => request<void>("DELETE", w(`/api/scenes/${id}`)),
  purgeScene: (id: string) => request<void>("DELETE", w(`/api/scenes/${id}?permanent=1`)),
  restoreScene: (id: string) => request<void>("POST", w(`/api/scenes/${id}/restore`)),
  duplicateScene: (id: string, title: string) =>
    request<{ id: string }>("POST", w(`/api/scenes/${id}/duplicate`), { title }),

  versions: (id: string) => get<Version[]>(w(`/api/scenes/${id}/versions`)),
  version: (id: string, vid: string) => get<VersionContent>(w(`/api/scenes/${id}/versions/${vid}`)),
  createVersion: (id: string, label: string) => request<Version>("POST", w(`/api/scenes/${id}/versions`), { label }),
  deleteVersion: (id: string, vid: string) => request<void>("DELETE", w(`/api/scenes/${id}/versions/${vid}`)),
  restoreVersion: (id: string, vid: string) => request<void>("POST", w(`/api/scenes/${id}/versions/${vid}/restore`)),

  shares: (id: string) => get<ShareLink[]>(w(`/api/scenes/${id}/shares`)),
  createShare: (id: string, s: { mode: "view" | "edit"; password?: string; expiresAt?: string | null }) =>
    request<ShareLink>("POST", w(`/api/scenes/${id}/shares`), s),
  deleteShare: (id: string, sid: string) => request<void>("DELETE", w(`/api/scenes/${id}/shares/${sid}`)),

  embeds: (id: string) => get<Embed[]>(w(`/api/scenes/${id}/embeds`)),
  createEmbed: (id: string) => request<Embed>("POST", w(`/api/scenes/${id}/embeds`)),
  deleteEmbed: (id: string, eid: string) => request<void>("DELETE", w(`/api/scenes/${id}/embeds/${eid}`)),

  tokens: (all: boolean, have?: ApiToken[]) => get<ApiToken[]>(w(`/api/tokens${all ? "?all=1" : ""}`), have),
  /** Uma página da auditoria; `before` é o `next` da página anterior, e `filter` o que `auditQuery` monta. */
  audit: (before: string, have?: AuditPage, filter = "") => {
    const p = new URLSearchParams(filter);
    if (before) p.set("before", before);
    // Pelo texto, e não por `p.size`: Safari e iOS 16.4 e Chrome 111, que a build atende, não o têm.
    const query = p.toString();
    return get<AuditPage>(w(`/api/audit${query && `?${query}`}`), have);
  },
  tokenCalls: (all: boolean, have?: ApiCall[]) => get<ApiCall[]>(w(`/api/tokens/calls${all ? "?all=1" : ""}`), have),
  createToken: (t: { name: string; scopes: Scope[]; days: number }) => request<NewToken>("POST", w("/api/tokens"), t),
  revokeToken: (id: string) => request<void>("DELETE", w(`/api/tokens/${id}`)),
  connectionAsk: (q: ConnectionRequest) => get<ConnectionAsk>(`/api/oauth/request?${new URLSearchParams(q)}`),
  /** A resposta da pessoa; devolve o endereço do aplicativo para onde a tela vai. */
  answerConnection: (q: ConnectionRequest, answer: { allow: boolean; workspace?: string; scopes?: Scope[] }) => request<{ redirect: string }>("POST", "/api/oauth/consent", { ...q, ...answer }),

  teamStyle: () => get<TeamStyleView>(w("/api/team-style")),
  saveTeamStyle: (style: TeamStyle) => request<TeamStyleView>("PUT", w("/api/team-style"), style),
  teamStyles: () => get<TeamStylesView>(w("/api/team-styles")),
  createTeamStyle: (style: TeamStyle) => request<TeamStylesView>("POST", w("/api/team-styles"), style),
  updateTeamStyle: (id: string, style: TeamStyle) => request<TeamStylesView>("PUT", w(`/api/team-styles/${id}`), style),
  setDefaultTeamStyle: (id: string) => request<TeamStylesView>("PUT", w(`/api/team-styles/${id}/default`)),
  deleteTeamStyle: (id: string) => request<TeamStylesView>("DELETE", w(`/api/team-styles/${id}`)),
  saveAiPresets: (presets: AiPresets) => request<TeamStyleView>("PUT", w("/api/ai/presets"), presets),

  aiStatus: () => get<AiStatus>(w("/api/ai/status")),
  setAiEnabled: (enabled: boolean) => request<void>("PUT", w("/api/ai/enabled"), { enabled }),
  saveAiKey: (provider: string, key: string) => request<AiStatus>("PUT", w("/api/ai/key"), { provider, key }),
  /** Os modelos que a chave guardada pode chamar, pedidos ao provedor pelo servidor. `default` vazio: é preciso escolher. */
  aiModels: (provider: string) => get<{ models: string[]; default: string }>(w(`/api/ai/models?provider=${encodeURIComponent(provider)}`)),
  setAiChoice: (provider: string, model: string) => request<AiStatus>("PUT", w("/api/ai/choice"), { provider, model }),
  editDiagram: (dsl: string, prompt: string) => request<EditDiagram>("POST", w("/api/ai/edit-diagram"), { dsl, prompt }),
  /** Uma fala da conversa sobre o desenho (#561). O servidor não a guarda. */
  chat: (id: string, body: ChatRequest) => request<ChatAnswer>("POST", w(`/api/scenes/${id}/chat`), body),
  reviewScene: (id: string) => request<ReviewResult>("POST", w(`/api/scenes/${id}/review`)),
  deleteAiKey: (provider: string) => request<AiStatus>("DELETE", w(`/api/ai/key?provider=${encodeURIComponent(provider)}`)),
  textToDiagram: (prompt: string) => request<TextToDiagram>("POST", w("/api/ai/text-to-diagram"), { prompt }),
  /** Foto, print ou PDF vira código do Draw. O arquivo vai no corpo e o servidor não o guarda (#149). */
  imageToDiagram: (file: File, hint: string) => {
    const form = new FormData();
    form.append("file", file);
    if (hint) form.append("prompt", hint);
    return request<TextToDiagram>("POST", w("/api/ai/image-to-diagram"), undefined, { raw: form });
  },

  shareInfo: (token: string) => get<{ mode: "view" | "edit"; hasPassword: boolean }>(`/api/public/s/${token}/info`),
  shareUnlock: (token: string, password: string) =>
    request<{ access: string }>("POST", `/api/public/s/${token}/unlock`, { password }),
};

/**
 * A door is one way into a scene's editing surface: a member by scene id, or a
 * guest by share token. The editor only ever talks through a door, so both cases
 * run the same code.
 */
export interface Door {
  base: string;
  headers: Record<string, string>;
  /** Convidado: os subprotocolos da conexão ao vivo (`live.ts`). Lidos a cada conexão, para levar a prova em vigor. */
  live?: () => string[];
  /** Link com senha: chamado quando o servidor deixa de aceitar a prova (ela vence). */
  onLocked?: () => void;
  /** Scene id for member-only features (history, sharing); null for guests. */
  memberSceneId: string | null;
}

/**
 * A porta de um membro guarda o workspace em que o desenho foi aberto: o que ainda sair por ela depois
 * de a aba trocar de workspace (o último salvamento, o fim da conexão ao vivo) vai para o lugar certo.
 */
export const memberDoor = (sceneId: string, slug: string | null = currentWorkspace()): Door => ({
  base: apiPath(slug, `/api/scenes/${encodeURIComponent(sceneId)}`),
  headers: {},
  memberSceneId: sceneId,
});

/** `renew` troca a prova da senha sem trocar de porta: o editor aberto continua, com o que ainda não foi salvo. */
export interface LinkDoor extends Door {
  renew: (access: string) => void;
}

export const linkDoor = (token: string, guestName: string, access: string, onLocked?: () => void): LinkDoor => {
  const headers: Record<string, string> = { "X-Guest-Name": encodeURIComponent(guestName) };
  const renew = (proof: string) => {
    if (proof) headers["X-Share-Access"] = proof;
  };
  renew(access);
  return {
    base: `/api/public/s/${token}`,
    headers,
    live: () => liveProtocols(guestName, headers["X-Share-Access"] ?? ""),
    onLocked: access ? onLocked : undefined,
    memberSceneId: null,
    renew,
  };
};

export const sceneApi = (door: Door) => {
  const request: typeof send = async (...args) => {
    try {
      return await send(...args);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) door.onLocked?.();
      throw e;
    }
  };
  const h = { headers: door.headers };
  const binary = { headers: { ...door.headers, "Content-Type": "application/octet-stream" } };
  const bytes = (u: Uint8Array) => new Blob([u as Uint8Array<ArrayBuffer>]);
  return {
    load: () => request<SceneResponse>("GET", door.base, undefined, h),
    save: (body: { elements: unknown[]; appState?: unknown; thumbnail?: string }, keepalive = false) =>
      request<{ version: number; changed: boolean; missingFiles?: string[] }>("PUT", `${door.base}/content`, body, { ...h, keepalive }),
    getFile: async (fileId: string): Promise<Blob> => {
      const res = await fetch(`${door.base}/files/${fileId}`, { headers: door.headers });
      if (!res.ok) throw new ApiError(res.status, "Imagem indisponível.");
      return res.blob();
    },
    putFile: (fileId: string, blob: Blob) =>
      request<void>("PUT", `${door.base}/files/${fileId}`, undefined, {
        headers: { ...door.headers, "Content-Type": blob.type },
        raw: blob,
      }),
    document: () => request<{ updates: string[]; last: number }>("GET", `${door.base}/document`, undefined, h),
    appendDocument: (update: Uint8Array, keepalive = false) =>
      request<void>("POST", `${door.base}/document`, undefined, { ...binary, raw: bytes(update), keepalive }),
    compactDocument: (last: number, update: Uint8Array) =>
      request<void>("PUT", `${door.base}/document?last=${last}`, undefined, { ...binary, raw: bytes(update) }),
    comments: () => request<Comment[]>("GET", `${door.base}/comments`, undefined, h),
    addComment: (c: { body: string; x?: number; y?: number; threadId?: string; mentions?: string[] }) =>
      request<Comment>("POST", `${door.base}/comments`, c, h),
    patchComment: (id: string, p: { body?: string; resolved?: boolean; mentions?: string[] }) =>
      request<void>("PATCH", `${door.base}/comments/${id}`, p, h),
    deleteComment: (id: string) => request<void>("DELETE", `${door.base}/comments/${id}`, undefined, h),
    openLive: () => {
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      return new WebSocket(`${proto}//${location.host}${door.base}/ws`, door.live?.());
    },
    /** O navegador não diz por que uma conexão ao vivo foi recusada. Num link com senha, um pedido comum diz se foi a prova. */
    liveRefused: () => {
      if (door.onLocked) void request("GET", `${door.base}/comments`, undefined, h).catch(() => {});
    },
  };
};

export type SceneApi = ReturnType<typeof sceneApi>;

export const timeAgo = (iso: string): string => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "agora";
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  if (s < 86400 * 30) return `há ${Math.floor(s / 86400)} d`;
  return new Date(iso).toLocaleDateString("pt-BR");
};
