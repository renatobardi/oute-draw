import { useMemo, useState } from "react";

import { api, memberDoor, type Me } from "../api";
import { OUTE_STYLE, applyTeamStyle, registerTeamIcons, setTeamStyleSource } from "../dsl";
import { Editor } from "../editor/Editor";

// O estilo e os ícones do time ficam guardados no módulo, para o compilador: são de um workspace só.
// Ao abrir um desenho de outro workspace, o que ficou do anterior sai antes de o editor pedir o novo.
let styleOf: string | null = null;
const useTeamOf = (slug: string) =>
  useState(() => {
    if (styleOf === slug) return;
    styleOf = slug;
    applyTeamStyle(OUTE_STYLE);
    registerTeamIcons([]);
    // O desenho novo e o que a IA gera nascem no estilo do time: o compilador o espera daqui (#24).
    setTeamStyleSource(() => api.teamStyle().then((v) => v.style));
  });

/** A scene opened by a signed-in member of the workspace `slug`. */
const ScenePage = ({ me, slug, sceneId, onLost }: { me: Me; slug: string; sceneId: string; onLost?: () => void }) => {
  useTeamOf(slug);
  const door = useMemo(() => memberDoor(sceneId, slug), [sceneId, slug]);
  return <Editor door={door} me={me} onOffline={onLost} />;
};

export default ScenePage;
