// #24 (estilo do time e presets de IA): exercita no Firefox, contra o app local, o que a tela faz.
//   1. Configurações: o admin muda a paleta e os padrões e salva; os presets de IA salvam.
//   2. Desenho novo: nasce no estilo do time (cor forte, conector reto) e com a paleta dele.
//   3. Painel "Estilo do diagrama": trocar para o "Oute padrão" repinta o desenho, e voltar repinta de volta.
//   4. Geração por IA: o diálogo "Gerar diagrama" (a resposta do provedor é simulada no navegador; o app precisa de
//      OPENROUTER_API_KEY de teste). Troca o diagrama inteiro, por isso vem por último.
// O app local é em modo dev (todos entram como admin); o 403 de quem não é admin está nos testes do servidor.
// Dados de teste só: o repositório é público. Uso: DRAW_URL=… DRAW_PR=<n> node estilo-time.mjs [antes|depois]
import { api, base, launch, log, open, shot, themes, widths } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const fase = process.argv[2] ?? "depois";
const expect = (cond, m) => {
  log(cond ? "ok   " : "FALHA", m);
  if (!cond) process.exitCode = 1;
};

const CODE = 'a "Gateway" [icone: servidor, papel: servico]\nb "Banco" [icone: banco, papel: dados]\na > b : SQL';
const b = await launch();
let editou = false;

async function abrirCodigo(page) {
  const direto = page.getByRole("button", { name: "Código do diagrama" });
  if (await direto.isVisible()) return direto.click();
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("menuitem", { name: "Código do diagrama" }).click();
}

async function elementos(page, id, quer) {
  for (let i = 0; i < 24; i++) {
    const r = await api(page, "GET", `/api/scenes/${id}`);
    const achados = r.body.scene.elements.filter((e) => !e.isDeleted && quer(e));
    if (achados.length) return achados;
    await page.waitForTimeout(750);
  }
  return [];
}
const quadrado = (e) => e.customData?.dsl?.k === "node" && e.customData.dsl.id === "a";

for (const theme of themes) {
  for (const width of widths) {
    const tag = `${theme}-${width}`;
    log(`\n== ${fase} ${tag}`);
    // Cada rodada começa do "Oute padrão": nada salvo (a tabela tem uma linha só).
    const { ctx, page } = await open(b, { width, theme });
    await page.goto(`${base}/?view=configuracoes`);
    await page.getByRole("heading", { name: "IA", exact: true }).waitFor();

    if (fase === "depois") {
      expect((await page.getByRole("heading", { name: "Estilo do time" }).count()) === 1, "Configurações mostra Estilo do time");
      expect((await page.getByRole("heading", { name: "Presets de IA" }).count()) === 1, "Configurações mostra Presets de IA");
      if (!editou) {
        editou = true;
        // Ação 1: o admin edita e salva o estilo do time.
        await page.getByLabel("Nome do estilo").fill("Estilo da casa");
        await page.getByLabel("Nome da cor do papel Serviço").fill("Azul da casa");
        await page.getByLabel("Traço de Azul da casa").fill("#0a5cad");
        await page.getByLabel("Cor", { exact: true }).selectOption("strong");
        await page.getByLabel("Conector", { exact: true }).selectOption("straight");
        await page.getByRole("button", { name: "Salvar estilo" }).click();
        await page.getByText("Estilo do time salvo").waitFor();
        expect((await api(page, "GET", "/api/team-style")).body.style.color === "strong", "o servidor guardou o estilo salvo");
        // Ação 2: os presets de IA.
        await page.getByLabel("Regras do time").fill("Todo banco leva o papel dados.");
        await page.getByRole("button", { name: "Adicionar referência" }).click();
        await page.getByLabel("Título da referência 1").fill("Glossário");
        await page.getByLabel("Texto da referência 1").fill("LXC é o contêiner do host.");
        await page.getByRole("button", { name: "Salvar presets" }).click();
        await page.getByText("Presets salvos").waitFor();
        expect((await api(page, "GET", "/api/team-style")).body.presets.references.length === 1, "o servidor guardou os presets");
      }
      await page.getByRole("heading", { name: "Estilo do time" }).scrollIntoViewIfNeeded();
    }
    await shot(page, PR, `configuracoes-${theme}-estilo-do-time-${fase}-${width}`);

    // Ação 3: desenho novo nasce no estilo do time.
    const { body } = await api(page, "POST", "/api/scenes", { title: "Teste do estilo do time", elements: [] });
    const id = body.id;
    await page.goto(`${base}/scene/${id}`);
    await abrirCodigo(page);
    await page.getByRole("textbox", { name: "Código do diagrama" }).fill(CODE);
    await page.getByRole("button", { name: "Aplicar" }).click();
    const nos = await elementos(page, id, quadrado);
    const strong = nos[0]?.strokeColor === nos[0]?.backgroundColor;
    if (fase === "depois") expect(strong && nos[0].strokeColor.toLowerCase() !== "#1f6cb0", "o desenho novo usa a cor forte e a paleta do time");
    else expect(!strong, "antes: o desenho novo sai pastel");
    const fechar = page.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" });
    if (await fechar.count()) await fechar.first().click();
    await page.waitForTimeout(800);

    // Ação 4: a troca por desenho no painel Estilo do diagrama.
    if (width < 500) await page.getByRole("button", { name: "Estilo do diagrama" }).first().click();
    await page.getByRole("complementary", { name: "Estilo do diagrama" }).waitFor();
    if (fase === "depois") {
      await shot(page, PR, `05-editor-estilo-do-time-${theme}-time-${width}`);
      await page.getByRole("radio", { name: "Oute padrão" }).click();
      const volta = await elementos(page, id, (e) => quadrado(e) && e.backgroundColor?.toLowerCase() === "#ddedff");
      expect(volta.length === 1, "trocar para Oute padrão repinta o quadrado com o suave do Oute");
      expect((await page.getByRole("radio", { name: "Oute padrão" }).getAttribute("aria-checked")) === "true", "Oute padrão fica marcado");
      await shot(page, PR, `05-editor-estilo-do-time-${theme}-oute-padrao-${width}`);
      await page.getByRole("radio", { name: "Estilo da casa" }).click();
      const time = await elementos(page, id, (e) => quadrado(e) && e.backgroundColor?.toLowerCase() !== "#ddedff" && e.strokeColor === e.backgroundColor);
      expect(time.length === 1, "voltar para o estilo do time repinta de volta");
    } else {
      await shot(page, PR, `05-editor-estilo-do-diagrama-${theme}-${fase}-${width}`);
    }
    // Ação 5: a geração por IA (troca o diagrama inteiro, por isso vem por último) (o diálogo de verdade; só a resposta do provedor é simulada) usa o estilo do time.
    if (fase === "depois" && width > 500 && theme === "claro") {
      await page.route("**/api/ai/text-to-diagram", (r) =>
        r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ dsl: 'c "Fila" [icone: fila, papel: mensageria]\nd "Worker" [icone: servidor, papel: servico]\nc > d', type: "fluxo", frames: 1 }) }),
      );
      await page.getByRole("button", { name: "Texto para diagrama (IA)" }).click();
      await page.getByRole("textbox", { name: "Descrição do diagrama" }).fill("uma fila com um worker");
      await page.getByRole("button", { name: "Inserir no canvas" }).click();
      const gerado = await elementos(page, id, (e) => e.customData?.dsl?.k === "node" && e.customData.dsl.id === "c");
      expect(gerado.length === 1 && gerado[0].strokeColor === gerado[0].backgroundColor, "o diagrama gerado pela IA sai na cor forte do time");
      const reto = await elementos(page, id, (e) => e.customData?.dsl?.k === "edge" && e.customData.dsl.from === "c");
      expect(reto.length === 1 && reto[0].points.length === 2, "e com o conector reto do time (dois pontos)");
    }
    await page.unroute("**/api/ai/text-to-diagram").catch(() => undefined);

    await ctx.close();
  }
}
await b.close();
