import assert from "node:assert/strict";
import test from "node:test";

import { afterFailure, type Session } from "./sessionState.ts";

const inside = { state: "in", me: {} } as Session;

test("servidor fora do ar não tira ninguém de dentro", () => {
  for (const status of [0, 404, 429, 500, 502, 503, 504]) assert.equal(afterFailure(inside, status), inside, String(status));
});

test("401 e 403 falam da sessão, e valem para quem está dentro", () => {
  assert.deepEqual(afterFailure(inside, 401), { state: "out" });
  assert.deepEqual(afterFailure(inside, 403), { state: "denied" });
});

test("quem ainda não entrou vê as páginas públicas quando a API falha", () => {
  for (const now of [{ state: "loading" }, { state: "out" }] as Session[]) {
    for (const status of [0, 401, 502]) assert.deepEqual(afterFailure(now, status), { state: "out" });
  }
});
