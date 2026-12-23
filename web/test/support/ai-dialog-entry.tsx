// Entrada do teste do diálogo "Gerar diagrama" (ai-dialog.test.mjs): reúne o diálogo e o que ele
// alcança num pacote só, que o teste monta num DOM de teste.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

import { api } from "../../src/api.ts";
import { applyTeamStyle, parseCode, setTeamStyleSource, styleFromScene, compileDiagram } from "../../src/dsl/index.ts";
import { ensureTeamStyle } from "../../src/dsl/team.ts";
import { toSceneElement } from "../../src/engine/draw.ts";
import { ROLE_COLORS } from "../../src/dsl/colors.ts";
import { OUTE_STYLE } from "../../src/dsl/team.ts";
import { AiDialog } from "../../src/editor/AiDialog.tsx";
import { setWorkspace } from "../../src/workspace.ts";

export { setWorkspace, AiDialog, ROLE_COLORS, OUTE_STYLE, act, api, applyTeamStyle, compileDiagram, createElement, createRoot, ensureTeamStyle, parseCode, setTeamStyleSource, styleFromScene, toSceneElement };
