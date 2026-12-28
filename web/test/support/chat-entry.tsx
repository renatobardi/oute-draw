// Entrada do teste do painel da conversa (chat-panel.test.mjs): o painel e a conversa de verdade num pacote só.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

import { Conversation } from "../../src/editor/chat.ts";
import { ChatPanel } from "../../src/editor/ChatPanel.tsx";
import { setWorkspace } from "../../src/workspace.ts";
import { api } from "../../src/api.ts";

export { api, ChatPanel, Conversation, act, createElement, createRoot, setWorkspace };
