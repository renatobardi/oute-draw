// #492: o worker de recorte das fontes não pode carregar o app (worker-chunks.mjs).
import assert from "node:assert/strict";
import { basename } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { strayModules, workerGroup, workerModules } from "../worker-chunks.mjs";

const library = fileURLToPath(new URL("../node_modules/@excalidraw/excalidraw/dist/prod/", import.meta.url));

test("o worker importa só pedaços da biblioteca, e o grupo põe cada um num pedaço próprio", () => {
  const modules = [...workerModules()];
  assert.ok(modules.length > 1);
  for (const file of modules) assert.ok(file.startsWith(library), file);
  const { name, includeDependenciesRecursively } = workerGroup();
  assert.equal(includeDependenciesRecursively, false);
  for (const file of modules) {
    const own = basename(file, ".js");
    assert.equal(name(file), own === "subset-worker.chunk" ? null : own);
  }
  assert.equal(name(`${library}index.js`), null);
});

test("um módulo do app alcançado pelo worker é acusado", () => {
  const chunk = (imports, moduleIds) => ({ imports, moduleIds });
  const bundle = {
    "w.js": chunk(["lib.js"], [`${library}subset-worker.chunk.js`]),
    "lib.js": chunk(["rt.js"], [`${library}chunk-A.js`]),
    "rt.js": chunk([], ["\0rolldown/runtime.js"]),
  };
  assert.deepEqual(strayModules(bundle, "w.js"), []);
  bundle["rt.js"] = chunk(["app.js"], ["\0rolldown/runtime.js"]);
  bundle["app.js"] = chunk([], ["/app/src/engine/index.ts"]);
  assert.deepEqual(strayModules(bundle, "w.js"), ["app.js: /app/src/engine/index.ts"]);
});
