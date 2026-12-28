// As listas do workspace se atualizam sozinhas (#496): a cada 30 s e quando a janela volta. Aqui fica
// o que decide se o pedido pode sair; `useAutoRefresh.ts` liga isso às telas.

/** De quanto em quanto tempo as listas são pedidas de novo. */
export const REFRESH_MS = 30_000;
/** Depois da última tecla num campo, quanto tempo a pessoa ainda conta como digitando. */
export const TYPING_MS = 5_000;
/**
 * Depois do último toque num `<select>` em foco (clique, tecla ou troca), quanto tempo a lista dele
 * ainda conta como aberta. Só o foco não segura: ele fica no campo depois da troca, sem prazo.
 */
export const SELECT_MS = 10_000;

export interface PageState {
  hidden: boolean;
  dialogOpen: boolean;
  menuOpen: boolean;
  msSinceTyped: number;
  /** A lista de um `<select>` à vista, onde o navegador sabe dizer (`:open`). */
  selectOpen: boolean;
  selectFocused: boolean;
  msSinceSelect: number;
}

/** Aba oculta, janela ou menu aberto, ou digitação em curso: nada sai. */
export const canRefresh = (s: PageState): boolean =>
  !s.hidden && !s.dialogOpen && !s.menuOpen && !s.selectOpen && !(s.selectFocused && s.msSinceSelect < SELECT_MS) && s.msSinceTyped >= TYPING_MS;

/** Navegador sem `:open` recusa o seletor: fica o prazo depois do toque. */
const selectOpen = (doc: Doc): boolean => {
  try {
    return !!doc.querySelector("select:open");
  } catch {
    return false;
  }
};

/**
 * Para o `set` do estado: põe o que chegou só se a tela ainda mostra o que foi mandado no pedido. Com
 * 304, `next` é o próprio `had` e nada muda; se outra carga passou na frente, a resposta velha é largada.
 */
export const swap =
  <T>(had: T, next: T) =>
  (current: T): T =>
    current === had ? next : current;

type Events = Pick<EventTarget, "addEventListener" | "removeEventListener">;
export interface Doc extends Events {
  hidden: boolean;
  querySelector: (selectors: string) => unknown;
  activeElement: { tagName: string } | null;
}
export interface Win extends Events {
  setInterval: (run: () => void, ms: number) => number;
  clearInterval: (timer: number) => void;
}

/** Liga o ciclo e devolve quem o desliga. Um pedido por vez: o que chega com outro no ar é ignorado. */
export const watch = (run: () => Promise<unknown>, win: Win, doc: Doc, now: () => number = Date.now): (() => void) => {
  let typedAt = -Infinity;
  let selectAt = -Infinity;
  let running = false;
  const tick = () => {
    const state: PageState = {
      hidden: doc.hidden,
      dialogOpen: !!doc.querySelector("dialog[open]"),
      menuOpen: !!doc.querySelector('[role="menu"], [aria-expanded="true"]'),
      msSinceTyped: now() - typedAt,
      selectOpen: selectOpen(doc),
      // A lista nativa não aparece no documento.
      selectFocused: doc.activeElement?.tagName === "SELECT",
      msSinceSelect: now() - selectAt,
    };
    if (running || !canRefresh(state)) return;
    running = true;
    const done = () => {
      running = false;
    };
    run().then(done, done);
  };
  const typed = () => {
    typedAt = now();
  };
  const selecting = (e: Event) => {
    if ((e.target as { tagName?: string } | null)?.tagName === "SELECT") selectAt = now();
  };
  const selectEvents = ["pointerdown", "keydown", "change"];
  const timer = win.setInterval(tick, REFRESH_MS);
  win.addEventListener("focus", tick);
  doc.addEventListener("visibilitychange", tick);
  doc.addEventListener("input", typed, true);
  for (const name of selectEvents) doc.addEventListener(name, selecting, true);
  return () => {
    win.clearInterval(timer);
    win.removeEventListener("focus", tick);
    doc.removeEventListener("visibilitychange", tick);
    doc.removeEventListener("input", typed, true);
    for (const name of selectEvents) doc.removeEventListener(name, selecting, true);
  };
};
