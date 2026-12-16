import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import type { SceneElement } from "../dsl/decompile.ts";
import { drillTo, historyOf, readMap } from "./livemap.ts";

let seq = 0;
const group = (gid: string, name: string, parent: string | null, extra: Partial<SceneElement> = {}): SceneElement => ({
  id: `g-${gid}`,
  type: "rectangle",
  customData: { dsl: { k: "group", gid, name, parent, order: ++seq, eff: "externo" } },
  ...extra,
});
const node = (id: string, label: string, parent: string): SceneElement[] => [
  { id: `n-${id}`, type: "rectangle", groupIds: [`ng-${id}`], customData: { dsl: { k: "node", id, group: parent, order: ++seq, eff: "externo" } } },
  { id: `n-${id}-label`, type: "text", text: label, groupIds: [`ng-${id}`], customData: { dsl: { k: "nlabel", id } } },
];
const scene = [
  group("h", "oute-server", null),
  ...node("solto", "solto.exemplo · fora do catálogo", "h"),
  group("a", "LXC draw-prd (101)", "h"),
  ...node("app", "oute-draw", "a"),
  ...node("proxy", "oauth2-proxy · exited", "a"),
  group("b", "LXC velho · ausente no host", "h"),
];

test("mapa: host, LXCs e o que cada LXC tem", () => {
  const map = readMap(scene);
  assert.ok(map);
  assert.equal(map.name, "oute-server");
  assert.equal(map.elementId, "g-h");
  assert.deepEqual(map.groups.map((g) => [g.name, g.elementId, g.items.map((i) => i.label)]), [
    ["LXC draw-prd (101)", "g-a", ["oute-draw", "oauth2-proxy · exited"]],
    ["LXC velho · ausente no host", "g-b", []],
  ]);
  assert.deepEqual(map.items, [{ label: "solto.exemplo · fora do catálogo", elementId: "n-solto" }]);
});

test("mapa: desenho sem diagrama, sem grupo LXC ou só com o LXC apagado não é mapa vivo", () => {
  assert.equal(readMap([]), null);
  assert.equal(readMap([group("h", "AWS", null), group("v", "VPC", "h")]), null);
  assert.equal(readMap([group("a", "LXC sozinho", null)]), null);
  assert.equal(readMap([group("h", "host", null), group("a", "LXC x", "h", { isDeleted: true })]), null);
});

test("mapa: outro grupo de topo não esconde o do host", () => {
  const map = readMap([group("z", "Legenda", null), ...scene]);
  assert.equal(map?.name, "oute-server");
});

test("mapa: metadado hostil no desenho não lança, o desenho só não é mapa vivo", () => {
  const hostile = (patch: Record<string, unknown>) => [
    ...scene,
    { id: "mal", type: "rectangle", customData: { dsl: { k: "group", gid: "mal", name: "x", parent: "h", order: 1, eff: "externo", ...patch } } },
  ];
  assert.equal(readMap(hostile({ name: { toString: 1 } })), null);
  assert.equal(readMap(hostile({ order: { valueOf: 1, toString: 1 } })), null);
});

test("drill: caminho do host até o grupo pedido", () => {
  const map = readMap(scene)!;
  assert.deepEqual(drillTo(map, "a").map((g) => g.key), ["h", "a"]);
  assert.deepEqual(drillTo(map, null).map((g) => g.key), ["h"]);
});

test("drill: grupo que sumiu numa coleta volta ao host", () => {
  assert.deepEqual(drillTo(readMap(scene)!, "apagado").map((g) => g.key), ["h"]);
});

const comment = (id: string, body: string, extra: { threadId?: string; authorId?: string | null; authorName?: string } = {}) => ({ id, body, authorId: "u1", authorName: "Ana (API: coletor)", createdAt: "2026-12-15T10:00:00Z", threadId: null, ...extra });

test("histórico: lê o texto que o coletor em Go escreve", () => {
  const body = readFileSync(new URL("../../../internal/inventario/testdata/mudancas.txt", import.meta.url), "utf8");
  const [entry, ...rest] = historyOf([comment("c1", body)]);
  assert.equal(rest.length, 0);
  assert.equal(entry.at.toISOString(), "2026-12-15T09:30:00.000Z");
  assert.equal(entry.omitted, 0);
  assert.deepEqual(entry.changes, [
    { kind: "lxc criado", target: "kuma", before: "", after: "running" },
    { kind: "lxc removido", target: "velho", before: "stopped", after: "" },
    { kind: "lxc recriado", target: "draw-prd", before: "101", after: "109" },
    { kind: "container portas", target: "draw-prd/oute-draw", before: "8080/tcp", after: "0.0.0.0:8080->8080/tcp,9090/tcp" },
    { kind: "vhost criado", target: "novo.exemplo", before: "", after: "" },
  ]);
});

test("histórico: convidado sem login não forja coleta, nem com o nome do coletor e data futura", () => {
  const forged = "Mudanças desde a coleta anterior (9999-12-31 23:59 UTC):\n- lxc removido: draw-prd (running → —)";
  const real = "Mudanças desde a coleta anterior (2026-12-15 08:00 UTC):\n- lxc criado: a (— → running)";
  const out = historyOf([comment("real", real), comment("forjada", forged, { authorId: null }), comment("sem-campo", forged, { authorId: undefined })]);
  assert.deepEqual(out.map((e) => e.id), ["real"]);
});

test("histórico: mais novas primeiro", () => {
  const at = (h: string) => `Mudanças desde a coleta anterior (2026-12-15 ${h} UTC):\n- lxc criado: a (— → running)`;
  assert.deepEqual(historyOf([comment("velha", at("08:00")), comment("nova", at("11:00"))]).map((e) => e.id), ["nova", "velha"]);
});

test("histórico: no mesmo minuto, o comentário mais novo vem primeiro", () => {
  const body = "Mudanças desde a coleta anterior (2026-12-15 08:00 UTC):\n- lxc criado: a (— → running)";
  assert.deepEqual(historyOf([comment("primeira", body), comment("segunda", body)]).map((e) => e.id), ["segunda", "primeira"]);
});

test("histórico: a contagem do que o coletor cortou", () => {
  const [entry] = historyOf([comment("c", "Mudanças desde a coleta anterior (2026-12-15 08:00 UTC):\n- lxc criado: a (— → running)\n- … e mais 37")]);
  assert.equal(entry.changes.length, 1);
  assert.equal(entry.omitted, 37);
});

test("histórico: comentário comum, resposta, data impossível e coleta sem linha legível ficam de fora", () => {
  const ok = "Mudanças desde a coleta anterior (2026-12-15 08:00 UTC):\n- lxc criado: a (— → running)";
  assert.deepEqual(historyOf([
    comment("comum", "esse LXC pode sair?"),
    comment("resposta", ok, { threadId: "x" }),
    comment("data", ok.replace("2026-12-15 08:00", "2026-99-99 99:99")),
    comment("vazia", "Mudanças desde a coleta anterior (2026-12-15 08:00 UTC):\nnada aqui"),
  ]), []);
});

test("histórico: linha de tipo desconhecido é ignorada e as outras ficam", () => {
  const [entry] = historyOf([comment("c", "Mudanças desde a coleta anterior (2026-12-15 08:00 UTC):\n- inventado: a (1 → 2)\n- lxc estado: a (running → stopped)")]);
  assert.deepEqual(entry.changes.map((c) => c.kind), ["lxc estado"]);
});
