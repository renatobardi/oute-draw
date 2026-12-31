// A troca de trechos numa abertura só: o texto e os avisos são os de ler, trocar, gravar e ler de novo, um passo de cada
// vez. A mudança não: a troca deixa como está gravado o que a gravação escreve de novo, ou recusa (editKeeps.test.ts).
import assert from "node:assert/strict";
import { test } from "node:test";

import * as Y from "yjs";

import { DOC_FIELD } from "../document/schema.ts";
import { applyMarkdown } from "./applyMarkdown.ts";
import { documentForAgent } from "./document.ts";
import { editDocument, type Replace } from "./editDocument.ts";

const written = (markdown: string) => {
  const answer = applyMarkdown([], markdown);
  assert.ok("state" in answer, JSON.stringify(answer));
  return answer.state;
};
/** Troca a primeira ocorrência, como o servidor faz com a única. */
const swap =
  (old: string, fresh: string): Replace =>
  (markdown) =>
    markdown.trim() === "" ? { empty: true } : markdown.includes(old) ? { text: markdown.replace(old, fresh), edits: [{ old, new: fresh }] } : { refused: { edit: 1, count: 0 } };

const TEXT = "# Título\n\num **dois** três\n\n- item a\n- item b\n\n| a | b |\n|---|---|\n| c | d |\n";

test("a troca numa abertura só dá o texto que os três passos dão", () => {
  const stored = [written(TEXT)];
  const before = documentForAgent(stored).markdown;
  for (const [old, fresh] of [
    ["dois", "DOIS"],
    ["- item b", "- item b\n- item c"],
    ["um **dois** três", ""],
    ["item a", "item A"],
  ]) {
    const steps = applyMarkdown(stored, before.replace(old, fresh));
    assert.ok("state" in steps);
    const answer = editDocument(stored, swap(old, fresh));
    assert.ok("state" in answer, JSON.stringify(answer));
    assert.equal(answer.markdown, documentForAgent([steps.state]).markdown, `${old} por ${fresh}`);
    assert.equal(documentForAgent([...stored, answer.update as Uint8Array]).markdown, answer.markdown, "o registro que se soma leva ao texto da resposta");
    assert.equal(documentForAgent([answer.state as Uint8Array]).markdown, answer.markdown, "e o estado também");
    assert.deepEqual(answer.warnings, steps.warnings);
  }
});

test("o que uma pessoa digita noutro parágrafo ao mesmo tempo fica", () => {
  const stored = [written("um\n\ndois\n")];
  const answer = editDocument(stored, swap("um", "um do agente"));
  assert.ok("state" in answer);
  const person = new Y.Doc();
  Y.applyUpdate(person, stored[0]);
  const text = (person.getXmlFragment(DOC_FIELD).get(1) as Y.XmlElement).get(0) as Y.XmlText;
  const before = Y.encodeStateVector(person);
  text.insert(4, " e da pessoa");
  const typed = Y.encodeStateAsUpdate(person, before);
  assert.equal(documentForAgent([...stored, answer.update as Uint8Array, typed]).markdown, "um do agente\n\ndois e da pessoa\n");
});

test("o que não dá para trocar volta como o servidor disse, e nada é mudado", () => {
  const stored = [written(TEXT)];
  assert.deepEqual(editDocument(stored, swap("não está", "x")), { refused: { edit: 1, count: 0 } });
  assert.deepEqual(editDocument([], swap("um", "x")), { empty: true });
  assert.deepEqual(editDocument([new Uint8Array([9, 9, 9, 9])], swap("um", "x")), { unreadable: true });
  // O texto que resulta passa pela conversão de sempre: o que ela recusa é recusado aqui.
  const deep = editDocument(stored, swap("# Título", `${">".repeat(30)} fundo`));
  assert.ok("problem" in deep, JSON.stringify(deep));
  // Um registro estragado ao lado: a troca é feita no que se lê, e a resposta avisa.
  const beside = editDocument([...stored, new Uint8Array([9, 9, 9, 9])], swap("dois", "DOIS"));
  assert.ok("state" in beside && beside.damaged === true);
});

test("o que não se leria de volta não é mudado, mesmo cabendo no texto", () => {
  const stored = [written(TEXT)];
  // Cada linha da tabela é lida com a largura da mais larga: 200 linhas de 30.000 letras passam do que um agente lê.
  const table = `\n\n| ${"x".repeat(30_000)} |\n|---|\n${"| y |\n".repeat(200)}\n`;
  assert.deepEqual(editDocument(stored, swap("um **dois** três", table)), applyMarkdown(stored, documentForAgent(stored).markdown.replace("um **dois** três", table)));
  assert.deepEqual(editDocument(stored, swap("um **dois** três", table)), { tooLarge: true });
});
