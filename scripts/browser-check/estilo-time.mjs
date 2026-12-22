// #24 (estilo do time e presets de IA): exercita no Firefox, contra o app local, o que a tela faz.
//   1. Configurações: o admin muda a paleta e os padrões e salva; os presets de IA salvam.
//   2. Desenho novo: nasce no estilo do time (cor forte, conector reto) e com a paleta dele.
//   3. Painel "Estilo do diagrama": trocar para o "Padrão do Draw" repinta o desenho, e voltar repinta de volta.
//   4. Geração por IA: o diálogo "Gerar diagrama" (a resposta do provedor é simulada no navegador; o app precisa de
//      OPENROUTER_API_KEY de teste). Troca o diagrama inteiro, por isso vem por último.
// O app local é em modo dev (todos entram como admin). Quem não é admin é exercitado num segundo app, em modo proxy
// (DRAW_PROXY, com DRAW_SECRET de teste), com o e-mail de um editor; o 403 também está nos testes do servidor.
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
    // Cada rodada começa do "Padrão do Draw": nada salvo (a tabela tem uma linha só).
    const { ctx, page } = await open(b, { width, theme });
    await page.goto(`${base}/?view=configuracoes`);
    await page.getByRole("heading", { name: "IA", exact: true }).waitFor();

    if (fase === "depois") {
      expect((await page.getByRole("heading", { name: "Estilo do time" }).count()) === 1, "Configurações mostra Estilo do time");
      expect((await page.getByRole("heading", { name: "Presets de IA" }).count()) === 1, "Configurações mostra Presets de IA");
      if (!editou) {
        editou = true;
        const guardado = async () => (await api(page, "GET", "/api/team-style")).body;
        // Ação 1: cada campo do estilo (nome, nome e cor de traço e suave de um papel, os cinco padrões) e Salvar estilo.
        await page.getByLabel("Nome do estilo").fill("Estilo de teste");
        await page.getByLabel("Nome da cor do papel Serviço").fill("Azul de teste");
        await page.getByLabel("Traço de Azul de teste").fill("#0a5cad");
        await page.getByLabel("Suave de Azul de teste").fill("#e0efff");
        await page.getByLabel("Cor", { exact: true }).selectOption("outline");
        await page.getByLabel("Acabamento", { exact: true }).selectOption("sketch");
        await page.getByLabel("Tipo", { exact: true }).selectOption("mono");
        await page.getByLabel("Conector", { exact: true }).selectOption("arc");
        await page.getByLabel("Texto", { exact: true }).selectOption("l");
        await page.getByRole("button", { name: "Salvar estilo" }).click();
        await page.getByText("Estilo do time salvo").waitFor();
        let st = (await guardado()).style;
        expect(st.name === "Estilo de teste" && st.palette.servico.name === "Azul de teste" && st.palette.servico.stroke === "#0a5cad" && st.palette.servico.soft === "#e0efff", "Salvar estilo guarda nome, nome da cor, traço e suave");
        expect(st.color === "outline" && st.finish === "sketch" && st.font === "mono" && st.connector === "arc" && st.text === "l", "Salvar estilo guarda Cor, Acabamento, Tipo, Conector e Texto");
        // Ação 2: Voltar ao Padrão do Draw só preenche o formulário; nada é gravado até salvar.
        await page.getByRole("button", { name: "Voltar ao Padrão do Draw" }).click();
        expect((await page.getByLabel("Nome do estilo").inputValue()) === "Padrão do Draw" && (await page.getByLabel("Cor", { exact: true }).inputValue()) === "pastel" && (await page.getByLabel("Texto", { exact: true }).inputValue()) === "s", "Voltar ao Padrão do Draw preenche o formulário com o Padrão do Draw");
        expect((await guardado()).style.name === "Estilo de teste", "e não grava antes de Salvar estilo");
        await page.getByRole("button", { name: "Salvar estilo" }).click();
        await page.getByText("Estilo do time salvo").waitFor();
        expect((await guardado()).style.name === "Padrão do Draw", "salvar depois de voltar grava o Padrão do Draw");
        // O estilo que o resto da conferência usa.
        await page.getByLabel("Nome do estilo").fill("Estilo da casa");
        await page.getByLabel("Nome da cor do papel Serviço").fill("Azul da casa");
        await page.getByLabel("Traço de Azul da casa").fill("#0a5cad");
        await page.getByLabel("Cor", { exact: true }).selectOption("strong");
        await page.getByLabel("Conector", { exact: true }).selectOption("straight");
        await page.getByRole("button", { name: "Salvar estilo" }).click();
        await page.getByText("Estilo do time salvo").waitFor();
        expect((await guardado()).style.color === "strong", "o estilo da conferência foi salvo");
        // Ação 3: presets. Regras, modelos e referências: adicionar, preencher, remover.
        await page.getByLabel("Regras do time").fill("Todo banco leva o papel dados.");
        await page.getByRole("button", { name: "Adicionar modelo" }).click();
        await page.getByLabel("Título do modelo 1").fill("Login");
        await page.getByLabel("Código do modelo 1").fill('a "A"\nb "B"\na > b');
        await page.getByRole("button", { name: "Adicionar modelo" }).click();
        await page.getByLabel("Título do modelo 2").fill("Descartado");
        await page.getByLabel("Código do modelo 2").fill('x "X"');
        await page.getByRole("button", { name: "Remover o modelo 2" }).click();
        expect((await page.getByLabel("Título do modelo 2").count()) === 0, "Remover o modelo tira o cartão da lista");
        await page.getByRole("button", { name: "Adicionar referência" }).click();
        await page.getByLabel("Título da referência 1").fill("Glossário");
        await page.getByLabel("Texto da referência 1").fill("LXC é o contêiner do host.");
        await page.getByRole("button", { name: "Adicionar referência" }).click();
        await page.getByLabel("Título da referência 2").fill("Descartada");
        await page.getByLabel("Texto da referência 2").fill("sai");
        await page.getByRole("button", { name: "Remover a referência 2" }).click();
        expect((await page.getByLabel("Título da referência 2").count()) === 0, "Remover a referência tira o cartão da lista");
        await page.getByRole("button", { name: "Salvar presets" }).click();
        await page.getByText("Presets salvos").waitFor();
        const pr = (await guardado()).presets;
        expect(pr.rules.startsWith("Todo banco") && pr.examples.length === 1 && pr.examples[0].title === "Login" && pr.references.length === 1 && pr.references[0].title === "Glossário", "Salvar presets guarda regras, 1 modelo e 1 referência (os removidos não vão)");
        // Mensagem de erro do servidor (400): modelo sem código.
        await page.getByRole("button", { name: "Adicionar modelo" }).click();
        await page.getByLabel("Título do modelo 2").fill("Sem código");
        await page.getByRole("button", { name: "Salvar presets" }).click();
        await page.getByText("Não foi salvo:").waitFor();
        log("ok    um modelo sem código mostra a recusa do servidor (400)");
        await page.getByRole("button", { name: "Remover o modelo 2" }).click();
      }
      await page.getByRole("heading", { name: "Estilo do time" }).scrollIntoViewIfNeeded();
    }
    await shot(page, PR, `configuracoes-${theme}-estilo-do-time-${fase}-${width}`);
    if (fase === "depois") {
      await page.getByRole("heading", { name: "Presets de IA" }).scrollIntoViewIfNeeded();
      await shot(page, PR, `configuracoes-${theme}-presets-de-ia-${fase}-${width}`);
    }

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
      await shot(page, PR, `05-editor-estilo-do-diagrama-${theme}-depois-${width}`);
      await page.getByRole("radio", { name: "Padrão do Draw" }).click();
      const volta = await elementos(page, id, (e) => quadrado(e) && e.backgroundColor?.toLowerCase() === "#ddedff");
      expect(volta.length === 1, "trocar para Padrão do Draw repinta o quadrado com o suave do Oute");
      expect((await page.getByRole("radio", { name: "Padrão do Draw" }).getAttribute("aria-checked")) === "true", "Padrão do Draw fica marcado");
      await shot(page, PR, `05-editor-estilo-do-diagrama-${theme}-oute-padrao-${width}`);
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
      await page.getByRole("button", { name: "Inserir no desenho" }).click();
      const gerado = await elementos(page, id, (e) => e.customData?.dsl?.k === "node" && e.customData.dsl.id === "c");
      expect(gerado.length === 1 && gerado[0].strokeColor === gerado[0].backgroundColor, "o diagrama gerado pela IA sai na cor forte do time");
      const reto = await elementos(page, id, (e) => e.customData?.dsl?.k === "edge" && e.customData.dsl.from === "c");
      expect(reto.length === 1 && reto[0].points.length === 2, "e com o conector reto do time (dois pontos)");
    }
    await page.unroute("**/api/ai/text-to-diagram").catch(() => undefined);

    await ctx.close();
  }
}

// Quem não é admin: o app em modo proxy (DRAW_PROXY), com o e-mail de um editor. Vê tudo, não edita nada.
if (fase === "depois" && process.env.DRAW_PROXY) {
  for (const theme of themes) {
    for (const width of widths) {
      log(`\n== não admin ${theme}-${width}`);
      const { ctx, page } = await open(b, { width, theme });
      await ctx.setExtraHTTPHeaders({ "X-Forwarded-Email": "editor@oute.test" });
      await page.goto(`${process.env.DRAW_PROXY}/?view=configuracoes`);
      await page.getByRole("heading", { name: "Estilo do time" }).waitFor();
      for (const name of ["Salvar estilo", "Voltar ao Padrão do Draw", "Salvar presets"]) expect((await page.getByRole("button", { name }).count()) === 0, `não admin não vê o botão "${name}"`);
      // Os de adicionar e remover ficam na tela, desabilitados com o resto do formulário.
      for (const name of ["Adicionar modelo", "Adicionar referência"]) expect(await page.getByRole("button", { name }).isDisabled(), `o botão "${name}" está desabilitado`);
      for (const name of ["Remover o modelo 1", "Remover a referência 1"]) expect(await page.getByRole("button", { name }).isDisabled(), `o botão "${name}" está desabilitado`);
      expect((await page.getByLabel("Nome do estilo").isDisabled()) && (await page.getByLabel("Regras do time").isDisabled()) && (await page.getByLabel("Acabamento", { exact: true }).isDisabled()), "os campos estão desabilitados");
      expect((await page.getByLabel("Nome do estilo").inputValue()) === "Estilo da casa", "e mostram o estilo salvo pelo admin");
      expect((await page.getByText("Só quem é admin edita").count()) === 1, 'o aviso "Só quem é admin edita" aparece');
      const put = await page.context().request.fetch(`${process.env.DRAW_PROXY}/api/team-style`, { method: "PUT", data: { name: "x" }, headers: { "X-Forwarded-Email": "editor@oute.test" } });
      expect(put.status() === 403, "PUT /api/team-style de quem não é admin devolve 403");
      await shot(page, PR, `configuracoes-${theme}-estilo-do-time-nao-admin-${width}`);
      await page.getByRole("heading", { name: "Presets de IA" }).scrollIntoViewIfNeeded();
      await shot(page, PR, `configuracoes-${theme}-presets-de-ia-nao-admin-${width}`);
      await ctx.close();
    }
  }
}
await b.close();
