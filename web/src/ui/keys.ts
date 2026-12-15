// Com uma janela, o menu principal ou o balão de comentário abertos, o teclado e a área de transferência não podem chegar ao canvas, que os
// escuta no documento. Sem DOM nos imports: o teste roda isto direto no Node.

const EVENTS = ["keydown", "cut", "paste"] as const;

/**
 * Barra o que nasce fora da janela: o foco cai no `body` quando o botão em uso é desabilitado.
 * O que nasce dentro dela é parado pelo próprio `Dialog`. Devolve quem desfaz.
 */
export const guardOutside = (root: Pick<Window, "addEventListener" | "removeEventListener">, dialog: Pick<Node, "contains">) => {
  const stop = (e: Event) => {
    if (!dialog.contains(e.target as Node)) e.stopPropagation();
  };
  for (const type of EVENTS) root.addEventListener(type, stop, true);
  return () => {
    for (const type of EVENTS) root.removeEventListener(type, stop, true);
  };
};

/** Teclas que apagam ou movem o que está selecionado no canvas; recorte e colagem chegam como evento próprio. */
const CHANGING_KEYS = new Set(["Delete", "Backspace", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

/** O recorte também é atalho de tecla da biblioteca, além do evento `cut`. */
const changes = (e: KeyboardEvent) => CHANGING_KEYS.has(e.key) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "x");

/** Onde se escreve ou se escolhe um valor: a tecla é do campo, e o canvas já não age sobre ela. */
const isField = (target: EventTarget | null) => {
  const el = target as { tagName?: string; isContentEditable?: boolean } | null;
  return !!el && (el.isContentEditable === true || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName ?? ""));
};

/**
 * Para o que não é janela (menu principal e balão de comentário): o desenho continua à vista e em uso,
 * então só se barra o que o mudaria. Esc e os atalhos seguem. Devolve quem desfaz.
 */
export const guardCanvas = (root: Pick<Window, "addEventListener" | "removeEventListener">) => {
  const stop = (e: Event) => {
    if (isField(e.target)) return;
    if (e.type === "keydown" && !changes(e as KeyboardEvent)) return;
    e.stopPropagation();
  };
  for (const type of EVENTS) root.addEventListener(type, stop, true);
  return () => {
    for (const type of EVENTS) root.removeEventListener(type, stop, true);
  };
};
