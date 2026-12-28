// Com uma janela, o menu principal ou o balão de comentário abertos, o teclado e a área de transferência não podem chegar ao canvas, que os
// escuta no documento. Sem DOM nos imports: o teste roda isto direto no Node.

const EVENTS = ["keydown", "cut", "paste"] as const;
// Soltar uma seta também muda o desenho: o canvas religa as setas selecionadas (#573).
const CANVAS_EVENTS = [...EVENTS, "keyup"] as const;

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
 * Para o que não é janela (menu principal, balão de comentário e o modo de marcar um comentário): o desenho continua à
 * vista e em uso, então só se barra o que o mudaria. Esc e os atalhos seguem. Devolve quem desfaz.
 */
export const guardCanvas = (root: Pick<Window, "addEventListener" | "removeEventListener">) => {
  const stop = (e: Event) => {
    if (isField(e.target)) return;
    if ((e.type === "keydown" || e.type === "keyup") && !changes(e as KeyboardEvent)) return;
    e.stopPropagation();
  };
  for (const type of CANVAS_EVENTS) root.addEventListener(type, stop, true);
  return () => {
    for (const type of CANVAS_EVENTS) root.removeEventListener(type, stop, true);
  };
};

/**
 * Tab e Shift+Tab dentro de uma janela (#476). O `<dialog>` modal deixa o foco sair da página para a
 * barra do navegador depois do último controle (e, no Shift+Tab, antes do primeiro). Devolve o controle
 * para onde o foco deve ir, ou `null` quando o navegador anda sozinho, dentro da janela. Sem DOM: o teste
 * roda isto direto no Node.
 * `items` são os controles que recebem foco, na ordem do DOM; `active` é quem tem o foco agora.
 */
export const wrapTab = <T>(items: readonly T[], active: T | null, shift: boolean): { to: T | "dialog" } | null => {
  if (items.length === 0) return { to: "dialog" };
  const at = active === null ? -1 : items.indexOf(active);
  // Foco na própria janela ou fora da lista (um controle que sumiu): volta para a ponta de onde a tecla entra.
  if (at < 0) return { to: shift ? items[items.length - 1] : items[0] };
  if (!shift && at === items.length - 1) return { to: items[0] };
  if (shift && at === 0) return { to: items[items.length - 1] };
  return null;
};

/**
 * O que recebe foco com Tab: o que está visível e não é desabilitado nem tirado da ordem (`tabindex="-1"`).
 * Inclui `summary` (o "Não quero aceitar" do aceite é um, dentro de um `Dialog`) e `audio`/`video` com `controls` (#488).
 * Rádio: um grupo é uma só parada de Tab (o marcado), e este seletor lista todos os do grupo; nenhuma janela usa
 * rádio hoje, e `test/dialog-focus.test.mjs` falha se aparecer um, para quem o puser tratar o grupo antes.
 */
export const FOCUSABLE =
  'a[href], summary, audio[controls], video[controls], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [contenteditable]:not([contenteditable="false"]), [tabindex]:not([tabindex="-1"])';
