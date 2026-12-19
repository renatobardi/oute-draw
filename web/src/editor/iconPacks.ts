// O que a linguagem e a biblioteca precisam para nomear ícones: o pacote de marcas e o de nuvem (cada um um pedaço à
// parte) e os ícones do time.
import { api } from "../api";
import { loadBrands, loadClouds, registerTeamIcons } from "../dsl";
import { makeTeamPngs } from "./teamPngs";

export const loadTeamIcons = async () => registerTeamIcons(await api.icons());

/** Só para quem tem login. O que não chegar fica de fora: o editor segue com o resto. */
export const loadIconPacks = () =>
  Promise.all([loadBrands(), loadClouds(), loadTeamIcons()].map((p) => p.catch(() => undefined))).then(() => undefined);

/** Baixa a figura dos ícones do time citados, só das que faltam (#127). */
export const ensureTeamPngs = makeTeamPngs(async (id) => {
  const bytes = new Uint8Array(await api.iconPng(id));
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
});
