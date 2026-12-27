// Código colado no "Novo desenho", à espera de o editor do desenho criado abrir. Não usa o
// armazenamento do navegador: se a página recarregar antes, o desenho só abre em branco.
//
// O código só sai da fila quando o painel de código termina de tratá-lo (desenhou, ou mostrou
// os erros do código). Fechar o editor ou o painel antes disso o deixa na fila: ao abrir o
// mesmo desenho de novo, ele é desenhado. Antes, o editor o tirava da fila ao abrir, e o
// desenho ficava vazio sem aviso se fechasse nos 100 ms antes de o painel desenhar (#414).
export const pendingCode = new Map<string, string>();

// Como o desenho estava na primeira vez que o editor leu o código da fila. Se o editor fechar antes de o
// painel tratar o código e o desenho mudar por outro meio, o código da fila não vale mais (#477).
const seenAt = new Map<string, string>();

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
  const code = pendingCode.get(sceneId);
  if (code === undefined) return { kind: "none" };
  const before = seenAt.get(sceneId);
  if (before === undefined) {
    seenAt.set(sceneId, stamp);
    return { kind: "code", code };
  }
  if (before === stamp) return { kind: "code", code };
  settlePending(sceneId);
  return { kind: "stale" };
};

/** O painel tratou o código: ele sai da fila. */
export const settlePending = (sceneId: string): void => {
  pendingCode.delete(sceneId);
  seenAt.delete(sceneId);
};
