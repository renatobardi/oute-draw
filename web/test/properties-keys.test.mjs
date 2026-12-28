// A folha "Propriedades" e o teclado (#512): com o foco dentro dela, o que apaga ou move não chega ao documento,
// onde o canvas escuta; com o foco fora, chega. A folha é montada de verdade; só o DOM é o do happy-dom.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";

import { Window } from "happy-dom";

const root = new URL("..", import.meta.url).pathname;
const out = mkdtempSync(join(tmpdir(), "properties-keys-"));
const RealChannel = globalThis.MessageChannel;
const channels = [];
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
  const bundled = spawnSync(process.execPath, [join(root, "test/support/bundle.mjs"), root, "test/support/properties-keys-entry.tsx", out], { encoding: "utf8" });
  assert.equal(bundled.status, 0, bundled.stderr);
  win = new Window({ url: "http://draw.test/" });
  // A biblioteca de canvas, puxada por `../engine`, lê vários globais do navegador ao ser carregada.
  for (const name of ["window", "document", "navigator", "HTMLElement", "Node", "Event", "KeyboardEvent", "MouseEvent", "MutationObserver", "getComputedStyle", "localStorage", "HTMLCanvasElement", "Element", "Image", "FontFace", "location"]) {
    Object.defineProperty(globalThis, name, { value: win[name] ?? class {}, configurable: true, writable: true });
  }
  globalThis.devicePixelRatio = 1;
  // O happy-dom não desenha: a biblioteca só pergunta, ao carregar, o que o contexto 2D sabe fazer.
  win.HTMLCanvasElement.prototype.getContext = () => ({ filter: "none" });
  lib = await import(pathToFileURL(join(out, "entry.js")).href);
});

after(async () => {
  await lib?.act(async () => reactRoot?.unmount());
  globalThis.MessageChannel = RealChannel;
  for (const c of channels) {
    c.port1.close();
    c.port2.close();
  }
  rmSync(out, { recursive: true, force: true });
  await win?.happyDOM.close();
});

test("com o foco na folha, Delete, Backspace e setas não chegam ao documento; fora dela, chegam", async () => {
  document.body.innerHTML = "<div id=root></div>";
  reactRoot = lib.createRoot(document.getElementById("root"));
  const node = { id: "n", type: "rectangle", isDeleted: false, opacity: 100, strokeWidth: 2 };
  const nothing = () => {};
  const props = { engine: { elements: () => [node], setStyle: nothing }, selected: [node], theme: "light", canEdit: true, commenting: false, onCommand: nothing, onRole: nothing, onLink: nothing };
  await lib.act(async () => reactRoot.render(lib.createElement(lib.Properties, props)));

  const reached = [];
  const onDocument = (e) => reached.push(e.key);
  document.addEventListener("keydown", onDocument);
  const press = (target, key, extra = {}) => target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra }));

  const sheet = document.querySelector("aside");
  // É quem recebe o foco quando o clique num botão não o dá ao botão (WebKit).
  assert.equal(sheet.getAttribute("tabindex"), "-1");
  const inside = [sheet, sheet.querySelector("button[aria-pressed]"), sheet.querySelector('button[role="radio"]'), sheet.querySelector('input[type="range"]')];
  const editing = ["Delete", "Backspace", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
  for (const target of inside) for (const key of editing) press(target, key);
  assert.deepEqual(reached, []);

  // Esc, Tab e os atalhos seguem para o documento.
  for (const key of ["Escape", "Tab"]) press(inside[1], key);
  press(inside[1], "d", { ctrlKey: true });
  assert.deepEqual(reached.splice(0), ["Escape", "Tab", "d"]);

  // Com o foco no canvas (fora da folha), apagar e mover continuam chegando.
  for (const key of editing) press(document.body, key);
  assert.deepEqual(reached, editing);
  document.removeEventListener("keydown", onDocument);
});
