import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { afterIcons, startLoad } from "./load.ts";

const never = () => new Promise<void>(() => undefined);
const scene = async () => "cena";
// Se o desenho voltar a esperar o pacote, o teste falha em vez de ficar pendurado.
const soon = async <T>(p: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("esperou o pacote de marcas")), 2000)))]);
  } finally {
    clearTimeout(timer);
  }
};

test("o desenho fica pronto com o pacote de marcas ainda por chegar", async () => {
  let brandsDone = false;
  const out = startLoad({ scene, library: async () => ["item"], icons: never }, true);
  void out.icons.then(() => (brandsDone = true));
  assert.deepEqual(await soon(out.ready), ["cena", ["item"]]);
  assert.equal(brandsDone, false);
});

test("o pacote que falha não derruba o editor", async () => {
  const out = startLoad({ scene, library: async () => [], icons: () => Promise.reject(new Error("sem rede")) }, true);
  assert.deepEqual(await out.ready, ["cena", []]);
  await assert.doesNotReject(out.icons);
});

test("a biblioteca que falha abre vazia; a cena que falha recusa", async () => {
  const lost = () => Promise.reject(new Error("caiu"));
  assert.deepEqual(await soon(startLoad({ scene, library: lost, icons: never }, true).ready), ["cena", []]);
  await assert.rejects(soon(startLoad({ scene: lost, library: async () => [], icons: never }, true).ready), /caiu/);
});

test("convidado não pede biblioteca nem marcas", async () => {
  const no = (): never => assert.fail("não devia ser chamado");
  const out = startLoad({ scene, library: no, icons: no }, false);
  assert.deepEqual(await out.ready, ["cena", []]);
  await out.icons;
});

test("o pedido que espera o pacote de marcas conta como esperando até ele chegar", async () => {
  let arrive = () => {};
  let waiting = 0;
  let ran = 0;
  const icons = new Promise<void>((resolve) => (arrive = resolve));
  const count = (delta: number) => (waiting += delta);
  const first = afterIcons(icons, count, () => ran++);
  const second = afterIcons(icons, count, () => ran++);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([waiting, ran], [2, 0]);
  arrive();
  await Promise.all([first, second]);
  assert.deepEqual([waiting, ran], [0, 2]);
});

test("o pedido que falha deixa de contar como esperando", async () => {
  let waiting = 0;
  const failed = afterIcons(Promise.resolve(), (delta) => (waiting += delta), () => {
    throw new Error("não repintou");
  });
  await assert.rejects(failed, /não repintou/);
  assert.equal(waiting, 0);
});

// O editor não roda no Node: o teste confere a ligação entre a espera e o aviso do painel.
test("a troca de estilo espera por afterIcons, e o painel recebe a espera", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const editor = read("./Editor.tsx");
  assert.match(editor, /afterIcons\(icons\.current, \(delta\) => setStyleWaiting\(\(n\) => n \+ delta\)/);
  assert.match(editor, /<DiagramStylePanel [^>]*waiting=\{styleWaiting > 0\}/);
  assert.match(read("./DiagramStylePanel.tsx"), /\{waiting && /);
});

// Um Ctrl+Z desfaz a troca de estilo pronto inteira: o painel faz um só pedido e o motor aplica
// todos os retoques numa só captura do histórico.
test("estilo pronto: um pedido só, e uma captura só no histórico", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  assert.match(read("./DiagramStylePanel.tsx"), /STYLE_PRESETS\.map[\s\S]*onChange\(\{ \.\.\.preset\.style, \.\.\.palette \}\)/);
  const engine = read("../engine/excalidraw.tsx");
  const patch = engine.slice(engine.indexOf("patchElements(patches, files) {"), engine.indexOf("setTool(tool"));
  assert.equal(patch.match(/updateScene\(/g)?.length, 1);
  assert.match(patch, /CaptureUpdateAction\.IMMEDIATELY/);
});
