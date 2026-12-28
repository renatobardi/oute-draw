// Entrada do teste de foco do Dialog (dialog-focus.test.mjs): o Dialog com os controles que o Tab precisa alcançar.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

import { FOCUSABLE } from "../../src/ui/keys.ts";
import { Dialog } from "../../src/ui/components.tsx";
import { AiDialog } from "../../src/editor/AiDialog.tsx";

export { act, AiDialog, createElement, createRoot, Dialog, FOCUSABLE };
