// O estilo escolhido na janela "Novo desenho" (#418) segue para o desenho novo escrito no código do modelo
// (`estilo …`), pela fila de código (`pending.ts`). Sem escolha, o código sai como está e vale o estilo do time.
import { withStyle } from "../dsl/index.ts";
import { STYLE_PRESETS, type StylePreset } from "../dsl/presets.ts";
import type { Model } from "../models/types.ts";

/**
 * Os estilos que cabem no código. O "Alto contraste" fica de fora: a paleta dele mora no documento do desenho, nunca
 * no código (`DiagramStyle.palette`), e a fila só leva código. Ele se liga depois, na aba Estilo do editor.
 */
export const CODE_STYLES: readonly StylePreset[] = STYLE_PRESETS.filter((p) => !p.palette);

/** Por que a escolha de estilo está desligada para o modelo, ou `null` se ela vale. */
export const styleBlocked = (m: Model): string | null =>
  m.code === undefined ? "Este modelo é montado à mão, sem código: a escolha de estilo vem depois, e por ora vale o estilo do time." : null;

/** O código do modelo com o estilo escolhido; sem estilo (ou modelo sem código), o código como está. */
export const styledCode = (m: Model, preset: StylePreset | undefined): string | undefined =>
  m.code === undefined ? undefined : preset === undefined ? m.code : withStyle(m.code, preset.style);

const WORDS = {
  color: { pastel: "cores suaves", strong: "cores fortes", outline: "só contorno" },
  finish: { clean: "traço limpo", sketch: "traço à mão" },
  font: { inter: "letra Inter", mono: "letra de código", handwritten: "letra de mão" },
  connector: { elbow: "setas em ângulo", straight: "setas retas", arc: "setas curvas" },
  text: { s: "texto pequeno", m: "texto médio", l: "texto grande" },
} as const;

/** Uma frase com as cinco chaves do estilo, para a escolha dizer o que muda. */
export const describeStyle = (p: StylePreset): string => {
  const s = p.style;
  return [WORDS.color[s.color], WORDS.finish[s.finish], WORDS.font[s.font], WORDS.connector[s.connector], WORDS.text[s.text]].join(", ");
};
