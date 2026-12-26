// Comentários: criar no desenho, responder, mencionar, resolver, reabrir e excluir.
import { assert } from "../lib/harness.mjs";
import { blank, drawPair, header, purge, saved } from "../lib/app.mjs";

const comments = async (run, id) => (await run.api("GET", run.w(`/api/scenes/${id}/comments`))).json ?? [];

export default {
  id: "10-comentarios",
  title: "Comentários: criar, responder, resolver e excluir",
  tests: {
    "Ciclo de uma conversa": async (t, run) => {
      const s = await blank(t, "E2E comentários");
      const { page } = s;
      await drawPair(page);
      const before = await saved(t, page, s.id);
      const panel = page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: "Comentários" }) });
      await t.step("abrir o painel vazio", async () => {
        await header(page, "Comentários").click();
        await t.see(panel.getByText("Nenhum comentário aberto."));
      });
      await t.step("“Novo comentário”, clicar no desenho e cancelar não cria nada", async () => {
        await panel.getByRole("button", { name: "Novo comentário" }).click();
        await page.mouse.click(700, 480);
        await t.see(page.getByRole("combobox", { name: /^Escreva um comentário/ }));
        assert.ok(await page.getByRole("button", { name: "Comentar", exact: true }).isDisabled(), "Comentar está ligado sem texto");
        await page.getByRole("button", { name: "Cancelar", exact: true }).click();
        assert.equal((await comments(run, s.id)).length, 0);
      });
      await t.step("criar o comentário", async () => {
        await panel.getByRole("button", { name: "Novo comentário" }).click();
        await page.mouse.click(700, 480);
        await page.getByRole("combobox", { name: /^Escreva um comentário/ }).fill("Comentário E2E <b>com marcação</b> <img src=x onerror=window.__e2e_xss=1>");
        await page.getByRole("button", { name: "Comentar", exact: true }).click();
        await t.see(panel.getByRole("button", { name: "Abertos · 1" }));
        await t.see(page.getByRole("button", { name: /^Comentário 1 de/ }));
        assert.equal((await comments(run, s.id)).length, 1);
        assert.equal(await page.evaluate(() => window.__e2e_xss), undefined, "a marcação do comentário rodou na página");
        assert.equal(await page.locator("b", { hasText: "com marcação" }).count(), 0, "a marcação do comentário virou HTML");
        await t.shot(page, "comentário criado");
      });
      await t.step("responder", async () => {
        const box = page.getByRole("combobox", { name: /^Responder/ });
        if (!(await box.isVisible())) await page.getByRole("button", { name: /^Comentário 1 de/ }).click();
        await box.fill("Resposta E2E");
        await box.locator("xpath=following::button[normalize-space()='Responder'][1]").click();
        await t.see(page.getByText("Resposta E2E").first());
        await t.until(async () => JSON.stringify(await comments(run, s.id)).includes("Resposta E2E"), "a resposta não chegou ao servidor");
      });
      await t.step("resolver tira dos abertos; o filtro Resolvidos mostra", async () => {
        await page.getByRole("button", { name: "Resolver", exact: true }).first().click();
        await t.see(panel.getByRole("button", { name: "Abertos · 0" }));
        await panel.getByRole("button", { name: "Resolvidos · 1" }).click();
        await t.see(panel.getByText(/Comentário E2E/));
        await t.shot(page, "comentário resolvido");
      });
      await t.step("reabrir", async () => {
        await panel.getByRole("button", { name: /^Reabrir/ }).first().click();
        await t.see(panel.getByRole("button", { name: "Abertos · 1" }));
        await panel.getByRole("button", { name: "Abertos · 1" }).click();
      });
      await t.step("comentar não muda os elementos do desenho", async () => {
        const after = await saved(t, page, s.id);
        assert.equal(after.length, before.length);
      });
      await t.step("excluir o comentário", async () => {
        await panel.getByRole("article").getByRole("button").first().click();
        await page.getByRole("button", { name: "Excluir comentário" }).first().click();
        const confirm = page.getByRole("dialog").getByRole("button", { name: /^Excluir/ });
        await page.waitForTimeout(300);
        if (await confirm.count()) await confirm.click();
        await t.until(async () => (await comments(run, s.id)).length === 0, "o comentário continua no servidor");
        await t.see(panel.getByText("Nenhum comentário aberto."));
      });
      await purge(run, s.id);
      run.deleted(s.entry);
    },
    "Comentar a partir de um elemento (Propriedades › Comentar)": async (t, run) => {
      const s = await blank(t, "E2E comentar elemento");
      const { page } = s;
      const at = await drawPair(page);
      await saved(t, page, s.id);
      await page.mouse.click(...at.rect.edge);
      await t.step("“Comentar” nas Propriedades liga o modo de marcar o ponto", async () => {
        const btn = page.getByRole("complementary", { name: "Propriedades do elemento" }).getByRole("button", { name: "Comentar", exact: true });
        await btn.click();
        await t.see(page.getByRole("complementary", { name: "Propriedades do elemento" }).getByRole("button", { name: "Comentar", exact: true, pressed: true }));
        await page.mouse.click(at.rect.edge[0], at.rect.edge[1] + 45);
      });
      const box = page.getByRole("combobox", { name: /^Escreva um comentário/ });
      await box.fill("Sobre este retângulo");
      await box.locator("xpath=following::button[normalize-space()='Comentar'][1]").click();
      await t.until(async () => (await comments(run, s.id)).length === 1, "o comentário do elemento não chegou ao servidor");
      await t.shot(page, "comentário preso a um elemento");
      await purge(run, s.id);
      run.deleted(s.entry);
    },
  },
};
