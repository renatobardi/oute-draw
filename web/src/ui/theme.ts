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

export function setTheme(theme: Theme): void {
  document.documentElement.classList.toggle("dark", theme === "dark");
  try {
    localStorage.setItem(storageKey, theme);
  } catch {
    // The current page still changes theme if persistence is unavailable.
  }
}
