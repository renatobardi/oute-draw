// Busca e filtro da galeria de modelos (#418): sem acento e sem diferença de caixa, por nome, frase curta,
// etapa e palavras de busca. Todas as palavras digitadas precisam aparecer (E, não OU).
import { STAGES, type Model, type StageId } from "../models/types.ts";

/** Minúsculas e sem acento: "Sequência" e "SEQUENCIA" viram o mesmo texto. */
export const fold = (text: string): string => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const stageName = (id: StageId): string => STAGES.find((s) => s.id === id)?.name ?? "";

/** O texto em que a busca procura, já dobrado. */
const haystack = (m: Model): string => fold([m.name, m.hint, stageName(m.stage), ...m.keywords].join(" "));

/** Os modelos de `stage` (ou de todas as etapas, sem ela) que casam com `query`, na ordem recebida. */
export const filterModels = (models: readonly Model[], query: string, stage?: StageId): Model[] => {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return models.filter((m) => (stage === undefined || m.stage === stage) && words.every((w) => haystack(m).includes(w)));
};

/** Quantos modelos cada etapa tem entre os que casam com `query`. */
export const stageCounts = (models: readonly Model[], query: string): Map<StageId, number> => {
  const counts = new Map<StageId, number>();
  for (const m of filterModels(models, query)) counts.set(m.stage, (counts.get(m.stage) ?? 0) + 1);
  return counts;
};
