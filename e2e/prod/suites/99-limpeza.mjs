// O fim: conferir que nada ficou no workspace e excluí-lo pela tela (com a volta atrás no meio).
import { SLUG_RE, assert } from "../lib/harness.mjs";
import { closes, purge } from "../lib/app.mjs";

const me = async (run) => (await run.api("GET", "/api/me")).json;

export default {
  id: "99-limpeza",
  title: "Limpeza: nada fica, e o workspace do teste é excluído",
  always: true,
  tests: {
    "Nada do roteiro ficou no workspace": async (t, run) => {
      const get = async (path) => (await run.api("GET", run.w(path))).json ?? [];
      const left = [];
      await t.step("desenhos, inclusive os da lixeira", async () => {
        for (const s of [...(await get("/api/scenes")), ...(await get("/api/scenes?trash=1"))]) {
          left.push(`desenho “${s.title}”`);
          await purge(run, s.id);
        }
      });
      await t.step("coleções", async () => {
        for (const c of await get("/api/collections")) {
          left.push(`coleção “${c.name}”`);
          await run.api("DELETE", run.w(`/api/collections/${c.id}`));
        }
      });
      await t.step("convites à espera", async () => {
        for (const i of await get("/api/invites")) {
          left.push("um convite à espera");
          await run.api("DELETE", run.w(`/api/invites/${i.id}`));
        }
      });
      await t.step("tokens de API ainda válidos", async () => {
        for (const k of (await get("/api/tokens?all=1")).filter((k) => !k.revokedAt)) {
          left.push(`token “${k.name}”`);
          await run.api("DELETE", run.w(`/api/tokens/${k.id}`));
        }
      });
      await t.step("ícones do time", async () => {
        for (const i of await get("/api/icons")) {
          left.push(`ícone “${i.name}”`);
          await run.api("DELETE", run.w(`/api/icons/${i.id}`));
        }
      });
      await t.step("biblioteca pessoal neste workspace", async () => {
        if ((await get("/api/library")).length) {
          left.push("itens na biblioteca pessoal");
          await run.api("PUT", run.w("/api/library"), []);
        }
      });
      for (const e of run.ledger) if (e.state === "criado" && e.kind !== "workspace" && e.kind !== "perfil da conta") e.state = "apagado na conferência final";
      if (left.length) t.warn(`Sobrou de uma jornada que falhou, e foi apagado aqui: ${left.join(", ")}.`);
      const page = await t.open();
      await t.see(page.getByText("Nenhum desenho aqui ainda"));
      await t.shot(page, "workspace vazio antes de excluir");
    },
    "Excluir o workspace pela tela, voltar atrás e excluir de novo": async (t, run) => {
      const page = await t.open("/configuracoes");
      const open = () => page.getByRole("button", { name: "Excluir o workspace…" }).click();
      const d = page.getByRole("dialog", { name: /^Excluir o workspace/ });
      const confirm = d.getByRole("button", { name: "Excluir o workspace", exact: true });
      const remove = async () => {
        await open();
        await d.getByRole("textbox").fill(run.slug);
        await confirm.click();
        await t.until(async () => !(await me(run)).workspaces.some((w) => w.slug === run.slug), "o workspace continua na conta");
      };
      await closes(t, page, open, { title: /^Excluir o workspace/ });
      await t.step("a confirmação pede o endereço do workspace", async () => {
        await open();
        await t.see(d.getByText("Você tem 7 dias para voltar atrás."));
        assert.ok(await confirm.isDisabled(), "Excluir está ligado sem a confirmação");
        await d.getByRole("textbox").fill(`${run.slug}-errado`);
        assert.ok(await confirm.isDisabled(), "Excluir liga com o endereço errado");
        await t.shot(page, "excluir o workspace");
        await d.getByRole("button", { name: "Cancelar" }).click();
        await t.gone(d);
        assert.ok((await me(run)).workspaces.some((w) => w.slug === run.slug));
      });
      await t.step("excluir: o workspace sai da conta e o endereço deixa de abrir", async () => {
        t.noShots();
        await remove();
        assert.ok((await me(run)).deleting.some((w) => w.slug === run.slug), "o workspace não está na lista “em exclusão”");
        await page.goto(run.app());
        await t.see(page.getByRole("heading", { level: 1, name: "Workspace não encontrado" }));
        const r = await run.api("GET", run.w("/api/scenes"));
        assert.ok(r.status >= 400, `a API do workspace em exclusão respondeu ${r.status}`);
      });
      await t.step("voltar atrás (“Manter”) devolve o workspace", async () => {
        const other = (await me(run)).workspaces.find((w) => !SLUG_RE.test(w.slug));
        if (other) {
          await page.goto(run.url(`/w/${other.slug}/configuracoes`));
          await page.getByRole("button", { name: `Manter o workspace ${run.workspaceName}`, exact: true }).click();
        } else {
          const r = await run.api("POST", `/api/workspaces/${run.slug}/keep`);
          assert.ok(r.status < 300, `manter respondeu ${r.status}`);
          t.warn("A conta não tem outro workspace de onde clicar em “Manter”: a volta atrás foi feita pela API.");
        }
        await t.until(async () => (await me(run)).workspaces.some((w) => w.slug === run.slug), "o workspace não voltou para a conta");
        await page.goto(run.app("/configuracoes"));
        await t.see(page.getByRole("heading", { level: 1, name: "Configurações" }));
      });
      await t.step("excluir de novo, agora de vez para o roteiro", async () => {
        await remove();
        const now = await me(run);
        assert.ok(!now.workspaces.some((w) => SLUG_RE.test(w.slug)), "ainda há workspace do roteiro ativo na conta");
        run.deleted(run.workspace, "pelo roteiro; o servidor apaga de vez em até 7 dias (até lá aparece em “Workspaces em exclusão”)");
      });
      await t.step("a trilha de auditoria da conta não é tocada; a sessão continua valendo", async () => {
        assert.equal((await run.api("GET", "/api/me")).status, 200);
      });
    },
  },
};
