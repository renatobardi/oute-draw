// Menções @ em comentários (#150). Sem DOM nem React: o teste roda isto direto no Node.

export interface Member {
  id: string;
  name: string;
  email: string;
}

export interface Mentioned {
  id: string;
  name: string;
}

/** O trecho `@…` em que o cursor está: de onde ele começa e o que já foi digitado depois do `@`. */
export interface Pick {
  start: number;
  query: string;
}

/** Quanto se pode digitar depois do `@` antes de a lista fechar. */
const MAX_QUERY = 30;

/** A menção que o cursor está escrevendo. O `@` tem de abrir uma palavra: `a@b` (um e-mail) não conta. */
export const activeMention = (text: string, caret: number): Pick | null => {
  for (let i = caret - 1; i >= 0 && caret - i <= MAX_QUERY + 1; i--) {
    const c = text[i];
    if (c === "\n") return null;
    if (c === "@") {
      if (i > 0 && !/\s/.test(text[i - 1])) return null;
      return { start: i, query: text.slice(i + 1, caret) };
    }
  }
  return null;
};

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Quem a lista mostra: o nome ou o começo do e-mail contém o que foi digitado; começar por ele vem primeiro. */
export const suggest = (members: Member[], query: string, selfId: string | null, limit = 6): Member[] => {
  const q = fold(query.trim());
  const scored: { m: Member; rank: number }[] = [];
  for (const m of members) {
    if (m.id === selfId || !m.name) continue;
    const name = fold(m.name);
    const local = fold(m.email.split("@")[0] ?? "");
    const rank = name.startsWith(q) || local.startsWith(q) ? 0 : name.split(/\s+/).some((w) => w.startsWith(q)) ? 1 : name.includes(q) || local.includes(q) ? 2 : -1;
    if (rank >= 0) scored.push({ m, rank });
  }
  scored.sort((a, b) => a.rank - b.rank || a.m.name.localeCompare(b.m.name, "pt-BR"));
  return scored.slice(0, limit).map((s) => s.m);
};

/** Troca o `@trecho` pelo `@Nome ` e devolve o texto e onde o cursor fica. */
export const insertMention = (text: string, pick: Pick, caret: number, member: Member) => {
  const label = `@${member.name} `;
  return { text: text.slice(0, pick.start) + label + text.slice(caret), caret: pick.start + label.length };
};

/** Os ids de quem foi escolhido e ainda está no texto com o `@Nome`. Apagar o nome tira a menção. */
export const mentionedIds = (text: string, picked: Member[]): string[] => {
  const ids: string[] = [];
  for (const m of picked) if (text.includes(`@${m.name}`) && !ids.includes(m.id)) ids.push(m.id);
  return ids;
};

export interface Part {
  text: string;
  mention: boolean;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** O texto em pedaços, com os `@Nome` das pessoas mencionadas à parte para ganhar destaque. */
export const parts = (body: string, mentions: Mentioned[]): Part[] => {
  const names = [...new Set(mentions.map((m) => m.name).filter(Boolean))].sort((a, b) => b.length - a.length);
  if (names.length === 0) return [{ text: body, mention: false }];
  const re = new RegExp(`(@(?:${names.map(escape).join("|")}))`, "g");
  return body
    .split(re)
    .filter((t) => t !== "")
    .map((t) => ({ text: t, mention: re.test(t) && ((re.lastIndex = 0), true) }));
};
