// O que "Aplicar" faz com um diagrama já lido: compila e troca o do desenho, numa única chamada ao motor
// (`applyDiagram` é uma só atualização do canvas, então vale um passo do histórico: um desfazer).
// Sem React nem canvas: o motor entra por parâmetro, e os testes usam um de mentira.

import { toSceneElement } from "../engine/draw.ts";
import { compileDiagram } from "./compile.ts";
import { decompile, type SceneElement } from "./decompile.ts";
import type { Diagram, Problem } from "./model.ts";

/** A parte do motor de canvas que o "Aplicar" usa. */
export interface DrawTarget {
  elements(): readonly SceneElement[];
  applyDiagram(model: readonly unknown[], files: never[], remove: readonly string[]): void;
}

/**
 * O que o código redesenha leva a nota do que é da mão (`customData.byHand`, #425) do elemento de mesmo id, enquanto o valor
 * continua o anotado; a forma feita à mão fica como está e não precisa disto. `drawn` está no formato do compilador.
 */
export const keepNotes = <T>(before: readonly SceneElement[], drawn: readonly T[]): T[] => {
  const notes = new Map(before.filter((el) => !el.isDeleted).map((el) => [el.id, el.customData?.byHand]));
  return drawn.map((el) => {
    const now = toSceneElement(el as Record<string, unknown>) as unknown as Record<string, unknown>;
    const note = notes.get(now.id as string);
    // O desenho pode vir de fora: só um objeto é lido como a nota.
    if (!note || typeof note !== "object" || !Object.entries(note).every(([key, value]) => (now[key] ?? "solid") === value)) return el;
    return { ...el, custom: { ...(el as { custom?: object }).custom, byHand: note } };
  });
};

/**
 * Desenha `diagram` no lugar do diagrama que o desenho já tem. `prepare` recebe os ícones que o código cita
 * (as figuras do time vêm antes). Devolve `false` sem tocar no desenho quando `proceed` diz que não vale mais
 * (o painel fechou no meio).
 */
export const drawParsed = async (
  engine: DrawTarget,
  diagram: Diagram,
  kept: string,
  prepare: (icons: (string | undefined)[]) => Promise<void> = async () => {},
  proceed: () => boolean = () => true,
  /** Avisos do desenho (por exemplo, blocos demais na vista isométrica), para quem mostra. */
  warn: (warnings: Problem[]) => void = () => {},
): Promise<boolean> => {
  await prepare(diagram.nodes.map((n) => n.icon));
  const { elements, files, warnings } = await compileDiagram(diagram, kept);
  if (!proceed()) return false;
  warn(warnings ?? []);
  engine.applyDiagram(keepNotes(engine.elements(), elements), files as never[], decompile(engine.elements())?.owned ?? []);
  return true;
};
