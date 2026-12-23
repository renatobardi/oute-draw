import { appPath, currentWorkspace, type Page } from "./workspace.ts";

/** Client-side navigation without a reload. `replace` troca o endereço sem deixar o anterior no histórico. */
export const navigate = (to: string, replace = false) => {
  if (replace) history.replaceState(null, "", to);
  else history.pushState(null, "", to);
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

export const scenePath = (id: string): string => pagePath({ kind: "scene", id });
