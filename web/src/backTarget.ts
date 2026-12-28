// Para onde "Voltar aos desenhos" leva (#499). Sem imports de runtime e sem DOM: o teste roda isto no Node.
import { validId, type Page } from "./workspace.ts";

/** As telas de onde um desenho se abre; é o que vai no estado do histórico. */
export type Origin = Extract<Page, { kind: "all" | "none" | "trash" | "collection" }>;

/** Do desenho carregado, só o que decide o destino. */
export interface BackScene {
  collectionId: string | null;
  deletedAt: string | null;
}

/** O estado do histórico vem de fora (outra aba, recarga): só uma tela conhecida e com id válido passa. */
export const readOrigin = (state: unknown): Origin | null => {
  const from = (state as { from?: { kind?: unknown; id?: unknown } } | null)?.from;
  if (!from || typeof from !== "object") return null;
  if (from.kind === "all" || from.kind === "none" || from.kind === "trash") return { kind: from.kind };
  if (from.kind === "collection" && validId(from.id)) return { kind: "collection", id: from.id };
  return null;
};

/**
 * A tela para onde voltar. Com o desenho carregado, a tela de origem vale enquanto o desenho ainda pertence a ela: coleção
 * apagada, desenho que mudou de coleção ou saiu da lixeira caem em "Todos". Sem tela anterior (link
 * direto, sino, aba nova), volta para a coleção do desenho, ou para "Todos" quando não tem.
 */
export const backTarget = (state: unknown, scene: BackScene | null): Origin => {
  const all: Origin = { kind: "all" };
  const own = scene?.collectionId;
  const from = readOrigin(state);
  if (!from) return own && validId(own) ? { kind: "collection", id: own } : all;
  // Tela de erro: o desenho não carregou. Todos, Sem coleção e Lixeira não dependem dele; a coleção, sim.
  if (!scene) return from.kind === "collection" ? all : from;
  switch (from.kind) {
    case "collection":
      return from.id === scene.collectionId && !scene.deletedAt ? from : all;
    case "none":
      return scene.collectionId === null && !scene.deletedAt ? from : all;
    case "trash":
      return scene.deletedAt ? from : all;
    default:
      return all;
  }
};
