// Painel "Estilo do diagrama", "Estilos prontos" (#425): quando cada chip fica marcado e o que o clique pede.
// O painel é montado de verdade (React) num DOM de teste (`happy-dom`), e a regra é conferida em todos os estados.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";

import { Window } from "happy-dom";

const root = new URL("..", import.meta.url).pathname;
const out = mkdtempSync(join(tmpdir(), "style-panel-"));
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
  const bundled = spawnSync(process.execPath, [join(root, "test/support/bundle.mjs"), root, "test/support/style-panel-entry.tsx", out], { encoding: "utf8" });
  assert.equal(bundled.status, 0, bundled.stderr);
  win = new Window({ url: "http://draw.test/" });
  for (const name of ["window", "document", "navigator", "HTMLElement", "Node", "Event", "KeyboardEvent", "MouseEvent", "MutationObserver", "getComputedStyle", "localStorage", "HTMLCanvasElement", "Element", "Image", "FontFace", "location"]) {
    Object.defineProperty(globalThis, name, { value: win[name] ?? class {}, configurable: true, writable: true });
  }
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

/** Os seis estilos prontos, como a tela os promete: nome e as cinco chaves. */
const PRESETS = {
  Padrão: { color: "pastel", finish: "clean", font: "inter", connector: "elbow", text: "s" },
  Apresentação: { color: "strong", finish: "clean", font: "inter", connector: "elbow", text: "l" },
  "Quadro branco": { color: "outline", finish: "sketch", font: "handwritten", connector: "straight", text: "m" },
  Anotação: { color: "pastel", finish: "sketch", font: "handwritten", connector: "arc", text: "l" },
  Documento: { color: "outline", finish: "clean", font: "inter", connector: "elbow", text: "m" },
  "Alto contraste": { color: "pastel", finish: "clean", font: "inter", connector: "elbow", text: "m" },
};
const HIGH = "Alto contraste";

/** Todo estado que o painel pode receber: as cinco chaves com cada valor, sem paleta e com cada uma das duas. */
const STATES = [undefined, "oute", "contraste"].flatMap((palette) =>
  ["pastel", "strong", "outline"].flatMap((color) =>
    ["clean", "sketch"].flatMap((finish) =>
      ["inter", "mono", "handwritten"].flatMap((font) =>
        ["elbow", "straight", "arc"].flatMap((connector) => ["s", "m", "l"].map((text) => ({ color, finish, font, connector, text, ...(palette ? { palette } : {}) }))),
      ),
    ),
  ),
);

const sameKeys = (style, preset) => Object.keys(preset).every((k) => style[k] === preset[k]);

/** Mostra o painel num estado e devolve os chips de "Estilos prontos", pelo nome, e o que o clique pediu. */
const show = async (style) => {
  const asked = [];
  const nothing = () => {};
  await lib.act(async () => reactRoot.render(lib.createElement(lib.DiagramStylePanel, { style, waiting: false, teamStyles: [], styleId: null, onPick: nothing, onChange: (patch) => asked.push(patch), onView: nothing })));
  const chips = new Map([...document.querySelectorAll('[aria-label="Estilos prontos"] [role="radio"]')].map((c) => [c.textContent, c]));
  return { chips, asked };
};

const mount = async () => {
  await lib.act(async () => reactRoot?.unmount());
  document.body.innerHTML = "<div id=root></div>";
  reactRoot = lib.createRoot(document.getElementById("root"));
};

test("Alto contraste fica marcado enquanto a paleta dele vale; os outros, só fora dela e com as cinco chaves iguais", async () => {
  await mount();
  for (const style of STATES) {
    const { chips } = await show(style);
    assert.deepEqual([...chips.keys()], Object.keys(PRESETS));
    for (const [name, preset] of Object.entries(PRESETS)) {
      const on = name === HIGH ? style.palette === "contraste" : sameKeys(style, preset) && style.palette !== "contraste";
      assert.equal(chips.get(name).getAttribute("aria-checked"), String(on), `${name} em ${JSON.stringify(style)}`);
    }
  }
});

test("clicar num estilo pronto leva ao estilo base dele, inclusive no Alto contraste marcado com alguma chave trocada", async () => {
  await mount();
  for (const style of STATES) {
    const high = style.palette === "contraste";
    for (const [name, preset] of Object.entries(PRESETS)) {
      const { chips, asked } = await show(style);
      await lib.act(async () => chips.get(name).click());
      // Já está no estilo base: nada a pedir. Senão, um só pedido com as cinco chaves; a paleta do Alto contraste entra com ele e sai com os outros.
      const there = sameKeys(style, preset) && high === (name === HIGH);
      const palette = name === HIGH ? { palette: "contraste" } : high ? { palette: undefined } : {};
      assert.deepStrictEqual(asked, there ? [] : [{ ...preset, ...palette }], `${name} em ${JSON.stringify(style)}`);
    }
  }
});

// O canvas escuta o teclado no documento e cancela o Espaço (é o "arrastar a tela"): sem segurar a tecla no painel,
// Espaço num botão dele não faz nada. Quem clicou no botão continua arrastando a tela com Espaço. `:focus-visible` não
// serve para separar os dois: o Chromium o liga na própria tecla (o `happy-dom` já o dá a todo botão em foco).
test("Espaço num botão do painel aciona o botão, sem chegar ao canvas; no botão que foi clicado, e nas outras teclas, chega", async () => {
  await mount();
  await show({ ...PRESETS[HIGH], text: "l", palette: "contraste" });
  // Botão desligado (a Cor, no Alto contraste) não recebe o foco.
  const buttons = [...document.querySelectorAll("button:not(:disabled)")];
  assert.ok(buttons.length > 20, "o botão da paleta e todos os chips");
  const reached = [];
  const listen = (event) => reached.push(event.key);
  const send = (target, event) => lib.act(async () => target.dispatchEvent(event));
  const click = (button) => send(button.firstElementChild ?? button, new MouseEvent("pointerdown", { bubbles: true }));
  const tab = (button) => send(button, new KeyboardEvent("keyup", { key: "Tab", bubbles: true }));
  const ways = {
    "foco sem clique": { arrive: async () => {}, canvas: false },
    clique: { arrive: click, canvas: true },
    "clique e depois Tab": { arrive: async (b) => (await click(b), await tab(b)), canvas: false },
    "clique em outro botão": { arrive: async (b) => click(buttons.find((o) => o !== b)), canvas: false },
  };
  document.addEventListener("keydown", listen);
  try {
    for (const [way, { arrive, canvas }] of Object.entries(ways)) {
      for (const button of buttons) {
        await tab(button);
        button.focus();
        await arrive(button);
        for (const key of [" ", "Enter", "Tab", "Escape", "Delete", "ArrowLeft", "a"]) {
          reached.length = 0;
          await send(button, new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
          assert.deepEqual(reached, key === " " && !canvas ? [] : [key], `${button.textContent || button.getAttribute("aria-label")}, ${JSON.stringify(key)}, ${way}`);
        }
      }
    }
  } finally {
    document.removeEventListener("keydown", listen);
  }
});
