// O que um arquivo de modelo declara (#414). O conteúdo é código da linguagem do Draw (`code`) ou elementos
// montados à mão (`elements`); um modelo tem um dos dois.

/** As etapas do catálogo, na ordem em que aparecem. */
export const STAGES = [
  { id: "descobrir", name: "Descobrir" },
  { id: "requisitos", name: "Requisitos" },
  { id: "planejar", name: "Planejar" },
  { id: "desenhar", name: "Desenhar" },
  { id: "decidir-proteger", name: "Decidir e proteger" },
  { id: "construir", name: "Construir" },
  { id: "testar", name: "Testar" },
  { id: "entregar", name: "Entregar" },
  { id: "operar-encerrar", name: "Operar e encerrar" },
  { id: "ia-dados", name: "IA e dados" },
] as const;

export type StageId = (typeof STAGES)[number]["id"];

interface Base {
  /** Único no catálogo; vira o nome do arquivo. */
  id: string;
  name: string;
  /** Frase curta, mostrada sob o nome. */
  hint: string;
  stage: StageId;
  /** Palavras para a busca. */
  keywords: string[];
  /** Posição na tela (menor primeiro); sem ela o modelo vem depois dos que têm, por id. */
  order?: number;
  /** Miniatura de "Novo desenho" desenhada à mão. Opcional: um modelo com código tem a miniatura gerada do próprio código (`preview.ts`). */
  preview?: () => object[];
}

export type Model = Base & ({ code: string; elements?: never } | { elements: () => object[]; code?: never });
