import assert from "node:assert/strict";
import { test } from "node:test";

import { callClock, expiryLabel, people, popoverTop } from "./labels.ts";

test("o tempo da chamada passa de mm:ss para h:mm:ss", () => {
  assert.equal(callClock(0), "00:00");
  assert.equal(callClock(252_999), "04:12");
  assert.equal(callClock(3_723_000), "1:02:03");
  assert.equal(callClock(-5_000), "00:00");
});

test("pessoa no singular e no plural", () => {
  assert.equal(people(1), "1 pessoa");
  assert.equal(people(3), "3 pessoas");
});

test("validade do link: sem validade, expirado e dias que faltam", () => {
  const now = Date.parse("2030-01-10T12:00:00Z");
  assert.equal(expiryLabel(null, now), "sem validade");
  assert.equal(expiryLabel(undefined, now), "sem validade");
  assert.equal(expiryLabel("2030-01-10T11:59:59Z", now), "expirado");
  assert.equal(expiryLabel("2030-01-10T18:00:00Z", now), "expira em 1 dia");
  assert.equal(expiryLabel("2030-01-17T00:00:00Z", now), "expira em 7 dias");
});

test("a caixa flutuante não passa das bordas da janela", () => {
  assert.equal(popoverTop(200, 300, 800), 200);
  assert.equal(popoverTop(700, 420, 800), 368);
  assert.equal(popoverTop(-40, 300, 800), 12);
  assert.equal(popoverTop(300, 900, 800), 12);
});

test("o convidado sai marcado na presença, uma vez só", async () => {
  const { initials, peerLabel } = await import("./labels.ts");
  assert.equal(peerLabel({ name: "Ana", guest: true }), "Ana (convidado)");
  assert.equal(peerLabel({ name: "Ana (convidado)", guest: true }), "Ana (convidado)");
  assert.equal(peerLabel({ name: "Ana", guest: false }), "Ana");
  assert.equal(peerLabel({ name: "Ana" }), "Ana");
  // Só o `true` do servidor marca: um valor qualquer não.
  assert.equal(peerLabel({ name: "Ana", guest: "false" as never }), "Ana");
  assert.equal(initials("ana souza (convidado)"), "AS");
  assert.equal(initials("  "), "");
  assert.equal(initials("😀 x y"), "😀X");
});

test("ao lado do selo o nome não repete a marca; sem o selo, sai como veio", async () => {
  const { besideBadge } = await import("./labels.ts");
  assert.equal(besideBadge({ authorName: "Ana (convidado)", guest: true }), "Ana");
  assert.equal(besideBadge({ authorName: "Ana", guest: true }), "Ana");
  // Quem não é convidado, ou não se sabe se é: nada some do nome.
  for (const guest of [false, null, undefined]) assert.equal(besideBadge({ authorName: "Ana (convidado)", guest }), "Ana (convidado)");
});
