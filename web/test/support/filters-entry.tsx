// Entrada do teste de busca, filtro e ordem das telas do workspace (workspace-filters.test.mjs).
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

import { Sidebar } from "../../src/pages/workspace/Sidebar.tsx";
import { readWorkspaces, setWorkspace } from "../../src/workspace.ts";

export { Sidebar, act, createElement, createRoot, readWorkspaces, setWorkspace };
