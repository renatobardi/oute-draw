// Os dados: exportar o workspace (.zip) e exportar os dados da conta (JSON). Só baixa; nada é guardado.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert } from "../lib/harness.mjs";
import { content, purge, scene } from "../lib/app.mjs";
import { unzip } from "../lib/zip.mjs";

export default {
  id: "17-dados",
  title: "Exportar o workspace e os dados da conta",
  tests: {
    "Exportar o workspace em .zip": async (t, run) => {
      const s = await scene(run, "E2E vai no zip");
      const page = await t.open("/configuracoes");
      const dir = mkdtempSync(join(tmpdir(), "e2e-draw-"));
      await t.step("o botão baixa um .zip com o desenho", async () => {
        const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Exportar o workspace", exact: true }).click()]);
        assert.match(download.suggestedFilename(), /\.zip$/);
        const path = join(dir, "workspace.zip");
        await download.saveAs(path);
        const files = unzip(readFileSync(path));
        assert.ok(files.has("manifesto.json"), `o zip não tem manifesto.json: ${[...files.keys()].join(", ")}`);
        const listed = JSON.parse(files.get("manifesto.json").toString("utf8")).drawings.find((d) => d.id === s.id);
        assert.ok(listed, "o manifesto não lista o desenho criado");
        assert.equal(listed.title, s.title);
        assert.ok(files.has(listed.file), `o manifesto cita ${listed.file}, que não está no zip`);
        const drawn = JSON.parse(files.get(listed.file).toString("utf8")).elements.map((e) => e.id);
        const stored = (await content(run, s.id)).elements.filter((e) => !e.isDeleted).map((e) => e.id);
        assert.deepEqual(drawn.sort(), stored.sort(), "o desenho no zip não tem os elementos que o servidor guarda");
        await t.shot(page, "exportar o workspace");
      });
      await t.step("a exportação entra na auditoria", async () => {
        const audit = (await run.api("GET", run.w("/api/audit"))).json;
        assert.ok(audit.events.some((e) => e.action === "workspace.exported"), "a trilha não tem a exportação");
      });
      rmSync(dir, { recursive: true, force: true });
      await purge(run, s.id);
      run.deleted(s.entry);
    },
    "Exportar os meus dados em JSON": async (t, run) => {
      const page = await t.open("/perfil");
      const dir = mkdtempSync(join(tmpdir(), "e2e-draw-"));
      await t.step("o botão baixa um JSON com o perfil e os workspaces da conta", async () => {
        const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Exportar meus dados" }).click()]);
        assert.match(download.suggestedFilename(), /\.json$/);
        const path = join(dir, "conta.json");
        await download.saveAs(path);
        const data = JSON.parse(readFileSync(path, "utf8"));
        const text = JSON.stringify(data);
        assert.ok(text.includes(run.me.user.email), "o arquivo não traz o e-mail da conta");
        assert.ok(text.includes(run.slug), "o arquivo não cita o workspace do teste");
        assert.ok(!/"elements"/.test(text), "o arquivo da conta traz desenhos, que são do workspace");
      });
      rmSync(dir, { recursive: true, force: true });
      run.note("O arquivo com os dados da conta foi conferido e apagado na hora: não vai para o relatório nem para os artefatos.");
    },
  },
};
