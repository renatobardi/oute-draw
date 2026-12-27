// Grade e lista de desenhos. As ações de cada um vêm prontas do Dashboard (`menuFor`).
import type { MouseEvent, ReactNode } from "react";

import { timeAgo, workspaceUrl, type Collection, type SceneMeta } from "../../api";
import type { Origin } from "../../backTarget";
import { openScene, scenePath } from "../../nav";
import { Badge, Card, Skeleton } from "../../ui/components";
import { ActionsMenu, type MenuEntry } from "./Menu";

interface Props {
  scenes: SceneMeta[];
  collections: Collection[];
  trash: boolean;
  /** A tela onde esta lista aparece: o editor volta para ela. */
  from?: Origin;
  menuFor: (s: SceneMeta) => MenuEntry[];
}

const SceneLink = ({ scene, from, className, label, children }: { scene: SceneMeta; from?: Origin; className: string; label?: string; children: ReactNode }) => (
  <a
    href={scenePath(scene.id)}
    className={`text-inherit no-underline ${className}`}
    aria-label={label}
    onClick={(e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      openScene(scene.id, from);
    }}
  >
    {children}
  </a>
);

const edited = (s: SceneMeta, trash: boolean) => (trash && s.deletedAt ? `removido ${timeAgo(s.deletedAt)}` : timeAgo(s.updatedAt));
const collectionName = (s: SceneMeta, collections: Collection[]) => collections.find((c) => c.id === s.collectionId)?.name;

const Actions = ({ scene, menuFor }: { scene: SceneMeta; menuFor: Props["menuFor"] }) => {
  const items = menuFor(scene);
  return items.length ? <ActionsMenu label={`Ações de ${scene.title}`} items={items} /> : null;
};

// `leading-6`: o título é um alvo de toque e precisa de 24 px de altura (#240).
const link = "inline-block rounded-md leading-6 outline-none focus-visible:ring-3 focus-visible:ring-focus-ring";

export const SceneGrid = ({ scenes, collections, trash, from, menuFor }: Props) => (
  <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(240px,100%),1fr))] gap-4">
    {scenes.map((s) => {
      const collection = collectionName(s, collections);
      return (
        <li key={s.id} className="flex min-w-0 flex-col gap-2.5">
          <Card className="overflow-hidden hover:ring-foreground/30">
            <SceneLink scene={s} from={from} label={`Abrir ${s.title}`} className="flex h-[150px] items-center justify-center outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-focus-ring">
              {s.hasThumbnail ? (
                // A miniatura é gravada no papel claro; no escuro leva o mesmo filtro do canvas.
                <img src={workspaceUrl(`/api/scenes/${s.id}/thumbnail?v=${s.version}`)} alt="" loading="lazy" className="size-full object-contain dark:[filter:invert(93%)_hue-rotate(180deg)]" />
              ) : (
                <span className="text-xs text-muted-foreground">Sem prévia</span>
              )}
            </SceneLink>
          </Card>
          <div className="flex items-start gap-2">
            <div className="flex min-w-0 grow flex-col items-start gap-1">
              <SceneLink scene={s} from={from} className={`${link} max-w-full truncate font-medium`}>
                {s.title}
              </SceneLink>
              <span className="max-w-full truncate text-xs text-muted-foreground">
                {edited(s, trash)}
                {s.ownerName && ` · ${s.ownerName}`}
              </span>
              {collection && <Badge variant="outline">{collection}</Badge>}
            </div>
            <Actions scene={s} menuFor={menuFor} />
          </div>
        </li>
      );
    })}
  </ul>
);

export const SceneTable = ({ scenes, collections, trash, from, menuFor }: Props) => (
  <Card className="overflow-x-auto">
    <table className="w-full min-w-[640px] border-collapse text-left">
      <thead className="text-xs text-muted-foreground">
        <tr>
          <th className="px-4 py-2.5 font-medium">Título</th>
          <th className="px-4 py-2.5 font-medium">Coleção</th>
          <th className="px-4 py-2.5 font-medium">{trash ? "Removido" : "Editado"}</th>
          <th className="px-4 py-2.5 font-medium">Por</th>
          <th className="px-4 py-2.5">
            <span className="sr-only">Ações</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {scenes.map((s) => (
          <tr key={s.id} className="border-t border-border hover:bg-muted/50">
            <td className="max-w-80 truncate px-4 py-2.5 font-medium">
              <SceneLink scene={s} from={from} className={link}>
                {s.title}
              </SceneLink>
            </td>
            <td className="px-4 py-2.5 text-muted-foreground">{collectionName(s, collections) ?? "Sem coleção"}</td>
            <td className="px-4 py-2.5 text-muted-foreground">{timeAgo((trash && s.deletedAt) || s.updatedAt)}</td>
            <td className="px-4 py-2.5 text-muted-foreground">{s.ownerName}</td>
            <td className="px-4 py-1.5 text-right">
              <Actions scene={s} menuFor={menuFor} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  </Card>
);

export const SceneSkeleton = () => (
  <div role="status" aria-label="Carregando" className="grid grid-cols-[repeat(auto-fill,minmax(min(240px,100%),1fr))] gap-4">
    {[0, 1, 2, 3].map((i) => (
      <div key={i} className="flex flex-col gap-2.5">
        <Skeleton className="h-[150px]" />
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-3 w-1/3" />
      </div>
    ))}
  </div>
);
