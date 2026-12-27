// Código colado no "Novo desenho", ou de um modelo por código, à espera de o editor do desenho criado abrir.
// A fila fica no `sessionStorage` da aba, por id do desenho (#414): recarregar a página antes de o painel
// desenhar não deixa o desenho em branco. Limite: fechar a aba apaga o `sessionStorage`, e aí o desenho
// criado abre em branco. Sem `sessionStorage` (modo privado, cota cheia), a fila vale só na memória da página.
//
// O código só sai da fila quando o painel de código termina de tratá-lo (desenhou, ou mostrou
// os erros do código). Fechar o editor ou o painel antes disso o deixa na fila: ao abrir o
// mesmo desenho de novo, ele é desenhado. Antes, o editor o tirava da fila ao abrir, e o
// desenho ficava vazio sem aviso se fechasse nos 100 ms antes de o painel desenhar (#414).

interface Entry {
  code: string;
  /** Como o desenho estava na primeira vez que o editor leu o código da fila. Se o editor fechar antes de o
   * painel tratar o código e o desenho mudar por outro meio, o código da fila não vale mais (#477). */
  seen?: string;
}

const KEY = "oute-draw:pending:";
const memory = new Map<string, Entry>();

const storage = (): Storage | null => {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
};

const load = (sceneId: string): Entry | undefined => {
  const held = memory.get(sceneId);
  if (held) return held;
  try {
    const raw = storage()?.getItem(KEY + sceneId);
    if (raw === null || raw === undefined) return undefined;
    const found = JSON.parse(raw) as Partial<Entry> | null;
    if (typeof found?.code !== "string") return undefined;
    const entry: Entry = { code: found.code, ...(typeof found.seen === "string" ? { seen: found.seen } : {}) };
    memory.set(sceneId, entry);
    return entry;
  } catch {
    return undefined;
  }
};

const save = (sceneId: string, entry: Entry): void => {
  memory.set(sceneId, entry);
  try {
    storage()?.setItem(KEY + sceneId, JSON.stringify(entry));
  } catch {
    // Cota cheia ou armazenamento bloqueado: a fila vale só na memória desta página.
  }
};

/** Põe `code` na fila do desenho `sceneId`, no lugar do que estivesse lá. */
export const queuePending = (sceneId: string, code: string): void => save(sceneId, { code });

/** O código à espera do desenho `sceneId`, sem tirá-lo da fila. */
export const peekPending = (sceneId: string): string | undefined => load(sceneId)?.code;

/** Marca do conteúdo vivo de um desenho: muda quando um elemento é criado, apagado ou editado. */
export const sceneStamp = (elements: readonly { isDeleted?: boolean; versionNonce?: number }[]): string => {
  let count = 0;
  let sum = 0;
  for (const el of elements) {
    if (el.isDeleted) continue;
    count++;
    sum = (sum + (el.versionNonce ?? 0)) % 2147483647;
  }
  return `${count}:${sum}`;
};

export type Claim = { kind: "none" } | { kind: "code"; code: string } | { kind: "stale" };

/**
 * O código à espera do desenho `sceneId`, sem tirá-lo da fila. `stamp` é a marca do desenho aberto agora.
 * Se o desenho mudou desde a primeira leitura, o código sai da fila e volta `stale`: o editor avisa em vez de
 * trocar o que a pessoa editou.
 */
export const claimPending = (sceneId: string, stamp: string): Claim => {
  const entry = load(sceneId);
  if (!entry) return { kind: "none" };
  const { code, seen: before } = entry;
  if (before === undefined) {
    save(sceneId, { code, seen: stamp });
    return { kind: "code", code };
  }
  if (before === stamp) return { kind: "code", code };
  settlePending(sceneId);
  return { kind: "stale" };
};

/** O painel tratou o código: ele sai da fila. */
export const settlePending = (sceneId: string): void => {
  memory.delete(sceneId);
  try {
    storage()?.removeItem(KEY + sceneId);
  } catch {
    // Armazenamento bloqueado: nada a tirar de lá.
  }
};
