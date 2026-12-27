// Modelos de fluxo com decisão e terminal (#426): cada ramo sai de um losango, início e fim são elipses, e nenhuma
// seta passa por cima de um nó depois do layout.
import assert from "node:assert/strict";
import { before, test } from "node:test";

import { parseCode } from "../dsl/index.ts";
import { layoutDiagram } from "../dsl/layout.ts";
import { crosses, segments } from "../dsl/route.ts";
import { loadBrands } from "../dsl/packs.ts";
import { MODELS } from "./index.ts";

const IDS = ["decision-tree", "flowchart", "state-machine", "incident-response", "runbook", "rollback-plan"];

before(async () => {
  await loadBrands();
});

const modelOf = (id: string) => {
  const m = MODELS.find((x) => x.id === id);
  assert.ok(m?.code, `${id}: sem modelo por código`);
  return m.code;
};

test("os seis modelos estão no catálogo, por código, e o Fluxo de desenho fixo segue como está", () => {
  for (const id of IDS) modelOf(id);
  const flow = MODELS.find((m) => m.id === "flow");
  assert.ok(flow?.elements && !flow.code, "o Fluxo é da #415");
});

test("todo nó com mais de uma saída é um losango, e há ao menos um terminal", () => {
  for (const id of IDS) {
    const { diagram, errors } = parseCode(modelOf(id));
    assert.deepEqual(errors, [], id);
    const branching = diagram.nodes.filter((n) => diagram.edges.filter((e) => e.from === n.id).length > 1);
    assert.ok(branching.length >= 1, `${id}: sem ramo`);
    for (const n of branching) assert.equal(n.shape, "decision", `${id}: ${n.id} tem ramo e não é decisão`);
    for (const n of diagram.nodes.filter((x) => x.shape === "decision")) {
      const out = diagram.edges.filter((e) => e.from === n.id);
      assert.ok(out.length >= 2 && out.every((e) => e.label), `${id}: ${n.id} sem ramo rotulado`);
    }
    assert.ok(diagram.nodes.some((n) => n.shape === "terminal"), `${id}: sem terminal`);
  }
});

test("nenhuma seta passa por cima de um nó", async () => {
  for (const id of IDS) {
    const { diagram } = parseCode(modelOf(id));
    const layout = await layoutDiagram(diagram);
    diagram.edges.forEach((e, i) => {
      const others = Object.entries(layout.nodes).filter(([k]) => k !== e.from && k !== e.to);
      for (const s of segments(layout.edges[i].points)) for (const [k, b] of others) assert.ok(!crosses(s, b), `${id}: ${e.from} > ${e.to} passa por ${k}`);
    });
  }
});
