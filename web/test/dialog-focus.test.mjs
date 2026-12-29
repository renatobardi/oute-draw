// O foco dentro do Dialog (#488): o `tabIndex={-1}` do `<dialog>` e o que o Tab alcança (`FOCUSABLE`). O `<dialog>` é montado
// de verdade; só o DOM é o do happy-dom.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";

import { Window } from "happy-dom";

const root = new URL("..", import.meta.url).pathname;
const src = new URL("../src/", import.meta.url);
const out = mkdtempSync(join(tmpdir(), "dialog-focus-"));
// O agendador do React abre um MessageChannel; sem fechá-lo o processo não sai.
const channels = [];
const RealChannel = globalThis.MessageChannel;
globalThis.MessageChannel = class extends RealChannel {
  constructor() {
    super();
    channels.push(this);
  }
};
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let lib;
let win;
let reactRoot;

before(async () => {
  const bundled = spawnSync(process.execPath, [join(root, "test/support/bundle.mjs"), root, "test/support/dialog-focus-entry.tsx", out], { encoding: "utf8" });
  assert.equal(bundled.status, 0, bundled.stderr);
  win = new Window({ url: "http://draw.test/" });
  for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLDialogElement", "HTMLTextAreaElement", "Node", "Event", "KeyboardEvent", "MouseEvent", "MutationObserver", "getComputedStyle"]) {
    Object.defineProperty(globalThis, name, { value: win[name], configurable: true, writable: true });
  }
  lib = await import(pathToFileURL(join(out, "entry.js")).href);
});

after(async () => {
  await lib.act(async () => reactRoot?.unmount());
  globalThis.MessageChannel = RealChannel;
  for (const c of channels) {
    c.port1.close();
    c.port2.close();
  }
  rmSync(out, { recursive: true, force: true });
  await win?.happyDOM.close();
});

const mount = async (children) => {
  // Desmontar a anterior: a janela deixada de pé barraria, no `window`, as teclas das próximas.
  await lib.act(async () => reactRoot?.unmount());
  document.body.innerHTML = "<div id=root></div>";
  reactRoot = lib.createRoot(document.getElementById("root"));
  await lib.act(async () => reactRoot.render(lib.createElement(lib.Dialog, { open: true, onOpenChange: () => undefined, title: "Janela" }, children)));
  return document.querySelector("dialog");
};

test("o <dialog> sai com tabindex=-1: recebe o foco por código, mas fica fora da ordem do Tab", async () => {
  const dialog = await mount(lib.createElement("button", { type: "button" }, "ok"));
  assert.equal(dialog.getAttribute("tabindex"), "-1");
  assert.equal(dialog.matches(lib.FOCUSABLE), false, "a própria janela não entra na lista do Tab");
});

test("o Tab alcança summary e audio/video com controls, e não o vídeo sem controls", async () => {
  const dialog = await mount(
    lib.createElement(
      "div",
      null,
      lib.createElement("details", null, lib.createElement("summary", { id: "s" }, "Não quero aceitar")),
      lib.createElement("video", { id: "vc", controls: true }),
      lib.createElement("audio", { id: "ac", controls: true }),
      lib.createElement("video", { id: "vs", muted: true }),
      lib.createElement("button", { id: "b", disabled: true }, "x"),
      lib.createElement("a", { id: "a", href: "/x" }, "link"),
    ),
  );
  const ids = [...dialog.querySelectorAll(lib.FOCUSABLE)].map((el) => el.id).filter(Boolean);
  assert.deepEqual(ids, ["s", "vc", "ac", "a"]);
});

// Que arquivos de `src` a varredura de rádio lê, e o que neles conta como um rádio.
const scanned = (path) => /\.[cm]?[jt]sx?$/.test(path) && !/\.test\./.test(path);
const code = (text) => text.replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, "");
// A palavra só passa como valor de `role` (o botão com papel de rádio, que o Tab alcança um a um); qualquer outro "radio" no
// código, venha de JSX, de `createElement`, de `setAttribute` ou de HTML em texto, conta como rádio.
const ROLE = /\brole(?:["']?\s*[:=]\s*\{?|["']\s*,)\s*(["'`])radio\1/g;
const usesRadio = (text) => /(["'`])radio\1|\btype=radio\b/.test(code(text).replace(ROLE, ""));

test("a varredura de rádio pega qualquer forma de criar um, e não o papel ARIA (#533)", () => {
  for (const form of [
    `<input type="radio" />`,
    `<input type={"radio"} />`,
    `createElement("input", { type: "radio", name: "cor" })`,
    `h('input', { 'type': 'radio' })`,
    `const el = document.createElement("input");\nel.type = "radio";`,
    `el.setAttribute("type", "radio");`,
    `const kind = many ? "checkbox" : "radio";`,
    `box.innerHTML = "<input type=radio name=cor>";`,
    'const type = `radio`;',
  ])
    assert.equal(usesRadio(form), true, form);
  for (const form of [`<Chip role="radio" aria-checked={on} />`, `<div role="radiogroup" />`, `({ role: "radio" })`, `el.setAttribute("role", "radio")`, `root.querySelectorAll('[role="radio"]')`, `// um input "radio"`])
    assert.equal(usesRadio(form), false, form);
  assert.deepEqual(["ui/keys.ts", "ui/components.tsx", "ui/keys.test.ts", "styles.css"].filter(scanned), ["ui/keys.ts", "ui/components.tsx"]);
});

test("nenhuma janela usa rádio: quem puser um trata o grupo no FOCUSABLE antes (#488)", () => {
  const files = readdirSync(src, { recursive: true }).filter(scanned);
  assert.deepEqual(files.filter((path) => usesRadio(readFileSync(new URL(path, src), "utf8"))), []);
});

test("Gerar diagrama: Tab e Shift+Tab giram dentro da janela e nenhuma tecla chega ao documento (#534)", async (t) => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("{}", { status: 404 });
  // O happy-dom não calcula caixas: sem isto, a regra do Tab trata todo controle como escondido.
  t.mock.method(win.HTMLElement.prototype, "getClientRects", () => [{}]);
  const reached = [];
  const onDocument = (e) => reached.push(e.key);
  document.addEventListener("keydown", onDocument);
  t.after(() => {
    globalThis.fetch = realFetch;
    document.removeEventListener("keydown", onDocument);
  });

  await lib.act(async () => reactRoot?.unmount());
  document.body.innerHTML = "<div id=root></div>";
  reactRoot = lib.createRoot(document.getElementById("root"));
  const props = { open: true, engine: { elements: () => [] }, onCode: () => {}, onEdit: () => {}, hasUnappliedEdit: () => false, onClose: () => {} };
  await lib.act(async () => reactRoot.render(lib.createElement(lib.AiDialog, props)));
  const dialog = document.querySelector("dialog");

  const press = async (target, key, shiftKey = false) => {
    const event = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
    await lib.act(async () => target.dispatchEvent(event));
    return event;
  };
  for (const tab of ["Texto para diagrama", "Mermaid", "Editar o desenho"]) {
    await lib.act(async () => [...dialog.querySelectorAll('[role="tab"]')].find((b) => b.textContent === tab).click());
    const items = [...dialog.querySelectorAll(lib.FOCUSABLE)];
    const [first, last] = [items[0], items.at(-1)];
    first.focus();
    assert.equal((await press(first, "Tab", true)).defaultPrevented, true, `${tab}: Shift+Tab no primeiro`);
    assert.ok(document.activeElement === last, `${tab}: vai para o último`);
    assert.equal((await press(last, "Tab")).defaultPrevented, true, `${tab}: Tab no último`);
    assert.ok(document.activeElement === first, `${tab}: volta ao primeiro`);
    const field = dialog.querySelector("textarea");
    for (const key of ["Delete", "Backspace", "ArrowLeft", "Enter"]) await press(field, key);
  }
  assert.deepEqual(reached, []);
});

test("Gerar diagrama: quando a prévia toma o lugar do campo, o foco fica na janela (#534)", async (t) => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (path) => {
    const body = String(path).endsWith("/ai/edit-diagram") ? { dsl: 'api "API"', ops: [], preview: { added: [], changed: [], removed: [] } } : { enabled: true, creditEnabled: true, balanceMicro: 5_000_000, grantedMicro: 5_000_000 };
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  t.mock.method(win.HTMLElement.prototype, "getClientRects", () => [{}]);
  t.after(() => (globalThis.fetch = realFetch));
  lib.setWorkspace("time-teste");
  const code = 'api "API"';
  const scene = (await lib.compileDiagram(lib.parseCode(code).diagram, code)).elements.map(lib.toSceneElement);

  await lib.act(async () => reactRoot?.unmount());
  document.body.innerHTML = "<div id=root></div>";
  reactRoot = lib.createRoot(document.getElementById("root"));
  const props = { open: true, engine: { elements: () => scene }, onCode: () => {}, onEdit: () => {}, hasUnappliedEdit: () => false, onClose: () => {} };
  await lib.act(async () => reactRoot.render(lib.createElement(lib.AiDialog, props)));
  const dialog = document.querySelector("dialog");
  await lib.act(async () => [...dialog.querySelectorAll('[role="tab"]')].find((b) => b.textContent === "Editar o desenho").click());
  const field = dialog.querySelector("textarea");
  await lib.act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(field, "adicione um cache");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  field.focus();
  await lib.act(async () => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true })));
  await lib.act(async () => {});

  // `ok` com `===`: a diferença de dois nós do DOM, impressa por `equal`, esgota a memória.
  const preview = dialog.querySelector('section[aria-label="Prévia da edição"]');
  assert.ok(preview, "a prévia abre");
  assert.ok(document.activeElement === preview, "o foco vai para a prévia");
  const back = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true });
  await lib.act(async () => preview.dispatchEvent(back));
  assert.equal(back.defaultPrevented, true);
  assert.ok(document.activeElement === [...dialog.querySelectorAll(lib.FOCUSABLE)].at(-1), "Shift+Tab vai para o último controle");
});
