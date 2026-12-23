import { serverMessage } from "./apiMessages.ts";
import type { Preview } from "./dsl/ops.ts";
import type { TeamStyle } from "./dsl/team.ts";

// Typed access to the Go API. Everything the UI knows about the server is here.

export type Role = "admin" | "editor" | "viewer";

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
  user: User;
  features: { ai: boolean; email: boolean };
}

/** O que o navegador sabe da IA. A chave própria nunca vem: só se existe e seus 4 últimos caracteres. */
export interface AiStatus {
  enabled: boolean;
  creditEnabled: boolean;
  /** Micro-dólares (1 US$ = 1 000 000); pode ficar negativo depois da última chamada. */
  balanceMicro: number;
  /** O crédito que esta pessoa recebeu uma vez: quem entrou antes da mudança de US$ 3 para US$ 1 mantém o seu. */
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

export interface Collection {
  id: string;
  name: string;
  sceneCount: number;
}

export interface SceneMeta {
  id: string;
  title: string;
  collectionId: string | null;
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
}

export interface VersionContent extends Version {
  elements: unknown[];
  appState: Record<string, unknown>;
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
  /** O servidor diz que quem escreveu entrou por um link, sem conta. */
  guest?: boolean;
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

export type Scope = "read" | "write" | "comment";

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
}

/** `secret` só vem nesta resposta. */
export interface NewToken {
  token: ApiToken;
  secret: string;
}

export interface ApiCall {
  at: string;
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
  ) {
    super(message);
  }
}

const messages: Record<number, string> = {
  401: "Sessão expirada. Recarregue a página para entrar de novo.",
  403: "Você não tem permissão para isso.",
  404: "Não encontrado.",
  413: "Grande demais para enviar.",
};

export async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  init: { headers?: Record<string, string>; keepalive?: boolean; raw?: BodyInit } = {},
): Promise<T> {
  // Asking for JSON makes the login proxy answer 401 instead of redirecting a
  // background request to the identity provider.
  const headers: Record<string, string> = { Accept: "application/json", ...init.headers };
  let payload: BodyInit | undefined = init.raw;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body: payload, keepalive: init.keepalive });
  } catch {
    throw new ApiError(0, "Sem conexão com o servidor.");
  }
  if (!res.ok) {
    let detail = "";
    let reason: string | undefined;
    let problems: string[] | undefined;
    let code: string | undefined;
    try {
      const answer = await res.json();
      detail = answer.error ?? "";
      reason = answer.reason;
      code = typeof answer.code === "string" ? answer.code : undefined;
      problems = Array.isArray(answer.problems) ? answer.problems.filter((p: unknown) => typeof p === "string") : undefined;
    } catch {
      /* not JSON: the proxy answered, not the app */
    }
    throw new ApiError(res.status, messages[res.status] ?? serverMessage(res.status, detail), reason, problems, code, detail);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

const get = <T>(path: string) => request<T>("GET", path);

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
  let res: Response;
  try {
    res = await fetch(`/api/icons/${encodeURIComponent(id)}/png`);
  } catch {
    throw new ApiError(0, "Sem conexão com o servidor.");
  }
  if (!res.ok) throw new ApiError(res.status, messages[res.status] ?? serverMessage(res.status));
  return res.arrayBuffer();
}

export const api = {
  icons: () => get<Omit<TeamIcon, "png">[]>("/api/icons"),
  iconPng,
  addIcon: (name: string, svg: string) => request<TeamIcon>("POST", "/api/icons", { name, svg }),
  deleteIcon: (id: string) => request<void>("DELETE", `/api/icons/${id}`),

  me: () => get<Me>("/api/me"),
  users: () => get<User[]>("/api/users"),
  profile: () => get<Profile>("/api/profile"),
  saveProfile: (p: ProfileText) => request<Profile>("PUT", "/api/profile", p),
  setAvatar: (kind: Exclude<AvatarKind, "upload">, github = "") => request<Profile>("PUT", "/api/profile/avatar", { kind, github }),
  /** A figura vai como está; o servidor lê o tipo dos bytes e guarda só o PNG que ele mesmo pinta. */
  uploadAvatar: (file: Blob) => request<Profile>("POST", "/api/profile/avatar", undefined, { raw: file, headers: { "Content-Type": "application/octet-stream" } }),
  notices: () => get<{ items: Notice[]; unread: number }>("/api/notifications"),
  markNoticesRead: (commentId?: string) => request<void>("POST", "/api/notifications/read", commentId ? { commentId } : {}),
  noticePrefs: () => get<NoticePrefs>("/api/notification-prefs"),
  saveNoticePrefs: (p: NoticePrefs) => request<NoticePrefs>("PUT", "/api/notification-prefs", p),
  setRole: (id: string, role: Role) => request<void>("PATCH", `/api/users/${id}`, { role }),

  library: () => get<unknown[]>("/api/library"),
  saveLibrary: (items: unknown) => request<void>("PUT", "/api/library", items),

  collections: () => get<Collection[]>("/api/collections"),
  createCollection: (name: string) => request<Collection>("POST", "/api/collections", { name }),
  renameCollection: (id: string, name: string) => request<void>("PATCH", `/api/collections/${id}`, { name }),
  deleteCollection: (id: string) => request<void>("DELETE", `/api/collections/${id}`),

  scenes: (f: { collection?: string; q?: string; trash?: boolean }) => {
    const p = new URLSearchParams();
    if (f.collection) p.set("collection", f.collection);
    if (f.q) p.set("q", f.q);
    if (f.trash) p.set("trash", "1");
    return get<SceneMeta[]>(`/api/scenes?${p}`);
  },
  createScene: (s: { title: string; collectionId?: string | null; elements?: unknown[]; appState?: unknown }) =>
    request<{ id: string }>("POST", "/api/scenes", s),
  patchScene: (id: string, patch: { title?: string; collectionId?: string | null; slideOrder?: string[] }) =>
    request<void>("PATCH", `/api/scenes/${id}`, patch),
  trashScene: (id: string) => request<void>("DELETE", `/api/scenes/${id}`),
  purgeScene: (id: string) => request<void>("DELETE", `/api/scenes/${id}?permanent=1`),
  restoreScene: (id: string) => request<void>("POST", `/api/scenes/${id}/restore`),
  duplicateScene: (id: string, title: string) =>
    request<{ id: string }>("POST", `/api/scenes/${id}/duplicate`, { title }),

  versions: (id: string) => get<Version[]>(`/api/scenes/${id}/versions`),
  version: (id: string, vid: string) => get<VersionContent>(`/api/scenes/${id}/versions/${vid}`),
  createVersion: (id: string, label: string) => request<Version>("POST", `/api/scenes/${id}/versions`, { label }),
  deleteVersion: (id: string, vid: string) => request<void>("DELETE", `/api/scenes/${id}/versions/${vid}`),
  restoreVersion: (id: string, vid: string) => request<void>("POST", `/api/scenes/${id}/versions/${vid}/restore`),

  shares: (id: string) => get<ShareLink[]>(`/api/scenes/${id}/shares`),
  createShare: (id: string, s: { mode: "view" | "edit"; password?: string; expiresAt?: string | null }) =>
    request<ShareLink>("POST", `/api/scenes/${id}/shares`, s),
  deleteShare: (id: string, sid: string) => request<void>("DELETE", `/api/scenes/${id}/shares/${sid}`),

  embeds: (id: string) => get<Embed[]>(`/api/scenes/${id}/embeds`),
  createEmbed: (id: string) => request<Embed>("POST", `/api/scenes/${id}/embeds`),
  deleteEmbed: (id: string, eid: string) => request<void>("DELETE", `/api/scenes/${id}/embeds/${eid}`),

  tokens: (all: boolean) => get<ApiToken[]>(`/api/tokens${all ? "?all=1" : ""}`),
  tokenCalls: (all: boolean) => get<ApiCall[]>(`/api/tokens/calls${all ? "?all=1" : ""}`),
  createToken: (t: { name: string; scopes: Scope[]; days: number }) => request<NewToken>("POST", "/api/tokens", t),
  revokeToken: (id: string) => request<void>("DELETE", `/api/tokens/${id}`),

  teamStyle: () => get<TeamStyleView>("/api/team-style"),
  saveTeamStyle: (style: TeamStyle) => request<TeamStyleView>("PUT", "/api/team-style", style),
  saveAiPresets: (presets: AiPresets) => request<TeamStyleView>("PUT", "/api/ai/presets", presets),

  aiStatus: () => get<AiStatus>("/api/ai/status"),
  saveAiKey: (provider: string, key: string) => request<AiStatus>("PUT", "/api/ai/key", { provider, key }),
  /** Os modelos que a chave guardada pode chamar, pedidos ao provedor pelo servidor. `default` vazio: é preciso escolher. */
  aiModels: (provider: string) => get<{ models: string[]; default: string }>(`/api/ai/models?provider=${encodeURIComponent(provider)}`),
  setAiChoice: (provider: string, model: string) => request<AiStatus>("PUT", "/api/ai/choice", { provider, model }),
  editDiagram: (dsl: string, prompt: string) => request<EditDiagram>("POST", "/api/ai/edit-diagram", { dsl, prompt }),
  reviewScene: (id: string) => request<ReviewResult>("POST", `/api/scenes/${id}/review`),
  deleteAiKey: (provider: string) => request<AiStatus>("DELETE", `/api/ai/key?provider=${encodeURIComponent(provider)}`),
  textToDiagram: (prompt: string) => request<TextToDiagram>("POST", "/api/ai/text-to-diagram", { prompt }),
  /** Foto, print ou PDF vira código do Draw. O arquivo vai no corpo e o servidor não o guarda (#149). */
  imageToDiagram: (file: File, hint: string) => {
    const form = new FormData();
    form.append("file", file);
    if (hint) form.append("prompt", hint);
    return request<TextToDiagram>("POST", "/api/ai/image-to-diagram", undefined, { raw: form });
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
  wsQuery: string;
  /** Scene id for member-only features (history, sharing); null for guests. */
  memberSceneId: string | null;
}

export const memberDoor = (sceneId: string): Door => ({
  base: `/api/scenes/${sceneId}`,
  headers: {},
  wsQuery: "",
  memberSceneId: sceneId,
});

export const linkDoor = (token: string, guestName: string, access: string): Door => {
  const q = new URLSearchParams({ name: guestName });
  const headers: Record<string, string> = { "X-Guest-Name": encodeURIComponent(guestName) };
  if (access) {
    q.set("access", access);
    headers["X-Share-Access"] = access;
  }
  return { base: `/api/public/s/${token}`, headers, wsQuery: q.toString(), memberSceneId: null };
};

export const sceneApi = (door: Door) => {
  const h = { headers: door.headers };
  const binary = { headers: { ...door.headers, "Content-Type": "application/octet-stream" } };
  const bytes = (u: Uint8Array) => new Blob([u as Uint8Array<ArrayBuffer>]);
  return {
    load: () => request<SceneResponse>("GET", door.base, undefined, h),
    save: (body: { elements: unknown[]; appState?: unknown; thumbnail?: string }, keepalive = false) =>
      request<{ version: number; changed: boolean }>("PUT", `${door.base}/content`, body, { ...h, keepalive }),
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
    wsUrl: () => {
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      return `${proto}//${location.host}${door.base}/ws${door.wsQuery ? `?${door.wsQuery}` : ""}`;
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
