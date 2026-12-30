// O que "Aplicar" faz com um diagrama já lido: compila e troca o do desenho, numa única chamada ao motor
// (`applyDiagram` é uma só atualização do canvas, então vale um passo do histórico: um desfazer).
// Sem React nem canvas: o motor entra por parâmetro, e os testes usam um de mentira.

import { toSceneElement } from "../engine/draw.ts";
import { compileDiagram } from "./compile.ts";
import { decompile, readDoc, type SceneElement } from "./decompile.ts";
import type { Diagram, Problem } from "./model.ts";

/** A parte do motor de canvas que o "Aplicar" usa. */
export interface DrawTarget {
  elements(): readonly SceneElement[];
  applyDiagram(model: readonly unknown[], files: never[], remove: readonly string[]): void;
}

/**
 * O desenho novo leva as notas do que é da mão (`doc.byHand`, #425): a do elemento que segue no desenho com o valor anotado.
 * O que o código redesenhou com outro valor perde a dele. `drawn` está no formato do compilador.
 */
export const keepNotes = <T>(before: readonly SceneElement[], drawn: readonly T[]): readonly T[] => {
  const byHand = readDoc(before)?.doc.byHand;
  // O desenho pode vir de fora: só um objeto é lido como as notas.
  if (!byHand || typeof byHand !== "object") return drawn;
  const scene = drawn.map((el) => toSceneElement(el as Record<string, unknown>) as unknown as SceneElement);
  const holder = readDoc(scene);
  if (!holder) return drawn;
  const now = new Map([...before.filter((el) => !el.isDeleted), ...scene].map((el) => [el.id, el as unknown as Record<string, unknown>]));
  const kept = Object.entries(byHand).filter(([id, note]) => {
    const el = now.get(id);
    return !!el && !!note && typeof note === "object" && Object.entries(note).every(([key, value]) => (el[key] ?? "solid") === value);
  });
  if (!kept.length) return drawn;
  const at = scene.indexOf(holder.el);
  const custom = { ...holder.el.customData, dsl: { ...(holder.el.customData!.dsl as object), doc: { ...holder.doc, byHand: Object.fromEntries(kept) } } };
  return drawn.map((el, i) => (i === at ? { ...el, custom } : el));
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
