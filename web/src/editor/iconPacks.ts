// Carrega o que a linguagem e a biblioteca precisam para nomear ícones: o pacote de marcas (um
// pedaço à parte) e os do time.
import { api, type TeamIcon } from "../api";
import { loadBrands, registerTeamIcons } from "../dsl";

export const loadTeamIcons = async (): Promise<TeamIcon[]> => {
  const icons = await api.icons();
  registerTeamIcons(icons);
  return icons;
};

/**
 * Só para quem tem login: o convidado não tem painel de código, de estilo nem biblioteca, e os
 * ícones do desenho já vão nos arquivos dele. Sem os pacotes, o editor abre só com os genéricos.
 */
export const loadIconPacks = () => Promise.all([loadBrands().catch(() => undefined), loadTeamIcons().catch((): TeamIcon[] => [])]);
