// Configurações do workspace: nome, uso, estilo do time, presets de IA e a trilha de auditoria.
import { assert } from "../lib/harness.mjs";
import { content, createFromModel, purge, scene } from "../lib/app.mjs";

export default {
  id: "15-configuracoes",
  title: "Configurações, uso e auditoria do workspace",
  tests: {
    "Mudar o nome do workspace e voltar": async (t, run) => {
      const page = await t.open("/configuracoes");
      const box = page.getByRole("main").getByRole("textbox", { name: "Nome", exact: true });
      const save = page.getByRole("button", { name: "Salvar nome" });
      const name = async () => (await run.api("GET", "/api/me")).json.workspaces.find((w) => w.slug === run.slug)?.name;
      await t.step("sem mudança, “Salvar nome” fica desligado", async () => {
        await t.see(box);
        assert.equal(await box.inputValue(), run.workspaceName);
        assert.ok(await save.isDisabled());
      });
      await t.step("trocar o nome muda o menu, a trilha e o servidor; o endereço fica", async () => {
        await box.fill(`${run.workspaceName} (renomeado)`);
        await save.click();
        await t.see(page.getByRole("status").filter({ hasText: "Nome salvo." }));
        await t.see(page.getByRole("button", { name: new RegExp(`renomeado.*Trocar de workspace`) }));
        assert.equal(await name(), `${run.workspaceName} (renomeado)`);
        assert.ok(page.url().includes(`/w/${run.slug}/`));
        await t.shot(page, "nome do workspace trocado");
      });
      await t.step("nome vazio não é aceito", async () => {
        await box.fill("   ");
        if (await save.isEnabled()) await save.click();
        await page.waitForTimeout(500);
        assert.equal(await name(), `${run.workspaceName} (renomeado)`);
      });
      await t.step("voltar ao nome de antes", async () => {
        await box.fill(run.workspaceName);
        await save.click();
        await t.until(async () => (await name()) === run.workspaceName, "o nome não voltou");
      });
    },
    "Uso e limites acompanham o que existe": async (t, run) => {
      const usage = async () => (await run.api("GET", run.w("/api/usage"))).json;
      const before = await usage();
      const s = await scene(run, "E2E conta no uso");
      const page = await t.open("/configuracoes");
      await t.step("criar um desenho soma um em “Desenhos”", async () => {
        const after = await usage();
        assert.equal(after.scenes, before.scenes + 1);
        await t.see(page.getByText(new RegExp(`Desenhos\\s*${after.scenes} de ${after.maxScenes}`)));
        await t.see(page.getByText(new RegExp(`Pessoas\\s*${after.members + after.invites} de ${after.maxMembers}`)));
        for (const bar of ["Pessoas", "Desenhos", "Coleções", "Imagens nos desenhos"]) await t.see(page.getByRole("progressbar", { name: bar }));
        await t.shot(page, "uso e limites");
      });
      await t.step("o desenho na lixeira ainda conta; excluído de vez, não", async () => {
        await run.api("DELETE", run.w(`/api/scenes/${s.id}`));
        assert.equal((await usage()).scenes, before.scenes + 1);
        await purge(run, s.id);
        run.deleted(s.entry);
        assert.equal((await usage()).scenes, before.scenes);
      });
    },
    "Estilo do time: salvar, valer no desenho novo e voltar ao padrão": async (t, run) => {
      const style = async () => (await run.api("GET", run.w("/api/team-style"))).json;
      const original = await style();
      const restore = run.created("estilo do time", "estilo do teste (voltar ao padrão)", async () => {
        const r = await run.api("PUT", run.w("/api/team-style"), original.default);
        assert.ok(r.status < 300, `voltar ao estilo padrão respondeu ${r.status}`);
      });
      const page = await t.open("/configuracoes");
      await t.step("salvar um estilo com outro nome, cor forte e conector reto", async () => {
        await page.getByRole("textbox", { name: "Nome do estilo" }).fill("Estilo E2E");
        await page.getByRole("textbox", { name: "Traço de Serviço" }).fill("#123456");
        await page.getByRole("main").getByRole("combobox", { name: "Cor", exact: true }).selectOption({ label: "Forte" });
        await page.getByRole("combobox", { name: "Conector" }).selectOption({ label: "Reto" });
        await page.getByRole("button", { name: "Salvar estilo" }).click();
        await t.see(page.getByRole("status").filter({ hasText: /^Estilo salvo/ }));
        assert.match(JSON.stringify(await style()), /Estilo E2E/);
        assert.match(JSON.stringify(await style()), /#123456/);
        await t.shot(page, "estilo do time salvo");
      });
      await t.step("uma cor que não é cor é recusada pelo servidor", async () => {
        const now = (await style()).style;
        const hostile = { ...now, palette: { ...now.palette, dados: { ...now.palette.dados, stroke: "javascript:alert(1)" } } };
        const r = await run.api("PUT", run.w("/api/team-style"), hostile);
        assert.ok(r.status >= 400, `o servidor aceitou uma cor inválida (status ${r.status})`);
        assert.ok(!JSON.stringify(await style()).includes("javascript:"), "o servidor guardou uma cor inválida");
      });
      await t.step("o desenho novo oferece o estilo do time", async () => {
        const editor = await t.open();
        await editor.getByRole("main").getByRole("button", { name: "Novo desenho" }).first().click();
        await createFromModel(editor, "Arquitetura");
        await editor.waitForURL(/\/scene\/[0-9a-f-]{36}$/);
        const id = editor.url().split("/").pop();
        const entry = run.created("desenho", "modelo com o estilo do time", () => purge(run, id));
        await t.until(async () => (await content(run, id)).elements.length > 0, "o modelo não desenhou");
        // O modelo novo já abre o painel de código; se não abrir, o roteiro o abre antes de fechá-lo.
        const code = editor.getByRole("banner").getByRole("button", { name: "Código do diagrama", exact: true });
        if ((await code.getAttribute("aria-pressed")) !== "true") await code.click();
        await editor.getByRole("button", { name: "Fechar painel" }).click();
        await editor.mouse.click(1200, 700);
        const panel = editor.getByRole("complementary", { name: "Estilo do diagrama" });
        if (await panel.isVisible().catch(() => false)) {
          await t.see(panel.getByRole("radiogroup", { name: "Estilo do time" }).getByRole("radio", { name: "Estilo E2E" }));
          await t.shot(editor, "estilo do time no desenho novo");
        } else t.warn("O painel Estilo do diagrama não abriu neste desenho; o estilo do time foi conferido só no servidor.");
        await purge(run, id);
        run.deleted(entry);
      });
      await t.step("“Voltar ao Padrão do Draw” devolve cores e padrões, e o nome fica; salvar com o nome de antes desfaz o estilo", async () => {
        const name = page.getByRole("textbox", { name: "Nome do estilo" });
        await page.getByRole("button", { name: "Voltar ao Padrão do Draw" }).click();
        assert.equal(await name.inputValue(), "Estilo E2E", "o botão trocou o nome do estilo (a tela promete só cores e padrões)");
        assert.notEqual(await page.getByRole("textbox", { name: "Traço de Serviço" }).inputValue(), "#123456", "a cor do teste continua no formulário");
        await name.fill(original.style.name);
        await page.getByRole("button", { name: "Salvar estilo" }).click();
        await t.see(page.getByRole("status").filter({ hasText: /^Estilo salvo/ }));
        await t.until(async () => !JSON.stringify(await style()).includes("Estilo E2E"), "o estilo do teste continua salvo");
        assert.deepEqual((await style()).style, original.style, "o estilo salvo não voltou ao de antes");
        run.deleted(restore, "pelo roteiro (voltou ao de antes)");
      });
    },
    "Presets de IA: salvar regras, modelo e referência, e limpar": async (t, run) => {
      const presets = async () => JSON.stringify((await run.api("GET", run.w("/api/team-style"))).json.presets);
      const page = await t.open("/configuracoes");
      await t.step("modelo sem título não é salvo, e a tela avisa", async () => {
        await page.getByRole("button", { name: "Adicionar modelo" }).click();
        await page.getByRole("button", { name: "Salvar presets" }).click();
        await t.see(page.getByRole("alert").filter({ hasText: "Não foi salvo" }));
      });
      await t.step("salvar regras, um modelo e uma referência", async () => {
        await page.getByRole("textbox", { name: "Regras do time" }).fill("Regra do E2E: nomes em português.");
        await page.getByRole("textbox", { name: "Título do modelo 1" }).fill("Modelo E2E");
        await page.getByRole("textbox", { name: "Código do modelo 1" }).fill('a "Alfa"\nb "Beta"\na > b');
        await page.getByRole("button", { name: "Adicionar referência" }).click();
        await page.getByRole("textbox", { name: "Título da referência 1" }).fill("Referência E2E");
        await page.getByRole("textbox", { name: "Texto da referência 1" }).fill("Texto de apoio do teste.");
        await page.getByRole("button", { name: "Salvar presets" }).click();
        await t.until(async () => /Regra do E2E/.test(await presets()) && /Modelo E2E/.test(await presets()) && /Referência E2E/.test(await presets()), "os presets não chegaram ao servidor");
        await t.shot(page, "presets de IA salvos");
      });
      await t.step("recarregar mostra o que foi salvo", async () => {
        await page.reload();
        assert.equal(await page.getByRole("textbox", { name: "Título do modelo 1" }).inputValue(), "Modelo E2E");
      });
      await t.step("remover o modelo e a referência, limpar as regras e salvar", async () => {
        await page.getByRole("button", { name: "Remover o modelo 1" }).click();
        await page.getByRole("button", { name: "Remover a referência 1" }).click();
        await page.getByRole("textbox", { name: "Regras do time" }).fill("");
        await page.getByRole("button", { name: "Salvar presets" }).click();
        await t.until(async () => !/E2E/.test(await presets()), "os presets do teste continuam no servidor");
      });
    },
    "IA: o que a tela diz e, se houver, o interruptor do workspace": async (t, run) => {
      const page = await t.open("/configuracoes");
      await t.see(page.getByRole("heading", { level: 2, name: "IA" }));
      await t.see(page.getByText(/provedor de IA fora do Brasil/));
      const notConfigured = page.getByRole("status").filter({ hasText: "A IA não está configurada neste servidor." });
      if (await notConfigured.count()) {
        await t.shot(page, "IA não configurada");
        t.skip("A IA não está configurada neste servidor: não há interruptor para exercitar.");
      }
      const off = page.getByRole("button", { name: "Desligar a IA no workspace" });
      const on = page.getByRole("button", { name: "Ligar a IA no workspace" });
      if (!(await off.count()) && !(await on.count())) t.skip("A seção de IA não tem o botão de ligar e desligar nesta instalação.");
      const enabled = async () => (await run.api("GET", "/api/me")).json.workspaces.find((w) => w.slug === run.slug)?.aiEnabled;
      const confirm = async () => {
        const yes = page.getByRole("dialog").getByRole("button", { name: /^(Desligar|Ligar)/ });
        await page.waitForTimeout(400);
        if (await yes.count()) await yes.click();
      };
      await t.shot(page, "seção de IA do workspace");
      await t.step("desligar a IA do workspace descartável", async () => {
        if (!(await off.count())) return t.warn("A IA do workspace já estava desligada.");
        await off.click();
        await confirm();
        await t.see(on);
        await t.until(async () => (await enabled()) === false, "a IA do workspace continua ligada no servidor");
        await t.shot(page, "IA do workspace desligada");
      });
      await t.step("o desenho novo, com a IA do workspace desligada", async () => {
        const list = await t.open();
        await list.getByRole("main").getByRole("button", { name: "Novo desenho" }).first().click();
        const describe = list.getByRole("dialog", { name: "Novo desenho" }).getByRole("button", { name: /^Descrever para a IA/ });
        await t.see(describe);
        await list.waitForTimeout(1500);
        await t.shot(list, "novo desenho com a IA do workspace desligada");
        assert.ok(await describe.isDisabled(), "com a IA do workspace desligada, “Descrever para a IA” continua ligado em “Novo desenho”");
        assert.match(await describe.innerText(), /desligada neste workspace/);
      });
      await t.step("ligar de novo", async () => {
        await on.click();
        await confirm();
        await t.see(off);
        await t.until(async () => (await enabled()) === true, "a IA do workspace não voltou a ligar");
      });
      run.note("As chamadas pagas de IA (texto para diagrama, imagem, edição e revisão) não fazem parte do roteiro: gastam crédito real.");
    },
    "Auditoria registra o que o roteiro fez": async (t, run) => {
      const page = await t.open("/auditoria");
      await t.see(page.getByRole("heading", { level: 1, name: "Auditoria" }));
      // A trilha vem em páginas, da mais nova para a mais velha: o roteiro lê todas.
      const actions = new Set();
      let before = "";
      for (let pageNo = 0; pageNo < 40; pageNo++) {
        const audit = (await run.api("GET", run.w(`/api/audit${before ? `?before=${encodeURIComponent(before)}` : ""}`))).json;
        for (const e of audit.events) actions.add(e.action);
        before = audit.next ?? "";
        if (!before || !audit.events.length) break;
      }
      await t.step("a criação e a mudança de nome do workspace estão na trilha", async () => {
        assert.ok(actions.has("workspace.created"), "a trilha não tem a criação do workspace");
        assert.ok(actions.has("workspace.renamed"), "a trilha não tem a mudança de nome");
        await t.see(page.getByRole("cell", { name: "Mudou o nome do workspace" }).first());
      });
      const ran = (id) => run.results.some((r) => r.suite.startsWith(id) && r.status === "ok");
      const expected = [
        ["05", "scene.purged", "Excluiu o desenho de vez"],
        ["04", "collection.deleted", "Excluiu a coleção"],
        ["11", "link.created", "Criou um link"],
        ["11", "link.revoked", "Revogou um link"],
        ["11", "embed.revoked", "Revogou uma incorporação"],
        ["13", "invite.created", "Convidou uma pessoa"],
        ["13", "invite.cancelled", "Cancelou um convite"],
        ["14", "token.created", "Criou um token de API"],
        ["14", "token.revoked", "Revogou um token de API"],
      ];
      for (const [suite, action, label] of expected) {
        if (!ran(suite)) continue;
        await t.step(`“${label}”`, async () => {
          assert.ok(actions.has(action), `a trilha não tem ${action}`);
        });
      }
      await t.step("a trilha não mostra segredo: token, senha de link nem o link do convite", async () => {
        const text = await page.getByRole("main").innerText();
        assert.ok(!/draw_[\w-]{20,}/.test(text), "há um token de API na trilha");
        assert.ok(!/senha-do-e2e/.test(text), "há uma senha de link na trilha");
        assert.ok(!/convite#/.test(text), "há um link de convite na trilha");
      });
      await t.shot(page, "auditoria");
    },
  },
};
