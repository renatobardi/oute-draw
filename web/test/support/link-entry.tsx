// Entrada do teste do link de compartilhamento (link.test.mjs): a porta do convidado, a conexão ao vivo e a janela
// Compartilhar num pacote só.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

import { linkDoor, memberDoor, sceneApi } from "../../src/api.ts";
import { Collab } from "../../src/editor/collab.ts";
import { ShareDialog } from "../../src/editor/ShareDialog.tsx";
import { setWorkspace } from "../../src/workspace.ts";

export { Collab, ShareDialog, act, createElement, createRoot, linkDoor, memberDoor, sceneApi, setWorkspace };
