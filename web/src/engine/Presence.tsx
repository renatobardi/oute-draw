// A camada de quem está junto, por cima do canvas: contorno da seleção e cursor com nome, nas cores do
// design (ver `presence.ts`). Não recebe ponteiro e não entra na exportação.
import { useEffect, useReducer, useSyncExternalStore } from "react";

import { cursorPlacement, selectionPlacement, type PresenceStore, type PresenceView } from "./presence";

export interface PresenceBox {
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
}

export interface PresenceScene {
  view: () => PresenceView;
  /** As caixas dos elementos pedidos que existem na cena. */
  boxes: (ids: ReadonlySet<string>) => Map<string, PresenceBox>;
  subscribe: (listener: () => void) => () => void;
}

export const PresenceLayer = ({ scene, store }: { scene: PresenceScene; store: PresenceStore }) => {
  const people = useSyncExternalStore(store.subscribe, store.get);
  // Rolagem, zoom e elementos movidos mudam onde cada coisa aparece.
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const active = people.length > 0;
  useEffect(() => (active ? scene.subscribe(redraw) : undefined), [scene, active]);
  if (!active) return null;

  const view = scene.view();
  const boxes = scene.boxes(new Set(people.flatMap((p) => p.selected)));
  const rings = new Map<string, number>();

  return (
    <div aria-hidden="true" data-presence className="presence-layer">
      {people.flatMap((person) =>
        person.selected.map((id) => {
          const box = boxes.get(id);
          if (!box) return null;
          const ring = rings.get(id) ?? 0;
          rings.set(id, ring + 1);
          const at = selectionPlacement(box, ring, view);
          return (
            <span
              key={`${person.id}:${id}`}
              data-presence-selection={person.id}
              className="presence-selection"
              style={{ left: at.left, top: at.top, width: at.width, height: at.height, transform: `rotate(${at.angle}rad)`, borderColor: person.color }}
            />
          );
        }),
      )}
      {people.map((person) => {
        if (!person.pointer) return null;
        const at = cursorPlacement(person.pointer, view);
        return (
          <span key={person.id} data-presence-cursor={person.id} className="presence-cursor" style={{ left: at.left, top: at.top, opacity: at.outside ? 0.3 : 1 }}>
            {person.pressed && <span className="presence-press" style={{ borderColor: person.color }} />}
            <svg width="18" height="18" viewBox="0 0 24 24">
              <path d="M4 3l16 7-7 2-2 7z" fill={person.color} stroke="#ffffff" strokeWidth="1.5" strokeLinejoin="round" />
            </svg>
            {!at.outside && person.name && (
              <span className="presence-name" style={{ background: person.color }}>
                {person.name}
              </span>
            )}
          </span>
        );
      })}
    </div>
  );
};
