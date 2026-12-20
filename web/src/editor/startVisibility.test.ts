import assert from "node:assert/strict";
import { test } from "node:test";

import { isBlank, showStartCard } from "./startVisibility.ts";

const open = { canEdit: true, bare: false, ai: true, engineReady: true, blank: true, closed: false, panelOpen: false, aiOpen: false };

test("o canvas só é vazio quando todo elemento foi apagado", () => {
  assert.equal(isBlank([]), true);
  assert.equal(isBlank([{ isDeleted: true }, { isDeleted: true }]), true);
  assert.equal(isBlank([{ isDeleted: true }, { isDeleted: false }]), false);
});

test("o cartão reaparece quando o canvas volta a ficar vazio, e some enquanto há desenho", () => {
  let blank = isBlank([]);
  assert.equal(showStartCard({ ...open, blank }), true);
  blank = isBlank([{ isDeleted: false }]);
  assert.equal(showStartCard({ ...open, blank }), false);
  blank = isBlank([{ isDeleted: true }]);
  assert.equal(showStartCard({ ...open, blank }), true, "apagou tudo: volta");
});

test("fechado, com painel ou diálogo de IA abertos, sem permissão de editar, sem IA ou em modo limpo, o cartão não aparece", () => {
  for (const off of [{ closed: true }, { panelOpen: true }, { aiOpen: true }, { canEdit: false }, { ai: false }, { bare: true }, { engineReady: false }]) {
    assert.equal(showStartCard({ ...open, ...off }), false, JSON.stringify(off));
  }
});
