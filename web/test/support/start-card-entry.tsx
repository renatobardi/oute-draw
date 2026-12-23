// Entrada do teste do cartão "Comece seu desenho" (start-card.test.mjs): o cartão e o que ele alcança num pacote só.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

import { StartCard } from "../../src/editor/StartCard.tsx";
import { TEMPLATES } from "../../src/pages/workspace/templates.ts";
import { setWorkspace } from "../../src/workspace.ts";

export { setWorkspace, StartCard, TEMPLATES, act, createElement, createRoot };
