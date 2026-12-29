// O que a API e o MCP mantêm do que foi posto à mão (#582): a conta do editor (`../dsl/keepHand.ts`), com uma diferença. Aqui o
// desenho novo sai sem o estilo do time, e o de agora pode ter sido feito com ele (no editor) ou sem ele (por um agente ou por
// um convidado). A comparação é feita no estilo em que o desenho está; o que não é da mão entra como o código desenha aqui.

import { codeFromFound, parseCode, type Decompiled, type SceneElement } from "../dsl/index.ts";
import type { ModelElement } from "../dsl/compile.ts";
import { readDoc } from "../dsl/decompile.ts";
import { closestBase, keepLooks, partsNow, withPalette } from "../dsl/keepHand.ts";
import { lookOf } from "../dsl/look.ts";
import type { Diagram, Problem } from "../dsl/model.ts";
import { OUTE_STYLE, ROLES, aspectsOf, type TeamStyle } from "../dsl/team.ts";

export interface KeepOptions {
  /** O estilo do time que vale para o desenho. */
  team?: TeamStyle;
  /** Quanto o pedido pode ter gasto, em ms, para a conta ainda caber no prazo. */
  within?: number;
}

const SKIPPED: Problem = { line: 1, column: 1, message: "O diagrama foi redesenhado sem manter o que tinha sido posto à mão nele (link, cadeado, cor, espessura, letra)." };

/** O que de um estilo muda o desenho: tudo menos os nomes. */
const look = (s: TeamStyle) => JSON.stringify([ROLES.map((r) => [s.palette[r]?.stroke, s.palette[r]?.soft]), aspectsOf(s)]);

/** `drawn` com o que é da mão. Se a conta não cabe no prazo ou não se faz, `drawn` como está e um aviso. */
export const keepInScene = (stored: readonly SceneElement[], found: Decompiled | null, next: Diagram, drawn: ModelElement[], started: number, { team, within = Infinity }: KeepOptions): { elements: ModelElement[]; warnings: Problem[] } => {
  if (!found) return { elements: drawn, warnings: [] };
  const skipped = { elements: drawn, warnings: [SKIPPED] };
  const late = () => Date.now() - started >= within;
  if (late()) return skipped;
  try {
    const { diagram: now, errors } = parseCode(codeFromFound(found));
    if (errors.length) return skipped;
    const palette = readDoc(stored)?.doc.style.palette;
    const wanted = withPalette(next, now, palette);
    if (palette) now.style.palette = palette;

    const here = partsNow(stored, now, found);
    const styles = team && look(team) !== look(OUTE_STYLE) ? [OUTE_STYLE, team] : [OUTE_STYLE];
    const bases = styles.map((s) => lookOf(now, s));
    const at = closestBase(here, bases);
    const asked = lookOf(wanted, styles[at]);
    if (late()) return skipped;
    return { elements: keepLooks({ here, base: bases[at], asked, also: bases.filter((_, i) => i !== at) }, now, wanted, drawn), warnings: [] };
  } catch {
    return skipped;
  }
};
