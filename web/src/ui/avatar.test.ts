import assert from "node:assert/strict";
import test from "node:test";

import { setWorkspace } from "../workspace.ts";
import { AVATAR_COLORS, GRID, avatarColorCss, avatarUrl, generated, hasPicture } from "./avatar.ts";

test("desenho gerado: o mesmo identificador dá sempre o mesmo desenho, espelhado", () => {
  const a = generated("94967682-12c2-4128-a1da-21921c62b606");
  assert.deepEqual(a, generated("94967682-12c2-4128-a1da-21921c62b606"));
  assert.equal(a.cells.length, GRID * GRID);
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) assert.equal(a.cells[y * GRID + x], a.cells[y * GRID + (GRID - 1 - x)]);
});

test("desenho gerado: pessoas diferentes têm desenhos diferentes e nenhum sai vazio", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const g = generated(`pessoa-${i}`);
    assert.ok(g.cells.filter(Boolean).length >= 3, `pessoa-${i} quase vazio`);
    assert.ok(AVATAR_COLORS.some((c) => c.key === g.color));
    seen.add(g.cells.map((c) => (c ? 1 : 0)).join(""));
  }
  assert.ok(seen.size > 150, `só ${seen.size} desenhos em 200`);
  assert.ok(generated("").cells.some(Boolean));
});

test("cores: a chave desconhecida não vira estilo; o endereço da figura escapa o identificador", () => {
  assert.equal(avatarColorCss(""), undefined);
  // @ts-expect-error entrada hostil: uma chave que o servidor nunca manda
  assert.equal(avatarColorCss("url(javascript:alert(1))"), undefined);
  // A figura é servida dentro do workspace aberto; sem workspace não há endereço (o avatar cai nas iniciais).
  setWorkspace(null);
  assert.equal(avatarUrl("a/../b?x", 3), "");
  setWorkspace("time-teste");
  assert.equal(avatarUrl("a/../b?x", 3), "/api/w/time-teste/users/a%2F..%2Fb%3Fx/avatar?v=3");
  setWorkspace(null);
  assert.deepEqual(["initials", "generated", "gravatar", "github", "upload"].map((k) => hasPicture(k as never)), [false, false, true, true, true]);
});
