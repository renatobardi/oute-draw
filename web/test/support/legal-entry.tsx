// Tudo o que os testes do aceite precisam, num pacote só: uma cópia do React para a tela e o teste.
import { StrictMode, createElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";

import { LegalGate } from "../../src/pages/LegalGate";
import { LegalLinks } from "../../src/pages/LegalLinks";
import { api } from "../../src/api";

export { StrictMode, createElement, createRoot, flushSync, LegalGate, LegalLinks, api };
