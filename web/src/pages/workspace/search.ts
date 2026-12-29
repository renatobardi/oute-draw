// Busca, filtro e ordem das listas que já estão inteiras no navegador: coleções, membros e tokens
// (#497). Sem imports de runtime e sem DOM: o teste roda isto direto no Node.
import type { MemberRole } from "../../workspace.ts";

/** Sem acento e sem caixa: é como o que se digita e o que se procura são comparados. */
const fold = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** Se o que foi digitado aparece em um dos textos. Busca vazia acha tudo. */
export const found = (query: string, ...texts: string[]): boolean => {
  const wanted = fold(query.trim());
  return texts.some((t) => fold(t).includes(wanted));
};

export const pickCollections = <T extends { name: string }>(list: T[], query: string): T[] => list.filter((c) => found(query, c.name));

export type MemberSort = "name" | "joined";

/** `joined`: quem entrou por último aparece primeiro. */
export const pickMembers = <T extends { name: string; email: string; role: MemberRole; joinedAt?: string }>(
  list: T[],
  { query, role, sort }: { query: string; role: MemberRole | ""; sort: MemberSort },
): T[] =>
  list
    .filter((m) => (!role || m.role === role) && found(query, m.name, m.email))
    .sort((a, b) => (sort === "joined" ? (b.joinedAt ?? "").localeCompare(a.joinedAt ?? "") : (a.name || a.email).localeCompare(b.name || b.email, "pt-BR")));

export type TokenState = "ativo" | "revogado" | "vencido";
export type TokenSort = "created" | "used";

export const tokenState = (t: { revokedAt: string | null; expiresAt: string }, now = Date.now()): TokenState =>
  t.revokedAt ? "revogado" : Date.parse(t.expiresAt) <= now ? "vencido" : "ativo";

/** O mais novo primeiro, pela criação ou pelo último uso (o nunca usado depois); o revogado sempre no fim. */
export const pickTokens = <T extends { name: string; createdAt: string; lastUsedAt: string | null; revokedAt: string | null; expiresAt: string }>(
  list: T[],
  { query, state, sort }: { query: string; state: TokenState | ""; sort: TokenSort },
  now = Date.now(),
): T[] => {
  const at = (t: T) => Date.parse((sort === "used" ? t.lastUsedAt : t.createdAt) ?? "") || 0;
  return list.filter((t) => (!state || tokenState(t, now) === state) && found(query, t.name)).sort((a, b) => Number(!!a.revokedAt) - Number(!!b.revokedAt) || at(b) - at(a));
};
