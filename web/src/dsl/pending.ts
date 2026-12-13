// Código colado no "Novo desenho", à espera de o editor do desenho criado abrir. Não usa o
// armazenamento do navegador: se a página recarregar antes, o desenho só abre em branco.
export const pendingCode = new Map<string, string>();
