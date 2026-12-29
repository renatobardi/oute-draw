// Entrada do teste de busca, filtro e ordem das telas do workspace (workspace-filters.test.mjs).
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

import { Audit } from "../../src/pages/workspace/Audit.tsx";
import { Members } from "../../src/pages/workspace/Members.tsx";
import { Sidebar } from "../../src/pages/workspace/Sidebar.tsx";
import { Tokens } from "../../src/pages/workspace/Tokens.tsx";
import { readWorkspaces, setWorkspace } from "../../src/workspace.ts";

export { Audit, Members, Sidebar, Tokens, act, createElement, createRoot, readWorkspaces, setWorkspace };
