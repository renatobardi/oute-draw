// O que o código desenha, sem as posições: a cara de cada peça (cor, traço, letra, pontas) não depende do layout, que é o
// que custa caro. Serve para comparar com o que está na tela (`keepHand`), nunca para desenhar.

import { toSceneElement } from "../engine/draw.ts";
import { compileLayout } from "./compile.ts";
import type { SceneElement } from "./decompile.ts";
import { byPart, type Parts } from "./keepHand.ts";
import { layoutGrid } from "./grid.ts";
import { labelSize, type Box, type Layout } from "./layout.ts";
import type { Diagram } from "./model.ts";
import { restyle } from "./restyle.ts";
import { inTeamStyle, withTeamDefaults, type TeamStyle } from "./team.ts";

type El = SceneElement & Record<string, unknown>;

const BOX: Box = { x: 0, y: 0, width: 100, height: 60 };

/** Um layout de mentira com todas as peças, uma em cima da outra. */
const nowhere = (d: Diagram): Layout => {
  // A grade não passa pelo layout caro: vale a dela.
  if (d.kind === "grid") return layoutGrid(d);
  const all = <T>(ids: readonly string[], value: () => T): Record<string, T> => Object.fromEntries(ids.map((id) => [id, value()]));
  const nodes = d.nodes.map((n) => n.id);
  const groups = d.groups.map((g) => g.key);
  const steps = (n: number) => Array.from({ length: n + 1 }, (_, i) => i * 10);
  return {
    nodes: all(nodes, () => ({ ...BOX })),
    groups: all(groups, () => ({ ...BOX })),
    edges: d.edges.map((e) => ({ points: [[0, 0], [10, 0]], ...(e.label ? { label: { x: 0, y: 0, ...labelSize(e.label) } } : {}) })),
    ...(d.kind === "sequence" ? { lifelines: all(nodes, () => ({ x: 0, top: 0, bottom: 10 })) } : {}),
    ...(d.table ? { grid: { box: { ...BOX }, xs: steps(d.table.columns.length), ys: steps(d.table.rows.length + 1) } } : {}),
    ...(d.style.view === "isometric" && !d.kind
      ? { iso: { origin: [0, 0], feet: Object.fromEntries(d.nodes.map((n) => [n.id, { x: 0, y: 0, side: 100, cylinder: n.icon === "database" }])), floors: all(groups, () => ({ ...BOX })) } }
      : {}),
  };
};

/** As peças do diagrama no estilo do time dado, com posições sem sentido. Notas e destaques, que `keepHand` não olha, ficam fora. */
export const lookOf = (d: Diagram, team: TeamStyle): Parts =>
  inTeamStyle(team, () => {
    const styled = withTeamDefaults(d);
    // O conector só muda por onde a linha passa, e refazer as linhas custa.
    const plain: Diagram = { ...styled, notes: undefined, highlights: undefined, style: { ...styled.style, connector: "elbow" } };
    const scene: El[] = [];
    compileLayout(plain, nowhere(plain), "", (elements, style) => {
      const drawn = elements.map(toSceneElement) as El[];
      const { patches } = restyle(drawn, style, ["color", "finish", "font", "text"]);
      for (const el of drawn) scene.push(Object.assign(el, patches.get(el.id)));
      return { elements: [], files: [] };
    });
    return byPart(scene);
  });
