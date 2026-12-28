// Entrada do teste de leitura hostil das telas de workspace (workspace-hostile.test.mjs): o cabeçalho, o seletor,
// as telas de membros, auditoria, convite, configurações e estilos do time num pacote só, que o teste monta num DOM de teste.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

import { Admin } from "../../src/pages/Admin.tsx";
import { InvitePage } from "../../src/pages/InvitePage.tsx";
import { Audit } from "../../src/pages/workspace/Audit.tsx";
import { Members } from "../../src/pages/workspace/Members.tsx";
import { Settings } from "../../src/pages/workspace/Settings.tsx";
import { Sidebar } from "../../src/pages/workspace/Sidebar.tsx";
import { DiagramStylePanel } from "../../src/editor/DiagramStylePanel.tsx";
import { TeamStyle } from "../../src/pages/workspace/TeamStyle.tsx";
import { Trail } from "../../src/pages/workspace/Trail.tsx";
import { OUTE_STYLE } from "../../src/dsl";
import { readWorkspaces, setWorkspace } from "../../src/workspace.ts";

export { Admin, Audit, DiagramStylePanel, InvitePage, Members, OUTE_STYLE, Settings, Sidebar, TeamStyle, Trail, act, createElement, createRoot, readWorkspaces, setWorkspace };
