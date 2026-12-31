// Esperar o salvamento antes de ler o desenho no servidor (#553). Sem dependência do Playwright: o CI testa este
// arquivo (web/test/browser-check-salvo.test.mjs).

const FOLGA = 1500; // acima dos 1,2 s que o editor junta mudanças antes de gravar (SAVE_DELAY, web/src/editor/sync.ts)
const PASSO = 200;
const PRAZO = 20_000;

/**
 * Depois de uma tecla, antes de ler o desenho no servidor: passa a folga e só volta com o cabeçalho do editor em
 * "Salvo". Só em quem tem conta: a página do convidado não mostra o estado.
 */
export async function esperarSalvo(page) {
  await page.waitForTimeout(FOLGA);
  const estado = page.locator("header span[role=status]").first();
  for (let esperou = 0; ; esperou += PASSO) {
    const texto = (await estado.textContent()).trim();
    if (texto === "Salvo") return;
    if (esperou >= PRAZO) throw new Error(`o editor não disse "Salvo" em ${PRAZO / 1000} s: "${texto}"`);
    await page.waitForTimeout(PASSO);
  }
}
