// Código colado no "Novo desenho", à espera de o editor do desenho criado abrir. Não usa o
// armazenamento do navegador: se a página recarregar antes, o desenho só abre em branco.
//
// O código só sai da fila quando o painel de código termina de tratá-lo (desenhou, ou mostrou
// os erros do código). Fechar o editor ou o painel antes disso o deixa na fila: ao abrir o
// mesmo desenho de novo, ele é desenhado. Antes, o editor o tirava da fila ao abrir, e o
// desenho ficava vazio sem aviso se fechasse nos 100 ms antes de o painel desenhar (#414).
export const pendingCode = new Map<string, string>();

/** O código à espera do desenho `sceneId`, sem tirá-lo da fila. */
export const peekPending = (sceneId: string): string | undefined => pendingCode.get(sceneId);

/** O painel tratou o código: ele sai da fila. */
export const settlePending = (sceneId: string): void => {
  pendingCode.delete(sceneId);
};
