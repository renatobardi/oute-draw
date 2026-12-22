import { useEffect, useState } from "react";

import { THEME_EVENT, getPreferredTheme, type Theme } from "./theme";

/** O tema de agora, redesenhando quem usa quando ele muda em outro ponto da tela (barra lateral, Perfil). */
export function useTheme(): Theme {
  const [theme, set] = useState<Theme>(getPreferredTheme);
  useEffect(() => {
    const on = () => set(getPreferredTheme());
    window.addEventListener(THEME_EVENT, on);
    return () => window.removeEventListener(THEME_EVENT, on);
  }, []);
  return theme;
}
