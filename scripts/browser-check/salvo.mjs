// Esperar o salvamento antes de ler o desenho no servidor (#553). Sem dependência do Playwright: o CI testa este
// arquivo (web/test/browser-check-salvo.test.mjs).

/** Depois de uma tecla, antes de ler o desenho no servidor. */
export async function esperarSalvo(page) {
  await page.waitForTimeout(150);
}
