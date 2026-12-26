// Importar e exportar pela lista: cada formato baixa um arquivo que abre, e o que saiu volta a entrar.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert } from "../lib/harness.mjs";
import { card, cardMenu, closes, content, purge, scene, track } from "../lib/app.mjs";

const FORMATS = [
  { button: /^Arquivo do Draw/, ext: ".draw", check: (b) => JSON.parse(b.toString("utf8")) },
  { button: /^Outros quadros/, ext: ".excalidraw", check: (b) => assert.ok(Array.isArray(JSON.parse(b.toString("utf8")).elements)) },
  { button: /^draw\.io/, ext: ".drawio", check: (b) => assert.match(b.toString("utf8"), /<mxfile|<mxGraphModel/) },
  { button: /^Visio/, ext: ".vsdx", check: (b) => assert.equal(b.subarray(0, 2).toString("latin1"), "PK") },
  { button: /^Imagem PNG/, ext: ".png", check: (b) => assert.equal(b.subarray(1, 4).toString("latin1"), "PNG") },
  { button: /^Imagem SVG/, ext: ".svg", check: (b) => assert.match(b.toString("utf8"), /<svg[\s>]/) },
];

export default {
  id: "06-arquivos",
  title: "Importar e exportar pela lista",
  tests: {
    "Exportar em cada formato e importar de volta": async (t, run) => {
      const s = await scene(run, "E2E exportar");
      const dir = mkdtempSync(join(tmpdir(), "e2e-draw-"));
      const page = await t.open();
      const files = {};
      await closes(t, page, () => cardMenu(page, s.title, "Exportar…"), { title: "Exportar desenho" });
      for (const f of FORMATS) {
        await t.step(`exportar ${f.ext}`, async () => {
          const d = page.getByRole("dialog", { name: "Exportar desenho" });
          if (!(await d.isVisible())) await cardMenu(page, s.title, "Exportar…");
          if (f.ext === ".draw") await t.shot(page, "exportar desenho");
          const [download] = await Promise.all([page.waitForEvent("download"), d.getByRole("button", { name: f.button }).click()]);
          const name = download.suggestedFilename();
          assert.ok(name.endsWith(f.ext), `o arquivo se chama ${name}, e não termina em ${f.ext}`);
          const path = join(dir, `e2e-importado${f.ext}`);
          await download.saveAs(path);
          const bytes = readFileSync(path);
          assert.ok(bytes.length > 100, `o arquivo ${f.ext} tem só ${bytes.length} bytes`);
          f.check(bytes);
          files[f.ext] = path;
        });
      }
      await page.keyboard.press("Escape");
      const puml = join(dir, "e2e-plantuml.puml");
      writeFileSync(puml, "@startuml\nactor Cliente\nCliente -> API : pede\nAPI -> Banco : grava\n@enduml\n");
      await closes(t, page, () => page.getByRole("main").getByRole("button", { name: "Importar" }).click(), { title: "Importar desenhos" });
      await t.step("importar .draw, .excalidraw, .drawio e PlantUML de uma vez", async () => {
        await page.getByRole("main").getByRole("button", { name: "Importar" }).click();
        const d = page.getByRole("dialog", { name: "Importar desenhos" });
        assert.ok(await d.getByRole("button", { name: "Importar", exact: true }).isDisabled(), "Importar está ligado sem arquivo");
        await t.see(d.getByRole("button", { name: "Escolher arquivos" }));
        await d.locator('input[type="file"]').setInputFiles([files[".draw"], files[".excalidraw"], files[".drawio"], puml]);
        await t.shot(page, "importar desenhos, com arquivos escolhidos");
        await d.getByRole("button", { name: "Importar", exact: true }).click();
        await t.see(card(page, "e2e-plantuml"));
      });
      await t.step("os importados têm elementos, e são excluídos", async () => {
        const original = await content(run, s.id);
        const made = [...(await track(run, "e2e-importado")), ...(await track(run, "e2e-plantuml"))];
        assert.equal(made.length, 4, `esperava 4 desenhos importados, vieram ${made.length}`);
        for (const m of made) {
          const got = await content(run, m.id);
          assert.ok(got.elements.length > 0, `o importado "${m.title}" veio vazio`);
          if (m.title === "e2e-importado") assert.ok(got.elements.length >= original.elements.length, `um importado perdeu elementos: ${got.elements.length} de ${original.elements.length}`);
        }
        await t.shot(page, "lista depois de importar");
        for (const m of made) {
          await purge(run, m.id);
          run.deleted(m.entry);
        }
      });
      await purge(run, s.id);
      run.deleted(s.entry);
    },
    "Importar um arquivo que não é desenho": async (t, run) => {
      const dir = mkdtempSync(join(tmpdir(), "e2e-draw-"));
      const bad = join(dir, "e2e-quebrado.draw");
      writeFileSync(bad, '{"isto": "não é um desenho", "elements": "<img src=x onerror=alert(1)>"}');
      const page = await t.open();
      let dialogs = 0;
      page.on("dialog", (d) => (dialogs++, d.dismiss()));
      await page.getByRole("main").getByRole("button", { name: "Importar" }).click();
      const d = page.getByRole("dialog", { name: "Importar desenhos" });
      await d.locator('input[type="file"]').setInputFiles([bad]);
      await d.getByRole("button", { name: "Importar", exact: true }).click();
      await page.waitForTimeout(1500);
      await t.shot(page, "arquivo recusado na importação");
      const list = (await run.api("GET", run.w("/api/scenes"))).json ?? [];
      const made = list.filter((x) => x.title === "e2e-quebrado");
      for (const m of made) await purge(run, m.id);
      assert.equal(made.length, 0, "o arquivo quebrado virou desenho");
      assert.equal(dialogs, 0, "o conteúdo do arquivo rodou na página");
      await t.see(page.getByText(/não (foi|pôde|é)|inválid|erro|falh/i));
    },
  },
};
