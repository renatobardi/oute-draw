// Catálogo único de modelos (#414): "Novo desenho" e o cartão do canvas vazio leem daqui. Um modelo novo é só
// um arquivo `<id>.ts` nesta pasta, com `export default`: o índice (`index.gen.ts`) sai dos arquivos por
// `npm run models`, sem linha compartilhada.
import { ALL } from "./index.gen.ts";
import type { Model } from "./types.ts";

export { STAGES, type Model, type StageId } from "./types.ts";

const LAST = Number.MAX_SAFE_INTEGER;

/** Na ordem da tela: `order` (menor primeiro), depois o id. */
export const MODELS: readonly Model[] = [...ALL].sort((a, b) => (a.order ?? LAST) - (b.order ?? LAST) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
