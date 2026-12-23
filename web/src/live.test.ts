import assert from "node:assert/strict";
import { test } from "node:test";

import { liveProtocols } from "./live.ts";

// A forma que a RFC 6455 aceita num subprotocolo; fora dela o navegador nem abre a conexão.
const token = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

test("o nome e a prova cabem em subprotocolos, qualquer que seja o nome", () => {
  for (const name of ["Ana", "Convidado", "João da Silva", "名前 🙂", 'a", access.x', "a\r\nX: y", "\u0000", "?name=1&access=2", "é".repeat(60)]) {
    const list = liveProtocols(name, "1790000000.abc123");
    assert.ok(
      list.every((p) => token.test(p)),
      name,
    );
    assert.equal(new Set(list).size, list.length);
    const sent = list.find((p) => p.startsWith("name."))!.slice(5);
    assert.equal(Buffer.from(sent, "base64url").toString("utf8"), name);
  }
});

test("link sem senha não manda prova", () => {
  assert.deepEqual(liveProtocols("Ana", ""), ["oute-draw", "name.QW5h"]);
  assert.deepEqual(liveProtocols("Ana", "1.f"), ["oute-draw", "name.QW5h", "access.1.f"]);
});
