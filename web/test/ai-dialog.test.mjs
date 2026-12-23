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
  // As rotas da IA e do estilo do time são de um workspace: o teste abre um, como a tela faz.
  lib.setWorkspace("time-teste");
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
    if (path === "/api/w/time-teste/ai/status") return json({ enabled: true, creditEnabled: true, balanceMicro: 5_000_000, grantedMicro: 5_000_000, ownKeyAvailable: false, hasOwnKey: false, ownKeyHint: "", visionEnabled: true });
    if (path === "/api/w/time-teste/team-style") return json({ style: TEAM, presets: { rules: "", examples: [], references: [] }, default: lib.OUTE_STYLE });
    if (path === "/api/w/time-teste/ai/text-to-diagram") {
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
  const submit = [...dialog.querySelectorAll("button")].find((b) => b.textContent.includes("Inserir no desenho"));
  assert.ok(submit && !submit.disabled, "o botão Inserir no desenho está ativo");
  await lib.act(async () => submit.click());
  await lib.act(async () => {});

  // O diálogo entregou ao editor o código da resposta e fechou.
  assert.deepEqual(delivered, [ANSWER]);
  assert.equal(closed.length, 1);
  assert.ok(calls.includes("POST /api/w/time-teste/ai/text-to-diagram"), calls.join(", "));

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
  // O Padrão do Draw não é o que saiu.
  assert.notEqual(tile("dsl-n-servico").backgroundColor, lib.OUTE_STYLE.palette.servico.soft);
  assert.notEqual(lib.ROLE_COLORS.servico.stroke, lib.OUTE_STYLE.palette.servico.stroke);

  await lib.act(async () => reactRoot.unmount());
});

const status = (extra = {}) => json({ enabled: true, creditEnabled: true, balanceMicro: 5_000_000, grantedMicro: 5_000_000, ownKeyAvailable: false, hasOwnKey: false, ownKeyHint: "", visionEnabled: true, ...extra });

/** Abre o diálogo e devolve o que a pessoa vê e mexe: o corpo, o seletor de arquivo e o botão de enviar. */
const openDialog = async (delivered) => {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = lib.createRoot(host);
  const props = { open: true, engine: { elements: () => [] }, onCode: (c) => delivered.push(c), onEdit: () => assert.fail("não é edição"), hasUnappliedEdit: () => false, onClose: () => {} };
  await lib.act(async () => reactRoot.render(lib.createElement(lib.AiDialog, props)));
  await lib.act(async () => {});
  const dialog = document.querySelector("dialog");
  const attach = async (file) => {
    const input = dialog.querySelector('input[type="file"]');
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await lib.act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  };
  const submit = () => [...dialog.querySelectorAll("button")].find((b) => b.textContent.includes("Inserir no desenho"));
  return { dialog, attach, submit, unmount: () => lib.act(async () => reactRoot.unmount()) };
};

test("anexar uma foto envia o arquivo e a dica ao servidor, e o código da resposta vai ao editor", async () => {
  const sent = [];
  globalThis.fetch = async (path, init = {}) => {
    if (path === "/api/w/time-teste/ai/status") return status();
    if (path === "/api/w/time-teste/ai/image-to-diagram") {
      sent.push({ method: init.method, file: init.body.get("file"), hint: init.body.get("prompt"), type: init.headers["Content-Type"] });
      return json({ dsl: ANSWER, type: "fluxo", frames: 0 });
    }
    return new Response("{}", { status: 404 });
  };
  const delivered = [];
  const ui = await openDialog(delivered);
  // Sem arquivo e sem texto, não há o que enviar; o aviso diz o limite e que o arquivo não é guardado.
  assert.ok(ui.submit().disabled);
  assert.match(ui.dialog.textContent, /PNG, JPEG ou WebP até 5 MB; PDF até 10 MB e 10 páginas\. O arquivo não é guardado\./);

  await ui.attach(new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "quadro.png", { type: "image/png" }));
  assert.match(ui.dialog.textContent, /quadro\.png/);
  assert.ok(!ui.submit().disabled, "com o arquivo, a descrição é opcional");
  assert.ok(ui.dialog.querySelector('textarea[aria-label="Dica sobre o arquivo (opcional)"]'));
  await lib.act(async () => ui.submit().click());
  await lib.act(async () => {});

  assert.equal(sent.length, 1);
  assert.equal(sent[0].method, "POST");
  assert.equal(sent[0].file.name, "quadro.png");
  assert.equal(sent[0].hint, null, "sem dica, o campo não vai");
  // O navegador monta o multipart; o código não fixa o Content-Type (perderia o boundary).
  assert.equal(sent[0].type, undefined);
  assert.deepEqual(delivered, [ANSWER]);
  await ui.unmount();
});

test("arquivo que o servidor recusaria não é enviado, e a recusa do servidor aparece em português", async () => {
  let uploads = 0;
  globalThis.fetch = async (path) => {
    if (path === "/api/w/time-teste/ai/status") return status();
    if (path === "/api/w/time-teste/ai/image-to-diagram") {
      uploads++;
      return new Response(JSON.stringify({ error: "the PDF has more than 10 pages", code: "pdf_too_many_pages" }), { status: 400, headers: { "Content-Type": "application/json" } });
    }
    return new Response("{}", { status: 404 });
  };
  const ui = await openDialog([]);
  // Tipo errado e arquivo grande: o aviso aparece na hora, sem anexar nem enviar.
  await ui.attach(new File(["x"], "a.gif", { type: "image/gif" }));
  assert.match(ui.dialog.querySelector('[role="alert"]')?.textContent ?? "", /PNG, JPEG ou WebP, ou um PDF/);
  assert.ok(ui.submit().disabled);
  await ui.attach(new File([new Uint8Array(5 * 1024 * 1024 + 1)], "grande.png", { type: "image/png" }));
  assert.match(ui.dialog.querySelector('[role="alert"]')?.textContent ?? "", /A imagem é maior que 5 MB/);
  assert.equal(uploads, 0);
  // O PDF passa na conferência do navegador; o servidor conta as páginas e recusa.
  await ui.attach(new File(["%PDF-1.4"], "longo.pdf", { type: "application/pdf" }));
  await lib.act(async () => ui.submit().click());
  await lib.act(async () => {});
  assert.equal(uploads, 1);
  assert.match(ui.dialog.querySelector('[role="alert"]')?.textContent ?? "", /mais de 10 páginas/);
  assert.match(ui.dialog.textContent, /longo\.pdf/, "o arquivo continua anexado para tentar de novo");
  await ui.unmount();
});

test("sem modelo de visão no servidor, o anexo fica desligado e o texto segue funcionando", async () => {
  globalThis.fetch = async (path) => (path === "/api/w/time-teste/ai/status" ? status({ visionEnabled: false }) : new Response("{}", { status: 404 }));
  const ui = await openDialog([]);
  const attach = [...ui.dialog.querySelectorAll("button")].find((b) => b.textContent.includes("Anexar foto, print ou PDF"));
  assert.ok(attach?.disabled);
  assert.match(ui.dialog.textContent, /Ler foto e PDF não está configurado neste servidor/);
  await ui.unmount();
});

test("a IA desligada, o teto do dia e o pedido grande demais dizem o motivo, não a frase do status", async () => {
  for (const [code, httpStatus, error, seen] of [
    [undefined, 403, "the AI is turned off in this workspace", /desligada neste workspace/],
    ["ai_daily_limit", 503, "the AI of this server reached its spending limit for today: try again tomorrow, or add your own API key in Settings", /amanhã/],
    ["ai_input_too_large", 413, "this diagram is too large to send to the AI", /grande demais para a IA/],
  ]) {
    globalThis.fetch = async (path) => (path === "/api/w/time-teste/ai/status" ? status() : new Response(JSON.stringify({ error, code }), { status: httpStatus, headers: { "Content-Type": "application/json" } }));
    const ui = await openDialog([]);
    await ui.attach(new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "quadro.png", { type: "image/png" }));
    await lib.act(async () => ui.submit().click());
    await lib.act(async () => {});
    assert.match(ui.dialog.querySelector('[role="alert"]')?.textContent ?? "", seen, code);
    await ui.unmount();
  }
});
