// O que a linguagem e a biblioteca precisam para nomear ícones: o pacote de marcas e o de nuvem (cada um um pedaço à
// parte) e os ícones do time.
import { api } from "../api";
import { loadBrands, loadClouds, registerTeamIcons } from "../dsl";

export const loadTeamIcons = async () => registerTeamIcons(await api.icons());

/** Só para quem tem login. O que não chegar fica de fora: o editor segue com o resto. */
export const loadIconPacks = () =>
  Promise.all([loadBrands(), loadClouds(), loadTeamIcons()].map((p) => p.catch(() => undefined))).then(() => undefined);
