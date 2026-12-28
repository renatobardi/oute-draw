import assert from "node:assert/strict";
import { test } from "node:test";

import { reviewFailureText, reviewSummary } from "./review.ts";

const made = (n: number) => Array.from({ length: n }, () => ({}) as never);

test("o aviso diz quantos comentários nasceram e quantos achados já estavam em aberto", () => {
  assert.equal(reviewSummary({ created: [], skipped: 0 }), "Revisão feita: nenhum achado.");
  assert.equal(reviewSummary({ created: made(1), skipped: 0 }), "Revisão feita: 1 comentário novo.");
  assert.equal(reviewSummary({ created: made(2), skipped: 1 }), "Revisão feita: 2 comentários novos; 1 achado já estava em aberto.");
  assert.equal(reviewSummary({ created: [], skipped: 2 }), "Revisão feita: 2 achados já estão em aberto nos comentários.");
});

test("cada recusa da revisão tem texto próprio, e o 403 diz quem pode", () => {
  const texts = [402, 403, 422, 429, 501, 502, 500].map((s) => reviewFailureText(s));
  assert.equal(new Set(texts).size, texts.length);
  assert.match(reviewFailureText(403), /edita/);
  assert.match(reviewFailureText(422, true), /não vale para a raia/);
  assert.match(reviewFailureText(0), /Não foi possível/);
});
