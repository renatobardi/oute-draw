import assert from "node:assert/strict";
import test from "node:test";

import { actionText, detailText, targetText, type AuditEvent } from "./auditText.ts";

const event = (over: Partial<AuditEvent>): AuditEvent => ({ id: "1", at: "2026-12-23T10:00:00Z", action: "scene.trashed", actor: "Ana", actorEmail: "", targetKind: "scene", targetId: "3f2a1b9c-0000-4000-8000-000000000000", target: "Fluxo", detail: {}, ip: "192.0.2.1", ...over });

test("a ação, o detalhe e o alvo saem em português", () => {
  assert.equal(actionText(event({})), "Moveu o desenho para a lixeira");
  assert.equal(actionText(event({ action: "ai.switched", detail: { on: false } })), "Desligou a IA no workspace");
  assert.equal(actionText(event({ action: "ai.switched", detail: { on: true } })), "Ligou a IA no workspace");
  assert.equal(detailText(event({ action: "link.created", detail: { mode: "edit", password: true } })), "para editar, com senha");
  assert.equal(detailText(event({ action: "link.created", detail: { mode: "view", password: false } })), "só para ver");
  assert.equal(detailText(event({ action: "member.role_changed", detail: { from: "viewer", to: "owner" } })), "de Leitor para Dono");
  assert.equal(detailText(event({ action: "invite.created", detail: { role: "admin" } })), "como Admin");
  assert.equal(detailText(event({ action: "token.created", detail: { scopes: ["read", "write"] } })), "escopos: read, write");
  assert.equal(actionText(event({ action: "oauth.authorized" })), "Autorizou a conexão de um aplicativo");
  assert.equal(detailText(event({ action: "oauth.authorized", detail: { scopes: ["read", 3, "<b>"] } })), "escopos: read, <b>");
  assert.equal(targetText(event({ targetKind: "client", target: "" })), "Aplicativo 3f2a1b9c");
  assert.equal(targetText(event({})), "Fluxo");
  assert.equal(targetText(event({ target: "" })), "Desenho 3f2a1b9c");
  assert.equal(targetText(event({ targetKind: "user", target: "" })), "Pessoa removida");
  assert.equal(targetText(event({ targetKind: "", target: "" })), "");
});

test("o que a tela não conhece, ou veio malformado, não quebra nem vira outra coisa", () => {
  for (const action of ["constructor", "__proto__", "toString", "", "outra.acao"]) assert.equal(actionText(event({ action })), action);
  for (const detail of [null, undefined, [], { role: 3 }, { role: {} }, { scopes: "read" }, { mode: "<b>" }, { from: "viewer" }] as unknown as AuditEvent["detail"][])
    for (const action of ["link.created", "invite.created", "member.role_changed", "token.created", "ai_key.saved", "ai.switched"]) {
      assert.equal(typeof detailText(event({ action, detail })), "string");
      assert.equal(typeof actionText(event({ action, detail })), "string");
    }
  assert.equal(detailText(event({ action: "invite.created", detail: { role: "constructor" } })), "como constructor");
  assert.equal(targetText(event({ targetKind: "constructor", target: "", targetId: undefined as unknown as string })), "constructor ");
});

test("a ação de um agente aparece como feita por agente, a da pessoa não", () => {
  for (const action of ["scene.trashed", "scene.restored", "scene.purged"]) {
    assert.equal(detailText(event({ action, detail: { via: "api", token: "t1" } })), "por agente (token de API)");
    assert.equal(detailText(event({ action, detail: {} })), "");
  }
  // O valor tem de ser exatamente "api": o que vier de outro jeito não vira "por agente".
  for (const via of ["API", "web", "", 1, null, {}, ["api"]]) assert.equal(detailText(event({ detail: { via } })), "");
  assert.equal(detailText(event({ action: "scene.trashed", detail: { via: "<b>api</b>" } })), "");
});
