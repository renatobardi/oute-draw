import { useEffect, useMemo, useState } from "react";

import { api, memberDoor, type Me } from "../api";
import { Screen } from "../editor/controls";
import { Editor } from "../editor/Editor";

/** A scene opened by a signed-in member of the workspace. */
const ScenePage = ({ sceneId }: { sceneId: string }) => {
  const [me, setMe] = useState<Me | null>(null);
  const [failed, setFailed] = useState(false);
  const door = useMemo(() => memberDoor(sceneId), [sceneId]);
  useEffect(() => {
    api
      .me()
      .then(setMe)
      .catch(() => setFailed(true));
  }, []);
  if (failed) {
    return <Screen>Sessão expirada. Recarregue a página para entrar de novo.</Screen>;
  }
  if (!me) return <Screen muted>Carregando…</Screen>;
  return <Editor door={door} me={me} />;
};

export default ScenePage;
