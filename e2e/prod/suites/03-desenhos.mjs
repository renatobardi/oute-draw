// A lista de desenhos: criar, abrir, renomear, duplicar, buscar e trocar de visualização.
import { assert } from "../lib/harness.mjs";
import { boxes, card, cardMenu, closes, content, loadedCount, purge, scene, sidebarCount, track } from "../lib/app.mjs";

const newDrawing = (page) => page.getByRole("main").getByRole("button", { name: "Novo desenho" }).first();

export default {
  id: "03-desenhos",
  title: "Desenhos: criar, ler, renomear, duplicar e buscar",
  tests: {
    "Janela “Novo desenho”: o que oferece e como fecha": async (t) => {
      const page = await t.open();
      await t.step("abre com as formas de começar e os modelos", async () => {
        await newDrawing(page).click();
        const d = page.getByRole("dialog", { name: "Novo desenho" });
        for (const name of [/^Em branco/, /^Descrever para a IA/, /^Colar código/, /^Arquitetura/, /^Fluxo(?![\p{L}]| de )/u, /^Sequência/, /^Modelo de dados/, /^Roadmap/, /^Retro/]) await t.see(d.getByRole("button", { name }));
        await t.shot(page, "novo desenho");
        await d.getByRole("button", { name: "Cancelar" }).click();
        await t.gone(d);
      });
      await closes(t, page, () => newDrawing(page).click(), { title: "Novo desenho" });
    },
    "Criar em branco, dar título no editor e voltar à lista": async (t, run) => {
      const title = "E2E em branco";
      const page = await t.open();
      await t.step("criar em branco abre o editor", async () => {
        await newDrawing(page).click();
        await page.getByRole("button", { name: /^Em branco/ }).click();
        await page.waitForURL(/\/scene\/[0-9a-f-]{36}$/);
        await t.see(page.getByRole("navigation", { name: "Ferramentas" }));
      });
      const id = page.url().split("/").pop();
      const entry = run.created("desenho", title, () => purge(run, id));
      await t.step("trocar o título", async () => {
        const box = page.getByRole("textbox", { name: "Título do desenho" });
        await box.fill(title);
        await box.press("Enter");
        await t.until(async () => (await content(run, id)).title === title, "o título novo não chegou ao servidor");
      });
      await t.step("voltar aos desenhos mostra o cartão", async () => {
        await page.getByRole("button", { name: "Voltar aos desenhos" }).click();
        await t.see(card(page, title));
        await t.shot(page, "lista com o desenho novo");
      });
      await t.step("excluir o que foi criado", async () => {
        await purge(run, id);
        run.deleted(entry);
      });
    },
    "Criar de cada modelo": async (t, run) => {
      const page = await t.open();
      for (const model of ["Arquitetura", "Fluxo", "Sequência", "Modelo de dados", "Roadmap", "Retro"]) {
        await t.step(`modelo ${model}`, async () => {
          await page.goto(run.app());
          await newDrawing(page).click();
          await page.getByRole("dialog", { name: "Novo desenho" }).getByRole("button", { name: new RegExp(`^${model}(?![\\p{L}]| de )`, "u") }).click();
          await page.waitForURL(/\/scene\/[0-9a-f-]{36}$/);
          const id = page.url().split("/").pop();
          const entry = run.created("desenho", `modelo ${model}`, () => purge(run, id));
          await t.see(page.getByRole("status").filter({ hasText: "Salvo" }));
          const got = await t.until(async () => {
            const s = await content(run, id);
            return s.elements.length > 0 ? s : null;
          }, `o modelo ${model} não desenhou nada`);
          assert.ok(got.elements.length >= 3, `o modelo ${model} tem só ${got.elements.length} elementos`);
          if (model === "Arquitetura") await t.shot(page, "editor com o modelo Arquitetura");
          await purge(run, id);
          run.deleted(entry);
        });
      }
    },
    "Criar colando código": async (t, run) => {
      const page = await t.open();
      await t.step("abrir “Colar código”", async () => {
        await newDrawing(page).click();
        await page.getByRole("button", { name: /^Colar código/ }).click();
      });
      let id;
      await t.step("colar o código e criar", async () => {
        const box = page.getByRole("dialog", { name: "Novo desenho" }).getByRole("textbox", { name: "Código do diagrama" });
        await box.fill('cliente "Cliente E2E" [icone: usuario]\napi "API E2E" [icone: servidor]\nbanco "Banco E2E" [icone: banco, papel: dados]\n\ncliente > api : pede\napi > banco : grava');
        await t.shot(page, "colar código");
        await page.getByRole("button", { name: "Desenhar", exact: true }).click();
        await page.waitForURL(/\/scene\/[0-9a-f-]{36}$/);
        id = page.url().split("/").pop();
      });
      const entry = run.created("desenho", "do código", () => purge(run, id));
      await t.step("o desenho tem os três nós e as duas setas", async () => {
        const got = await t.until(async () => {
          const s = await content(run, id);
          return s.elements.some((e) => e.type === "arrow") ? s : null;
        }, "o código não virou desenho");
        const texts = got.elements.filter((e) => e.type === "text").map((e) => e.text);
        for (const label of ["Cliente E2E", "API E2E", "Banco E2E"]) assert.ok(texts.some((x) => x?.includes(label)), `faltou o nó ${label}`);
        assert.equal(got.elements.filter((e) => e.type === "arrow" && !e.isDeleted).length, 2);
        await t.shot(page, "desenho do código");
      });
      await t.step("excluir o que foi criado", async () => {
        await purge(run, id);
        run.deleted(entry);
      });
    },
    "Renomear pelo menu do cartão": async (t, run) => {
      const s = await scene(run, "E2E renomear");
      const page = await t.open();
      await closes(t, page, () => cardMenu(page, s.title, "Renomear"), { title: "Renomear desenho" });
      await t.step("renomear", async () => {
        await cardMenu(page, s.title, "Renomear");
        const d = page.getByRole("dialog", { name: "Renomear desenho" });
        await d.getByRole("textbox", { name: "Título" }).fill("E2E renomeado");
        await d.getByRole("button", { name: "Renomear", exact: true }).click();
        await t.see(card(page, "E2E renomeado"));
        await t.gone(card(page, s.title));
        assert.equal((await content(run, s.id)).title, "E2E renomeado");
      });
      await purge(run, s.id);
      run.deleted(s.entry);
    },
    "Duplicar pelo menu do cartão": async (t, run) => {
      const s = await scene(run, "E2E duplicar");
      const page = await t.open();
      const before = await loadedCount(t, page, "Todos os desenhos");
      let copy;
      await t.step("duplicar cria a cópia com os mesmos elementos", async () => {
        await cardMenu(page, s.title, "Duplicar");
        await t.see(card(page, `${s.title} (cópia)`));
        [copy] = await track(run, `${s.title} (cópia)`);
        const [a, b] = await Promise.all([content(run, s.id), content(run, copy.id)]);
        assert.equal(b.elements.length, a.elements.length);
        await t.until(async () => (await sidebarCount(page, "Todos os desenhos")) === before + 1, "o contador da barra lateral não subiu");
      });
      for (const x of [s, copy]) {
        await purge(run, x.id);
        run.deleted(x.entry);
      }
    },
    "Grade, lista e abrir pelo cartão": async (t, run) => {
      const s = await scene(run, "E2E visualização");
      const page = await t.open();
      const view = page.getByRole("group", { name: "Visualização" });
      await t.step("lista", async () => {
        await view.getByRole("button", { name: "Lista" }).click();
        await t.see(view.getByRole("button", { name: "Lista", pressed: true }));
        await t.see(card(page, s.title));
        await t.shot(page, "desenhos em lista");
      });
      await t.step("a escolha vale depois de recarregar", async () => {
        await page.reload();
        await t.see(view.getByRole("button", { name: "Lista", pressed: true }));
      });
      await t.step("grade", async () => {
        await view.getByRole("button", { name: "Grade" }).click();
        await t.see(view.getByRole("button", { name: "Grade", pressed: true }));
        await t.shot(page, "desenhos em grade");
      });
      await t.step("o cartão abre o editor, e “Abrir” do menu também", async () => {
        await card(page, s.title).click();
        await page.waitForURL(new RegExp(`/scene/${s.id}$`));
        await page.getByRole("button", { name: "Voltar aos desenhos" }).click();
        await cardMenu(page, s.title, "Abrir");
        await page.waitForURL(new RegExp(`/scene/${s.id}$`));
      });
      // O desenho criado pela API nasce sem miniatura: é o editor que a grava, ao sair dele.
      await t.step("depois de abrir e sair do editor, o cartão mostra a miniatura", async () => {
        await t.until(async () => (await run.api("GET", run.w(`/api/scenes/${s.id}/thumbnail`))).status === 200, "o editor não gravou a miniatura");
        await page.goto(run.app());
        const img = page.getByRole("main").getByRole("link", { name: `Abrir ${s.title}`, exact: true }).locator("img");
        await t.see(img, "o cartão não tem miniatura");
        await t.until(() => img.evaluate((el) => el.complete && el.naturalWidth > 0), "a miniatura não é uma imagem que abre");
        await t.shot(page, "cartão com a miniatura");
      });
      await purge(run, s.id);
      run.deleted(s.entry);
    },
    "Buscar por título e por texto do desenho": async (t, run) => {
      const a = await scene(run, "E2E busca alfa");
      const b = await scene(run, "E2E busca beta", { elements: boxes("palavra-rara-do-e2e") });
      const page = await t.open();
      const search = page.getByRole("searchbox", { name: "Buscar desenhos" });
      await t.step("pelo título", async () => {
        await search.fill("busca alfa");
        await t.see(card(page, a.title));
        await t.gone(card(page, b.title));
      });
      await t.step("pelo texto escrito dentro do desenho", async () => {
        await search.fill("palavra-rara-do-e2e");
        await t.see(card(page, b.title));
        await t.gone(card(page, a.title));
      });
      await t.step("sem resultado, com “Limpar busca”", async () => {
        await search.fill("zzz-nada-tem-isto");
        await t.see(page.getByText("Nada encontrado"));
        await t.shot(page, "busca sem resultado");
        await page.getByRole("button", { name: "Limpar busca" }).click();
        await t.see(card(page, a.title));
        await t.see(card(page, b.title));
        assert.equal(await search.inputValue(), "");
      });
      for (const x of [a, b]) {
        await purge(run, x.id);
        run.deleted(x.entry);
      }
    },
    "Lista a 390 px": async (t, run) => {
      const s = await scene(run, "E2E no celular");
      const ctx = await run.newContext({ member: true, width: 390 });
      t.contexts = [ctx];
      const page = await t.open("", { ctx });
      await t.see(page.getByRole("heading", { level: 1, name: "Todos os desenhos" }));
      await t.see(card(page, s.title));
      await t.shot(page, "desenhos a 390 px");
      await purge(run, s.id);
      run.deleted(s.entry);
    },
  },
};
