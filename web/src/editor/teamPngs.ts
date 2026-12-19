// A figura de um ícone do time só é baixada quando algo na tela a usa (#127): inserir o ícone, montar um
// código que o cita, repintar um nó que ainda não tem a figura. Abrir um desenho não baixa nenhuma: as
// figuras do desenho já vêm nos arquivos da cena. A revalidação por ETag fica com o navegador (#158).
// Puro: sem DOM nem rede (quem baixa é injetado; `ensureTeamPngs`, em `iconPacks.ts`, usa a API).
import { setTeamPng, teamIcon } from "../dsl/packs.ts";

/** Quem baixa a figura (PNG em base64) do ícone de id `id`. */
export type FetchPng = (id: string) => Promise<string>;

export const makeTeamPngs = (fetchPng: FetchPng) => {
  const going = new Map<string, Promise<void>>();
  /** Baixa o que falta dos ícones citados (ids do desenho, como `team:banco`). Os outros e os que já têm a figura não pedem nada. */
  return (icons: Iterable<string | undefined>): Promise<void> => {
    const jobs: Promise<void>[] = [];
    for (const icon of new Set(icons)) {
      if (!icon?.startsWith("team:")) continue;
      const own = teamIcon(icon.slice(5));
      if (!own?.id || own.png !== undefined) continue;
      const key = `${own.id}:${own.hash}`;
      let job = going.get(key);
      if (!job) {
        const { id, slug, hash } = own;
        job = fetchPng(id)
          .then((png) => setTeamPng(slug, hash, png))
          .finally(() => going.delete(key));
        going.set(key, job);
      }
      jobs.push(job);
    }
    return Promise.all(jobs).then(() => undefined);
  };
};

/** Os ícones do time que os elementos do desenho citam e ainda não têm figura no arquivo. */
export const teamIconsOf = (elements: readonly { isDeleted?: boolean; fileId?: unknown; customData?: Record<string, unknown> }[]) =>
  elements.flatMap((el) => {
    const icon = el.customData?.icon;
    return !el.isDeleted && typeof icon === "string" && icon.startsWith("team:") && typeof el.fileId !== "string" ? [icon] : [];
  });
