// O destaque do que a última fala trouxe (#561): por cima do canvas, só na tela de quem conversa. Não é seleção (Delete não
// apaga o que está destacado) e não entra no desenho, na exportação nem na rede.
import { useEffect, useReducer, useSyncExternalStore } from "react";

import { metaOf } from "../dsl/decompile";
import type { CanvasEngine, EngineElement } from "../engine";
import { nodeSpots } from "../engine/glide";
import type { Conversation } from "./chat";

const PAD = 6;

const Mark = ({ el, spots }: { el: EngineElement; spots: ReturnType<typeof nodeSpots> }) => {
  if (Array.isArray(el.points)) {
    const points = (el.points as [number, number][]).map(([x, y]) => `${el.x + x},${el.y + y}`).join(" ");
    return <polyline points={points} fill="none" strokeWidth={7} strokeLinejoin="round" strokeLinecap="round" className="stroke-[var(--role-highlight)] opacity-45" />;
  }
  const meta = metaOf(el as never);
  const at = (meta?.k === "node" && spots.get(meta.id)) || el;
  return (
    <rect
      x={at.x - PAD}
      y={at.y - PAD}
      width={at.width + 2 * PAD}
      height={at.height + 2 * PAD}
      rx={14}
      strokeWidth={2.5}
      className="fill-[var(--role-highlight)]/10 stroke-[var(--role-highlight)]"
    />
  );
};

export const ChatMarks = ({ chat, engine, subscribe }: { chat: Conversation; engine: CanvasEngine; subscribe: (listener: () => void) => () => void }) => {
  const { marks } = useSyncExternalStore(chat.subscribe, chat.get);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const active = marks.length > 0;
  // Rolagem, zoom e elementos movidos mudam onde cada coisa aparece.
  useEffect(() => (active ? subscribe(redraw) : undefined), [active, subscribe]);
  if (!active) return null;
  const wanted = new Set(marks);
  const s = engine.appState();
  const elements = engine.elements();
  const spots = nodeSpots(elements);
  return (
    <svg aria-hidden="true" data-chat-marks className="pointer-events-none absolute inset-0 z-[4] size-full motion-safe:animate-in motion-safe:fade-in">
      <g transform={`scale(${s.zoom.value}) translate(${s.scrollX} ${s.scrollY})`}>
        {elements.filter((el) => wanted.has(el.id) && !el.isDeleted).map((el) => (
          <Mark key={el.id} el={el} spots={spots} />
        ))}
      </g>
    </svg>
  );
};
