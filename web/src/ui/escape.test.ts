import assert from "node:assert/strict";
import { test } from "node:test";

import { pushEscape } from "./escape.ts";

test("só a janela aberta por último responde ao Esc", () => {
  const share = pushEscape();
  assert.equal(share.isTop(), true);
  const confirm = pushEscape();
  assert.equal(share.isTop(), false, "a de trás não pode fechar junto");
  assert.equal(confirm.isTop(), true);
  confirm.leave();
  assert.equal(share.isTop(), true, "fechada a pergunta, a de trás volta a responder");
  share.leave();
});

test("sair fora de ordem não derruba quem ficou", () => {
  const a = pushEscape();
  const b = pushEscape();
  const c = pushEscape();
  b.leave();
  b.leave();
  assert.equal(c.isTop(), true);
  c.leave();
  assert.equal(a.isTop(), true);
  a.leave();
});
