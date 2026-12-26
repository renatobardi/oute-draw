// Coleções: criar, renomear, mover desenhos para dentro e para fora, excluir.
import { assert } from "../lib/harness.mjs";
import { card, cardMenu, closes, content, purge, scene, sidebar, sidebarCount } from "../lib/app.mjs";

const dropCollection = async (run, id) => {
  const r = await run.api("DELETE", run.w(`/api/collections/${id}`));
  assert.ok([204, 200, 404].includes(r.status), `excluir a coleção respondeu ${r.status}`);
};
const collections = async (run) => (await run.api("GET", run.w("/api/collections"))).json ?? [];

export default {
  id: "04-colecoes",
  title: "Coleções: criar, renomear, mover e excluir",
  tests: {
    "Janela “Nova coleção”: como fecha": async (t) => {
      const page = await t.open();
      await closes(t, page, () => page.getByRole("button", { name: "Nova coleção" }).click(), { title: "Nova coleção" });
      await t.step("“Cancelar” fecha sem criar, e nome vazio não cria", async () => {
        await page.getByRole("button", { name: "Nova coleção" }).click();
        const d = page.getByRole("dialog", { name: "Nova coleção" });
        assert.ok(await d.getByRole("button", { name: "Criar coleção" }).isDisabled());
        await d.getByRole("button", { name: "Cancelar" }).click();
        await t.gone(d);
      });
    },
    "Ciclo da coleção: criar, renomear, receber desenho, esvaziar e excluir": async (t, run) => {
      const s = await scene(run, "E2E para a coleção");
      const page = await t.open();
      let col;
      await t.step("criar", async () => {
        await page.getByRole("button", { name: "Nova coleção" }).click();
        const d = page.getByRole("dialog", { name: "Nova coleção" });
        await d.getByRole("textbox", { name: "Nome" }).fill("E2E coleção");
        await d.getByRole("button", { name: "Criar coleção" }).click();
        await page.waitForURL(/\/colecao\/[0-9a-f-]{36}$/);
        const id = page.url().split("/").pop();
        col = { id, entry: run.created("coleção", "E2E coleção", () => dropCollection(run, id)) };
        await t.see(page.getByRole("heading", { level: 1, name: "E2E coleção" }));
        await t.see(sidebar(page, "E2E coleção"));
        await t.shot(page, "coleção nova, vazia");
      });
      await closes(t, page, () => page.getByRole("button", { name: "Renomear coleção" }).click(), { title: "Renomear coleção" });
      await t.step("renomear", async () => {
        await page.getByRole("button", { name: "Renomear coleção" }).click();
        const d = page.getByRole("dialog", { name: "Renomear coleção" });
        await d.getByRole("textbox", { name: "Novo nome da coleção" }).fill("E2E coleção renomeada");
        await d.getByRole("button", { name: "Renomear", exact: true }).click();
        await t.see(page.getByRole("heading", { level: 1, name: "E2E coleção renomeada" }));
        assert.equal((await collections(run)).find((c) => c.id === col.id)?.name, "E2E coleção renomeada");
      });
      await t.step("mover o desenho para a coleção pelo menu do cartão", async () => {
        await sidebar(page, "Todos os desenhos").click();
        await cardMenu(page, s.title, "E2E coleção renomeada");
        await t.until(async () => (await content(run, s.id)).collectionId === col.id, "o desenho não foi para a coleção");
        await t.until(async () => (await sidebarCount(page, "E2E coleção renomeada")) === 1, "o contador da coleção não subiu");
      });
      await t.step("a coleção mostra só o desenho dela; “Sem coleção” não o mostra", async () => {
        await sidebar(page, "E2E coleção renomeada").click();
        await t.see(card(page, s.title));
        await t.shot(page, "coleção com um desenho");
        await sidebar(page, "Sem coleção").click();
        await t.see(page.getByRole("heading", { level: 1, name: "Sem coleção" }));
        await t.gone(card(page, s.title));
      });
      await t.step("criar um desenho de dentro da coleção já o põe nela", async () => {
        await sidebar(page, "E2E coleção renomeada").click();
        await page.getByRole("main").getByRole("button", { name: "Novo desenho" }).first().click();
        await page.getByRole("button", { name: /^Em branco/ }).click();
        await page.waitForURL(/\/scene\/[0-9a-f-]{36}$/);
        const id = page.url().split("/").pop();
        const entry = run.created("desenho", "em branco, na coleção", () => purge(run, id));
        assert.equal((await content(run, id)).collectionId, col.id);
        await purge(run, id);
        run.deleted(entry);
        await page.goto(run.app(`/colecao/${col.id}`));
      });
      await t.step("tirar o desenho da coleção (“Sem coleção”)", async () => {
        await cardMenu(page, s.title, "Sem coleção");
        await t.until(async () => (await content(run, s.id)).collectionId === null, "o desenho não saiu da coleção");
        await t.gone(card(page, s.title));
      });
      await t.step("pôr de volta, para excluir a coleção com desenho dentro", async () => {
        const r = await run.api("PATCH", run.w(`/api/scenes/${s.id}`), { collectionId: col.id });
        assert.ok(r.status < 300, `mover respondeu ${r.status}`);
        await page.reload();
        await t.see(card(page, s.title));
      });
      await closes(t, page, () => page.getByRole("button", { name: "Excluir coleção" }).click(), { title: /^Excluir a coleção/ });
      await t.step("excluir a coleção: ela some e o desenho fica em “Sem coleção”", async () => {
        await page.getByRole("button", { name: "Excluir coleção" }).click();
        const d = page.getByRole("dialog", { name: /^Excluir a coleção/ });
        await t.see(d.getByText("Os desenhos dela ficam em"));
        await t.shot(page, "excluir coleção");
        await d.getByRole("button", { name: /^Excluir/ }).click();
        await t.gone(d);
        await t.gone(sidebar(page, "E2E coleção renomeada"));
        run.deleted(col.entry);
        assert.ok(!(await collections(run)).some((c) => c.id === col.id), "a coleção continua no servidor");
        const after = await content(run, s.id);
        assert.equal(after.collectionId, null);
        assert.equal(after.deletedAt, null, "o desenho foi para a lixeira junto com a coleção");
      });
      await purge(run, s.id);
      run.deleted(s.entry);
    },
  },
};
