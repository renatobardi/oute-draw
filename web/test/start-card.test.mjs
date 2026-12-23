// Cartão "Comece seu desenho" (#211): o cartão roda de verdade (React, `api.ts`, limites da #149) num DOM de teste
// (`happy-dom`); só o servidor é simulado, na fronteira do `fetch`. O pacote sai do Vite, porque o Node não lê TSX.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";

import { Window } from "happy-dom";

const root = new URL("..", import.meta.url).pathname;
const out = mkdtempSync(join(tmpdir(), "start-card-"));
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

const ANSWER = '// tipo: fluxo\nservico "API" [papel: servico]\ndb "Banco" [papel: dados]\nservico > db';

before(async () => {
  const bundled = spawnSync(process.execPath, [join(root, "test/support/bundle.mjs"), root, "test/support/start-card-entry.tsx", out], { encoding: "utf8" });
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

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const status = (extra = {}) => json({ enabled: true, creditEnabled: true, balanceMicro: 5_000_000, grantedMicro: 5_000_000, ownKeyAvailable: false, hasOwnKey: false, ownKeyHint: "", visionEnabled: true, ...extra });
const teamStyle = () => json({ style: { name: "Estilo da casa" }, presets: { rules: "", examples: [], references: [] }, default: {} });

/** Monta o cartão e devolve o que a pessoa vê e mexe. */
const openCard = async (handlers = {}) => {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = lib.createRoot(host);
  const props = { onCode: () => {}, onTemplate: () => {}, onPasteCode: () => {}, onClose: () => {}, ...handlers };
  await lib.act(async () => reactRoot.render(lib.createElement(lib.StartCard, props)));
  await lib.act(async () => {});
  const button = (text) => [...host.querySelectorAll("button")].find((b) => b.textContent.includes(text));
  const type = async (value) => {
    const field = host.querySelector("textarea");
    await lib.act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const attach = async (file) => {
    const input = host.querySelector('input[type="file"]');
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await lib.act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  };
  const generate = () => button("Gerar diagrama");
  const unmount = async () => {
    await lib.act(async () => reactRoot.unmount());
    host.remove();
  };
  return { host, button, type, attach, generate, unmount };
};

test("o cartão mostra o título, as três entradas, o campo, o anexo com os limites e o estilo do time", async () => {
  globalThis.fetch = async (path) => (path === "/api/w/time-teste/ai/status" ? status() : path === "/api/w/time-teste/team-style" ? teamStyle() : new Response("{}", { status: 404 }));
  const ui = await openCard();
  assert.equal(ui.host.querySelector("h2")?.textContent, "Comece seu desenho");
  for (const t of ["Usar um modelo", "Descrever para a IA", "Colar código", "Anexar imagem ou PDF", "Gerar diagrama"]) assert.ok(ui.button(t), t);
  assert.ok(ui.host.querySelector('textarea[aria-label="Descrição do diagrama"]'));
  assert.match(ui.host.textContent, /PNG, JPEG ou WebP até 5 MB; PDF até 10 MB e 10 páginas\. O arquivo não é guardado\./);
  assert.match(ui.host.textContent, /Estilo: Estilo da casa/);
  assert.ok(ui.generate().disabled, "sem descrição nem arquivo, não há o que gerar");
  await ui.unmount();
});

test("descrever e gerar envia o texto à rota de texto e entrega o código da resposta ao editor", async () => {
  const sent = [];
  globalThis.fetch = async (path, init = {}) => {
    if (path === "/api/w/time-teste/ai/status") return status();
    if (path === "/api/w/time-teste/team-style") return teamStyle();
    if (path === "/api/w/time-teste/ai/text-to-diagram") {
      sent.push(JSON.parse(init.body));
      return json({ dsl: ANSWER, type: "fluxo", frames: 0 });
    }
    return new Response("{}", { status: 404 });
  };
  const delivered = [];
  const ui = await openCard({ onCode: (c) => delivered.push(c) });
  await ui.type("API que grava no banco");
  assert.ok(!ui.generate().disabled);
  await lib.act(async () => ui.generate().click());
  await lib.act(async () => {});
  assert.deepEqual(sent, [{ prompt: "API que grava no banco" }]);
  assert.deepEqual(delivered, [ANSWER]);
  await ui.unmount();
});

test("anexar uma foto e gerar envia o arquivo e a dica à rota da #149 e entrega o código ao editor", async () => {
  const sent = [];
  globalThis.fetch = async (path, init = {}) => {
    if (path === "/api/w/time-teste/ai/status") return status();
    if (path === "/api/w/time-teste/team-style") return teamStyle();
    if (path === "/api/w/time-teste/ai/image-to-diagram") {
      sent.push({ method: init.method, file: init.body.get("file"), hint: init.body.get("prompt"), type: init.headers["Content-Type"] });
      return json({ dsl: ANSWER, type: "fluxo", frames: 0 });
    }
    return new Response("{}", { status: 404 });
  };
  const delivered = [];
  const ui = await openCard({ onCode: (c) => delivered.push(c) });
  await ui.attach(new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "quadro.png", { type: "image/png" }));
  assert.match(ui.host.textContent, /quadro\.png/);
  assert.ok(ui.host.querySelector('textarea[aria-label="Dica sobre o arquivo (opcional)"]'));
  assert.ok(!ui.generate().disabled, "com o arquivo, a descrição é opcional");
  await ui.type("fluxo de login");
  await lib.act(async () => ui.generate().click());
  await lib.act(async () => {});
  assert.equal(sent.length, 1);
  assert.equal(sent[0].method, "POST");
  assert.equal(sent[0].file.name, "quadro.png");
  assert.equal(sent[0].hint, "fluxo de login");
  // O navegador monta o multipart; fixar o Content-Type perderia o boundary.
  assert.equal(sent[0].type, undefined);
  assert.deepEqual(delivered, [ANSWER]);
  await ui.unmount();
});

test("arquivo que o servidor recusaria não é enviado, e a recusa do servidor aparece em português sem entregar nada", async () => {
  let uploads = 0;
  globalThis.fetch = async (path) => {
    if (path === "/api/w/time-teste/ai/status") return status();
    if (path === "/api/w/time-teste/team-style") return teamStyle();
    if (path === "/api/w/time-teste/ai/image-to-diagram") {
      uploads++;
      return json({ error: "the PDF has more than 10 pages", code: "pdf_too_many_pages" }, 400);
    }
    return new Response("{}", { status: 404 });
  };
  const delivered = [];
  const ui = await openCard({ onCode: (c) => delivered.push(c) });
  const alert = () => ui.host.querySelector('[role="alert"]')?.textContent ?? "";
  await ui.attach(new File(["x"], "a.gif", { type: "image/gif" }));
  assert.match(alert(), /PNG, JPEG ou WebP, ou um PDF/);
  assert.ok(ui.generate().disabled);
  await ui.attach(new File([new Uint8Array(5 * 1024 * 1024 + 1)], "grande.png", { type: "image/png" }));
  assert.match(alert(), /A imagem é maior que 5 MB/);
  await ui.attach(new File([new Uint8Array(10 * 1024 * 1024 + 1)], "grande.pdf", { type: "application/pdf" }));
  assert.match(alert(), /O PDF é maior que 10 MB/);
  assert.equal(uploads, 0);
  // O PDF passa na conferência do navegador; o servidor conta as páginas e recusa.
  await ui.attach(new File(["%PDF-1.4"], "longo.pdf", { type: "application/pdf" }));
  await lib.act(async () => ui.generate().click());
  await lib.act(async () => {});
  assert.equal(uploads, 1);
  assert.match(alert(), /mais de 10 páginas/);
  assert.doesNotMatch(alert(), /the PDF/);
  assert.match(ui.host.textContent, /longo\.pdf/, "o arquivo continua anexado para tentar de novo");
  assert.deepEqual(delivered, []);
  await ui.unmount();
});

test("sem crédito, o botão fica desligado e o aviso diz por quê; sem modelo de visão, só o anexo desliga", async () => {
  globalThis.fetch = async (path) => (path === "/api/w/time-teste/ai/status" ? status({ balanceMicro: 0, creditEnabled: true }) : path === "/api/w/time-teste/team-style" ? teamStyle() : new Response("{}", { status: 404 }));
  let ui = await openCard();
  await ui.type("API que grava no banco");
  assert.ok(ui.generate().disabled);
  assert.match(ui.host.textContent, /O crédito de IA do workspace acabou/);
  await ui.unmount();

  globalThis.fetch = async (path) => (path === "/api/w/time-teste/ai/status" ? status({ visionEnabled: false }) : path === "/api/w/time-teste/team-style" ? teamStyle() : new Response("{}", { status: 404 }));
  ui = await openCard();
  await ui.type("API que grava no banco");
  assert.ok(ui.button("Anexar imagem ou PDF").disabled);
  assert.ok(!ui.generate().disabled, "o texto segue funcionando");
  assert.match(ui.host.textContent, /Ler foto e PDF não está configurado neste servidor/);
  await ui.unmount();
});

test("modelo, colar código e fechar chamam o editor; o modelo escolhido é o clicado", async () => {
  globalThis.fetch = async (path) => (path === "/api/w/time-teste/ai/status" ? status() : path === "/api/w/time-teste/team-style" ? teamStyle() : new Response("{}", { status: 404 }));
  const calls = [];
  const ui = await openCard({ onTemplate: (t) => calls.push(`modelo:${t.id}`), onPasteCode: () => calls.push("codigo"), onClose: () => calls.push("fechar") });
  await lib.act(async () => ui.button("Usar um modelo").click());
  assert.equal(ui.host.querySelector("textarea"), null, "no modo modelo não há campo de descrição");
  const second = lib.TEMPLATES[1];
  await lib.act(async () => ui.button(second.name).click());
  await lib.act(async () => ui.button("Colar código").click());
  await lib.act(async () => ui.host.querySelector('button[aria-label="Fechar e desenhar direto"]').click());
  assert.deepEqual(calls, [`modelo:${second.id}`, "codigo", "fechar"]);
  await ui.unmount();
});

test("desmontar o cartão com a geração em andamento cancela a geração: a resposta que chega depois não entra no editor", async () => {
  let release;
  globalThis.fetch = async (path) => {
    if (path === "/api/w/time-teste/ai/status") return status();
    if (path === "/api/w/time-teste/team-style") return teamStyle();
    if (path === "/api/w/time-teste/ai/text-to-diagram") {
      await new Promise((resolve) => (release = resolve));
      return json({ dsl: ANSWER, type: "fluxo", frames: 0 });
    }
    return new Response("{}", { status: 404 });
  };
  const delivered = [];
  const ui = await openCard({ onCode: (c) => delivered.push(c) });
  await ui.type("API que grava no banco");
  await lib.act(async () => ui.generate().click());
  assert.ok(ui.button("Gerando"), "a geração começou");
  await ui.unmount();
  release?.();
  await lib.act(async () => {});
  assert.deepEqual(delivered, [], "cancelado ao desmontar: nada é entregue");
});
