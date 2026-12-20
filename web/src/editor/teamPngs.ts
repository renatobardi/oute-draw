// A figura de um ícone do time só é baixada quando algo na tela a usa (#127): inserir o ícone, montar um
// código que o cita, repintar um nó que ainda não tem a figura. Abrir um desenho não baixa nenhuma: as
// figuras do desenho já vêm nos arquivos da cena. A revalidação por ETag fica com o navegador (#158).
// Puro: sem DOM nem rede (quem baixa é injetado; `ensureTeamPngs`, em `iconPacks.ts`, usa a API).
import { setTeamPng, teamIcon } from "../dsl/packs.ts";
import type { SceneElement } from "../dsl/decompile.ts";
import { restyleScene, type StyleChange } from "../dsl/index.ts";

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

const EMPTY_PNG = "data:image/png;base64,";

/**
 * Tira de uma repintura os arquivos de ícone do time sem figura (o download falhou) e o `fileId` que apontava para
 * eles: um arquivo vazio deixaria o quadrado cinzento e o motor avisaria "empty file" no envio (#192). O nó fica
 * como estava. Só o editor chama isto; o servidor dos agentes precisa do arquivo vazio, que ele mesmo preenche.
 */
export const withoutEmptyTeamFiles = <F extends { id: string; dataURL: string }>(
  restyled: { patches: Map<string, Record<string, unknown>>; files: F[] },
): { patches: Map<string, Record<string, unknown>>; files: F[] } => {
  const empty = new Set(restyled.files.filter((f) => f.id.startsWith("dsl-icon-team-") && f.dataURL === EMPTY_PNG).map((f) => f.id));
  if (!empty.size) return restyled;
  const patches = new Map<string, Record<string, unknown>>();
  for (const [id, patch] of restyled.patches) {
    if (typeof patch.fileId === "string" && empty.has(patch.fileId)) {
      const { fileId: _dropped, ...rest } = patch;
      if (Object.keys(rest).length) patches.set(id, rest);
    } else patches.set(id, patch);
  }
  return { patches, files: restyled.files.filter((f) => !empty.has(f.id)) };
};

/** A repintura que o editor aplica: a do `restyleScene`, sem o arquivo vazio de ícone do time sem figura (#192). */
export const restyleForEditor = (elements: readonly SceneElement[], change: StyleChange) => withoutEmptyTeamFiles(restyleScene(elements, change));
