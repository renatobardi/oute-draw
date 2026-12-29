// #533: o Tab gira dentro do `Dialog` contando só o que tem caixa na tela (`getClientRects`, `web/src/ui/components.tsx`). O
// happy-dom dos testes não calcula layout, então o filtro se confere aqui: numa janela de verdade do editor ("Atalhos"), um
// botão sem caixa entra antes do primeiro controle e outro depois do último, de cada jeito de esconder, e o Tab e o
// Shift+Tab têm de ir de uma ponta visível à outra. Sem o filtro, as pontas são os escondidos e o foco sai da janela.
// Uso: DRAW_URL=… BROWSER=chromium node scripts/browser-check/tab-na-janela.mjs
import { api, base, engine, launch, log, open, widths } from "./lib.mjs";

let falhas = 0;
const confere = (ok, texto, visto = "") => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"}: ${texto}${ok || !visto ? "" : ` (${visto})`}`);
};

/** Cada jeito de um controle estar na janela sem caixa. Recebem o botão e devolvem o que vai para a janela. */
const JEITOS = {
  "atributo hidden": (b) => ((b.hidden = true), b),
  "display: none": (b) => ((b.style.display = "none"), b),
  "pai com display: none": (b) => {
    const pai = document.createElement("div");
    pai.style.display = "none";
    pai.append(b);
    return pai;
  },
};

const b = await launch();
for (const width of widths) {
  const { ctx, page } = await open(b, { width, theme: "claro" });
  await page.goto(base);
  const id = (await api(page, "POST", "/api/scenes", { title: "tab na janela" })).body.id;
  await page.goto(`${base}/w/oute/scene/${id}`);
  const atalhos = page.getByRole("button", { name: "Atalhos de teclado" });
  await atalhos.waitFor({ timeout: 60_000 });
  for (const [jeito, esconder] of Object.entries(JEITOS)) {
    log(`\n== ${engine}, ${width} px, ${jeito}`);
    await atalhos.click();
    const janela = page.getByRole("dialog", { name: "Atalhos" });
    await janela.waitFor();
    await janela.evaluate((d, fonte) => {
      const esconder = new Function(`return (${fonte})`)();
      for (const [nome, onde] of [["antes", "prepend"], ["depois", "append"]]) {
        const botao = document.createElement("button");
        botao.id = `escondido-${nome}`;
        botao.textContent = nome;
        d[onde](esconder(botao));
      }
    }, esconder.toString());
    const onde = () =>
      page.evaluate(() => {
        const d = document.querySelector("dialog[open]");
        const visiveis = [...d.querySelectorAll("button")].filter((el) => !el.id.startsWith("escondido-"));
        const ativo = document.activeElement;
        return ativo === visiveis[0] ? "primeiro" : ativo === visiveis.at(-1) ? "último" : d.contains(ativo) ? `dentro, em ${ativo.id || ativo.tagName}` : "fora da janela";
      });
    const focar = (qual) =>
      janela.evaluate((d, qual) => {
        const visiveis = [...d.querySelectorAll("button")].filter((el) => !el.id.startsWith("escondido-"));
        visiveis.at(qual).focus();
      }, qual);
    await focar(-1);
    await page.keyboard.press("Tab");
    confere((await onde()) === "primeiro", "Tab no último visível vai para o primeiro visível", await onde());
    await focar(0);
    await page.keyboard.press("Shift+Tab");
    confere((await onde()) === "último", "Shift+Tab no primeiro visível vai para o último visível", await onde());
    await page.keyboard.press("Escape");
    await janela.waitFor({ state: "hidden" });
  }
  await ctx.close();
}
await b.close();
log(`\n${falhas} falha(s)`);
process.exit(falhas ? 1 : 0);
