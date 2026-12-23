// O que o Yjs procura num navegador e o interpretador do servidor não tem. Vem antes de qualquer
// outro import de `document.ts`. O número sorteado só identifica esta cópia de leitura, que não é gravada.
const g = globalThis as unknown as Record<string, unknown>;

if (!g.crypto) {
  g.crypto = {
    subtle: {},
    getRandomValues: <T extends Uint8Array>(into: T): T => {
      for (let i = 0; i < into.length; i++) into[i] = Math.floor(Math.random() * 256);
      return into;
    },
  };
}
