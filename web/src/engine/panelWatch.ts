/**
 * O que a camada do fluxo vigia no documento (#417): um painel que abre, fecha ou muda de lugar fora dela pede a conta dos `+` de novo.
 * Entra e sai do documento (`childList`) e também o painel que só ganha uma classe, um estilo, `hidden` ou `open`. Dentro do canvas o
 * atributo muda a cada gesto (o cursor, a seleção) e não move painel nenhum: ali só conta o que entra ou sai. Dentro da própria camada
 * nada conta (ela mesma muda a cada desenho). No máximo uma chamada por quadro, qualquer que seja o número de registros.
 */
export const PANEL_ATTRIBUTES = ["class", "style", "hidden", "open"];

const inside = (target: Node, selector: string) => {
  const el = target.nodeType === 1 ? (target as Element) : target.parentElement;
  return !!el?.closest?.(selector);
};

/** O registro só mexe na camada, ou é um atributo dentro do canvas: não pede conta nova. */
export const ignorable = (c: Pick<MutationRecord, "type" | "target">) =>
  inside(c.target, "[data-flow-layer]") || (c.type === "attributes" && inside(c.target, ".engine-canvas"));

/** Começa a vigiar `root`; devolve o que encerra a vigia (e cancela o quadro pendente). */
export const watchPanels = (root: Node, onChange: () => void): (() => void) => {
  let frame = 0;
  const watch = new MutationObserver((changes) => {
    if (frame || changes.every(ignorable)) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      onChange();
    });
  });
  watch.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: PANEL_ATTRIBUTES });
  return () => {
    watch.disconnect();
    cancelAnimationFrame(frame);
  };
};
