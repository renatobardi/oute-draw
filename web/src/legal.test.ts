import assert from "node:assert/strict";
import { test } from "node:test";

import { readLegal, versionLabel } from "./legal.ts";

test("lê o aceite de /api/me", () => {
  assert.deepEqual(readLegal({ version: "2026-12-23", accepted: true }), { version: "2026-12-23", accepted: true });
  assert.deepEqual(readLegal({ version: "2026-12-23", accepted: false }), { version: "2026-12-23", accepted: false });
  assert.equal(versionLabel("2026-12-23"), "23/12/2026");
});

test("servidor sem os documentos, ou de antes deles: nada a aceitar", () => {
  for (const raw of [undefined, null, "", 1, [], {}, { accepted: false }, { version: 20261223 }, { version: "<img src=x>" }, { version: "2026-12-23\n<b>" }]) assert.equal(readLegal(raw), null);
});

test("só `true` conta como aceito", () => {
  for (const accepted of [undefined, null, 1, "true", {}]) assert.equal(readLegal({ version: "2026-12-23", accepted })?.accepted, false);
});
