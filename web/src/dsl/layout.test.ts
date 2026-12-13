// Snapshot do layout dos exemplos de referência e a ida e volta desenho ↔ código.
// Para regravar os snapshots depois de mudar o layout de propósito: UPDATE_SNAPSHOTS=1 npm test
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";

import { toSceneElement } from "../engine/draw.ts";
import { compileDiagram } from "./compile.ts";
import type { SceneElement } from "./decompile.ts";
import { codeFromScene, decompile, parseCode } from "./index.ts";
import { layoutDiagram, returnEdges, type Box } from "./layout.ts";

const url = (name: string) => new URL(`../../test/fixtures/${name}`, import.meta.url);
const fixture = (name: string) => readFileSync(url(name), "utf8");
const read = (source: string) => {
  const r = parseCode(source);
  assert.deepEqual(r.errors, []);
  return r.diagram;
};

const EXAMPLES = ["arquitetura.dsl", "pedido.dsl", "fluxo.mmd"];

for (const name of EXAMPLES) {
  test(`${name}: layout igual ao snapshot`, async () => {
    const layout = await layoutDiagram(read(fixture(name)));
    const file = url(`${name}.layout.json`);
    const found = `${JSON.stringify(layout)}\n`;
    if (process.env.UPDATE_SNAPSHOTS) writeFileSync(file, found);
    assert.deepEqual(JSON.parse(found), JSON.parse(readFileSync(file, "utf8")));
  });
}

const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const contains = (a: Box, b: Box) => b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height;

test("apresentável sem ajuste: nada se sobrepõe, grupos contêm os seus e linhas são ortogonais", async () => {
  for (const name of EXAMPLES) {
    for (const direction of ["right", "left", "down", "up"] as const) {
      const d = read(fixture(name));
      d.style.direction = direction;
      const l = await layoutDiagram(d);
      const where = `${name} ${direction}`;
      const nodes = d.nodes.map((n) => [n, l.nodes[n.id]] as const);
      for (const [i, [a, box]] of nodes.entries()) {
        for (const [b, other] of nodes.slice(i + 1)) assert.ok(!overlap(box, other), `${where}: ${a.id} × ${b.id}`);
      }
      for (const g of d.groups) {
        const box = l.groups[g.key];
        for (const [n, b] of nodes) {
          let key = n.group;
          while (key && key !== g.key) key = d.groups.find((x) => x.key === key)!.parent;
          if (key === g.key) assert.ok(contains(box, b), `${where}: ${g.name} contém ${n.id}`);
          else assert.ok(!overlap(box, b), `${where}: ${n.id} fora de ${g.name}`);
        }
      }
      for (const e of l.edges) {
        assert.ok(e.points.length >= 2, where);
        for (let i = 1; i < e.points.length; i++) {
          const [[x1, y1], [x2, y2]] = [e.points[i - 1], e.points[i]];
          assert.ok(Math.abs(x1 - x2) < 0.5 || Math.abs(y1 - y2) < 0.5, `${where}: linha inclinada`);
        }
      }
    }
  }
});

test("a direção muda o desenho", async () => {
  const d = read("a\nb\na > b");
  const right = await layoutDiagram(d);
  assert.ok(right.nodes.b.x > right.nodes.a.x);
  const down = await layoutDiagram({ ...d, style: { direction: "down" } });
  assert.ok(down.nodes.b.y > down.nodes.a.y);
  const left = await layoutDiagram({ ...d, style: { direction: "left" } });
  assert.ok(left.nodes.b.x < left.nodes.a.x);
  const up = await layoutDiagram({ ...d, style: { direction: "up" } });
  assert.ok(up.nodes.b.y < up.nodes.a.y);
});

test("conexões de volta e de um nó para ele mesmo passam por fora", async () => {
  const d = read("a\nb\na > b\nb > a : volta\na > a : de novo");
  assert.deepEqual(returnEdges(d), [false, true, true]);
  for (const direction of ["right", "down"] as const) {
    const l = await layoutDiagram({ ...d, style: { direction } });
    for (const e of l.edges.slice(1)) {
      assert.ok(e.points.length >= 4);
      assert.ok(e.label);
      assert.ok(e.points.every(([x, y]) => x >= 0 && y >= 0));
    }
  }
});

test("diagrama vazio", async () => {
  assert.deepEqual(await layoutDiagram(read("")), { nodes: {}, groups: {}, edges: [] });
});

/** O que o canvas guardaria depois de "Aplicar". */
const scene = async (source: string) => {
  const d = read(source);
  const { elements, files } = await compileDiagram(d, source);
  return { elements: elements.map(toSceneElement) as unknown as SceneElement[], files, model: elements };
};

const meta = (el: SceneElement) => el.customData!.dsl as { k: string; id?: string; name?: string };
const byId = (elements: SceneElement[], id: string) => elements.find((e) => e.id === id)!;

test("compila para o modelo .draw: papéis, ícones, ligações e tracejado", async () => {
  const { model, files } = await scene(fixture("arquitetura.dsl"));
  const get = (id: string) => model.find((e) => e.id === id) as Record<string, any>;
  assert.equal(new Set(model.map((e) => e.id)).size, model.length);
  assert.equal(get("dsl-n-db").role, "dados");
  assert.equal(get("dsl-n-db-label").text.value, "Postgres");
  assert.equal(get("dsl-g-g2-name").text.value, "LXC DRAW-PRD");
  assert.equal(get("dsl-e-4").style.strokeStyle, "dashed");
  assert.deepEqual(get("dsl-e-0").connection.from.elementId, "dsl-n-navegador");
  assert.ok(get("dsl-n-navegador").bound.some((b: { id: string }) => b.id === "dsl-e-0"));
  // nginx não declara papel: vale o do grupo.
  assert.equal(get("dsl-n-nginx").role, "externo");
  assert.deepEqual(get("dsl-n-db").groups, ["dsl-ng-db"]);
  assert.deepEqual(get("dsl-g-g2-pill").groups, get("dsl-g-g2").groups);
  assert.equal(get("dsl-n-db-icon").image.file, "dsl-icon-database-267b4c");
  const icon = files.find((f) => f.id === "dsl-icon-database-267b4c")!;
  assert.match(atob(icon.dataURL.split(",")[1]), /^<svg .*stroke="#267b4c".*<\/svg>$/);
});

test("desenho → código: sem mudança no canvas volta o texto escrito, com os comentários", async () => {
  for (const name of ["arquitetura.dsl", "pedido.dsl"]) {
    const { elements } = await scene(fixture(name));
    assert.equal(codeFromScene(elements), fixture(name), name);
    assert.equal(decompile(elements)!.owned.length, elements.length, name);
  }
  assert.equal(codeFromScene([]), null);
  assert.equal(codeFromScene([{ id: "x", type: "rectangle" }]), null);
});

test("desenho → código: mover não muda o código", async () => {
  const { elements } = await scene(fixture("arquitetura.dsl"));
  const moved = elements.map((e) => ({ ...e, x: 999 }));
  assert.equal(codeFromScene(moved), fixture("arquitetura.dsl"));
});

test("desenho → código: renomear, trocar papel, tracejar e apagar atualizam o código", async () => {
  const { elements } = await scene(fixture("arquitetura.dsl"));
  const edited = elements.map((e) => {
    if (e.id === "dsl-n-app-label") return { ...e, text: "Draw API", originalText: "Draw API" };
    if (e.id === "dsl-g-g2-name") return { ...e, text: "Produção", originalText: "Produção" };
    if (e.id === "dsl-n-proxy") return { ...e, customData: { ...e.customData, role: "destaque" } };
    if (e.id === "dsl-e-1") return { ...e, strokeStyle: "dotted" };
    if (e.id.startsWith("dsl-e-3")) return { ...e, isDeleted: true };
    return e;
  });
  const code = codeFromScene(edited)!;
  assert.match(code, /app "Draw API" \[icone: cubo\]/);
  assert.match(code, /grupo "Produção" papel: servico \{/);
  assert.match(code, /proxy "oauth2-proxy" \[icone: escudo, papel: destaque\]/);
  assert.match(code, /nginx --> proxy/);
  assert.doesNotMatch(code, /app > db/);
  assert.deepEqual(parseCode(code).errors, []);
});

test("desenho → código: apagar nó, grupo e ícone; rótulo vazio vira o id", async () => {
  const { elements } = await scene(fixture("arquitetura.dsl"));
  const gone = new Set(["dsl-n-db", "dsl-g-g2", "dsl-g-g2-pill", "dsl-g-g2-name", "dsl-n-app-icon", "dsl-n-nginx-label"]);
  const edited = elements.map((e) => (gone.has(e.id) ? { ...e, isDeleted: true } : e));
  const found = decompile(edited)!;
  const code = codeFromScene(edited)!;
  assert.doesNotMatch(code, /^\s*db |> db|LXC draw-prd/m);
  assert.match(code, /app "oute-draw"$/m);
  assert.match(code, /nginx \[icone: servidor\]/);
  // O que era do grupo apagado sobe para o grupo de fora.
  assert.equal(found.diagram.nodes.find((n) => n.id === "app")!.group, "g1");
  // As sobras do nó apagado, com a seta que ia até ele, saem no próximo "Aplicar".
  assert.ok(found.owned.includes("dsl-n-db-label"));
  assert.ok(found.owned.includes("dsl-e-3"));
  assert.ok(found.owned.includes("dsl-e-3-label"));
  assert.deepEqual(parseCode(code).errors, []);
});

test("desenho → código: cópia de um nó e seta feita à mão entram; o resto do desenho não", async () => {
  const { elements } = await scene("a\nb\na > b");
  const copy = elements
    .filter((e) => (meta(e).id ?? "") === "a")
    .map((e) => ({ ...e, id: `copy-${e.id}`, groupIds: ["outro"] }));
  const hand: SceneElement = { id: "hand", type: "arrow", strokeStyle: "solid", endArrowhead: null, startArrowhead: "arrow", startBinding: { elementId: copy[0].id }, endBinding: { elementId: "dsl-n-b" } };
  const loose: SceneElement = { id: "solta", type: "arrow", startBinding: { elementId: "dsl-n-a" }, endBinding: null };
  const box: SceneElement = { id: "mao", type: "rectangle" };
  const all = [...elements, ...copy, hand, loose, box];
  const found = decompile(all)!;
  assert.deepEqual(found.diagram.nodes.map((n) => [n.id, n.label]), [["a", "a"], ["a_2", "a"], ["b", "b"]]);
  assert.deepEqual(found.diagram.edges.map((e) => [e.from, e.to]), [["a", "b"], ["b", "a_2"]]);
  assert.ok(found.owned.includes("hand"));
  assert.ok(!found.owned.includes("solta") && !found.owned.includes("mao"));
  assert.deepEqual(parseCode(codeFromScene(all)!).errors, []);
});

test("desenho → código: texto preso ao quadrado e à seta valem como rótulo", async () => {
  const { elements } = await scene("a\nb\na > b");
  const bound: SceneElement[] = [
    { id: "t1", type: "text", text: "Caixa A", containerId: "dsl-n-a" },
    { id: "t2", type: "text", text: "chama", containerId: "dsl-e-0" },
  ];
  const code = codeFromScene([...elements.filter((e) => e.id !== "dsl-n-a-label"), ...bound])!;
  assert.match(code, /a "Caixa A"/);
  assert.match(code, /a > b : chama/);
});

test("metadados malformados de um arquivo de fora são ignorados", () => {
  const junk = [{ k: "node" }, { k: "group", gid: 3 }, { k: "elabel" }, { k: "x" }, "texto", null].map((dsl, i) => ({
    id: `j${i}`,
    type: "rectangle",
    customData: { dsl },
  }));
  assert.equal(codeFromScene(junk), null);
  const meta = { k: "node", id: "a", order: 0, declared: "rei", eff: "externo", doc: { lang: "pt", style: null, source: "x" } };
  assert.equal(codeFromScene([{ id: "n", type: "rectangle", customData: { dsl: meta } }]), "a\n");
});

test("desenho → código: seta solta à mão fica no desenho, com o rótulo, fora do código", async () => {
  const { elements } = await scene("a\nb\na > b : x");
  const edited = elements.map((e) => (e.id === "dsl-e-0" ? { ...e, endBinding: null } : e));
  const found = decompile(edited)!;
  assert.equal(found.diagram.edges.length, 0);
  assert.ok(!found.owned.includes("dsl-e-0"));
  assert.ok(!found.owned.includes("dsl-e-0-label") && !found.owned.includes("dsl-e-0-pill"));
});
