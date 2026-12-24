// Gera as imagens dos e-mails: node docs/design/email/render.cjs (precisa do Playwright e de `npm ci` em web/).
const { chromium } = require("playwright");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");

const out = join(__dirname, "../../../internal/server/email");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 560, height: 220 } });
  await page.goto(pathToFileURL(join(__dirname, "convite.html")).href);
  await page.evaluate(() => document.fonts.load("500 13px Inter").then(() => document.fonts.ready));
  await page.locator("#arte").screenshot({ path: join(out, "convite.png") });

  // A marca é a do favicon: a sakura rosa no quadrado escuro aparece em fundo claro e em fundo escuro.
  const mark = await browser.newPage({ deviceScaleFactor: 3, viewport: { width: 32, height: 32 } });
  const svg = readFileSync(join(__dirname, "../../../web/public/favicon.svg"), "utf8").replace("<svg ", '<svg width="32" height="32" style="display:block" ');
  await mark.setContent(`<body style="margin:0">${svg}</body>`);
  await mark.screenshot({ path: join(out, "marca.png"), omitBackground: true });
  await browser.close();
})();
