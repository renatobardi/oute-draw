// Diálogo "Gerar diagrama" (#198): com o estilo do time salvo no servidor, a resposta da IA que o diálogo
// entrega ao editor vira um desenho com a paleta e os padrões do time. O DOM é o `happy-dom`; o diálogo
// roda de verdade (React, `Dialog`, `api.ts`), e só o servidor é simulado, na fronteira do `fetch`.
// O pacote do diálogo sai do Vite (o mesmo da build), porque o Node não lê TSX.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";

import { Window } from "happy-dom";

const root = new URL("..", import.meta.url).pathname;
const out = mkdtempSync(join(tmpdir(), "ai-dialog-"));
const realFetch = globalThis.fetch;
let lib;
let win;
// O `act` do React abre MessageChannels que nunca fecham; sem fechá-los o `node --test` não termina.
const channels = [];
const RealChannel = globalThis.MessageChannel;
globalThis.MessageChannel = class extends RealChannel {
  constructor() {
    super();
    channels.push(this);
  }
};

// O estilo do time salvo: paleta própria do papel Serviço, cor forte, conector reto, texto médio.
const TEAM = {
  name: "Estilo da casa",
  palette: {
    servico: { name: "Azul da casa", stroke: "#0a5cad", soft: "#e0efff" },
    dados: { name: "Verde da casa", stroke: "#1c7a43", soft: "#e2f5e9" },
  },
  color: "strong",
  finish: "clean",
  font: "inter",
  connector: "straight",
  text: "m",
};
// O que o servidor devolve em /api/ai/text-to-diagram: código do Draw, sem a linha "estilo".
const ANSWER = '// tipo: fluxo\nservico "API" [papel: servico]\ndb "Banco" [papel: dados]\nservico > db';

before(async () => {
  const bundled = spawnSync(process.execPath, [join(root, "test/support/bundle.mjs"), root, "test/support/ai-dialog-entry.tsx", out], { encoding: "utf8" });
  assert.equal(bundled.status, 0, bundled.stderr);
  win = new Window({ url: "http://draw.test/" });
  for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLDialogElement", "HTMLTextAreaElement", "Node", "Event", "KeyboardEvent", "MouseEvent", "MutationObserver", "getComputedStyle"]) {
    Object.defineProperty(globalThis, name, { value: win[name], configurable: true, writable: true });
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  lib = await import(pathToFileURL(join(out, "entry.js")).href);
});

after(async () => {
  globalThis.fetch = realFetch;
  globalThis.MessageChannel = RealChannel;
  for (const c of channels) {
    c.port1.close();
    c.port2.close();
  }
  rmSync(out, { recursive: true, force: true });
  await win?.happyDOM.close();
});

const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

test("gerar pelo diálogo com o estilo do time salvo entrega ao editor um desenho na paleta e nos padrões do time", async () => {
  const calls = [];
  globalThis.fetch = async (path, init = {}) => {
    calls.push(`${init.method ?? "GET"} ${path}`);
    if (path === "/api/ai/status") return json({ enabled: true, creditEnabled: true, balanceMicro: 5_000_000, ownKeyAvailable: false, hasOwnKey: false, ownKeyHint: "" });
    if (path === "/api/team-style") return json({ style: TEAM, presets: { rules: "", examples: [], references: [] }, default: lib.OUTE_STYLE });
    if (path === "/api/ai/text-to-diagram") {
      assert.deepEqual(JSON.parse(init.body), { prompt: "API que grava no banco" });
      return json({ dsl: ANSWER, type: "fluxo", frames: 0 });
    }
    return new Response("{}", { status: 404 });
  };
  // Como a página do editor liga o estilo do time: vem do servidor, pela API.
  lib.setTeamStyleSource(() => lib.api.teamStyle().then((v) => v.style));
  lib.applyTeamStyle(lib.OUTE_STYLE);

  const delivered = [];
  const closed = [];
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = lib.createRoot(host);
  const props = { open: true, engine: { elements: () => [] }, onCode: (c) => delivered.push(c), onEdit: () => assert.fail("não é edição"), hasUnappliedEdit: () => false, onClose: () => closed.push(true) };
  await lib.act(async () => reactRoot.render(lib.createElement(lib.AiDialog, props)));

  const dialog = document.querySelector("dialog");
  assert.ok(dialog?.open, "o diálogo abre");
  assert.equal(dialog.querySelector("h2")?.textContent, "Gerar diagrama");
  // Escrever a descrição e pedir: o que a pessoa faz na aba "Texto para diagrama".
  const field = dialog.querySelector('textarea[aria-label="Descrição do diagrama"]');
  assert.ok(field, "campo da descrição");
  await lib.act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(field, "API que grava no banco");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const submit = [...dialog.querySelectorAll("button")].find((b) => b.textContent.includes("Inserir no canvas"));
  assert.ok(submit && !submit.disabled, "o botão Inserir no canvas está ativo");
  await lib.act(async () => submit.click());
  await lib.act(async () => {});

  // O diálogo entregou ao editor o código da resposta e fechou.
  assert.deepEqual(delivered, [ANSWER]);
  assert.equal(closed.length, 1);
  assert.ok(calls.includes("POST /api/ai/text-to-diagram"), calls.join(", "));

  // O editor compila o que recebeu (o painel de código): o desenho sai no estilo do time.
  await lib.ensureTeamStyle();
  const { elements } = await lib.compileDiagram(lib.parseCode(delivered[0]).diagram, delivered[0]);
  const scene = elements.map(lib.toSceneElement);
  assert.deepEqual(lib.styleFromScene(scene), { color: "strong", finish: "clean", font: "inter", connector: "straight", text: "m" });
  const tile = (id) => scene.find((e) => e.id === id);
  // Paleta do time: o traço do Serviço é o azul dele, e o quadrado é cheio (cor forte).
  assert.equal(lib.ROLE_COLORS.servico.stroke, "#0a5cad");
  assert.equal(tile("dsl-n-servico").backgroundColor, lib.ROLE_COLORS.servico.ink);
  assert.equal(lib.ROLE_COLORS.dados.stroke, "#1c7a43");
  assert.equal(tile("dsl-n-db").backgroundColor, lib.ROLE_COLORS.dados.ink);
  // O Oute padrão não é o que saiu.
  assert.notEqual(tile("dsl-n-servico").backgroundColor, lib.OUTE_STYLE.palette.servico.soft);
  assert.notEqual(lib.ROLE_COLORS.servico.stroke, lib.OUTE_STYLE.palette.servico.stroke);

  await lib.act(async () => reactRoot.unmount());
});
