// #202 item 1: o botão Revisar saiu da barra de ferramentas e foi para o menu principal. A 1280 x 800 a barra com o
// botão passava da altura (scrollHeight 716, clientHeight 662) e a Biblioteca saía da vista (PR #200). Confere, a 1280 e a
// 390 px, nos dois temas: a barra cabe sem rolar, a Biblioteca está à vista, não há botão Revisar na barra, e o item do
// menu roda a revisão (aviso, item desabilitado durante a chamada, painel Comentários, segunda rodada sem repetir).
// A IA é simulada: o servidor local não chama o modelo; a rota `/review` é atendida pelo script, que escreve os comentários
// pela API de verdade. O servidor da revisão é coberto pelos testes de Go (internal/server/review_test.go).
// Uso: node revisar-fora-da-barra.mjs   (variáveis: DRAW_URL, DRAW_PR, DRAW_SHOTS, DRAW_FASE = antes|depois)
import { api, base, launch, log, open, shot, themes, widths } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const FASE = process.env.DRAW_FASE ?? "depois";
const CODE = "// tipo: fluxo\nestilo direcao: baixo\nvisitante \"Visitante\"\napp \"App\"\ndb \"Banco\"\nvisitante > app\napp > db";

/** Cria o desenho de teste, com código, pela API de agentes (um token de teste do usuário local). */
async function novoDesenho(page) {
  const tok = (await api(page, "POST", "/api/tokens", { name: "revisar-teste", scopes: ["read", "write"], days: 1 })).body;
  const r = await page.context().request.fetch(`${base}/api/v1/scenes`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tok.secret ?? tok.token ?? tok.Secret}` },
    data: { title: "Revisar", code: CODE },
  });
  return { id: (await r.json()).id, tokenId: tok.token.id };
}

/** A revisão simulada: dois achados; na segunda vez, os dois já estão em aberto. */
function simular(page, id) {
  let rodada = 0;
  return page.route("**/api/scenes/*/review", async (route) => {
    rodada++;
    const achados = [
      { rule: "rota-sem-login", severity: "alta", node: "app", message: "O visitante chega ao app sem passar pelo login." },
      { rule: "dado-sem-backup", severity: "media", node: "db", message: "O banco não tem cópia de segurança no desenho." },
    ];
    const created = [];
    if (rodada === 1) {
      for (const f of achados) {
        const c = await api(page, "POST", `/api/scenes/${id}/comments`, { body: `Revisão · ${f.rule} · ${f.severity} · ${f.node} · #simulado\n${f.message}`, x: 300, y: 120 });
        created.push(c.body);
      }
      await page.waitForTimeout(1500); // dá tempo de ver o botão desabilitado
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ findings: achados, created, skipped: rodada === 1 ? 0 : 2 }) });
  });
}

const b = await launch();
let falhas = 0;
const confere = (ok, msg) => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"} ${msg}`);
};
for (const theme of themes) {
  for (const width of widths) {
    const tag = `${theme}-${width}`;
    const { ctx, page } = await open(b, { width, theme });
    const { id, tokenId } = await novoDesenho(page);
    // O servidor guarda no máximo 20 tokens por pessoa: o de teste sai logo, senão a 5ª execução do script não cria desenho.
    await api(page, "DELETE", `/api/tokens/${tokenId}`);
    await simular(page, id);
    await page.goto(`${base}/scene/${id}`);
    await page.getByRole("button", { name: "Biblioteca" }).waitFor();
    await page.waitForTimeout(1200);

    // A barra: altura, rolagem e a Biblioteca à vista.
    const barra = await page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label="Ferramentas"]');
      const lib = [...nav.querySelectorAll("button")].find((x) => x.getAttribute("aria-label") === "Biblioteca");
      const n = nav.getBoundingClientRect();
      const l = lib.getBoundingClientRect();
      return {
        scrollHeight: nav.scrollHeight, clientHeight: nav.clientHeight, revisarNaBarra: [...nav.querySelectorAll("button")].filter((x) => /Revisar/.test(x.getAttribute("aria-label") ?? "")).length,
        bibliotecaAVista: l.top >= n.top && l.bottom <= n.bottom + 0.5 && l.bottom <= innerHeight,
      };
    });
    log(`${tag} barra: ${JSON.stringify(barra)}`);
    if (FASE === "depois") {
      confere(barra.revisarNaBarra === 0, `${tag}: nenhum botão Revisar na barra`);
      confere(barra.scrollHeight <= barra.clientHeight + 1, `${tag}: a barra cabe sem rolar (scrollHeight ${barra.scrollHeight}, clientHeight ${barra.clientHeight})`);
      confere(barra.bibliotecaAVista, `${tag}: a Biblioteca está à vista sem rolar`);
    }
    await shot(page, PR, `05-editor-revisar-${theme}-barra-${FASE}-${width}`);
    if (FASE === "antes") {
      log(`${tag} antes: ${barra.revisarNaBarra} botão Revisar na barra; Biblioteca à vista: ${barra.bibliotecaAVista}`);
      await ctx.close();
      continue;
    }

    // O menu principal tem o item.
    await page.getByRole("button", { name: "Menu" }).click();
    const item = page.getByRole("menuitem", { name: "Revisar arquitetura e segurança" });
    confere((await item.count()) === 1, `${tag}: o menu tem o item "Revisar arquitetura e segurança"`);
    await shot(page, PR, `05-editor-revisar-${theme}-menu-${FASE}-${width}`);
    await item.click();
    await page.getByText("Revisando o desenho…").waitFor({ timeout: 3000 });
    await page.getByRole("button", { name: "Menu" }).click();
    const durante = page.getByRole("menuitem", { name: "Revisando…" });
    confere((await durante.count()) === 1 && (await durante.isDisabled()), `${tag}: durante a chamada o item fica "Revisando…" e desabilitado`);
    await shot(page, PR, `05-editor-revisar-${theme}-revisando-${FASE}-${width}`);
    await page.keyboard.press("Escape");
    await page.getByText(/Revisão feita: 2 comentários novos/).waitFor({ timeout: 8000 });
    await page.waitForTimeout(600);
    const cabecalhos = await page.getByText(/^Revisão · (rota-sem-login|dado-sem-backup)/).count();
    confere(cabecalhos === 2, `${tag}: o aviso "Revisão feita: 2 comentários novos" e 2 comentários no painel (${cabecalhos})`);
    await shot(page, PR, `05-editor-revisar-${theme}-comentarios-${FASE}-${width}`);

    // Segunda rodada: nada novo.
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("menuitem", { name: "Revisar arquitetura e segurança" }).click();
    await page.getByText(/2 achados já estão em aberto/).waitFor({ timeout: 8000 });
    confere((await api(page, "GET", `/api/scenes/${id}/comments`)).body.length === 2, `${tag}: a segunda rodada avisa "2 achados já estão em aberto" e não cria comentário`);
    await shot(page, PR, `05-editor-revisar-${theme}-segunda-rodada-${FASE}-${width}`);
    await ctx.request.delete(`${base}/api/scenes/${id}`).catch(() => undefined);
    await ctx.close();
  }
}
await b.close();
log(falhas ? `${falhas} FALHA(S)` : "todas as conferências ok");
process.exit(falhas ? 1 : 0);
