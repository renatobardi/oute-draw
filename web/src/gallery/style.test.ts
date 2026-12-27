// Estilo escolhido junto do modelo (#418): o código sai com o estilo e continua válido.
import assert from "node:assert/strict";
import { before, test } from "node:test";

import { parseCode } from "../dsl/index.ts";
import { loadBrands, loadClouds } from "../dsl/packs.ts";
import { STYLE_PRESETS } from "../dsl/presets.ts";
import { MODELS } from "../models/index.ts";
import { CODE_STYLES, describeStyle, styleBlocked, styledCode } from "./style.ts";

before(async () => {
  await loadBrands();
  await loadClouds().catch(() => undefined);
});

test("o Alto contraste não entra: a paleta dele não cabe no código", () => {
  assert.ok(STYLE_PRESETS.some((p) => p.palette));
  assert.ok(CODE_STYLES.every((p) => !p.palette));
  assert.ok(CODE_STYLES.length >= 5);
});

test("todo modelo por código, com cada estilo pronto, continua válido e leva as cinco chaves do estilo", () => {
  const withCode = MODELS.filter((m) => m.code !== undefined);
  assert.ok(withCode.length >= 1);
  for (const m of withCode) {
    for (const preset of CODE_STYLES) {
      const code = styledCode(m, preset)!;
      const parsed = parseCode(code);
      assert.deepEqual(parsed.errors, [], `${m.id} + ${preset.id}`);
      for (const key of ["color", "finish", "font", "connector", "text"] as const) assert.equal(parsed.diagram.style?.[key], preset.style[key], `${m.id} + ${preset.id}: ${key}`);
    }
  }
});

test("sem estilo escolhido o código sai como está; modelo sem código não tem código", () => {
  const m = MODELS.find((x) => x.code !== undefined)!;
  assert.equal(styledCode(m, undefined), m.code);
  const hand = { ...m, code: undefined, elements: () => [] } as unknown as typeof m;
  assert.equal(styledCode(hand, CODE_STYLES[0]), undefined);
});

test("a escolha de estilo só fica desligada em modelo de elementos, com o motivo", () => {
  const m = MODELS.find((x) => x.code !== undefined)!;
  assert.equal(styleBlocked(m), null);
  const hand = { ...m, code: undefined, elements: () => [] } as unknown as typeof m;
  assert.match(styleBlocked(hand)!, /sem código/);
});

test("cada estilo pronto tem a frase das cinco chaves", () => {
  for (const p of CODE_STYLES) assert.equal(describeStyle(p).split(", ").length, 5, p.id);
});
