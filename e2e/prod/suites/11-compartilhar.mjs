// Compartilhar: links de leitura e de edição, senha, validade, revogação e incorporação como imagem.
import { assert } from "../lib/harness.mjs";
import { blank, closes, drawPair, header, purge, saved } from "../lib/app.mjs";

const shares = async (run, id) => (await run.api("GET", run.w(`/api/scenes/${id}/shares`))).json ?? [];
const embeds = async (run, id) => (await run.api("GET", run.w(`/api/scenes/${id}/embeds`))).json ?? [];

export default {
  id: "11-compartilhar",
  title: "Compartilhar: links, senha, validade, revogação e incorporação",
  tests: {
    "Links: criar, listar, copiar e revogar": async (t, run) => {
      const s = await blank(t, "E2E compartilhar");
      const { page } = s;
      await drawPair(page);
      await saved(t, page, s.id);
      const d = page.getByRole("dialog", { name: /^Compartilhar/ });
      await closes(t, page, () => header(page, "Compartilhar").click(), { title: /^Compartilhar/, outside: true });
      await header(page, "Compartilhar").click();
      await t.step("a janela abre sem links", async () => {
        await t.see(d.getByText("Nenhum link criado."));
        await t.shot(page, "compartilhar, sem links");
      });
      await t.step("link “Pode ver”, sem validade", async () => {
        await d.getByRole("button", { name: "Criar link" }).click();
        const region = d.getByRole("region", { name: "Links criados" });
        await t.until(async () => /Pode ver\s*sem validade/.test(await region.innerText()), "o link de leitura não apareceu na lista");
        const list = await shares(run, s.id);
        assert.equal(list.length, 1);
        assert.equal(list[0].mode, "view");
        run.secret(list[0].token);
      });
      await t.step("senha curta é recusada", async () => {
        await d.getByRole("combobox", { name: "Permissão" }).selectOption({ label: "Pode editar e comentar" });
        await d.getByRole("textbox", { name: /^Senha/ }).fill("123");
        await d.getByRole("button", { name: "Criar link" }).click();
        await t.see(d.getByRole("alert").filter({ hasText: "ao menos 8 caracteres" }));
        assert.equal((await shares(run, s.id)).length, 1);
      });
      await t.step("link “Pode editar”, com senha e validade de 7 dias", async () => {
        await d.getByRole("textbox", { name: /^Senha/ }).fill("senha-do-e2e-1");
        await d.getByRole("combobox", { name: "Validade" }).selectOption({ label: "Expira em 7 dias" });
        await d.getByRole("button", { name: "Criar link" }).click();
        await t.until(async () => (await shares(run, s.id)).length === 2, "o segundo link não foi criado");
        const edit = (await shares(run, s.id)).find((x) => x.mode === "edit");
        run.secret(edit.token);
        assert.equal(edit.hasPassword, true);
        const days = (new Date(edit.expiresAt) - Date.now()) / 86400000;
        assert.ok(days > 6.9 && days < 7.1, `a validade ficou em ${days.toFixed(2)} dias`);
        await t.until(async () => /Pode editar\s*senha/.test(await d.getByRole("region", { name: "Links criados" }).innerText()), "o link de edição não apareceu na lista");
      });
      await t.step("copiar link, link de apresentação e código de incorporação", async () => {
        await page.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
        const region = d.getByRole("region", { name: "Links criados" });
        const clip = () => page.evaluate(() => navigator.clipboard.readText()).catch(() => null);
        for (const [name, pattern] of [["Copiar link", /\/s\/[\w-]{20,}$/], ["Link de apresentação", /\/s\/[\w-]{20,}.*(present|apresent)/i], ["Código de incorporação", /<iframe[^>]+\/s\//]]) {
          await region.getByRole("button", { name, exact: true }).first().click();
          const text = await clip();
          if (text === null) t.warn(`“${name}” foi clicado, mas este navegador não deixa ler a área de transferência.`);
          else assert.match(text, pattern, `“${name}” copiou outra coisa`);
        }
        await t.shot(page, "compartilhar, com dois links");
      });
      await t.step("revogar: “Cancelar” mantém, “Revogar” tira o link", async () => {
        const region = d.getByRole("region", { name: "Links criados" });
        const ask = page.getByRole("dialog", { name: "Revogar este link?" });
        await region.getByRole("button", { name: "Revogar", exact: true }).first().click();
        await t.see(ask.getByText("Quem o tiver perde o acesso na hora."));
        await ask.getByRole("button", { name: "Cancelar" }).click();
        assert.equal((await shares(run, s.id)).length, 2);
        for (let left = 1; left >= 0; left--) {
          await region.getByRole("button", { name: "Revogar", exact: true }).first().click();
          await ask.getByRole("button", { name: "Revogar", exact: true }).click();
          await t.until(async () => (await shares(run, s.id)).length === left, "o link continua no servidor");
        }
        await t.see(d.getByText("Nenhum link criado."));
      });
      await purge(run, s.id);
      run.deleted(s.entry);
    },
    "Incorporar como imagem: criar o token, abrir sem login e revogar": async (t, run) => {
      const s = await blank(t, "E2E incorporar");
      const { page } = s;
      await drawPair(page);
      await saved(t, page, s.id);
      await header(page, "Compartilhar").click();
      const d = page.getByRole("dialog", { name: /^Compartilhar/ });
      const anon = await t.guest();
      let token;
      await t.step("criar o token de incorporação", async () => {
        await d.getByRole("button", { name: "Criar token de incorporação" }).click();
        await t.until(async () => (await embeds(run, s.id)).length === 1, "o token não foi criado");
        token = run.secret((await embeds(run, s.id))[0].token);
        await t.see(d.getByRole("button", { name: "Copiar Markdown" }));
        await t.see(d.getByRole("button", { name: "Copiar HTML" }));
        await t.shot(page, "incorporar como imagem");
      });
      await t.step("a imagem abre sem login, é um SVG e não leva script", async () => {
        const r = await run.api("GET", `/api/public/s/${token}/embed.svg`, undefined, { ctx: anon, headers: { Accept: "image/svg+xml" } });
        assert.equal(r.status, 200);
        assert.match(r.headers["content-type"] ?? "", /image\/svg\+xml/);
        assert.match(r.text, /<svg[\s>]/);
        assert.ok(!/<script|javascript:|\son\w+=/i.test(r.text), "a imagem de incorporação leva script");
      });
      await t.step("o token de imagem não abre o editor nem os dados do desenho", async () => {
        for (const path of [`/api/public/s/${token}/info`, `/api/public/s/${token}`, `/api/public/s/${token}/comments`]) {
          const r = await run.api("GET", path, undefined, { ctx: anon });
          assert.ok(r.status >= 400, `${path.replace(token, "<token>")} respondeu ${r.status} para um token de imagem`);
        }
      });
      await t.step("revogar o token: a imagem para de abrir", async () => {
        await d.getByRole("region", { name: "Incorporar como imagem" }).getByRole("button", { name: "Revogar", exact: true }).click();
        await page.getByRole("dialog", { name: "Revogar este token?" }).getByRole("button", { name: "Revogar", exact: true }).click();
        await t.until(async () => (await embeds(run, s.id)).length === 0, "o token continua no servidor");
        const r = await run.api("GET", `/api/public/s/${token}/embed.svg`, undefined, { ctx: anon });
        assert.ok(r.status >= 400, `a imagem ainda abre depois de revogar (status ${r.status})`);
      });
      await purge(run, s.id);
      run.deleted(s.entry);
    },
  },
};
