// Histórico de versões: nomear, ver a prévia, restaurar e excluir.
import { assert } from "../lib/harness.mjs";
import { RECT, blank, byType, closes, drag, header, purge, saved, tool } from "../lib/app.mjs";

const versions = async (run, id) => (await run.api("GET", run.w(`/api/scenes/${id}/versions`))).json ?? [];

export default {
  id: "09-historico",
  title: "Histórico de versões: salvar, ver, restaurar e excluir",
  tests: {
    "Ciclo de uma versão com nome": async (t, run) => {
      const s = await blank(t, "E2E histórico");
      const { page } = s;
      await tool(page, "Retângulo").click();
      await drag(page, ...RECT);
      assert.equal((await saved(t, page, s.id)).length, 1);
      const panel = page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: "Histórico de versões" }) });
      await t.step("abrir o Histórico", async () => {
        await header(page, "Histórico").click();
        await t.see(panel.getByRole("button", { name: "Nomear versão atual" }));
        await t.shot(page, "histórico antes de salvar versão");
      });
      await closes(t, page, () => panel.getByRole("button", { name: "Nomear versão atual" }).click(), { title: "Nomear versão atual" });
      let version;
      await t.step("salvar a versão “E2E v1” (um retângulo)", async () => {
        await panel.getByRole("button", { name: "Nomear versão atual" }).click();
        const d = page.getByRole("dialog", { name: "Nomear versão atual" });
        await d.getByRole("textbox", { name: "Nome desta versão" }).fill("E2E v1");
        await d.getByRole("button", { name: "Salvar versão" }).click();
        await t.gone(d);
        await t.see(panel.getByText("E2E v1"));
        version = (await versions(run, s.id)).find((v) => v.label === "E2E v1");
        assert.ok(version, "a versão não está no servidor");
      });
      await t.step("mudar o desenho depois da versão (mais uma elipse)", async () => {
        await tool(page, "Elipse").click();
        await drag(page, 700, 420, 860, 510);
        assert.equal((await saved(t, page, s.id)).length, 2);
      });
      await closes(t, page, () => panel.getByRole("button", { name: "Prévia" }).first().click(), { title: "E2E v1", outside: true });
      await t.step("a prévia mostra a versão sem mudar o desenho", async () => {
        await panel.getByRole("button", { name: "Prévia" }).first().click();
        const d = page.getByRole("dialog", { name: "E2E v1" });
        await t.see(d.getByRole("img"));
        await t.shot(page, "prévia da versão");
        await d.getByRole("button", { name: "Fechar" }).first().click();
        await t.gone(d);
        assert.equal((await saved(t, page, s.id)).length, 2);
      });
      await t.step("“Cancelar” na restauração não muda nada", async () => {
        await panel.getByRole("button", { name: "Restaurar", exact: true }).first().click();
        const d = page.getByRole("dialog", { name: /^Restaurar/ });
        await t.see(d.getByText("O estado atual fica guardado no histórico."));
        await d.getByRole("button", { name: "Cancelar" }).click();
        await t.gone(d);
        assert.equal((await saved(t, page, s.id)).length, 2);
      });
      await t.step("restaurar volta ao retângulo sozinho e guarda o estado de antes", async () => {
        const n = (await versions(run, s.id)).length;
        await panel.getByRole("button", { name: "Restaurar", exact: true }).first().click();
        await page.getByRole("dialog", { name: /^Restaurar/ }).getByRole("button", { name: "Restaurar", exact: true }).click();
        const els = await t.until(async () => {
          const e = await saved(t, page, s.id);
          return e.length === 1 ? e : null;
        }, "o desenho não voltou à versão");
        assert.equal(byType(els, "rectangle").length, 1);
        await t.until(async () => (await versions(run, s.id)).length > n, "restaurar não guardou um ponto novo no histórico");
        await t.shot(page, "depois de restaurar a versão");
      });
      await t.step("excluir a versão: “Cancelar” mantém, “Excluir” tira", async () => {
        const row = panel.getByRole("button", { name: "Excluir versão" });
        const n = await row.count();
        await row.last().click();
        const d = page.getByRole("dialog", { name: "Excluir esta versão do histórico?" });
        await d.getByRole("button", { name: "Cancelar" }).click();
        await t.gone(d);
        assert.equal(await row.count(), n);
        const before = (await versions(run, s.id)).length;
        await row.last().click();
        await d.getByRole("button", { name: "Excluir", exact: true }).click();
        await t.gone(d);
        await t.until(async () => (await versions(run, s.id)).length === before - 1, "a versão continua no servidor");
      });
      await t.step("“Fechar painel” fecha o Histórico", async () => {
        await panel.getByRole("button", { name: "Fechar painel" }).click();
        await t.gone(panel);
      });
      await purge(run, s.id);
      run.deleted(s.entry);
    },
  },
};
