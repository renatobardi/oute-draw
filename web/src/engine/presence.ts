// Cursores e seleção de quem está junto. O motor pinta os dois com a paleta dele, escolhida pelo id e
// sem como trocar; por isso ele não recebe a posição do cursor nem a seleção: o app desenha os dois
// numa camada própria (`Presence.tsx`), nas cores do design. Só o laser continua no motor, que aceita
// a cor do rastro. Puro (sem DOM). O que vem de outra pessoa é tratado como não confiável.
import type { EngineCollaborator } from "./types";

/** `--laser` em `ui/theme.css`. Vai escrito: o motor põe a cor num atributo do SVG, onde `var()` não vale. */
export const LASER_COLOR = "oklch(0.62 0.2 27)";

/** As duas cores de presença do design, na mesma ordem dos avatares (`editor/GuestHeader.tsx`). */
export const PRESENCE_COLORS = ["var(--presence-blue)", "var(--presence-sakura)"] as const;

/** A seta do cursor, em px de tela. */
export const CURSOR = { width: 18, height: 18 };

export interface Point {
  x: number;
  y: number;
}

export interface RemotePerson {
  id: string;
  name: string;
  color: string;
  /** Em coordenadas da cena. */
  pointer?: Point;
  pressed: boolean;
  selected: string[];
}

export interface PresenceView {
  scrollX: number;
  scrollY: number;
  zoom: number;
  width: number;
  height: number;
}

const readPointer = (raw: unknown): (Point & { laser: boolean }) | undefined => {
  if (!raw || typeof raw !== "object") return undefined;
  const { x, y, tool } = raw as Record<string, unknown>;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
  return { x: x as number, y: y as number, laser: tool === "laser" };
};

const readSelection = (raw: unknown): string[] =>
  raw && typeof raw === "object" && !Array.isArray(raw) ? Object.keys(raw) : [];

export const remotePeople = (list: readonly EngineCollaborator[]): RemotePerson[] =>
  list.map((c, i) => {
    const pointer = readPointer(c.pointer);
    return {
      id: c.id,
      name: typeof c.name === "string" ? c.name : "",
      color: PRESENCE_COLORS[i % PRESENCE_COLORS.length],
      pointer: pointer && { x: pointer.x, y: pointer.y },
      pressed: c.button === "down",
      selected: readSelection(c.selectedElementIds),
    };
  });

/**
 * O que o motor recebe de cada pessoa: só o necessário para o rastro do laser. `renderCursor: false`
 * desliga o cursor dele, e a posição só vai quando é o laser. Todos levam `laserColor` desde o começo:
 * o motor guarda o objeto da primeira vez para pintar o rastro, e sem a cor usaria a paleta dele.
 */
export const enginePresence = (c: EngineCollaborator) => {
  const pointer = readPointer(c.pointer);
  const laser = pointer?.laser ? pointer : undefined;
  return {
    id: c.id,
    button: c.button === "down" ? ("down" as const) : ("up" as const),
    pointer: {
      x: laser?.x ?? 0,
      y: laser?.y ?? 0,
      tool: laser ? ("laser" as const) : ("pointer" as const),
      laserColor: LASER_COLOR,
      renderCursor: false,
    },
  };
};

/** Onde o cursor vai na tela. Fora dela, ele para na borda e é mostrado apagado, sem nome. */
export const cursorPlacement = (p: Point, v: PresenceView) => {
  const x = (p.x + v.scrollX) * v.zoom;
  const y = (p.y + v.scrollY) * v.zoom;
  const maxX = v.width - CURSOR.width;
  const maxY = v.height - CURSOR.height;
  return {
    left: Math.max(0, Math.min(x, maxX)),
    top: Math.max(0, Math.min(y, maxY)),
    outside: x < 0 || y < 0 || x > maxX || y > maxY,
  };
};

/** Folga entre o elemento e o contorno; cada pessoa a mais no mesmo elemento ganha um anel por fora. */
const SELECTION_PAD = 6;
const SELECTION_RING = 4;

export const selectionPlacement = (
  box: { x: number; y: number; width: number; height: number; angle: number },
  ring: number,
  v: PresenceView,
) => {
  const pad = SELECTION_PAD + ring * SELECTION_RING;
  return {
    left: (box.x + v.scrollX) * v.zoom - pad,
    top: (box.y + v.scrollY) * v.zoom - pad,
    width: box.width * v.zoom + pad * 2,
    height: box.height * v.zoom + pad * 2,
    angle: box.angle,
  };
};

/** Quem está junto, fora do estado do editor: o cursor muda 30 vezes por segundo e só a camada redesenha. */
export const createPresenceStore = () => {
  let people: readonly RemotePerson[] = [];
  const listeners = new Set<() => void>();
  return {
    get: () => people,
    set(list: readonly EngineCollaborator[]) {
      people = remotePeople(list);
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
};

export type PresenceStore = ReturnType<typeof createPresenceStore>;
