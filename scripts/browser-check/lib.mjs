// Apoio dos scripts de conferência no navegador (issue #174): abre o navegador (Firefox, ou o que `BROWSER` pedir),
// escolhe tema e largura,
// guarda capturas e conta pedidos. Nada aqui toca produção: o app é local, com dados de teste.
//
// Precisa de `playwright-core` 1.66.1 (instalado fora do repositório: `npm i playwright-core@1.66.1` numa
// pasta de trabalho, com `NODE_PATH` apontando para o `node_modules` dela) e do Firefox do Playwright
// (`npx playwright-core install firefox`). O Firefox de /opt/oute/firefox é o de série e não aceita o
// protocolo do Playwright.
//
// Variáveis: DRAW_URL (padrão: a porta 8099 da máquina local), DRAW_SHOTS (pasta das capturas),
// BROWSER=firefox|chromium|webkit (padrão firefox, #501) e PLAYWRIGHT_EXECUTABLE (o executável do navegador, quando
// o do Playwright não abre). `scripts/browser-check/navegadores.sh` prepara os dois sem root; ver o README.
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const pw = require(process.env.PLAYWRIGHT_CORE ?? "playwright-core");

const scheme = "http"; // só a máquina local
export const base = process.env.DRAW_URL ?? `${scheme}://127.0.0.1:8099`;
export const shots = process.env.DRAW_SHOTS ?? "docs/design/capturas";
export const widths = [1280, 390];
export const themes = ["claro", "escuro"];

export const engine = process.env.BROWSER ?? "firefox";
if (!["firefox", "chromium", "webkit"].includes(engine)) throw new Error(`BROWSER=${engine}: use firefox, chromium ou webkit`);

/** Abre o navegador de `BROWSER`. `PLAYWRIGHT_EXECUTABLE`, quando posto, vale sobre o `executablePath` de `opts`. Diz na saída de erro qual abriu. */
export async function launch(opts) {
  const executablePath = process.env.PLAYWRIGHT_EXECUTABLE;
  const b = await pw[engine].launch({ ...opts, ...(executablePath ? { executablePath } : {}) });
  console.error(`navegador: ${engine} ${b.version()}`);
  return b;
}

/** Uma página nova na largura e no tema pedidos (`claro` ou `escuro`). Altura: 800 px a 1280 de largura, 844 px a 390 (a de um celular). */
export async function open(browser, { width, theme }) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 800 }, colorScheme: theme === "escuro" ? "dark" : "light" });
  await ctx.addInitScript((t) => localStorage.setItem("oute-draw-theme", t), theme === "escuro" ? "dark" : "light");
  const page = await ctx.newPage();
  return { ctx, page };
}

/** Guarda a captura (viewport) em `<shots>/pr-<pr>/<name>.png`. */
export async function shot(page, pr, name) {
  const dir = join(shots, `pr-${pr}`);
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`) });
  return `pr-${pr}/${name}.png`;
}

/** Chama a API do app pelo contexto da página (sem passar pelo `route` da página). */
export async function api(page, method, path, body) {
  const r = await page.context().request.fetch(base + path, { method, data: body });
  const text = await r.text();
  return { status: r.status(), body: text ? JSON.parse(text) : null };
}

export const log = (...a) => console.log(...a);

/** Compara duas capturas pixel a pixel no próprio navegador (canvas): quantos pixels diferem e a caixa que os contém. */
export async function diffPNG(browser, fileA, fileB) {
  const page = await browser.newPage();
  const url = (f) => `data:image/png;base64,${readFileSync(f).toString("base64")}`;
  const r = await page.evaluate(
    async ([a, b]) => {
      const load = (src) =>
        new Promise((ok, no) => {
          const i = new Image();
          i.onload = () => ok(i);
          i.onerror = no;
          i.src = src;
        });
      const [ia, ib] = await Promise.all([load(a), load(b)]);
      if (ia.width !== ib.width || ia.height !== ib.height) return { mesmoTamanho: false, a: [ia.width, ia.height], b: [ib.width, ib.height] };
      const data = (img) => {
        const c = document.createElement("canvas");
        c.width = img.width;
        c.height = img.height;
        const x = c.getContext("2d");
        x.drawImage(img, 0, 0);
        return x.getImageData(0, 0, c.width, c.height).data;
      };
      const da = data(ia);
      const db = data(ib);
      let n = 0;
      let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
      for (let i = 0; i < da.length; i += 4) {
        if (da[i] !== db[i] || da[i + 1] !== db[i + 1] || da[i + 2] !== db[i + 2] || da[i + 3] !== db[i + 3]) {
          n++;
          const px = (i / 4) % ia.width, py = Math.floor(i / 4 / ia.width);
          x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py);
        }
      }
      return { mesmoTamanho: true, tamanho: [ia.width, ia.height], pixelsDiferentes: n, caixa: n ? [x0, y0, x1, y1] : null };
    },
    [url(fileA), url(fileB)],
  );
  await page.close();
  return r;
}

/** Um contexto do navegador que entra como `email` num app em `DRAW_AUTH_MODE=proxy` (o cabeçalho que o proxy de login poria). */
export async function openAs(browser, { width, theme, email, name }) {
  const ctx = await browser.newContext({
    viewport: { width, height: width < 500 ? 844 : 800 },
    colorScheme: theme === "escuro" ? "dark" : "light",
    extraHTTPHeaders: { "X-Forwarded-Email": email, "X-Forwarded-Preferred-Username": name },
  });
  await ctx.addInitScript((t) => localStorage.setItem("oute-draw-theme", t), theme === "escuro" ? "dark" : "light");
  return { ctx, page: await ctx.newPage() };
}
