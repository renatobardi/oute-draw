// Os nove modelos da entrega à operação e de IA (#420): nenhuma seta passa sobre nó ou nome, nas três cores.
import assert from "node:assert/strict";
import { before, test } from "node:test";

import { groupPill, layoutDiagram, type Box } from "../dsl/layout.ts";
import { parseCode } from "../dsl/index.ts";
import { loadBrands, loadClouds } from "../dsl/packs.ts";
import { MODELS } from "./index.ts";

const NOVE: Record<string, string> = {
  "esteira-entrega": "entregar",
  "ambientes-promocao": "entregar",
  "slo-alertas": "operar-encerrar",
  "recuperacao-desastre": "operar-encerrar",
  descomissionamento: "operar-encerrar",
  "ciclo-aidlc": "ia-dados",
  "spec-codigo": "ia-dados",
  "agente-rag": "ia-dados",
  "lakehouse-medalhao": "ia-dados",
};

before(async () => {
  await loadBrands();
  await loadClouds().catch(() => undefined);
});

/** O trecho (ortogonal) passa por dentro da caixa. */
const through = (p: [number, number], q: [number, number], b: Box) =>
  Math.min(p[0], q[0]) < b.x + b.width && Math.max(p[0], q[0]) > b.x && Math.min(p[1], q[1]) < b.y + b.height && Math.max(p[1], q[1]) > b.y;
const overlap = (a: Box, b: Box) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

test("os nove estão no catálogo, cada um na etapa certa", () => {
  for (const [id, stage] of Object.entries(NOVE)) assert.equal(MODELS.find((m) => m.id === id)?.stage, stage, id);
  assert.equal(MODELS.filter((m) => m.id in NOVE).length, 9);
});

for (const color of ["pastel", "strong", "outline"] as const) {
  test(`cor ${color}: nenhuma seta passa sobre nó nem nome, e nenhum nome cai sobre nó`, async () => {
    for (const id of Object.keys(NOVE)) {
      const r = parseCode(MODELS.find((m) => m.id === id)!.code!);
      assert.deepEqual(r.errors, [], id);
      const d = r.diagram;
      d.style.color = color;
      const l = await layoutDiagram(d);
      const found: string[] = [];
      d.edges.forEach((e, i) => {
        const { points, label } = l.edges[i];
        const others: [string, Box][] = [
          ...d.nodes.filter((n) => n.id !== e.from && n.id !== e.to).map((n) => [n.id, l.nodes[n.id]] as [string, Box]),
          ...d.groups.map((g) => [`grupo ${g.name}`, groupPill(l.groups[g.key], g.name)] as [string, Box]),
          ...l.edges.flatMap((o, j) => (j !== i && o.label ? [[`nome da ligação ${j}`, o.label] as [string, Box]] : [])),
        ];
        const where = `${id}: ${e.from} > ${e.to}`;
        for (let k = 1; k < points.length; k++) for (const [name, box] of others) if (through(points[k - 1], points[k], box)) found.push(`${where} cruza ${name}`);
        if (label) for (const [name, box] of [...others, ...[e.from, e.to].map((n) => [n, l.nodes[n]] as [string, Box])]) if (overlap(label, box)) found.push(`${where}: nome em cima de ${name}`);
      });
      assert.deepEqual(found, [], id);
    }
  });
}
