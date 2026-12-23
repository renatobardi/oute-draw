// Entrada do teste de leitura hostil das telas de workspace (workspace-hostile.test.mjs): o cabeçalho, o seletor,
// as telas de membros, auditoria, convite e configurações num pacote só, que o teste monta num DOM de teste.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

import { Admin } from "../../src/pages/Admin.tsx";
import { InvitePage } from "../../src/pages/InvitePage.tsx";
import { Audit } from "../../src/pages/workspace/Audit.tsx";
import { Members } from "../../src/pages/workspace/Members.tsx";
import { Settings } from "../../src/pages/workspace/Settings.tsx";
import { Sidebar } from "../../src/pages/workspace/Sidebar.tsx";
import { Trail } from "../../src/pages/workspace/Trail.tsx";
import { readWorkspaces, setWorkspace } from "../../src/workspace.ts";

export { Admin, Audit, InvitePage, Members, Settings, Sidebar, Trail, act, createElement, createRoot, readWorkspaces, setWorkspace };
