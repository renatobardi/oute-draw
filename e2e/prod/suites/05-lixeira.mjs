// Lixeira: mandar, restaurar, excluir de vez e esvaziar.
import { assert } from "../lib/harness.mjs";
import { card, cardMenu, closes, loadedCount, purge, scene, sidebar, sidebarCount } from "../lib/app.mjs";

const exists = async (run, id) => (await run.api("GET", run.w(`/api/scenes/${id}`))).status === 200;
const inTrash = async (run, id) => ((await run.api("GET", run.w("/api/scenes?trash=1"))).json ?? []).some((s) => s.id === id);

export default {
  id: "05-lixeira",
  title: "Lixeira: mandar, restaurar e excluir de vez",
  tests: {
    "Mandar para a lixeira e restaurar": async (t, run) => {
      const s = await scene(run, "E2E vai e volta");
      const page = await t.open();
      const before = await loadedCount(t, page, "Lixeira");
      await t.step("mover para a lixeira tira o cartão da lista", async () => {
        await cardMenu(page, s.title, "Mover para a lixeira");
        await t.gone(card(page, s.title));
        await t.until(async () => (await sidebarCount(page, "Lixeira")) === before + 1, "o contador da lixeira não subiu");
        assert.ok(await inTrash(run, s.id));
      });
      await t.step("o desenho da lixeira não aparece na busca", async () => {
        await page.getByRole("searchbox", { name: "Buscar desenhos" }).fill(s.title);
        await t.see(page.getByText("Nada encontrado"));
        await page.getByRole("button", { name: "Limpar busca" }).click();
      });
      await t.step("a lixeira mostra o desenho", async () => {
        await sidebar(page, "Lixeira").click();
        await t.see(page.getByRole("heading", { level: 1, name: "Lixeira" }));
        await t.see(card(page, s.title));
        await t.shot(page, "lixeira com um desenho");
      });
      await t.step("restaurar devolve o desenho à lista", async () => {
        await cardMenu(page, s.title, "Restaurar");
        await t.gone(card(page, s.title));
        assert.ok(!(await inTrash(run, s.id)));
        await sidebar(page, "Todos os desenhos").click();
        await t.see(card(page, s.title));
      });
      await purge(run, s.id);
      run.deleted(s.entry);
    },
    "Excluir de vez, com confirmação": async (t, run) => {
      const s = await scene(run, "E2E some de vez");
      await run.api("DELETE", run.w(`/api/scenes/${s.id}`));
      const page = await t.open("/lixeira");
      await t.see(card(page, s.title));
      await closes(t, page, () => cardMenu(page, s.title, "Excluir de vez"), { title: /para sempre\?$/ });
      await t.step("“Cancelar” mantém o desenho na lixeira", async () => {
        await cardMenu(page, s.title, "Excluir de vez");
        const d = page.getByRole("dialog", { name: /para sempre\?$/ });
        await t.see(d.getByText("Isso não pode ser desfeito."));
        await t.shot(page, "excluir de vez");
        await d.getByRole("button", { name: "Cancelar" }).click();
        await t.gone(d);
        assert.ok(await inTrash(run, s.id));
      });
      await t.step("confirmar exclui: o servidor não tem mais o desenho", async () => {
        await cardMenu(page, s.title, "Excluir de vez");
        await page.getByRole("dialog", { name: /para sempre\?$/ }).getByRole("button", { name: "Excluir de vez" }).click();
        await t.gone(card(page, s.title));
        await t.until(async () => !(await exists(run, s.id)), "o desenho continua no servidor");
        run.deleted(s.entry);
      });
    },
    "Esvaziar a lixeira": async (t, run) => {
      const made = [await scene(run, "E2E esvaziar 1"), await scene(run, "E2E esvaziar 2")];
      for (const s of made) await run.api("DELETE", run.w(`/api/scenes/${s.id}`));
      const page = await t.open("/lixeira");
      await t.see(card(page, made[0].title));
      await t.step("“Esvaziar lixeira” pede confirmação e apaga tudo o que está nela", async () => {
        await page.getByRole("button", { name: "Esvaziar lixeira" }).click();
        const d = page.getByRole("dialog");
        await t.see(d);
        await t.shot(page, "esvaziar lixeira");
        await d.getByRole("button", { name: /^(Esvaziar|Excluir)/ }).click();
        await t.see(page.getByText("A lixeira está vazia"));
        for (const s of made) {
          await t.until(async () => !(await exists(run, s.id)), `"${s.title}" continua no servidor`);
          run.deleted(s.entry);
        }
        await t.until(async () => (await sidebarCount(page, "Lixeira")) === 0, "o contador da lixeira não zerou");
      });
      await t.step("“Ver todos os desenhos” sai da lixeira vazia", async () => {
        await page.getByRole("button", { name: "Ver todos os desenhos" }).click();
        await t.see(page.getByRole("heading", { level: 1, name: "Todos os desenhos" }));
      });
    },
    "Desenho da lixeira aberto pelo endereço": async (t, run) => {
      const s = await scene(run, "E2E aberto na lixeira");
      await run.api("DELETE", run.w(`/api/scenes/${s.id}`));
      const page = await t.open(`/scene/${s.id}`);
      await page.waitForLoadState("networkidle").catch(() => {});
      await t.shot(page, "desenho da lixeira aberto pelo endereço");
      await purge(run, s.id);
      run.deleted(s.entry);
    },
  },
};
