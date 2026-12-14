import { useEffect, useRef, useState, type RefObject } from "react";

import type { SceneApi } from "../api";
import type { Collab } from "../editor/collab";
import type { DocSaveState, DocState, DocSync } from "./sync";

/**
 * O documento do desenho aberto. Nada é carregado até `open`: quem só usa o canvas não baixa o
 * editor de texto. Depois disso ele fica em dia até a saída, com a aba aberta ou não.
 */
export const useDocument = (opts: {
  open: boolean;
  sceneApi: SceneApi;
  canEdit: boolean;
  collab: RefObject<Collab | null>;
  onNotice: (message: string) => void;
}) => {
  const { open, sceneApi, canEdit, collab } = opts;
  const [sync, setSync] = useState<DocSync | null>(null);
  const [state, setState] = useState<DocState>("loading");
  const [save, setSave] = useState<DocSaveState>("saved");
  const ref = useRef<DocSync | null>(null);
  const notice = useRef(opts.onNotice);
  notice.current = opts.onNotice;

  useEffect(() => {
    if (!open) return;
    let live = true;
    import("./sync")
      .then(({ DocSync }) => {
        if (!live) return;
        const created = new DocSync(
          { load: sceneApi.document, append: sceneApi.appendDocument, compact: sceneApi.compactDocument },
          canEdit,
          {
            send: (msg) => collab.current?.send(msg),
            onState: setState,
            onSave: setSave,
            onNotice: (m) => notice.current(m),
          },
        );
        ref.current = created;
        setSync(created);
        created.start();
      })
      .catch(() => live && setState("failed"));
    const onUnload = () => ref.current?.flushOnUnload();
    window.addEventListener("pagehide", onUnload);
    return () => {
      live = false;
      window.removeEventListener("pagehide", onUnload);
      void ref.current?.dispose();
      ref.current = null;
      setSync(null);
    };
  }, [open, sceneApi, canEdit, collab]);

  return { sync, state, save, ref };
};
