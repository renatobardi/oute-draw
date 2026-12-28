// O fluxo animado na tela (#385): ligar, desligar e pulsar só leem a cena. O gancho do editor roda de verdade (React, num DOM
// de teste) com um motor que só responde a leituras, elementos congelados e uma rede que acusa qualquer uso.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { pathToFileURL } from "node:url";

import { Window } from "happy-dom";

const root = new URL("..", import.meta.url).pathname;
const out = mkdtempSync(join(tmpdir(), "motion-"));
const real = { fetch: globalThis.fetch, WebSocket: globalThis.WebSocket, MessageChannel: globalThis.MessageChannel };
const channels = [];
globalThis.MessageChannel = class extends real.MessageChannel {
  constructor() {
    super();
    channels.push(this);
  }
};
let lib;
let win;
let network = [];
let clock = 0;
let frames = new Map();
let nextFrame = 1;
let dots = [];
let calm = { matches: false, listeners: new Set() };

/** Anda no tempo, um quadro de 50 ms por vez, com o que estiver pedido. */
const run = async (ms) => {
  await lib.act(async () => {
    for (let t = 0; t < ms; t += 50) {
      clock += 50;
      const due = [...frames.values()];
      frames.clear();
      for (const f of due) f(clock);
    }
  });
};

before(async () => {
  const bundled = spawnSync(process.execPath, [join(root, "test/support/bundle.mjs"), root, "test/support/motion-entry.tsx", out], { encoding: "utf8" });
  assert.equal(bundled.status, 0, bundled.stderr);
  win = new Window({ url: "https://draw.test/" });
  for (const name of ["window", "document", "navigator", "location", "HTMLElement", "Node", "Event", "KeyboardEvent", "MouseEvent", "MutationObserver", "getComputedStyle", "localStorage"]) {
    Object.defineProperty(globalThis, name, { value: win[name], configurable: true, writable: true });
  }
  const paint = { beginPath() {}, moveTo() {}, arc: (x, y) => dots.push([Math.round(x), Math.round(y)]), fill() {}, stroke() {}, clearRect() {} };
  win.HTMLCanvasElement.prototype.getContext = () => paint;
  for (const [name, value] of [["clientWidth", 800], ["clientHeight", 600]]) Object.defineProperty(win.HTMLCanvasElement.prototype, name, { get: () => value });
  globalThis.requestAnimationFrame = (f) => (frames.set(nextFrame, f), nextFrame++);
  globalThis.cancelAnimationFrame = (id) => void frames.delete(id);
  Object.defineProperty(performance, "now", { value: () => clock, configurable: true });
  globalThis.matchMedia = () => ({ get matches() { return calm.matches; }, addEventListener: (_, l) => calm.listeners.add(l), removeEventListener: (_, l) => calm.listeners.delete(l) });
  globalThis.fetch = (...a) => (network.push(["fetch", ...a]), Promise.reject(new Error("rede")));
  globalThis.WebSocket = class { constructor(...a) { network.push(["ws", ...a]); } send(m) { network.push(["send", m]); } };
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  lib = await import(pathToFileURL(join(out, "entry.js")).href);
});

after(async () => {
  Object.assign(globalThis, real);
  for (const c of channels) {
    c.port1.close();
    c.port2.close();
  }
  rmSync(out, { recursive: true, force: true });
  await win?.happyDOM.close();
});

beforeEach(() => {
  network = [];
  dots = [];
  frames = new Map();
  calm = { matches: false, listeners: new Set() };
});

const freeze = (v) => {
  if (typeof v === "object" && v !== null) Object.values(Object.freeze(v)).forEach(freeze);
  return v;
};
const box = (id, x) => ({ id, type: "rectangle", x, y: 0, width: 80, height: 40, version: 3, versionNonce: x + 1 });
const arrow = (id, from, to, x, width, extra = {}) => ({ id, type: "arrow", x, y: 20, width, height: 0, points: [[0, 0], [width, 0]], version: 5, versionNonce: x + 7, strokeColor: "#1c1917", startArrowhead: null, endArrowhead: "triangle", startBinding: { elementId: from }, endBinding: { elementId: to }, ...extra });
const chain = () => freeze([box("a", 0), box("b", 200), box("c", 400), box("d", 600), arrow("bc", "b", "c", 280, 120), arrow("ab", "a", "b", 80, 120), arrow("cd", "c", "d", 480, 120), arrow("da", "d", "a", 600, -520, { y: 200 })]);

/** Monta o gancho. `asked` guarda o que foi pedido ao motor; qualquer coisa além de ler a cena derruba o teste. */
const mount = async (elements, options = {}) => {
  const scene = { elements };
  const asked = new Set();
  const engine = new Proxy({}, {
    get: (_, name) => {
      if (name === "elements") return () => (asked.add(name), scene.elements);
      if (name === "appState") return () => (asked.add(name), freeze({ scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0 }));
      throw new Error(`o fluxo animado chamou engine.${String(name)}`);
    },
    set: () => { throw new Error("o fluxo animado escreveu no motor"); },
  });
  const listeners = new Set();
  const subscribe = (l) => (listeners.add(l), () => listeners.delete(l));
  const notices = [];
  const onNotice = (m) => notices.push(m);
  const host = document.createElement("div");
  document.body.append(host);
  const view = {};
  const selected = [];
  const Screen = (props) => {
    Object.assign(view, lib.useMotion({ engine, subscribe, selected: props.selected ?? selected, slideId: null, covered: false, dark: false, onNotice, ...options, ...props }));
    return view.layer;
  };
  const tree = lib.createRoot(host);
  const render = (props = {}) => lib.act(async () => tree.render(lib.createElement(Screen, props)));
  await render();
  const pick = (label) => lib.act(async () => [...view.menuItems, ...view.contextItems({ x: 10, y: 10 })].find((i) => i.label === label).onSelect());
  return { host, view, render, pick, notices, asked, scene, change: () => lib.act(async () => listeners.forEach((l) => l())), close: () => lib.act(async () => tree.unmount()), layer: () => host.querySelector("[data-motion]") };
};

test("ligar, pulsar e desligar não escrevem no desenho nem na rede", async () => {
  const elements = chain();
  const before = JSON.stringify(elements);
  const s = await mount(elements);
  assert.equal(s.layer(), null);
  await s.pick("Ligar o fluxo animado");
  await run(8000);
  assert.ok(dots.length > 50);
  await s.pick("Pulso a partir daqui");
  await run(4000);
  await s.pick("Desligar o fluxo animado");
  assert.equal(s.layer(), null);
  assert.equal(frames.size, 0);
  await s.close();
  assert.equal(JSON.stringify(elements), before);
  assert.deepEqual([...s.asked].sort(), ["appState", "elements"]);
  assert.deepEqual(network, []);
  assert.deepEqual(s.notices, []);
});

test("os pontos andam na ordem do grafo, e o pulso num ciclo dá uma volta e para", async () => {
  const s = await mount(chain());
  await s.pick("Pulso a partir daqui"); // o ponto (10, 10) é o nó a
  await run(700 * 4 + 200);
  const xs = dots.map(([x]) => x);
  // a → b → c → d, e a volta d → a, uma vez só.
  const top = dots.filter(([, y]) => y === 20).map(([x]) => x);
  assert.deepEqual(top, [...top].sort((a, b) => a - b));
  assert.ok(top[0] <= 90 && top.at(-1) >= 590);
  assert.equal(dots.findIndex(([, y]) => y === 200), top.length);
  assert.ok(xs.length < 60);
  assert.equal(s.layer(), null);
  dots = [];
  await run(3000);
  assert.equal(dots.length, 0);
  assert.equal(frames.size, 0);
  await s.close();
});

test("com movimento reduzido nada liga, e o que corria para na hora", async () => {
  const s = await mount(chain());
  await s.pick("Ligar o fluxo animado");
  await run(300);
  assert.ok(dots.length > 0);
  calm.matches = true;
  await lib.act(async () => calm.listeners.forEach((l) => l()));
  dots = [];
  await run(1000);
  assert.deepEqual([s.layer(), frames.size, dots.length], [null, 0, 0]);
  await s.pick("Pulso a partir daqui");
  assert.match(s.notices.at(-1), /menos movimento/);
  await s.close();
  const t = await mount(chain());
  await t.pick("Ligar o fluxo animado");
  await run(1000);
  assert.match(t.notices.at(-1), /menos movimento/);
  assert.deepEqual([t.layer(), dots.length], [null, 0]);
  await t.close();
});

test("com a aba oculta nenhum quadro é pedido; ao voltar, continua de onde parou", async () => {
  const s = await mount(chain());
  await s.pick("Ligar o fluxo animado");
  await run(350);
  const at = dots.at(-1)[0];
  const hide = (hidden) => lib.act(async () => {
    Object.defineProperty(document, "hidden", { value: hidden, configurable: true });
    document.dispatchEvent(new win.Event("visibilitychange"));
  });
  await hide(true);
  assert.equal(frames.size, 0);
  // A cena muda com a aba oculta: também não acorda.
  await s.change();
  assert.equal(frames.size, 0);
  clock += 60_000;
  await hide(false);
  dots = [];
  await run(50);
  assert.ok(Math.abs(dots[0][0] - at) < 25, `${dots[0][0]} perto de ${at}`);
  await s.close();
});

test("a camada acompanha a edição e dorme sem setas", async () => {
  const s = await mount(chain());
  await s.pick("Ligar o fluxo animado");
  await run(200);
  s.scene.elements = freeze([box("a", 0)]);
  await s.change();
  dots = [];
  await run(500);
  assert.deepEqual([dots.length, frames.size], [0, 0]);
  s.scene.elements = freeze([box("a", 0), box("b", 200), arrow("ab", "a", "b", 80, 120, { y: 333 })]);
  await s.change();
  await run(500);
  assert.ok(dots.length > 0 && dots.every(([, y]) => y === 333));
  await s.close();
});

test("na apresentação só correm as setas do slide, e um slide sem setas não impede de ligar", async () => {
  const slide = (id, x, width) => ({ ...box(id, x), type: "frame", y: -50, width, height: 100 });
  const elements = freeze([slide("um", -10, 400), slide("dois", 1000, 300), box("a", 0), box("b", 200), arrow("ab", "a", "b", 80, 120, { frameId: "um" }), arrow("fora", "a", "b", 80, 120, { y: 500 })]);
  const s = await mount(elements, { slideId: "dois" });
  await s.pick("Ligar o fluxo animado");
  await run(500);
  assert.deepEqual([dots.length, s.notices.length], [0, 0]);
  await s.render({ slideId: "um" });
  await run(500);
  assert.ok(dots.length > 0 && dots.every(([, y]) => y === 20));
  await s.close();
});

test("entrada hostil de quem edita pelo link: a camada não quebra nem trava, e diz por que não anima", async () => {
  const odd = freeze([
    arrow("nan", "a", "b", 0, 10, { points: [[0, 0], [NaN, 1]] }),
    arrow("nada", "a", "b", 0, 10, { points: "x" }),
    arrow("longe", "a", "b", 0, 10, { points: [[0, 0], [1e300, 0]] }),
    { id: "t", type: "rectangle", x: "0", y: null, width: {}, height: 9, customData: "x", versionNonce: "abc" },
  ]);
  const s = await mount(odd);
  await s.pick("Ligar o fluxo animado");
  assert.match(s.notices.at(-1), /Não há setas/);
  await s.pick("Pulso a partir daqui");
  assert.match(s.notices.at(-1), /Não há setas/);
  await s.close();

  // Um milhão de pontos numa seta, e milhares de setas: recusadas sem percorrer o traço.
  const heavy = [arrow("m", "a", "b", 0, 10, { points: Array.from({ length: 1_000_000 }, (_, i) => [i % 900, i % 500]) })];
  const crowd = Array.from({ length: 20_000 }, (_, i) => arrow(`e${i}`, `n${i}`, `n${i + 1}`, i, 50));
  for (const [elements, options] of [[heavy, {}], [crowd, {}], [[...heavy, { ...box("s", 0), type: "frame", width: 900, height: 600 }], { slideId: "s" }]]) {
    const h = await mount(elements, options);
    const start = process.hrtime.bigint();
    await h.pick("Ligar o fluxo animado");
    await h.pick("Pulso a partir daqui");
    const took = Number(process.hrtime.bigint() - start) / 1e6;
    assert.match(h.notices.at(-1), /demais/);
    // Na apresentação a camada pode ficar ligada, para os outros slides, mas dorme.
    dots = [];
    await run(200);
    assert.equal(!!h.layer(), "slideId" in options);
    assert.deepEqual([dots.length, frames.size], [0, 0]);
    assert.ok(took < 1500, `${took.toFixed(0)} ms`);
    await h.close();
  }
  // O desenho cresce com o fluxo já ligado: a camada para em vez de travar.
  const g = await mount(chain());
  await g.pick("Ligar o fluxo animado");
  g.scene.elements = crowd;
  await g.change();
  dots = [];
  await run(500);
  assert.deepEqual([dots.length, frames.size], [0, 0]);
  await g.close();
});
