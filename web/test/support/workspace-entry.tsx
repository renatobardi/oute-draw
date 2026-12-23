// Entrada do teste de leitura hostil das telas de workspace (workspace-hostile.test.mjs): o cabeçalho, o seletor
// e a tela de membros num pacote só, que o teste monta num DOM de teste.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

import { Members } from "../../src/pages/workspace/Members.tsx";
import { Sidebar } from "../../src/pages/workspace/Sidebar.tsx";
import { Trail } from "../../src/pages/workspace/Trail.tsx";
import { readWorkspaces, setWorkspace } from "../../src/workspace.ts";

export { Members, Sidebar, Trail, act, createElement, createRoot, readWorkspaces, setWorkspace };
