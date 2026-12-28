// A conversa (#561) ligada ao editor: o motor, a rota do desenho aberto e a vista. Vive com o editor, e não com o painel:
// fechar o painel guarda as falas, sair do desenho as perde.
import { useEffect, useRef, useState, type RefObject } from "react";

import { api } from "../api";
import { glide, sceneToViewport, type CanvasEngine } from "../engine";
import { Conversation, type ChatEngine } from "./chat";
import { measureFitRoom } from "./fitRoom";
import { ensureTeamPngs } from "./iconPacks";

/** A transição termina antes de a vista andar até o que ficou fora dela. */
const AFTER_GLIDE = 500;
/** O painel "Estilo do diagrama" abre com o primeiro diagrama e cobre parte do papel: a vista se ajusta já com ele. */
const AFTER_PANEL = 120;

/** Algum destes elementos ficou fora da parte do papel que a interface deixa à vista? */
const outOfSight = (engine: CanvasEngine, ids: readonly string[], box: HTMLElement) => {
  const room = measureFitRoom(box);
  const area = box.getBoundingClientRect();
  const wanted = new Set(ids);
  const s = engine.appState();
  return engine.elements().some((el) => {
    if (!wanted.has(el.id)) return false;
    const a = sceneToViewport(el.x, el.y, s);
    const b = sceneToViewport(el.x + el.width, el.y + el.height, s);
    return a.x < area.left + room.left || a.y < area.top + room.top || b.x > area.right - room.right || b.y > area.bottom - room.bottom;
  });
};

export const useConversation = (now: { engine: CanvasEngine | null; sceneId: string | null; box: RefObject<HTMLElement | null>; fit: () => void }): Conversation => {
  const live = useRef(now);
  live.current = now;
  const [chat] = useState(
    () =>
      new Conversation({
        engine: () => live.current.engine as unknown as ChatEngine | null,
        ask: (body) => api.chat(live.current.sceneId ?? "", body),
        prepare: ensureTeamPngs,
        motion: (change) => {
          const { engine, box } = live.current;
          if (engine) glide(box.current?.querySelector<HTMLElement>(".engine-canvas") ?? null, engine, change);
          else change();
        },
        onChanged: ({ created, marks }) => {
          const { engine, box } = live.current;
          if (created) setTimeout(() => live.current.fit(), AFTER_PANEL);
          else if (engine && box.current && outOfSight(engine, marks, box.current)) setTimeout(() => live.current.fit(), AFTER_GLIDE);
        },
      }),
  );
  useEffect(() => () => chat.close(), [chat]);
  return chat;
};
