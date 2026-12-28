// A transição do layout (#561): os nós deslizam do lugar antigo até o novo. É só pintura por cima do canvas: o desenho troca
// de uma vez (é o que vai para o histórico, para o servidor e para quem está junto), e aqui um retrato do canvas de antes some
// enquanto um recorte de cada nó anda até o lugar dele. Nada disso entra na cena, na exportação nem na rede.

import { metaOf } from "../dsl/decompile.ts";
import type { CanvasEngine, EngineElement } from "./types";

export const GLIDE_MS = 420;
/** Menos que isto, em px de tela, não vale deslizar. */
const STILL = 2;
/** Acima disto a transição pesaria mais do que ajuda. */
const MOST = 80;

export interface Spot {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A caixa de cada nó do código, com o nome e a legenda dele. */
export const nodeSpots = (elements: readonly EngineElement[]): Map<string, Spot> => {
  const out = new Map<string, Spot>();
  for (const el of elements) {
    const m = el.isDeleted ? null : metaOf(el as never);
    if (m?.k !== "node" && m?.k !== "nlabel" && m?.k !== "ncaption") continue;
    const was = out.get(m.id);
    const [x, y] = [Math.min(was?.x ?? Infinity, el.x), Math.min(was?.y ?? Infinity, el.y)];
    out.set(m.id, {
      x,
      y,
      width: Math.max((was?.x ?? -Infinity) + (was?.width ?? 0), el.x + el.width) - x,
      height: Math.max((was?.y ?? -Infinity) + (was?.height ?? 0), el.y + el.height) - y,
    });
  }
  return out;
};

const frame = () => new Promise<void>((done) => {
  requestAnimationFrame(() => done());
  // Aba escondida ou navegador sem tela: o quadro pode não vir.
  setTimeout(done, 60);
});

let running: (() => void) | null = null;

/** Faz `change` (a troca dos elementos) com a transição. Sem canvas, sem nada a mover ou com movimento reduzido, só faz. */
export const glide = (root: HTMLElement | null, engine: Pick<CanvasEngine, "elements" | "appState">, change: () => void): void => {
  running?.();
  const canvas = root?.querySelector<HTMLCanvasElement>("canvas.static");
  const from = canvas && !document.hidden && !matchMedia("(prefers-reduced-motion: reduce)").matches ? nodeSpots(engine.elements()) : null;
  if (!root || !canvas || !canvas.width || !from?.size || from.size > MOST || typeof canvas.animate !== "function") return change();

  const layer = document.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  layer.dataset.glide = "";
  Object.assign(layer.style, { position: "absolute", inset: "0", overflow: "hidden", pointerEvents: "none", zIndex: "3" });
  const scale = canvas.width / (canvas.clientWidth || canvas.width);
  const cut = (x: number, y: number, width: number, height: number) => {
    const piece = document.createElement("canvas");
    piece.width = Math.max(1, Math.round(width * scale));
    piece.height = Math.max(1, Math.round(height * scale));
    Object.assign(piece.style, { position: "absolute", left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
    piece.getContext("2d")?.drawImage(canvas, -Math.round(x * scale), -Math.round(y * scale));
    return piece;
  };
  const still = cut(0, 0, canvas.clientWidth, canvas.clientHeight);
  layer.append(still);
  root.append(layer);

  // Mexer no desenho no meio da transição a termina: por baixo dele está tudo no lugar.
  const EVENTS = ["pointerdown", "wheel", "keydown", "resize"] as const;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const finish = () => {
    clearTimeout(timer);
    layer.remove();
    for (const e of EVENTS) window.removeEventListener(e, finish, true);
    if (running === finish) running = null;
  };
  running = finish;
  for (const e of EVENTS) window.addEventListener(e, finish, true);
  timer = setTimeout(finish, GLIDE_MS + 400);

  try {
    change();
  } catch (e) {
    finish();
    throw e;
  }

  // Dois quadros depois o canvas já tem o desenho novo, e dá para recortar os nós dele.
  void frame().then(frame).then(() => {
    if (running !== finish) return;
    const s = engine.appState();
    const [zoom, ox, oy] = [s.zoom.value, s.scrollX, s.scrollY];
    const PAD = 3;
    for (const [id, to] of nodeSpots(engine.elements())) {
      const was = from.get(id);
      const [dx, dy] = was ? [(was.x + was.width / 2 - to.x - to.width / 2) * zoom, (was.y + was.height / 2 - to.y - to.height / 2) * zoom] : [0, 0];
      if (Math.abs(dx) < STILL && Math.abs(dy) < STILL) continue;
      const piece = cut((to.x + ox) * zoom - PAD, (to.y + oy) * zoom - PAD, to.width * zoom + 2 * PAD, to.height * zoom + 2 * PAD);
      layer.append(piece);
      piece.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: GLIDE_MS, easing: "cubic-bezier(.3,.7,.2,1)", fill: "both" });
    }
    still.animate([{ opacity: 1 }, { opacity: 0 }], { duration: GLIDE_MS * 0.6, easing: "ease-out", fill: "both" });
    clearTimeout(timer);
    timer = setTimeout(finish, GLIDE_MS);
  });
};
