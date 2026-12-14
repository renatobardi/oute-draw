import { createContext } from "react";

import type { AreaSource } from "../editor/renderArea";

/** O que uma figura precisa do editor: o canvas de agora e o aviso de que ele mudou. */
export interface FigureHost {
  source: () => AreaSource;
  subscribe: (listener: () => void) => () => void;
  dark: boolean;
  /** Com a aba fechada as figuras não são refeitas; ao abrir, elas conferem o que mudou. */
  active: boolean;
}

export const FigureContext = createContext<FigureHost | null>(null);
