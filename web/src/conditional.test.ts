import assert from "node:assert/strict";
import { test } from "node:test";

import { ifNoneMatch, readAnswer } from "./conditional.ts";
import { swap } from "./pages/workspace/autoRefresh.ts";

const res = (status: number, etag?: string) => ({ status, headers: { get: (name: string) => (name === "ETag" ? (etag ?? null) : null) } });

test("o ETag fica com o dado, e o 304 devolve o mesmo dado sem ler o corpo", async () => {
  assert.deepEqual(ifNoneMatch(undefined), {});
  assert.deepEqual(ifNoneMatch([]), {});
  const list = await readAnswer(res(200, '"a"'), undefined, async () => [{ id: "1" }]);
  assert.deepEqual(ifNoneMatch(list), { "If-None-Match": '"a"' });
  const again = await readAnswer(res(304, '"a"'), list, async () => assert.fail("304 não tem corpo"));
  assert.equal(again, list);
});

test("não troca o estado quando nada mudou, e larga a resposta que ficou velha", () => {
  const had = [1];
  assert.equal(swap(had, had)(had), had);
  const next = [2];
  assert.equal(swap(had, next)(had), next);
  const newer = [3];
  assert.equal(swap(had, next)(newer), newer);
  assert.equal(swap<number[] | null>(had, next)(null), null);
});
