// Ícones do painel Biblioteca (issues #17 e #95): busca por nome, os do time (envio de SVG, que o
// servidor converte em PNG) e a inserção do nó-ícone com nome e legenda.
import { Upload, X } from "lucide-react";
import { createElement, useId, useMemo, useRef, useState, type ReactNode } from "react";

import { ApiError, api, workspaceUrl } from "../api";
import { ICONS, pieceFile, svgDataURL } from "../dsl/icons";
import { brand, cloud, teamIcon } from "../dsl/packs";
import { pieceById } from "../dsl/pieces";
import { searchIcons, type IconHit } from "../dsl/search";
import { Button, Icon, Input } from "../ui/components";
import { loadTeamIcons } from "./iconPacks";
import { MAX_UPLOAD, uploadError } from "./iconUpload";

/** O desenho do ícone na cor do texto; o do time e o de nuvem, com as cores deles. */
const Glyph = ({ icon }: { icon: string }) => {
  if (icon.startsWith("team:")) {
    // `lazy`: só a grade que aparece pede a figura. O ETag (#158) faz o navegador revalidar com um 304.
    const id = teamIcon(icon.slice(5))?.id;
    return id ? <img alt="" loading="lazy" decoding="async" width={24} height={24} className="size-6 rounded-md bg-white" src={workspaceUrl(`/api/icons/${encodeURIComponent(id)}/png`)} /> : null;
  }
  if (icon.startsWith("cloud:")) {
    const svg = cloud(icon.slice(6))?.[1];
    return svg ? <img alt="" className="size-6" src={svgDataURL(svg)} /> : null;
  }
  if (icon.startsWith("piece:")) {
    // A peça tem as cores do papel dela, não a do texto; é maior que o ícone para o desenho aparecer.
    const piece = pieceById(icon.slice(6));
    const file = piece && pieceFile(icon, piece.role, "pastel");
    return file ? <img alt="" className="size-10" src={file.dataURL} /> : null;
  }
  if (icon.startsWith("si:")) {
    return (
      <svg viewBox="0 0 24 24" className="size-6" fill="currentColor" aria-hidden="true">
        <path d={brand(icon.slice(3))?.[1]} />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[icon].map(([tag, attrs], i) => createElement(tag, { key: i, ...attrs }))}
    </svg>
  );
};

const Grid = ({ title, hits, onPick, onRemove }: { title: string; hits: IconHit[]; onPick: (hit: IconHit) => void; onRemove?: (hit: IconHit) => void }) => (
  <section className="flex flex-col gap-1.5" aria-label={title}>
    <h3 className="text-xs text-muted-foreground">{title}</h3>
    <ul className="grid grid-cols-4 gap-1">
      {hits.map((hit) => (
        <li key={hit.icon} className="relative min-w-0">
          <button
            type="button"
            title={`Inserir ${hit.name}`}
            onClick={() => onPick(hit)}
            className="flex w-full flex-col items-center gap-1 rounded-xl py-2 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-focus-ring"
          >
            <Glyph icon={hit.icon} />
            <span className="w-full truncate text-xs text-muted-foreground">{hit.name}</span>
          </button>
          {onRemove && (
            <button
              type="button"
              aria-label={`Excluir o ícone ${hit.name}`}
              onClick={() => onRemove(hit)}
              className="absolute top-0 right-0 rounded-full p-1 text-muted-foreground outline-none hover:bg-destructive/10 hover:text-destructive-ink focus-visible:ring-3 focus-visible:ring-focus-ring"
            >
              <Icon icon={X} size={12} />
            </button>
          )}
        </li>
      ))}
    </ul>
  </section>
);

export const IconLibrary = ({
  query,
  canManage,
  onInsert,
  children,
}: {
  query: string;
  /** Editor ou admin: envia e exclui ícones do time. */
  canManage: boolean;
  onInsert: (icon: string, name: string, caption: string) => void;
  /** Os elementos guardados pela pessoa, entre os ícones do time e o catálogo. */
  children: ReactNode;
}) => {
  const [caption, setCaption] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<IconHit | null>(null);
  /** Muda quando a lista do time muda: a busca lê o registro dos pacotes. */
  const [revision, setRevision] = useState(0);
  const file = useRef<HTMLInputElement>(null);
  const captionId = useId();
  const found = useMemo(() => searchIcons(query), [query, revision]);
  const insert = (hit: IconHit) => {
    onInsert(hit.icon, hit.name, caption);
    setCaption("");
  };

  const change = async (run: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await run();
      await loadTeamIcons();
      setRevision((n) => n + 1);
    } catch (e) {
      setError(uploadError(e));
    } finally {
      setBusy(false);
    }
  };

  const upload = (chosen: File) =>
    change(async () => {
      if (chosen.size > MAX_UPLOAD) throw new ApiError(413, "");
      await api.addIcon(chosen.name.replace(/\.svg$/i, ""), await chosen.text());
    });

  const remove = (hit: IconHit) =>
    change(async () => {
      const slug = hit.icon.slice(5);
      const stored = (await api.icons()).find((i) => i.slug === slug);
      if (stored) await api.deleteIcon(stored.id);
      setRemoving(null);
    });

  return (
    <>
      <div className="flex items-center gap-2">
        <label htmlFor={captionId} className="text-xs text-muted-foreground">
          Legenda
        </label>
        <Input id={captionId} placeholder="Opcional, do próximo ícone" value={caption} maxLength={80} onChange={(e) => setCaption(e.target.value)} />
      </div>
      {(found.team.length > 0 || canManage) && (
        <div className="flex flex-col gap-1.5">
          <Grid title="Ícones do time" hits={found.team} onPick={insert} onRemove={canManage ? setRemoving : undefined} />
          {removing && (
            <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-0 flex-1">Excluir "{removing.name}" para todo o time?</span>
              <Button size="xs" variant="destructive" disabled={busy} onClick={() => void remove(removing)}>
                Excluir
              </Button>
              <Button size="xs" variant="ghost" onClick={() => setRemoving(null)}>
                Cancelar
              </Button>
            </div>
          )}
          {canManage && (
            <>
              <input
                ref={file}
                type="file"
                accept=".svg,image/svg+xml"
                className="hidden"
                onChange={(e) => {
                  const chosen = e.target.files?.[0];
                  e.target.value = "";
                  if (chosen) void upload(chosen);
                }}
              />
              <Button size="sm" variant="outline" disabled={busy} onClick={() => file.current?.click()}>
                <Icon icon={Upload} /> {busy ? "Enviando…" : "Enviar SVG"}
              </Button>
            </>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      )}
      {children}
      {found.generic.length > 0 && <Grid title="Ícones" hits={found.generic} onPick={insert} />}
      {found.pieces.map((kit) => (
        <Grid key={kit.title} title={`Peças isométricas: ${kit.title}`} hits={kit.hits} onPick={insert} />
      ))}
      {found.clouds.length > 0 && <Grid title="AWS, Azure e Google Cloud" hits={found.clouds} onPick={insert} />}
      {found.moreClouds > 0 && <p className="text-xs text-muted-foreground">Mais {found.moreClouds} ícones de nuvem. Escreva mais do nome.</p>}
      {found.brands.length > 0 && <Grid title="Marcas" hits={found.brands} onPick={insert} />}
      {found.more > 0 && <p className="text-xs text-muted-foreground">Mais {found.more} marcas. Escreva mais do nome.</p>}
      {!query.trim() && <p className="text-xs text-muted-foreground">Busque pelo nome para ver as marcas e os ícones de nuvem.</p>}
    </>
  );
};
