// Entrada do teste de busca, filtro e ordem das telas do workspace (workspace-filters.test.mjs).
import { act, createElement, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { Dashboard } from "../../src/pages/Dashboard.tsx";
import { Audit } from "../../src/pages/workspace/Audit.tsx";
import { Members } from "../../src/pages/workspace/Members.tsx";
import { Sidebar } from "../../src/pages/workspace/Sidebar.tsx";
import { Tokens } from "../../src/pages/workspace/Tokens.tsx";
import { parseRoute, readWorkspaces, setWorkspace } from "../../src/workspace.ts";
import type { Me } from "../../src/api.ts";

/** A tela de desenhos como o app a monta: a `view` sai do endereço e muda com ele (`main.tsx`). */
const Screen = ({ me }: { me: Me }) => {
  const read = () => location.pathname + location.search;
  const [, setAt] = useState(read);
  useEffect(() => {
    const on = () => setAt(read());
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);
  const route = parseRoute(location.pathname, location.search);
  if (route.kind !== "workspace" || route.page.kind === "scene") return createElement("p", null, "editor");
  return createElement(Dashboard, { me, view: route.page, onAccount: () => {} });
};

export { Audit, Members, Screen, Sidebar, Tokens, act, createElement, createRoot, readWorkspaces, setWorkspace };
