/**
 * Quanto cabe numa mensagem ao vivo e quanto se espera até a próxima. O servidor fecha a conexão de quem passa de
 * 4 MiB numa mensagem ou de 1 MiB por segundo (docs/limites.md), e arrastar centenas de elementos, ou um traço
 * longo, passaria: o envio fica abaixo dos dois, e a folga é do ponteiro e do documento.
 */
export const MAX_UPDATE_BYTES = 3 << 20;
export const RELAY_BYTES_PER_SECOND = 768 << 10;
const MIN_WAIT = 40;

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length + 1;

/**
 * Os primeiros elementos que cabem numa mensagem. O que sozinho não cabe em nenhuma sai em `skipped`: chega aos outros pelo
 * desenho salvo, quando o abrirem de novo.
 */
export const nextUpdate = <T>(changed: readonly T[]): { batch: T[]; skipped: T[]; wait: number } => {
  const batch: T[] = [];
  const skipped: T[] = [];
  let total = 0;
  for (const el of changed) {
    const size = bytes(el);
    if (size > MAX_UPDATE_BYTES) {
      skipped.push(el);
      continue;
    }
    if (total + size > MAX_UPDATE_BYTES) break;
    batch.push(el);
    total += size;
  }
  return { batch, skipped, wait: Math.max(MIN_WAIT, (total / RELAY_BYTES_PER_SECOND) * 1000) };
};
