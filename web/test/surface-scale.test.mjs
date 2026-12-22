// Sombra e raio seguem a regra de docs/design/ds-draw.md ("Sombra" e "Raio"): nada de sombra ou raio
// escrito à mão fora das exceções listadas ali, e `shadow-md` só no marcador de comentário.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const src = new URL("../src/", import.meta.url);
const files = readdirSync(src, { recursive: true }).filter((p) => /\.tsx$/.test(p) && !/\.test\.tsx$/.test(p));
const find = (re) => files.flatMap((p) => [...readFileSync(new URL(p, src), "utf8").matchAll(re)].map((m) => `${p}: ${m[0]}`));

test("sombra escrita à mão só nas três exceções", () => {
  const found = find(/shadow-\[[^\]]+\]/g).map((hit) => hit.split(":")[0]).sort();
  assert.deepEqual(found, ["editor/Editor.tsx", "pages/Home.tsx", "ui/components.tsx"]);
});

test("`shadow-md` só no marcador de comentário; nada acima de `shadow-lg`", () => {
  assert.deepEqual(find(/(?<![\w-])shadow-md(?![\w-])/g), ["editor/Comments.tsx: shadow-md"]);
  assert.deepEqual(find(/(?<![\w:-])shadow-(?:xl|2xl)(?![\w-])/g), []);
});

test("raio escrito à mão só no marcador de comentário", () => {
  const found = find(/rounded(?:-[trblxyse]{1,2})?-\[[^\]]+\]/g);
  assert.ok(found.length > 0 && found.every((hit) => hit.startsWith("editor/Comments.tsx:")), found.join("\n"));
});
