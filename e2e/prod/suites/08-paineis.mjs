// Os painéis e as janelas do editor: código, estilo do diagrama, slides, documento, biblioteca, exportar e menu.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert } from "../lib/harness.mjs";
import { EMPTY, RECT_EDGE, blank, byType, closes, content, drag, drawPair, header, mainMenu, purge, saved, tool } from "../lib/app.mjs";

const CODE = 'web "Site E2E" [icone: globo]\napi "API E2E" [icone: servidor]\nbanco "Banco E2E" [icone: banco, papel: dados]\n\nweb > api : chama\napi > banco : grava';
const done = async (run, s) => {
  await purge(run, s.id);
  run.deleted(s.entry);
};
const texts = (els) => byType(els, "text").map((e) => e.text);

export default {
  id: "08-paineis",
  title: "Painéis do editor: código, estilo, slides, documento, biblioteca e exportação",
  tests: {
    "Código do diagrama: aplicar, alterar, erro e direção": async (t, run) => {
      const s = await blank(t, "E2E código");
      const { page } = s;
      const box = page.getByRole("textbox", { name: "Código do diagrama" });
      await t.step("abrir o painel e aplicar o código", async () => {
        await header(page, "Código do diagrama").click();
        await box.fill(CODE);
        await page.getByRole("button", { name: "Aplicar", exact: true }).click();
        const els = await t.until(async () => {
          const e = await saved(t, page, s.id);
          return byType(e, "arrow").length === 2 ? e : null;
        }, "o código não virou desenho");
        for (const label of ["Site E2E", "API E2E", "Banco E2E"]) assert.ok(texts(els).some((x) => x?.includes(label)), `faltou o nó ${label}`);
        await t.shot(page, "código aplicado");
      });
      await t.step("alterar o código muda o desenho (Ctrl+Enter aplica)", async () => {
        await box.fill(`${CODE}\nfila "Fila E2E" [icone: fila, papel: mensageria]\napi > fila : publica`);
        await box.press("ControlOrMeta+Enter");
        await t.until(async () => texts(await saved(t, page, s.id)).some((x) => x?.includes("Fila E2E")), "o nó novo não apareceu");
        assert.equal(byType(await saved(t, page, s.id), "arrow").length, 3);
      });
      await t.step("tirar um nó do código o tira do desenho", async () => {
        await box.fill(CODE);
        await page.getByRole("button", { name: "Aplicar", exact: true }).click();
        await t.until(async () => !texts(await saved(t, page, s.id)).some((x) => x?.includes("Fila E2E")), "o nó removido continua no desenho");
      });
      await t.step("direção “Para baixo” refaz o layout", async () => {
        const pos = async () => Object.fromEntries(byType(await saved(t, page, s.id), "text").filter((e) => /E2E/.test(e.text)).map((e) => [e.text, e.y]));
        const before = await pos();
        await page.getByRole("combobox", { name: "Direção" }).selectOption({ label: "Para baixo" });
        await t.until(async () => JSON.stringify(await pos()) !== JSON.stringify(before), "a direção não mudou o layout");
        await t.shot(page, "código com direção para baixo");
      });
      await t.step("código com erro mostra onde está o erro e não muda o desenho", async () => {
        const before = (await saved(t, page, s.id)).length;
        await box.fill('a "Alfa" [[[\n>>> b');
        await page.getByRole("button", { name: "Aplicar", exact: true }).click();
        await t.see(page.getByRole("alert").getByRole("button", { name: /^Linha 1, coluna/ }));
        await t.shot(page, "código com erro");
        assert.equal((await saved(t, page, s.id)).length, before);
      });
      await t.step("“Fechar painel” fecha", async () => {
        await page.getByRole("button", { name: "Fechar painel" }).click();
        await t.gone(box);
      });
      await done(run, s);
    },
    "Estilo do diagrama: cor, acabamento, tipo, conector e texto": async (t, run) => {
      const s = await blank(t, "E2E estilo");
      const { page } = s;
      await header(page, "Código do diagrama").click();
      await page.getByRole("textbox", { name: "Código do diagrama" }).fill(CODE);
      await page.getByRole("button", { name: "Aplicar", exact: true }).click();
      const panel = page.getByRole("complementary", { name: "Estilo do diagrama" });
      await t.see(panel);
      const code = () => page.getByRole("textbox", { name: "Código do diagrama" }).inputValue();
      for (const [group, option, word] of [["Cor", "Forte", /cor: forte/], ["Acabamento", "Esboço", /acabamento: esboco/], ["Tipo", "Manuscrita", /tipo: manuscrita/], ["Conector", "Arco", /conector: arco/], ["Texto", "G", /estilo .*(texto|tamanho|fonte): ?\w+/]]) {
        await t.step(`${group}: ${option}`, async () => {
          const before = await code();
          await panel.getByRole("radiogroup", { name: group, exact: true }).getByRole("radio", { name: option, exact: true }).click();
          await t.see(panel.getByRole("radiogroup", { name: group, exact: true }).getByRole("radio", { name: option, exact: true, checked: true }));
          await t.until(async () => (await code()) !== before && word.test(await code()), `${group} “${option}” não entrou na linha de estilo do código`);
        });
      }
      await t.step("as cores e o traço do desenho salvo mudaram", async () => {
        const els = await saved(t, page, s.id);
        assert.ok(els.some((e) => e.roughness > 0), "o acabamento esboço não chegou ao desenho");
      });
      await t.shot(page, "estilo do diagrama: forte, esboço, manuscrita, arco");
      await t.step("o estilo vale depois de recarregar", async () => {
        await page.reload();
        await t.see(page.getByRole("navigation", { name: "Ferramentas" }));
        const els = await saved(t, page, s.id);
        assert.ok(els.some((e) => e.roughness > 0), "o acabamento esboço não ficou salvo");
      });
      await done(run, s);
    },
    "Slides e apresentação": async (t, run) => {
      const s = await blank(t, "E2E slides");
      const { page } = s;
      await drawPair(page);
      const frames = async () => byType(await saved(t, page, s.id), "frame");
      await t.step("painel vazio explica a ferramenta Slide", async () => {
        await header(page, "Slides").click();
        await t.see(page.getByText(/Use a ferramenta Slide/));
      });
      await t.step("dois slides com a ferramenta Slide", async () => {
        await tool(page, "Slide").click();
        await drag(page, 400, 220, 620, 380);
        await page.mouse.click(...EMPTY);
        await tool(page, "Slide").click();
        await drag(page, 800, 220, 1010, 380);
        await page.mouse.click(...EMPTY);
        await t.until(async () => (await frames()).length === 2, "os dois slides não foram salvos");
        await t.see(page.getByRole("button", { name: "Apresentar a partir do slide 2" }));
        await t.shot(page, "painel de slides com dois slides");
      });
      await t.step("mudar a ordem dos slides", async () => {
        const before = (await content(run, s.id)).slideOrder;
        await page.getByRole("button", { name: "Mover para baixo" }).first().click();
        await t.until(async () => JSON.stringify((await content(run, s.id)).slideOrder) !== JSON.stringify(before), "a ordem dos slides não mudou no servidor");
      });
      await t.step("exportar os slides em PDF e PPTX", async () => {
        for (const [name, magic] of [["PDF", "%PDF"], ["PPTX", "PK"]]) {
          const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name, exact: true }).click()]);
          const path = join(mkdtempSync(join(tmpdir(), "e2e-draw-")), download.suggestedFilename());
          await download.saveAs(path);
          assert.equal(readFileSync(path).subarray(0, magic.length).toString("latin1"), magic, `o arquivo ${name} não é um ${name}`);
        }
      });
      await t.step("apresentar: avançar, voltar e sair com Esc", async () => {
        await header(page, "Apresentar").click();
        await t.see(page.getByText("1 / 2"));
        await t.shot(page, "apresentando");
        await page.getByRole("button", { name: "Próximo slide" }).click();
        await t.see(page.getByText("2 / 2"));
        await page.keyboard.press("ArrowLeft");
        await t.see(page.getByText("1 / 2"));
        await page.keyboard.press("Escape");
        await t.see(page.getByRole("navigation", { name: "Ferramentas" }));
      });
      await t.step("sair pelo botão “Sair”", async () => {
        if (!(await page.getByRole("button", { name: "Apresentar a partir do slide 2" }).isVisible())) await header(page, "Slides").click();
        await page.getByRole("button", { name: "Apresentar a partir do slide 2" }).click();
        await t.see(page.getByText("2 / 2"));
        await page.getByRole("button", { name: /^Sair/ }).click();
        await t.see(page.getByRole("navigation", { name: "Ferramentas" }));
      });
      await t.step("apresentar não muda o desenho", async () => {
        assert.equal((await saved(t, page, s.id)).length, 5);
      });
      await done(run, s);
    },
    "Documento do desenho: escrever, formatar, recarregar e exportar": async (t, run) => {
      const s = await blank(t, "E2E documento");
      const { page } = s;
      const doc = page.getByRole("region", { name: "Documento do desenho" });
      await t.step("abrir a parte Documento e escrever", async () => {
        await header(page, "Documento").click();
        const box = doc.getByRole("textbox", { name: "Documento" });
        await box.click();
        await page.keyboard.type("# Notas do E2E");
        await page.keyboard.press("Enter");
        await page.keyboard.type("Primeira linha do documento do teste.");
        await page.keyboard.press("Enter");
        await page.keyboard.type("- item um");
        await page.keyboard.press("Enter");
        await page.keyboard.type("item dois");
        await t.see(doc.getByRole("heading", { name: "Notas do E2E" }));
        await t.see(doc.getByRole("listitem").filter({ hasText: "item dois" }));
      });
      await t.step("negrito pela barra", async () => {
        await page.keyboard.press("Enter");
        await page.keyboard.press("Enter");
        await doc.getByRole("button", { name: "Negrito" }).click();
        await page.keyboard.type("forte");
        await t.see(doc.locator("strong", { hasText: "forte" }));
        await t.shot(page, "documento do desenho");
      });
      await t.step("recarregar traz o texto de volta", async () => {
        await page.waitForTimeout(1500);
        await page.reload();
        await header(page, "Documento").click();
        await t.see(doc.getByRole("heading", { name: "Notas do E2E" }));
        await t.see(doc.getByText("Primeira linha do documento do teste."));
      });
      await t.step("exportar em Markdown", async () => {
        const [download] = await Promise.all([page.waitForEvent("download"), doc.getByRole("button", { name: "Exportar em Markdown" }).click()]);
        const path = join(mkdtempSync(join(tmpdir(), "e2e-draw-")), download.suggestedFilename());
        await download.saveAs(path);
        const md = readFileSync(path, "utf8");
        assert.match(md, /^# Notas do E2E/m);
        assert.match(md, /item dois/);
      });
      await t.step("voltar para a parte Desenho", async () => {
        await header(page, "Desenho").click();
        await t.see(page.getByRole("navigation", { name: "Ferramentas" }));
      });
      await done(run, s);
    },
    "Biblioteca: inserir ícone, buscar, guardar a seleção e tirar": async (t, run) => {
      const lib = async () => (await run.api("GET", run.w("/api/library"))).json ?? [];
      const original = await lib();
      const s = await blank(t, "E2E biblioteca");
      const { page } = s;
      const panel = page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: "Biblioteca" }) });
      await t.step("abrir a Biblioteca", async () => {
        await tool(page, "Biblioteca").click();
        await t.see(panel.getByRole("region", { name: "Ícones" }).getByRole("button", { name: "servidor", exact: true }));
        await t.shot(page, "biblioteca");
      });
      await t.step("inserir o ícone “servidor” com legenda", async () => {
        await panel.getByRole("textbox", { name: "Legenda" }).fill("Servidor E2E");
        await panel.getByRole("button", { name: "servidor", exact: true }).click();
        const els = await t.until(async () => {
          const e = await saved(t, page, s.id);
          return e.length > 0 ? e : null;
        }, "o ícone não entrou no desenho");
        assert.ok(els.some((e) => e.type === "text" && e.text?.includes("Servidor E2E")), "a legenda não entrou");
      });
      await t.step("buscar “banco” filtra os ícones", async () => {
        await panel.getByRole("textbox", { name: "Buscar formas e ícones" }).fill("banco");
        await t.see(panel.getByRole("button", { name: "banco", exact: true }));
        await t.gone(panel.getByRole("button", { name: "globo", exact: true }));
        await panel.getByRole("textbox", { name: "Buscar formas e ícones" }).fill("");
      });
      await t.step("guardar a seleção em “Minha biblioteca” e tirar", async () => {
        await page.keyboard.press("Escape");
        await page.mouse.click(...EMPTY);
        await page.keyboard.press("ControlOrMeta+a");
        const mine = panel.getByRole("region", { name: "Minha biblioteca" });
        await mine.getByRole("button", { name: /Guardar|Adicionar|Salvar/ }).first().click();
        await t.until(async () => (await lib()).length === original.length + 1, "a seleção não foi para a biblioteca do servidor");
        await t.shot(page, "minha biblioteca com um item");
        await mine.getByRole("button", { name: /Remover|Excluir|Tirar/ }).first().click();
        const confirm = page.getByRole("dialog").getByRole("button", { name: /Remover|Excluir|Tirar/ });
        if (await confirm.count()) await confirm.click();
        await t.until(async () => (await lib()).length === original.length, "o item continua na biblioteca do servidor");
      });
      await run.api("PUT", run.w("/api/library"), original);
      await done(run, s);
    },
    "Ícone do time: enviar um SVG, usar e excluir": async (t, run) => {
      const icons = async () => (await run.api("GET", run.w("/api/icons"))).json ?? [];
      const dir = mkdtempSync(join(tmpdir(), "e2e-draw-"));
      const good = join(dir, "e2e-icone.svg");
      writeFileSync(good, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="#1f6cb0" stroke-width="2"/><path d="M8 12h8M12 8v8" stroke="#1f6cb0" stroke-width="2"/></svg>');
      const hostile = join(dir, "e2e-hostil.svg");
      writeFileSync(hostile, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" onload="window.__e2e_xss=1"><script>window.__e2e_xss=1</script><foreignObject><iframe src="javascript:window.__e2e_xss=1"></iframe></foreignObject><image href="https://example.com/x.png"/><circle cx="12" cy="12" r="9"/></svg>');
      const s = await blank(t, "E2E ícone do time");
      const { page } = s;
      const panel = page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: "Biblioteca" }) });
      const team = panel.getByRole("region", { name: "Ícones do time" });
      await tool(page, "Biblioteca").click();
      let icon;
      await t.step("enviar o SVG", async () => {
        await t.see(panel.getByRole("button", { name: "Enviar SVG" }));
        await panel.locator('input[type="file"]').setInputFiles(good);
        icon = await t.until(async () => (await icons()).find((i) => /e2e-icone/.test(i.name)), "o ícone não chegou ao servidor");
        icon.entry = run.created("ícone do time", icon.name, async () => {
          const r = await run.api("DELETE", run.w(`/api/icons/${icon.id}`));
          assert.ok([204, 200, 404].includes(r.status));
        });
        await t.see(team.getByRole("button", { name: new RegExp(`^${icon.name}`) }).first());
        await t.shot(page, "ícone do time enviado");
      });
      await t.step("inserir o ícone do time no desenho", async () => {
        await team.getByRole("button", { name: new RegExp(`^${icon.name}`) }).first().click();
        await t.until(async () => (await saved(t, page, s.id)).length > 0, "o ícone do time não entrou no desenho");
      });
      await t.step("um SVG com script não roda nem entra com o script", async () => {
        await panel.locator('input[type="file"]').setInputFiles(hostile);
        await page.waitForTimeout(1500);
        assert.equal(await page.evaluate(() => window.__e2e_xss), undefined, "o script do SVG rodou na página");
        for (const bad of (await icons()).filter((i) => /e2e-hostil/.test(i.name))) {
          const png = await run.api("GET", run.w(`/api/icons/${bad.id}/png`));
          assert.ok(!/script|javascript:|onload/i.test(png.text.slice(0, 4000)), "a figura do ícone carrega script");
          await run.api("DELETE", run.w(`/api/icons/${bad.id}`));
          t.warn("O SVG hostil foi aceito depois de limpo (sem script na figura servida) e excluído em seguida.");
        }
        await t.shot(page, "depois de enviar o SVG hostil");
      });
      await t.step("excluir o ícone do time: “Cancelar” mantém, “Excluir” tira para todo o time", async () => {
        const ask = panel.getByRole("button", { name: `Excluir o ícone ${icon.name}`, exact: true });
        await ask.click();
        await t.see(panel.getByText(/para todo o time\?/));
        await t.shot(page, "excluir ícone do time");
        await panel.getByRole("button", { name: "Cancelar", exact: true }).click();
        assert.ok((await icons()).some((i) => i.id === icon.id), "“Cancelar” excluiu o ícone");
        await ask.click();
        await panel.getByRole("button", { name: "Excluir", exact: true }).click();
        await t.until(async () => !(await icons()).some((i) => i.id === icon.id), "o ícone continua no servidor");
        run.deleted(icon.entry);
      });
      await done(run, s);
    },
    "Exportar imagem: PNG, SVG e PDF, fundos, e teclado com a janela aberta": async (t, run) => {
      const s = await blank(t, "E2E exportar imagem");
      const { page } = s;
      await drawPair(page);
      const before = await saved(t, page, s.id);
      const d = page.getByRole("dialog", { name: "Exportar imagem" });
      await closes(t, page, () => mainMenu(page, "Exportar imagem…"), { title: "Exportar imagem" });
      await mainMenu(page, "Exportar imagem…");
      await t.see(d.getByRole("img", { name: "Prévia da imagem exportada" }));
      await t.shot(page, "exportar imagem");
      const dir = mkdtempSync(join(tmpdir(), "e2e-draw-"));
      for (const [format, check] of [["PNG", (b) => assert.equal(b.subarray(1, 4).toString("latin1"), "PNG")], ["SVG", (b) => assert.match(b.toString("utf8"), /<svg[\s>]/)], ["PDF", (b) => assert.equal(b.subarray(0, 4).toString("latin1"), "%PDF")]]) {
        await t.step(`exportar em ${format}`, async () => {
          await d.getByRole("radiogroup", { name: "Formato" }).getByRole("radio", { name: format }).click();
          const [download] = await Promise.all([page.waitForEvent("download"), d.getByRole("button", { name: "Exportar", exact: true }).click()]);
          const path = join(dir, download.suggestedFilename());
          await download.saveAs(path);
          const bytes = readFileSync(path);
          assert.ok(bytes.length > 200, `o ${format} tem só ${bytes.length} bytes`);
          check(bytes);
          if (!(await d.isVisible())) await mainMenu(page, "Exportar imagem…");
        });
      }
      await t.step("fundo Escuro e Transparente, escala 3x, sem rodapé", async () => {
        await d.getByRole("radiogroup", { name: "Formato" }).getByRole("radio", { name: "PNG" }).click();
        await d.getByRole("radiogroup", { name: "Fundo" }).getByRole("radio", { name: "Escuro" }).click();
        await d.getByRole("radiogroup", { name: "Escala" }).getByRole("radio", { name: "3x" }).click();
        await d.getByRole("switch", { name: "Rodapé com título e data" }).click();
        await page.waitForTimeout(600);
        await t.shot(page, "exportar imagem com fundo escuro");
        const [download] = await Promise.all([page.waitForEvent("download"), d.getByRole("button", { name: "Exportar", exact: true }).click()]);
        const path = join(dir, `escuro-${download.suggestedFilename()}`);
        await download.saveAs(path);
        assert.equal(readFileSync(path).subarray(1, 4).toString("latin1"), "PNG");
        if (!(await d.isVisible())) await mainMenu(page, "Exportar imagem…");
        await d.getByRole("radiogroup", { name: "Fundo" }).getByRole("radio", { name: "Transparente" }).click();
        await t.see(d.getByRole("radiogroup", { name: "Fundo" }).getByRole("radio", { name: "Transparente", checked: true }));
      });
      await t.step("com a janela aberta, Delete, Tab e as setas não mexem no desenho de trás", async () => {
        for (const key of ["Delete", "Backspace", "Tab", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "ControlOrMeta+a", "Delete"]) await page.keyboard.press(key);
        await page.keyboard.press("Escape");
        await t.gone(d);
        const after = await saved(t, page, s.id);
        assert.deepEqual(after.map((e) => [e.id, e.x, e.y]), before.map((e) => [e.id, e.x, e.y]), "o desenho mudou com a janela aberta");
      });
      await done(run, s);
    },
    "Menu do editor: salvar em arquivo, abrir arquivo, outros formatos, buscar e atalhos": async (t, run) => {
      const s = await blank(t, "E2E menu");
      const { page } = s;
      await drawPair(page);
      await page.mouse.click(...RECT_EDGE);
      await page.keyboard.press("Enter");
      await page.keyboard.type("Achar-me");
      await page.keyboard.press("Escape");
      await page.mouse.click(...EMPTY);
      const before = await saved(t, page, s.id);
      const dir = mkdtempSync(join(tmpdir(), "e2e-draw-"));
      let file;
      await t.step("o menu lista as ações", async () => {
        await header(page, "Menu").click();
        for (const name of ["Voltar aos desenhos", "Apresentar", "Entrar na chamada", "Comentários", "Histórico de versões", "Slides", "Código do diagrama", "Abrir arquivo…", "Salvar em arquivo", "Buscar no desenho", "Exportar imagem…", "Outros formatos…", "Destravar tudo", "Limpar o desenho", "Atalhos de teclado", "Tema escuro"]) await t.see(page.getByRole("menuitem", { name, exact: true }));
        await t.shot(page, "menu do editor");
        await page.keyboard.press("Escape");
        await t.gone(page.getByRole("menuitem", { name: "Salvar em arquivo" }));
      });
      await t.step("salvar em arquivo baixa o .draw", async () => {
        await header(page, "Menu").click();
        const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "Salvar em arquivo", exact: true }).click()]);
        assert.ok(download.suggestedFilename().endsWith(".draw"), `o arquivo se chama ${download.suggestedFilename()}`);
        file = join(dir, "e2e-salvo.draw");
        await download.saveAs(file);
        assert.ok(JSON.parse(readFileSync(file, "utf8")));
      });
      await closes(t, page, () => mainMenu(page, "Outros formatos…"), { title: "Exportar para outro formato" });
      await t.step("outros formatos: .excalidraw, .drawio e .vsdx", async () => {
        for (const [name, ext] of [[/^Outros quadros/, ".excalidraw"], [/^draw\.io/, ".drawio"], [/^Visio/, ".vsdx"]]) {
          const d = page.getByRole("dialog", { name: "Exportar para outro formato" });
          if (!(await d.isVisible())) await mainMenu(page, "Outros formatos…");
          const [download] = await Promise.all([page.waitForEvent("download"), d.getByRole("button", { name }).click()]);
          assert.ok(download.suggestedFilename().endsWith(ext), `o arquivo se chama ${download.suggestedFilename()}`);
        }
        await page.keyboard.press("Escape");
      });
      await t.step("buscar no desenho acha o texto", async () => {
        await mainMenu(page, "Buscar no desenho");
        await page.getByRole("textbox", { name: "Buscar no desenho" }).fill("Achar");
        await t.see(page.getByRole("complementary").getByRole("listitem").filter({ hasText: "Achar-me" }));
        await t.shot(page, "buscar no desenho");
        await page.getByRole("button", { name: "Fechar painel" }).click();
      });
      await closes(t, page, () => mainMenu(page, "Atalhos de teclado"), { title: "Atalhos" });
      await t.step("limpar e abrir o arquivo salvo traz o desenho de volta", async () => {
        await mainMenu(page, "Limpar o desenho");
        await page.getByRole("dialog", { name: "Limpar o desenho?" }).getByRole("button", { name: "Limpar o desenho" }).click();
        await t.until(async () => (await saved(t, page, s.id)).length === 0, "o desenho não ficou vazio");
        await header(page, "Menu").click();
        const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("menuitem", { name: "Abrir arquivo…", exact: true }).click()]);
        await chooser.setFiles(file);
        const confirm = page.getByRole("dialog").getByRole("button", { name: /^(Abrir|Substituir|Trocar|Continuar)/ });
        await page.waitForTimeout(500);
        if (await confirm.count()) await confirm.first().click();
        const after = await t.until(async () => {
          const e = await saved(t, page, s.id);
          return e.length === before.length ? e : null;
        }, "o arquivo aberto não trouxe os elementos");
        assert.ok(byType(after, "text").some((e) => e.text === "Achar-me"));
      });
      await done(run, s);
    },
  },
};
