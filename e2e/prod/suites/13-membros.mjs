// Membros e convites: listar, convidar, ver o convite, cancelar. Aceitar pede uma segunda conta e fica fora.
import { assert } from "../lib/harness.mjs";
import { closes, loadedCount } from "../lib/app.mjs";

const invites = async (run) => (await run.api("GET", run.w("/api/invites"))).json ?? [];
const dropInvite = async (run, id) => {
  const r = await run.api("DELETE", run.w(`/api/invites/${id}`));
  assert.ok([204, 200, 404].includes(r.status), `cancelar o convite respondeu ${r.status}`);
};

/** O endereço convidado: o da variável, ou o da própria conta com "+e2e". Nunca fica escrito no repositório. */
const inviteAddress = (run) => {
  if (run.cfg.inviteEmail) return run.cfg.inviteEmail;
  const [user, domain] = run.me.user.email.split("@");
  return run.cfg.local ? "convidado-e2e@example.com" : `${user.split("+")[0]}+e2e@${domain}`;
};

export default {
  id: "13-membros",
  title: "Membros e convites",
  tests: {
    "A lista de membros mostra quem criou o workspace como dono": async (t, run) => {
      const page = await t.open("/membros");
      await t.see(page.getByRole("heading", { level: 1, name: "Membros" }));
      const row = page.getByRole("row").filter({ hasText: "você" });
      await t.see(row.getByRole("cell", { name: "Dono", exact: true }));
      assert.equal(await page.getByRole("table").first().getByRole("row").count(), 2, "o workspace descartável tem mais de um membro");
      assert.equal(await loadedCount(t, page, "Membros"), 1);
      const users = (await run.api("GET", run.w("/api/users"))).json;
      assert.equal(users.length, 1);
      assert.equal(users[0].role, "owner");
      await t.shot(page, "membros");
    },
    "O último dono não sai do workspace": async (t, run) => {
      const page = await t.open("/membros");
      const d = page.getByRole("dialog", { name: /^Sair do workspace/ });
      await closes(t, page, () => page.getByRole("row").filter({ hasText: "você" }).getByRole("button", { name: "Sair do workspace" }).click(), { title: /^Sair do workspace/ });
      await t.step("confirmar a saída é recusado, e o workspace continua", async () => {
        await page.getByRole("row").filter({ hasText: "você" }).getByRole("button", { name: "Sair do workspace" }).click();
        const [res] = await Promise.all([page.waitForResponse((r) => r.url().endsWith("/leave")), d.getByRole("button", { name: "Sair do workspace" }).click()]);
        assert.ok(res.status() >= 400, `sair respondeu ${res.status()}: o último dono saiu`);
        await t.shot(page, "o último dono não sai");
        const me = (await run.api("GET", "/api/me")).json;
        assert.ok(me.workspaces.some((w) => w.slug === run.slug && w.role === "owner"), "o workspace do teste saiu da conta");
      });
    },
    "Convite: criar, ver o link, abrir a página do convite e cancelar": async (t, run) => {
      const email = inviteAddress(run);
      run.secret(email);
      const page = await t.open("/membros");
      const waiting = page.getByRole("region", { name: "Convites à espera" });
      let invite;
      let url;
      await t.step("e-mail inválido não convida", async () => {
        await page.getByRole("textbox", { name: "E-mail" }).fill("isto-nao-e-email");
        const btn = page.getByRole("button", { name: "Convidar", exact: true });
        if (await btn.isEnabled()) await btn.click();
        await page.waitForTimeout(500);
        assert.equal((await invites(run)).length, 0);
      });
      await t.step("convidar como Leitor", async () => {
        await page.getByRole("textbox", { name: "E-mail" }).fill(email);
        await page.getByRole("combobox", { name: "Papel" }).selectOption({ label: "Leitor" });
        await page.getByRole("button", { name: "Convidar", exact: true }).click();
        invite = await t.until(async () => (await invites(run))[0], "o convite não chegou ao servidor");
        invite.entry = run.created("convite", "convite de leitor", () => dropInvite(run, invite.id));
        assert.equal(invite.role, "viewer");
        await t.see(page.getByRole("status").filter({ hasText: "Convite criado para" }));
        url = await page.getByRole("textbox", { name: "Link do convite" }).inputValue();
        run.secret(url.split("#")[1]);
        assert.match(url, /\/convite#[\w-]{20,}$/);
        await t.see(waiting.getByRole("row").filter({ hasText: "Leitor" }));
        await t.shot(page, "convite criado");
      });
      await t.step("convidar o mesmo e-mail de novo não cria um segundo convite à espera", async () => {
        await page.getByRole("textbox", { name: "E-mail" }).fill(email);
        await page.getByRole("button", { name: "Convidar", exact: true }).click();
        await page.waitForTimeout(800);
        const list = await invites(run);
        assert.equal(list.length, 1, `há ${list.length} convites à espera para o mesmo e-mail`);
        if (list[0].id !== invite.id) {
          run.deleted(invite.entry, "pelo app, ao convidar de novo");
          invite = list[0];
          invite.entry = run.created("convite", "convite de leitor (refeito)", () => dropInvite(run, invite.id));
          const again = page.getByRole("textbox", { name: "Link do convite" });
          url = await again.inputValue();
          run.secret(url.split("#")[1]);
        }
      });
      await t.step("“Dispensar” esconde o link, que não aparece de novo", async () => {
        await page.getByRole("button", { name: "Dispensar" }).click();
        await t.gone(page.getByRole("textbox", { name: "Link do convite" }));
        await page.reload();
        await t.see(waiting.getByRole("row").filter({ hasText: "Leitor" }));
        assert.equal(await page.getByRole("textbox", { name: "Link do convite" }).count(), 0);
      });
      await t.step("a página do convite, aberta por quem já é do workspace, não aceita em nome de outro", async () => {
        const other = await t.open(null);
        await other.goto(url);
        await other.waitForLoadState("networkidle").catch(() => {});
        await other.waitForTimeout(800);
        await t.shot(other, "página do convite");
        assert.equal((await run.api("GET", run.w("/api/users"))).json.length, 1, "o convite foi aceito");
        assert.equal((await invites(run)).length, 1, "o convite foi consumido só de abrir a página");
      });
      await t.step("cancelar o convite: “Cancelar” mantém, “Cancelar convite” tira", async () => {
        const d = page.getByRole("dialog", { name: /^Cancelar o convite/ });
        await waiting.getByRole("button", { name: /^Cancelar o convite/ }).click();
        await t.see(d.getByText("O link enviado deixa de funcionar."));
        await d.getByRole("button", { name: "Cancelar", exact: true }).click();
        await t.gone(d);
        assert.equal((await invites(run)).length, 1);
        await waiting.getByRole("button", { name: /^Cancelar o convite/ }).click();
        await d.getByRole("button", { name: "Cancelar convite" }).click();
        await t.until(async () => (await invites(run)).length === 0, "o convite continua no servidor");
        run.deleted(invite.entry);
        await t.see(waiting.getByText("Nenhum convite à espera."));
      });
      await t.step("o link do convite cancelado não vale mais", async () => {
        const r = await run.api("POST", "/api/invites/preview", { token: url.split("#")[1] });
        assert.ok(r.status >= 400, `a prévia do convite cancelado respondeu ${r.status}`);
      });
    },
  },
};
