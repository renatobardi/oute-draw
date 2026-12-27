import type { Origin } from "./backTarget.ts";
import { appPath, currentWorkspace, type Page } from "./workspace.ts";

/** Client-side navigation without a reload. `replace` troca o endereço sem deixar o anterior no histórico. */
export const navigate = (to: string, replace = false, state: unknown = null) => {
  if (replace) history.replaceState(state, "", to);
  else history.pushState(state, "", to);
  window.dispatchEvent(new PopStateEvent("popstate"));
};

/** O endereço de uma tela do workspace aberto nesta aba; sem workspace, o início (que decide para onde ir). */
export const pagePath = (page: Page = { kind: "all" }): string => {
  const slug = currentWorkspace();
  try {
    return slug ? appPath(slug, page) : "/";
  } catch {
    return "/";
  }
};

/** Abre um desenho guardando de que tela ele foi aberto, para o editor voltar para lá (#499). */
export const openScene = (id: string, from?: Origin) => navigate(scenePath(id), false, from ? { from } : null);

export const scenePath = (id: string): string => pagePath({ kind: "scene", id });
