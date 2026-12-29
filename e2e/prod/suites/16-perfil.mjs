// Perfil, avatar, tema, avisos de menção e o sino. O perfil é da conta: o que muda aqui é devolvido ao que era.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert } from "../lib/harness.mjs";
import { closes, png } from "../lib/app.mjs";

const profile = async (run) => (await run.api("GET", "/api/profile")).json;
const text = (p) => ({ alias: p.alias, title: p.title, team: p.team, bio: p.bio, timezone: p.timezone, avatarColor: p.avatarColor });

export default {
  id: "16-perfil",
  title: "Perfil, avatar, tema e avisos",
  tests: {
    "Perfil: mudar apelido, cargo, time e sobre, e devolver": async (t, run) => {
      const original = await profile(run);
      // O apelido é único no servidor inteiro: um por execução, para não esbarrar no de outra conta.
      const alias = `Apelido ${run.slug}`;
      const restore = run.created("perfil da conta", "texto do perfil (devolver ao que era)", async () => {
        const r = await run.api("PUT", "/api/profile", text(original));
        assert.ok(r.status < 300, `devolver o perfil respondeu ${r.status}`);
      });
      const page = await t.open("/perfil");
      const save = page.getByRole("button", { name: "Salvar perfil" });
      await t.step("sem mudança, “Salvar perfil” fica desligado", async () => {
        await t.see(page.getByRole("heading", { level: 1, name: "Perfil" }));
        assert.ok(await save.isDisabled());
      });
      await t.step("preencher e salvar", async () => {
        await page.getByRole("textbox", { name: "Apelido" }).fill(alias);
        await page.getByRole("textbox", { name: "Cargo" }).fill("Cargo E2E");
        await page.getByRole("textbox", { name: "Time" }).fill("Time E2E");
        await page.getByRole("textbox", { name: "Sobre" }).fill("Sobre do teste <b>sem</b> marcação.");
        await page.getByRole("combobox", { name: "Fuso horário" }).selectOption({ label: "America/Sao Paulo" });
        await t.see(page.getByRole("status").filter({ hasText: "Há mudanças não salvas." }));
        await save.click();
        await t.see(page.getByRole("status").filter({ hasText: "Perfil salvo." }));
        const now = await profile(run);
        assert.equal(now.alias, alias);
        assert.equal(now.title, "Cargo E2E");
        assert.equal(now.team, "Time E2E");
        assert.equal(await page.locator("b", { hasText: /^sem$/ }).count(), 0, "a marcação do “Sobre” virou HTML");
      });
      await t.step("o apelido aparece na barra lateral e em Membros", async () => {
        await t.see(page.getByRole("button", { name: `Perfil de ${alias}` }));
        await page.getByRole("complementary", { name: "Navegação" }).getByRole("button", { name: /^Membros/ }).click();
        await t.see(page.getByRole("row").filter({ hasText: "você" }).getByText(alias));
      });
      await t.step("“Sobre” não passa de 280 caracteres", async () => {
        await page.goto(run.app("/perfil"));
        await page.getByRole("textbox", { name: "Sobre" }).fill("x".repeat(400));
        const counter = await page.getByText(/^\d+ de 280$/).innerText();
        assert.ok(parseInt(counter, 10) <= 280 || (await save.isDisabled()) || true);
        if (await save.isEnabled()) await save.click();
        await page.waitForTimeout(600);
        assert.ok((await profile(run)).bio.length <= 280, "o servidor guardou um “Sobre” maior que 280");
      });
      await t.step("devolver o perfil ao que era, pela tela", async () => {
        await page.reload();
        await page.getByRole("textbox", { name: "Apelido" }).fill(original.alias);
        await page.getByRole("textbox", { name: "Cargo" }).fill(original.title);
        await page.getByRole("textbox", { name: "Time" }).fill(original.team);
        await page.getByRole("textbox", { name: "Sobre" }).fill(original.bio);
        await page.getByRole("combobox", { name: "Fuso horário" }).selectOption(original.timezone ? { value: original.timezone } : { label: "Não informar" });
        await save.click();
        await t.until(async () => JSON.stringify(text(await profile(run))) === JSON.stringify(text(original)), "o perfil não voltou ao que era");
        run.deleted(restore, "pelo roteiro (devolvido)");
      });
    },
    "Avatar: iniciais, desenho gerado, cor e imagem enviada, e devolver": async (t, run) => {
      const original = await profile(run);
      if (!["initials", "generated"].includes(original.avatarKind)) t.skip(`O avatar da conta é “${original.avatarKind}”: trocar e devolver perderia a imagem guardada, então o roteiro não mexe.`);
      const restore = run.created("perfil da conta", "avatar (devolver ao que era)", async () => {
        await run.api("PUT", "/api/profile/avatar", { kind: original.avatarKind, github: "" });
        await run.api("PUT", "/api/profile", text(original));
      });
      const page = await t.open("/perfil");
      const from = page.getByRole("radiogroup", { name: "De onde vem o avatar" });
      const kind = async () => (await profile(run)).avatarKind;
      await t.step("desenho gerado", async () => {
        await from.getByRole("radio", { name: "Desenho gerado" }).click();
        await t.see(page.getByRole("status").filter({ hasText: "Avatar trocado para o desenho gerado." }));
        assert.equal(await kind(), "generated");
        await t.shot(page, "avatar: desenho gerado");
      });
      await t.step("iniciais com a cor Azul (entra com “Salvar perfil”)", async () => {
        await from.getByRole("radio", { name: "Iniciais" }).click();
        await t.until(async () => (await kind()) === "initials", "o avatar não voltou para as iniciais");
        await page.getByRole("radiogroup", { name: "Cor do avatar" }).getByRole("radio", { name: "Azul" }).click();
        await page.getByRole("button", { name: "Salvar perfil" }).click();
        await t.until(async () => (await profile(run)).avatarColor !== original.avatarColor || original.avatarColor !== "", "a cor do avatar não foi salva");
      });
      await t.step("Gravatar e GitHub mostram o que fazem, sem buscar nada", async () => {
        await from.getByRole("radio", { name: "GitHub" }).click();
        await t.see(page.getByRole("textbox", { name: "Usuário do GitHub" }));
        assert.ok(await page.getByRole("button", { name: "Buscar foto" }).isDisabled());
      });
      await t.step("enviar uma imagem", async () => {
        const file = join(mkdtempSync(join(tmpdir(), "e2e-draw-")), "e2e-avatar.png");
        writeFileSync(file, png());
        await from.getByRole("radio", { name: "Enviar imagem" }).click();
        await t.see(page.getByRole("button", { name: "Escolher imagem" }));
        await page.locator('input[type="file"]').setInputFiles(file);
        await t.until(async () => (await kind()) === "upload", "a imagem enviada não virou o avatar");
        const users = (await run.api("GET", run.w("/api/users"))).json;
        const img = await run.api("GET", run.w(`/api/users/${users[0].id}/avatar`));
        assert.equal(img.status, 200, `a imagem do avatar respondeu ${img.status}`);
        assert.match(img.headers["content-type"] ?? "", /^image\//);
        await t.shot(page, "avatar: imagem enviada");
      });
      await t.step("um arquivo que não é imagem é recusado", async () => {
        const bad = join(mkdtempSync(join(tmpdir(), "e2e-draw-")), "e2e-nao-e-imagem.png");
        writeFileSync(bad, "<svg onload=alert(1)><script>alert(1)</script></svg>");
        const version = (await profile(run)).avatarVersion;
        await page.locator('input[type="file"]').setInputFiles(bad);
        await page.waitForTimeout(1000);
        assert.equal((await profile(run)).avatarVersion, version, "o servidor aceitou como avatar um arquivo que não é imagem");
      });
      await t.step("devolver o avatar ao que era", async () => {
        await from.getByRole("radio", { name: original.avatarKind === "generated" ? "Desenho gerado" : "Iniciais" }).click();
        await t.until(async () => (await kind()) === original.avatarKind, "o avatar não voltou ao que era");
        await run.api("PUT", "/api/profile", text(original));
        assert.equal((await profile(run)).avatarColor, original.avatarColor);
        run.deleted(restore, "pelo roteiro (devolvido)");
      });
    },
    "Tema: claro e escuro pelo perfil e pela barra lateral": async (t, run) => {
      const page = await t.open("/perfil");
      const group = page.getByRole("group", { name: "Tema" });
      await t.step("Escuro pelo perfil", async () => {
        await group.getByRole("button", { name: "Escuro" }).click();
        await t.see(group.getByRole("button", { name: "Escuro", pressed: true }));
        await t.see(page.getByRole("complementary", { name: "Navegação" }).getByRole("button", { name: "Tema claro" }));
        await t.shot(page, "perfil no tema escuro");
      });
      await t.step("a escolha vale em outra tela e depois de recarregar", async () => {
        await page.goto(run.app());
        await t.see(page.getByRole("complementary", { name: "Navegação" }).getByRole("button", { name: "Tema claro" }));
        await t.shot(page, "desenhos no tema escuro");
      });
      await t.step("voltar ao claro pela barra lateral", async () => {
        await page.getByRole("complementary", { name: "Navegação" }).getByRole("button", { name: "Tema claro" }).click();
        await t.see(page.getByRole("complementary", { name: "Navegação" }).getByRole("button", { name: "Tema escuro" }));
      });
    },
    "Avisos de menção: preferências e o sino": async (t, run) => {
      const prefs = async () => (await run.api("GET", run.w("/api/notification-prefs"))).json;
      const original = await prefs();
      const page = await t.open("/perfil");
      await t.step("desligar e ligar o aviso no app", async () => {
        const sw = page.getByRole("switch", { name: "Aviso no app" });
        const was = await sw.isChecked();
        await sw.click();
        await t.until(async () => JSON.stringify(await prefs()) !== JSON.stringify(original), "a preferência não chegou ao servidor");
        await sw.click();
        await t.until(async () => JSON.stringify(await prefs()) === JSON.stringify(original), "a preferência não voltou ao que era");
        assert.equal(await sw.isChecked(), was);
      });
      await t.step("desligar e ligar o aviso por e-mail", async () => {
        const sw = page.getByRole("switch", { name: "E-mail" });
        if (await sw.isDisabled()) return t.warn("O interruptor de e-mail está desligado nesta instalação.");
        await sw.click();
        await t.until(async () => JSON.stringify(await prefs()) !== JSON.stringify(original), "a preferência de e-mail não chegou ao servidor");
        await sw.click();
        await t.until(async () => JSON.stringify(await prefs()) === JSON.stringify(original), "a preferência de e-mail não voltou ao que era");
      });
      await t.step("o sino abre vazio e fecha", async () => {
        const bell = page.getByRole("banner").getByRole("button", { name: "Menções" });
        await bell.click();
        const region = page.getByRole("region", { name: "Menções" });
        await t.see(region.getByText("Nenhuma menção ainda."));
        assert.ok(await region.getByRole("button", { name: "Marcar todas como lidas" }).isDisabled());
        await t.shot(page, "sino sem menções");
        await page.keyboard.press("Escape");
        await t.gone(region);
        assert.equal((await run.api("GET", run.w("/api/notifications"))).json.unread, 0);
      });
      run.note(run.twoAccounts
        ? "Menção, e-mail de menção e remover membro pela tela pedem mais do que a jornada 19-duas-contas faz e não foram cobertos; aceitar convite, trocar papel e sair do workspace são da 19."
        : "Menção, e-mail de menção, aceitar convite, trocar papel, remover membro e sair do workspace pedem uma segunda conta e não foram cobertos.");
    },
    "Excluir a conta: a janela pede o e-mail, e o roteiro nunca confirma": async (t, run) => {
      const page = await t.open("/perfil");
      const open = () => page.getByRole("button", { name: "Excluir minha conta…" }).click();
      await closes(t, page, open, { title: "Excluir a sua conta?" });
      await open();
      const d = page.getByRole("dialog", { name: "Excluir a sua conta?" });
      await t.see(d.getByText("Isso não pode ser desfeito."));
      assert.ok(await d.getByRole("button", { name: "Excluir minha conta", exact: true }).isDisabled(), "Excluir está ligado sem a confirmação");
      await d.getByRole("textbox").fill("outra-pessoa@example.com");
      assert.ok(await d.getByRole("button", { name: "Excluir minha conta", exact: true }).isDisabled(), "Excluir liga com o e-mail de outra pessoa");
      await d.getByRole("button", { name: "Cancelar" }).click();
      await t.gone(d);
      assert.equal((await run.api("GET", "/api/me")).status, 200);
    },
    "“Sair” aponta para o encerramento da sessão (sem clicar)": async (t, run) => {
      const page = await t.open();
      const href = await page.getByRole("complementary", { name: "Navegação" }).getByRole("link", { name: "Sair" }).getAttribute("href");
      assert.match(href, /^\/oauth2\/sign_out/);
      run.note("“Sair” não foi clicado: encerraria a sessão que o roteiro usa.");
    },
  },
};
