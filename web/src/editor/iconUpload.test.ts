import assert from "node:assert/strict";
import { test } from "node:test";

import { uploadError } from "./iconUpload.ts";

const refused = (status: number, message = "") => Object.assign(new Error(message), { status });

test("cada recusa do envio tem a sua mensagem", () => {
  for (const [e, want] of [
    [refused(400, "the icon needs a name with letters or numbers"), /letras ou números/],
    [refused(400, "the SVG uses text, clipping, masks or patterns"), /texto, recorte, máscara ou padrão/],
    [refused(400, "the SVG takes too much to draw"), /pesado demais/],
    [refused(400, "not a usable SVG"), /não é um SVG com desenho/],
    [refused(409), /com esse nome/],
    [refused(413), /64 KB/],
    [refused(422), /está cheia/],
    [refused(503), /Tente de novo/],
    [refused(403, "Você não tem permissão para isso."), /não tem permissão/],
    [new Error("qualquer"), /Não foi possível enviar/],
  ] as const)
    assert.match(uploadError(e), want);
});
