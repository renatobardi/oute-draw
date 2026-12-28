// Entrada do teste de foco do Dialog (dialog-focus.test.mjs): o Dialog com os controles que o Tab precisa alcançar.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

import { FOCUSABLE } from "../../src/ui/keys.ts";
import { Dialog } from "../../src/ui/components.tsx";
import { AiDialog } from "../../src/editor/AiDialog.tsx";
import { compileDiagram, parseCode } from "../../src/dsl/index.ts";
import { toSceneElement } from "../../src/engine/draw.ts";
import { setWorkspace } from "../../src/workspace.ts";

export { act, AiDialog, compileDiagram, createElement, createRoot, Dialog, FOCUSABLE, parseCode, setWorkspace, toSceneElement };
