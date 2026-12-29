// Duas contas: convidar, aceitar o convite e trocar o papel. Só roda onde o roteiro decide quem é cada conta (o CI, atrás
// do proxy de lib/proxy.mjs); contra a produção a segunda conta não existe e a jornada é pulada (docs/teste-e2e-producao.md).
import { readFileSync } from "node:fs";
import { assert } from "../lib/harness.mjs";
import { scene } from "../lib/app.mjs";

const GUEST = "bruno-e2e@exemplo.test";

const mails = () => {
  try {
    return readFileSync(process.env.E2E_EMAIL_FILE, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
};

export default {
  id: "19-duas-contas",
  title: "Duas contas: convidar, aceitar e trocar o papel",
  tests: {
    "Convidar, aceitar e trocar o papel de quem entrou": async (t, run) => {
      if (!run.twoAccounts) t.skip("A segunda conta só existe no CI, atrás do proxy do roteiro; contra a produção o aceite é barrado pela guarda.");
      const page = await t.open("/membros");
      const bruno = await t.guest({ as: GUEST });
      let url;
      await t.step("a dona convida a segunda conta como Leitor", async () => {
        await page.getByRole("textbox", { name: "E-mail" }).fill(GUEST);
        await page.getByRole("combobox", { name: "Papel" }).selectOption({ label: "Leitor" });
        await page.getByRole("button", { name: "Convidar", exact: true }).click();
        await t.see(page.getByRole("status").filter({ hasText: "Convite criado para" }));
        url = await page.getByRole("textbox", { name: "Link do convite" }).inputValue();
        run.secret(url.split("#")[1]);
        assert.match(url, /\/convite#[\w-]{20,}$/);
        const invite = (await run.api("GET", run.w("/api/invites"))).json.find((i) => i.email === GUEST);
        assert.ok(invite, "o servidor não guardou o convite");
        run.created("convite", "convite da segunda conta", () => run.api("DELETE", run.w(`/api/invites/${invite.id}`)));
      });
      if (process.env.E2E_EMAIL_FILE)
        await t.step("o e-mail do convite saiu para o servidor de e-mail do teste, e para mais ninguém", async () => {
          const sent = await t.until(async () => mails().filter((m) => m.to.includes(GUEST)), "o e-mail do convite não chegou ao servidor de e-mail do teste");
          assert.ok(sent.every((m) => m.to.length === 1), "o e-mail foi para mais de um endereço");
        });
      const guestPage = await t.open(null, { ctx: bruno });
      await t.step("a segunda conta abre o convite e vê o workspace e o papel", async () => {
        await guestPage.goto(url);
        await t.see(guestPage.getByRole("heading", { level: 1, name: "Convite para um workspace" }));
        await t.see(guestPage.getByText("Leitor", { exact: true }));
        await t.shot(guestPage, "convite aberto pela segunda conta");
      });
      await t.step("aceitar leva ao workspace, e a dona vê a segunda conta na lista", async () => {
        await guestPage.getByRole("button", { name: "Aceitar convite" }).click();
        await guestPage.waitForURL(new RegExp(`/w/${run.slug}`));
        const users = (await run.api("GET", run.w("/api/users"))).json;
        const joined = users.find((u) => u.email === GUEST);
        assert.ok(joined, "a segunda conta não entrou no workspace");
        assert.equal(joined.role, "viewer");
        run.created("membro", "segunda conta", () => run.api("DELETE", run.w(`/api/users/${joined.id}`)));
        await page.reload();
        await t.see(page.getByRole("row").filter({ hasText: GUEST }).getByRole("combobox"));
      });
      await t.step("como Leitor, ela lê o que a dona criou e não escreve", async () => {
        const s = await scene(run, "E2E das duas contas");
        const read = await run.api("GET", run.w("/api/scenes"), undefined, { ctx: bruno });
        assert.equal(read.status, 200);
        assert.ok(read.json.some((x) => x.id === s.id), "a segunda conta não vê o desenho da dona");
        const write = await run.api("POST", run.w("/api/scenes"), { title: "E2E do leitor", elements: [], appState: {} }, { ctx: bruno });
        assert.equal(write.status, 403, `o Leitor criou um desenho (status ${write.status})`);
      });
      await t.step("a dona troca o papel para Editor, e a segunda conta passa a escrever", async () => {
        await page.getByRole("combobox", { name: `Papel de ${GUEST}` }).selectOption({ label: "Editor" });
        await t.until(async () => (await run.api("GET", run.w("/api/users"))).json.find((u) => u.email === GUEST)?.role === "editor", "o papel não mudou no servidor");
        const write = await run.api("POST", run.w("/api/scenes"), { title: "E2E do editor", elements: [], appState: {} }, { ctx: bruno });
        assert.equal(write.status, 201, `o Editor não criou o desenho (status ${write.status})`);
        run.created("desenho", "E2E do editor", async () => {
          const r = await run.api("DELETE", run.w(`/api/scenes/${write.json.id}`));
          await run.api("DELETE", run.w(`/api/scenes/${write.json.id}?permanent=1`));
          return r;
        });
        await t.shot(page, "papel trocado para Editor");
      });
      await t.step("a segunda conta sai do workspace pela tela", async () => {
        await guestPage.goto(run.app("/membros"));
        await guestPage.getByRole("row").filter({ hasText: "você" }).getByRole("button", { name: "Sair do workspace" }).click();
        await guestPage.getByRole("dialog", { name: /^Sair do workspace/ }).getByRole("button", { name: "Sair do workspace" }).click();
        await t.until(async () => !(await run.api("GET", run.w("/api/users"))).json.some((u) => u.email === GUEST), "a segunda conta continua no workspace");
      });
    },
  },
};
