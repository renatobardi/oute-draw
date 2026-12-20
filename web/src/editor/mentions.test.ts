import assert from "node:assert/strict";
import { test } from "node:test";

import { activeMention, insertMention, mentionedIds, parts, suggest, type Member } from "./mentions.ts";

const bia: Member = { id: "1", name: "Bia Lima", email: "bia@oute.pro" };
const caio: Member = { id: "2", name: "Caio Souza", email: "caio@oute.pro" };
const ana: Member = { id: "3", name: "Ana Beatriz", email: "ana@oute.pro" };
const jose: Member = { id: "4", name: "José", email: "jose@oute.pro" };
const all = [bia, caio, ana, jose];

test("o @ abre a lista só no começo de uma palavra", () => {
  assert.deepEqual(activeMention("oi @bi", 6), { start: 3, query: "bi" });
  assert.deepEqual(activeMention("@", 1), { start: 0, query: "" });
  assert.deepEqual(activeMention("oi @Bia L", 9), { start: 3, query: "Bia L" });
  assert.equal(activeMention("escreva a@b.com", 15), null, "e-mail não é menção");
  assert.equal(activeMention("oi @bia\nlinha nova", 18), null, "quebra de linha fecha");
  assert.equal(activeMention("sem arroba", 10), null);
  assert.equal(activeMention("@" + "x".repeat(40), 41), null, "trecho longo demais fecha");
});

test("a lista acha pelo nome, pelo começo do e-mail e sem acento", () => {
  assert.deepEqual(suggest(all, "b", null).map((m) => m.id), ["1", "3"], "Bia (começa) antes de Ana Beatriz (palavra)");
  assert.deepEqual(suggest(all, "jose", null).map((m) => m.id), ["4"], "sem acento");
  assert.deepEqual(suggest(all, "CAIO", null).map((m) => m.id), ["2"], "sem diferença de caixa");
  assert.deepEqual(suggest(all, "", null, 2).map((m) => m.id), ["3", "1"], "vazio mostra os primeiros, no limite");
  assert.deepEqual(suggest(all, "zzz", null), []);
  assert.deepEqual(suggest(all, "bia", "1"), [], "a própria pessoa não aparece");
  assert.deepEqual(suggest([{ id: "9", name: "", email: "x@y" }], "", null), [], "sem nome não dá para mencionar");
});

test("escolher troca o trecho pelo nome inteiro e põe o cursor depois", () => {
  const pick = activeMention("Veja @bi agora", 8)!;
  const r = insertMention("Veja @bi agora", pick, 8, bia);
  assert.equal(r.text, "Veja @Bia Lima  agora");
  assert.equal(r.caret, "Veja @Bia Lima ".length);
});

test("só vale a menção cujo nome ainda está no texto", () => {
  assert.deepEqual(mentionedIds("Veja @Bia Lima e @Caio Souza", [bia, caio]), ["1", "2"]);
  assert.deepEqual(mentionedIds("Veja @Bia Lima", [bia, caio]), ["1"]);
  assert.deepEqual(mentionedIds("Veja Bia Lima", [bia]), [], "sem o @, apagou a menção");
  assert.deepEqual(mentionedIds("@Bia Lima @Bia Lima", [bia, bia]), ["1"], "sem repetir");
});

test("o texto é cortado nos @Nome, com o nome mais longo primeiro", () => {
  assert.deepEqual(parts("oi @Bia Lima, veja", [{ id: "1", name: "Bia Lima" }]), [
    { text: "oi ", mention: false },
    { text: "@Bia Lima", mention: true },
    { text: ", veja", mention: false },
  ]);
  assert.deepEqual(parts("@Ana e @Ana Beatriz", [{ id: "a", name: "Ana" }, { id: "b", name: "Ana Beatriz" }]).map((p) => p.text), ["@Ana", " e ", "@Ana Beatriz"]);
  assert.deepEqual(parts("sem nada", []), [{ text: "sem nada", mention: false }]);
  assert.deepEqual(parts("sem @Bia", [{ id: "1", name: "Bia" }]).filter((p) => p.mention).length, 1);
});

test("nome com caractere de expressão regular não quebra nem casa à toa", () => {
  const m = [{ id: "1", name: "A.(B)+" }];
  assert.deepEqual(parts("oi @A.(B)+ ok", m).map((p) => p.mention), [false, true, false]);
  assert.deepEqual(parts("oi @AxxBBB ok", m).map((p) => p.mention), [false]);
});
