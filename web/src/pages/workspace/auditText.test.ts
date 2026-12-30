import assert from "node:assert/strict";
import test from "node:test";

import { ACTION_OPTIONS, auditQuery, actionText, detailText, targetText, type AuditEvent } from "./auditText.ts";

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

// ---------------------------------------------------------------- filtros (#497)

const none = { action: "", actor: "", from: "", to: "" };
const local = (y: number, m: number, d: number) => new Date(y, m - 1, d).toISOString();

test("o pedido leva só o filtro preenchido", () => {
  assert.equal(auditQuery(none), "");
  assert.equal(auditQuery({ ...none, action: "link.created" }), "action=link.created");
  assert.equal(auditQuery({ ...none, actor: "a&b" }), "actor=a%26b");
});

test("o período vai do começo do dia 'de' ao fim do dia 'até', no fuso de quem olha", () => {
  const q = new URLSearchParams(auditQuery({ ...none, from: "2026-12-05", to: "2026-12-31" }));
  assert.equal(q.get("from"), local(2026, 12, 5));
  assert.equal(q.get("to"), local(2027, 1, 1), "o dia 'até' inteiro entra");
  assert.equal(new URLSearchParams(auditQuery({ ...none, to: "2026-02-28" })).get("to"), local(2026, 3, 1));
});

test("data pela metade, ou que não é data, fica fora do pedido", () => {
  // Enquanto se digita o ano, o campo de data passa por 0002, 0020 e 0202.
  for (const bad of ["0002-12-05", "0202-12-05", "1999-12-31", "2026-13-01", "2026-02-30", "12026-01-01", "ontem", "2026-12", "2026-12-05T10:00"]) {
    assert.equal(auditQuery({ ...none, from: bad, to: bad }), "", bad);
  }
});

// O que o servidor aceita em `from` e `to` (`auditFilter`, em internal/server/audit.go): um instante RFC 3339, do
// ano 2000 ao 9999 em UTC. `toISOString` escreve o ano 10000 como "+010000", que não é RFC 3339.
const TAKEN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const FIRST = "2000-01-01T00:00:00.000Z";
const LAST = "9999-12-31T23:59:59.999Z";
// De UTC-12 a UTC+14, com e sem horário de verão, e com deslocamento de meia hora e de 45 minutos.
const ZONES = ["Etc/GMT+12", "America/Los_Angeles", "America/St_Johns", "America/Sao_Paulo", "UTC", "Europe/Lisbon", "Europe/Madrid", "Asia/Kathmandu", "Asia/Tokyo", "Australia/Lord_Howe", "Pacific/Auckland", "Pacific/Kiritimati"];
const inZone = (zone: string, run: () => void) => {
  const had = process.env.TZ;
  process.env.TZ = zone;
  try {
    run();
  } finally {
    if (had === undefined) delete process.env.TZ;
    else process.env.TZ = had;
  }
};
const period = (date: string): [string, string] => {
  const q = new URLSearchParams(auditQuery({ ...none, from: date, to: date }));
  return [q.get("from") ?? "", q.get("to") ?? ""];
};

test("em qualquer fuso, toda data que o campo dá vira um período que o servidor aceita, e o dia nunca fica vazio", () => {
  const wrong: string[] = [];
  let walked = 0;
  for (const zone of ZONES)
    inZone(zone, () => {
      // Todos os dias do primeiro e do último ano do campo, dos vizinhos deles e de anos no meio.
      for (const year of [2000, 2001, 2024, 2026, 5000, 9998, 9999])
        for (let day = Date.UTC(year, 0, 1); new Date(day).getUTCFullYear() === year; day += 86_400_000) {
          const date = new Date(day).toISOString().slice(0, 10);
          const [from, to] = period(date);
          walked++;
          if (!(TAKEN.test(from) && TAKEN.test(to) && FIRST <= from && from < to && to <= LAST)) wrong.push(`${zone} ${date}: from=${from} to=${to}`);
        }
    });
  assert.equal(walked, ZONES.length * (366 + 365 + 366 + 365 + 365 + 365 + 365));
  assert.deepEqual(wrong, [], `${wrong.length} de ${walked} dias saem com um período que o servidor recusa`);
});

test("o período nos extremos do campo fica dentro do que o servidor aceita; fora deles, é o dia no fuso de quem olha", () => {
  // A leste de UTC, o dia 01/01/2000 começa em 1999; a oeste, o dia 31/12/9999 acaba no ano 10000.
  inZone("Europe/Madrid", () => {
    assert.deepEqual(period("2000-01-01"), [FIRST, "2000-01-01T23:00:00.000Z"]);
    assert.deepEqual(period("9999-12-31"), ["9999-12-30T23:00:00.000Z", "9999-12-31T23:00:00.000Z"]);
    // O dia de 23 horas, na entrada do horário de verão.
    assert.deepEqual(period("2026-03-29"), ["2026-03-28T23:00:00.000Z", "2026-03-29T22:00:00.000Z"]);
  });
  inZone("Pacific/Kiritimati", () => assert.deepEqual(period("2000-01-01"), [FIRST, "2000-01-01T10:00:00.000Z"]));
  inZone("America/Sao_Paulo", () => {
    assert.deepEqual(period("2000-01-01"), ["2000-01-01T02:00:00.000Z", "2000-01-02T02:00:00.000Z"]);
    assert.deepEqual(period("2026-12-05"), ["2026-12-05T03:00:00.000Z", "2026-12-06T03:00:00.000Z"]);
    assert.deepEqual(period("9999-12-31"), ["9999-12-31T03:00:00.000Z", LAST]);
  });
  inZone("Etc/GMT+12", () => assert.deepEqual(period("9999-12-31"), ["9999-12-31T12:00:00.000Z", LAST]));
  inZone("UTC", () => assert.deepEqual(period("9999-12-31"), ["9999-12-31T00:00:00.000Z", LAST]));
});

test("as ações que se pode escolher são as que têm texto, em ordem", () => {
  const values = ACTION_OPTIONS.map(([v]) => v);
  assert.equal(values[0], "");
  assert.ok(values.includes("scene.trashed") && values.includes("platform.suspended"));
  const labels = ACTION_OPTIONS.slice(1).map(([, l]) => l);
  assert.deepEqual(labels, [...labels].sort((a, b) => a.localeCompare(b, "pt-BR")));
  for (const [v, l] of ACTION_OPTIONS.slice(1)) assert.notEqual(v, l);
});
