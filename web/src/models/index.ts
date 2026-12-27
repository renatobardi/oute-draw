// Catálogo único de modelos (#414): "Novo desenho" e o cartão do canvas vazio leem daqui. Um modelo novo é
// um arquivo em `models/` e uma linha aqui.
import { architecture } from "./architecture.ts";
import { dataModel } from "./data-model.ts";
import { flow } from "./flow.ts";
import { retro } from "./retro.ts";
import { roadmap } from "./roadmap.ts";
import { sequence } from "./sequence.ts";
import type { Model } from "./types.ts";

export { STAGES, type Model, type StageId } from "./types.ts";

export const MODELS: readonly Model[] = [architecture, flow, sequence, dataModel, roadmap, retro];
