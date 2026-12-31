// O que o motor de canvas faz com um texto solto quando o mede de novo, para os testes: a biblioteca não carrega no Node.
// A regra é a de `getAdjustedDimensions` da biblioteca: no texto centralizado e no meio, sem quebra, só o tamanho muda e
// `x`, `y` ficam; nos outros, ficam o alto e o lado do alinhamento (o meio, no centralizado), já girados.

/** O ponto `fx`, `fy` da caixa (0 a 1) de um elemento, depois do giro em volta do meio dela. */
export const pointOf = (el, fx, fy) => {
  const [dx, dy] = [(fx - 0.5) * el.width, (fy - 0.5) * el.height];
  const [cos, sin] = [Math.cos(el.angle ?? 0), Math.sin(el.angle ?? 0)];
  return [el.x + el.width / 2 + dx * cos - dy * sin, el.y + el.height / 2 + dx * sin + dy * cos];
};

const measured = (el, factor, extra) => {
  const width = el.autoResize === false ? el.width : el.width * factor;
  const height = (String(el.text).split("\n").length + (el.autoResize === false ? extra : 0)) * el.fontSize * el.lineHeight;
  if (el.textAlign === "center" && el.verticalAlign === "middle" && el.autoResize !== false) return { ...el, width, height };
  const side = { left: 0, center: 0.5, right: 1 }[el.textAlign];
  const next = { ...el, width, height };
  const [there, here] = [pointOf(next, side, 0), pointOf(el, side, 0)];
  return { ...next, x: el.x + here[0] - there[0], y: el.y + here[1] - there[1] };
};

/** `factor`: a largura que o motor mede, sobre a que o elemento traz; `extra`: linhas a mais quando é ele que quebra. */
export const fakeEngine = (factor, extra = 0) => ({
  restore: (raw, options) => raw.map((el) => (options?.refreshDimensions && el.type === "text" && !el.containerId ? measured(el, factor, extra) : { ...el })),
  loadScene: async () => {
    throw new Error("não usado");
  },
  loadFonts: async () => {},
});
