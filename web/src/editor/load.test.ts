import assert from "node:assert/strict";
import { test } from "node:test";

import { startLoad } from "./load.ts";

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
  const out = startLoad({ scene, library: async () => ["item"], brands: never }, true);
  void out.brands.then(() => (brandsDone = true));
  assert.deepEqual(await soon(out.ready), ["cena", ["item"]]);
  assert.equal(brandsDone, false);
});

test("o pacote que falha não derruba o editor", async () => {
  const out = startLoad({ scene, library: async () => [], brands: () => Promise.reject(new Error("sem rede")) }, true);
  assert.deepEqual(await out.ready, ["cena", []]);
  await assert.doesNotReject(out.brands);
});

test("a biblioteca que falha abre vazia; a cena que falha recusa", async () => {
  const lost = () => Promise.reject(new Error("caiu"));
  assert.deepEqual(await soon(startLoad({ scene, library: lost, brands: never }, true).ready), ["cena", []]);
  await assert.rejects(soon(startLoad({ scene: lost, library: async () => [], brands: never }, true).ready), /caiu/);
});

test("convidado não pede biblioteca nem marcas", async () => {
  const no = (): never => assert.fail("não devia ser chamado");
  const out = startLoad({ scene, library: no, brands: no }, false);
  assert.deepEqual(await out.ready, ["cena", []]);
  await out.brands;
});
