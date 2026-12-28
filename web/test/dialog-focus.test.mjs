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
  for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLDialogElement", "Node", "Event", "KeyboardEvent", "MouseEvent", "MutationObserver", "getComputedStyle"]) {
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

test("nenhuma janela usa rádio: quem puser um trata o grupo no FOCUSABLE antes (#488)", () => {
  const code = (path) => readFileSync(new URL(path, src), "utf8").replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, "");
  const files = readdirSync(src, { recursive: true }).filter((path) => /\.tsx$/.test(path) && !/\.test\./.test(path));
  const radios = files.filter((path) => /type=\{?["']radio["']/.test(code(path)));
  assert.deepEqual(radios, []);
});
