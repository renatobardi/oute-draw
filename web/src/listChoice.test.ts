import assert from "node:assert/strict";
import { test } from "node:test";

import { backTarget } from "./backTarget.ts";
import { SCENE_SORTS, appPath, parseRoute, type ListChoice, type Page } from "./workspace.ts";

const OWNER = "11111111-1111-4111-8111-111111111111";
const COL = "22222222-2222-4222-8222-222222222222";

const read = (address: string): Page => {
  const url = new URL(address, "https://draw.test");
  const route = parseRoute(url.pathname, url.search);
  assert.equal(route.kind, "workspace");
  return (route as { page: Page }).page;
};

type ListPage = Extract<Page, { kind: "all" | "none" | "trash" | "collection" }>;

/** Cada tela de desenhos com cada ordem e cada filtro que ela tem. */
const everyChoice = (): ListPage[] => {
  const out: ListPage[] = [];
  const screens: ListPage[] = [{ kind: "all" }, { kind: "none" }, { kind: "trash" }, { kind: "collection", id: COL }];
  for (const screen of screens)
    for (const sort of [undefined, ...SCENE_SORTS.filter((s) => s !== "updated")])
      for (const owner of [undefined, OWNER])
        for (const collection of screen.kind === "all" ? [undefined, "none", COL] : [undefined]) {
          const choice: ListChoice = { ...(sort && { sort }), ...(owner && { owner }), ...(collection && { collection }) };
          out.push(Object.keys(choice).length ? { ...screen, choice } : screen);
        }
  return out;
};

test("a ordem e o filtro vão no endereço e voltam dele", () => {
  const all = everyChoice();
  assert.equal(all.length, 60);
  for (const page of all) assert.deepEqual(read(appPath("time-a", page)), page, appPath("time-a", page));
  assert.equal(appPath("time-a", { kind: "all" }), "/w/time-a");
  assert.equal(appPath("time-a", { kind: "trash", choice: { sort: "name" } }), "/w/time-a/lixeira?sort=name");
});

test("abrir um desenho e voltar leva à mesma tela, com a mesma ordem e o mesmo filtro", () => {
  for (const page of everyChoice()) {
    // O desenho como essa tela o mostra.
    const scene = {
      collectionId: page.kind === "collection" ? page.id : page.kind === "none" ? null : COL,
      deletedAt: page.kind === "trash" ? "2026-12-27T10:00:00Z" : null,
    };
    // O histórico guarda uma cópia do estado.
    const state = structuredClone({ from: page });
    assert.deepEqual(backTarget(state, scene), page);
    assert.deepEqual(read(appPath("time-a", backTarget(state, scene))), page);
  }
});

test("o que não está na lista fica fora do endereço e do estado do histórico", () => {
  for (const search of ["?sort=x", "?sort=updated", "?sort=NAME", "?owner=abc", "?owner=none", "?owner=../../api", "?collection=abc", "?other=1", "?sort=%00"]) {
    assert.deepEqual(read(`/w/time-a${search}`), { kind: "all" }, search);
  }
  // O filtro por coleção é de "Todos"; e só as telas de desenhos levam ordem.
  assert.deepEqual(read(`/w/time-a/lixeira?collection=${COL}&sort=name`), { kind: "trash", choice: { sort: "name" } });
  assert.deepEqual(read(`/w/time-a/membros?sort=name&owner=${OWNER}`), { kind: "members" });
  for (const choice of ["x", 7, { sort: "x" }, { owner: {} }, { collection: ["a"] }, { sort: "name/../x" }]) {
    assert.deepEqual(backTarget({ from: { kind: "all", choice } }, null), { kind: "all" }, JSON.stringify(choice));
  }
});

test("coleção que já não vale: Todos, sem a ordem da outra tela", () => {
  const from = { kind: "collection", id: COL, choice: { sort: "name" } };
  assert.deepEqual(backTarget({ from }, { collectionId: null, deletedAt: null }), { kind: "all" });
});
