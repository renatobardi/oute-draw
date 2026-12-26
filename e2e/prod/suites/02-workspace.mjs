// A sessão e o workspace descartável em que o resto do roteiro escreve.
import { SLUG_RE, assert } from "../lib/harness.mjs";
import { stamp } from "../lib/report.mjs";

export default {
  id: "02-workspace",
  title: "Sessão e workspace descartável",
  needsWorkspace: false,
  always: true,
  tests: {
    "A sessão abre o app": async (t, run) => {
      t.noShots();
      const page = await t.open("/", { absolute: true });
      await t.step("o início leva a um workspace, ou à criação do primeiro", async () => {
        await page.waitForURL(/\/w\/[^/]+/);
        await t.gone(page.getByRole("button", { name: "Entrar com Google" }));
      });
      await t.step("os termos já estão aceitos", async () => {
        const gate = page.getByRole("button", { name: /Aceit/ });
        assert.equal(await gate.count(), 0, "a tela de aceite dos termos apareceu: aceite no navegador e rode de novo");
      });
    },
    "Criar o workspace do teste": async (t, run) => {
      const s = stamp(run.startedAt);
      const slug = `e2e-${s.slice(0, 8)}-${s.slice(9, 15)}`;
      assert.match(slug, SLUG_RE);
      const name = `E2E ${s}`;
      const page = await t.open("/w/new", { absolute: true });
      await t.step("preencher nome e endereço", async () => {
        await page.getByRole("textbox", { name: "Nome" }).fill(name);
        const address = page.getByRole("textbox", { name: /^Endereço/ });
        await t.until(async () => (await address.inputValue()).length > 0, "o endereço não foi sugerido a partir do nome");
        await address.fill(slug);
        await t.shot(page, "criar workspace");
      });
      await t.step("criar", async () => {
        const [res] = await Promise.all([
          page.waitForResponse((r) => r.url().endsWith("/api/workspaces") && r.request().method() === "POST"),
          page.getByRole("button", { name: "Criar workspace" }).click(),
        ]);
        if (res.status() === 403) throw new Error(`O servidor recusou criar o workspace (403): ${(await res.text()).slice(0, 200)}. Sem workspace descartável o roteiro não escreve nada.`);
        assert.equal(res.status(), 201, `criar workspace respondeu ${res.status()}`);
        run.slug = slug;
        run.workspaceName = name;
        run.workspace = run.created("workspace", slug, async () => {
          const r = await run.api("DELETE", run.w("/api/workspace"), { confirm: slug });
          assert.ok([202, 404].includes(r.status), `excluir o workspace respondeu ${r.status}`);
        });
      });
      await t.step("o workspace abre vazio", async () => {
        await page.waitForURL(new RegExp(`/w/${slug}$`));
        await t.see(page.getByRole("heading", { level: 1, name: "Todos os desenhos" }));
        await t.see(page.getByText("Nenhum desenho aqui ainda"));
        await t.shot(page, "workspace vazio");
      });
    },
    "Trocar de workspace pelo menu": async (t, run) => {
      t.noShots();
      const page = await t.open();
      const trigger = page.getByRole("button", { name: /Trocar de workspace/ });
      await t.step("abrir o menu e ver o workspace do teste", async () => {
        await trigger.click();
        await t.see(page.getByRole("menuitem", { name: run.workspaceName }));
        await t.see(page.getByRole("menuitem", { name: "Criar workspace" }));
      });
      await t.step("Esc fecha o menu", async () => {
        await page.keyboard.press("Escape");
        await t.gone(page.getByRole("menuitem", { name: "Criar workspace" }));
      });
      await t.step("“Criar workspace” abre a tela de criação", async () => {
        await trigger.click();
        await page.getByRole("menuitem", { name: "Criar workspace" }).click();
        await page.waitForURL(/\/w\/new$/);
        await t.see(page.getByRole("heading", { level: 1, name: "Criar workspace" }));
      });
    },
    "Endereço que não existe não abre nada": async (t, run) => {
      const page = await t.open("/w/e2e-nao-existe-aqui/", { absolute: true });
      await t.step("workspace de outro nome", async () => {
        await t.see(page.getByRole("heading", { level: 1, name: "Workspace não encontrado" }));
        await t.shot(page, "workspace inexistente");
      });
      await t.step("página que não existe dentro do workspace", async () => {
        await page.goto(run.app("/pagina-que-nao-existe"));
        await t.see(page.getByRole("heading", { level: 1, name: "Endereço não encontrado" }));
      });
      await t.step("“Ir para os meus desenhos” volta a um workspace", async () => {
        t.noShots();
        await page.getByRole("button", { name: "Ir para os meus desenhos" }).click();
        await t.see(page.getByRole("heading", { level: 1, name: "Todos os desenhos" }));
      });
    },
  },
};
