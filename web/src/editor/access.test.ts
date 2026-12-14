import assert from "node:assert/strict";
import { test } from "node:test";

import { RoomAccess } from "./access.ts";

const EDITS = ["update", "doc", "doc-cursor"];
const OPEN = ["pointer", "call", "rtc", "doc-sync"];

test("só quem edita muda o desenho e o documento; o resto é de todos", () => {
  const room = new RoomAccess();
  room.hello([
    { id: "ana", canEdit: true },
    { id: "leitor", canEdit: false },
  ]);
  for (const type of EDITS) {
    assert.equal(room.accepts("ana", type), true, type);
    assert.equal(room.accepts("leitor", type), false, type);
    assert.equal(room.accepts("desconhecido", type), false, type);
  }
  for (const type of OPEN) assert.equal(room.accepts("leitor", type), true, type);
});

test("a lista acompanha quem entra, quem sai e a reconexão", () => {
  const room = new RoomAccess();
  room.hello([]);
  room.join({ id: "bia", canEdit: true });
  room.join({ id: "leitor", canEdit: false });
  assert.equal(room.accepts("bia", "doc"), true);
  assert.equal(room.accepts("leitor", "doc"), false);
  room.leave("bia");
  assert.equal(room.accepts("bia", "doc"), false);
  room.join({ id: "bia", canEdit: true });
  room.hello([{ id: "caio", canEdit: true }]);
  assert.equal(room.accepts("bia", "update"), false);
  assert.equal(room.accepts("caio", "update"), true);
});
