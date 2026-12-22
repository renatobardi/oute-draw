export type Theme = "light" | "dark";

const storageKey = "oute-draw-theme";

export function getPreferredTheme(): Theme {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Browser storage may be unavailable in private or embedded contexts.
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** `--background` de cada tema, em hex: é o que `<meta name="theme-color">` aceita em todo navegador. */
export const themeColor: Record<Theme, string> = { light: "#ffffff", dark: "#0c0a09" };

/** Avisa a tela de que o tema mudou (`useTheme`). */
export const THEME_EVENT = "oute-draw-theme";

/** Pinta a página com o tema, sem gravar a escolha: a home pública é sempre clara, e isso não pode apagar o tema que a pessoa escolheu no app. */
export function applyTheme(theme: Theme): void {
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute("content", themeColor[theme]);
}

export function setTheme(theme: Theme): void {
  applyTheme(theme);
  try {
    localStorage.setItem(storageKey, theme);
  } catch {
    // The current page still changes theme if persistence is unavailable.
  }
  window.dispatchEvent(new Event(THEME_EVENT));
}
