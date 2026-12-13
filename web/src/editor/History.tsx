import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError, api, type Version } from "../api";
import { exportSvg, restoreScene, type EngineFiles } from "../engine";
import { IconButton } from "./Chrome";
import { Action } from "./controls";

interface Props {
  sceneId: string;
  canEdit: boolean;
  files: () => EngineFiles;
  /** Called after a restore so the editor pulls the restored scene. */
  onRestored: () => void;
  /** Saves pending edits first, so "save version" captures what is on screen. */
  flush: () => Promise<void>;
  onError: (message: string) => void;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

export const HistoryPanel = (p: Props) => {
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [preview, setPreview] = useState<Version | null>(null);
  const fail = (e: unknown) => p.onError(e instanceof ApiError ? e.message : "Algo deu errado.");

  const load = useCallback(
    () => api.versions(p.sceneId).then(setVersions).catch(fail),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p.sceneId],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const saveVersion = async () => {
    const label = prompt("Nome desta versão", `Versão de ${when(new Date().toISOString())}`);
    if (!label?.trim()) return;
    try {
      await p.flush();
      await api.createVersion(p.sceneId, label);
      await load();
    } catch (e) {
      fail(e);
    }
  };

  const restore = async (v: Version) => {
    if (!confirm(`Restaurar "${v.label || when(v.createdAt)}"? O estado atual fica guardado no histórico.`)) return;
    try {
      await p.flush();
      await api.restoreVersion(p.sceneId, v.id);
      setPreview(null);
      p.onRestored();
      await load();
    } catch (e) {
      fail(e);
    }
  };

  return (
    <>
      {p.canEdit && (
        <Action size="default" onClick={() => void saveVersion()}>
          Salvar versão agora
        </Action>
      )}
      <p className="text-xs text-muted-foreground">
        Além das versões que você salva, um ponto automático é guardado no início de cada período de edição.
      </p>
      {versions === null ? (
        <p className="text-muted-foreground">Carregando…</p>
      ) : versions.length === 0 ? (
        <p className="text-muted-foreground">Nenhuma versão ainda.</p>
      ) : (
        <div className="flex flex-col gap-2">
          {versions.map((v) => (
            <div key={v.id} className="flex flex-col gap-1 rounded-lg border border-border bg-background px-2.5 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <strong className="min-w-0 truncate">{v.auto ? "Ponto automático" : v.label}</strong>
              </div>
              <div className="text-xs text-muted-foreground">
                {when(v.createdAt)}
                {v.authorName && ` · ${v.authorName}`}
              </div>
              <div className="flex min-w-0 items-center gap-2">
                <Action variant="ghost" onClick={() => setPreview(v)}>
                  Ver
                </Action>
                {p.canEdit && (
                  <>
                    <Action variant="ghost" onClick={() => void restore(v)}>
                      Restaurar
                    </Action>
                    <span className="flex-1" />
                    <IconButton
                      label="Excluir versão"
                      className="size-6"
                      onClick={() => {
                        if (confirm("Excluir esta versão do histórico?")) {
                          api.deleteVersion(p.sceneId, v.id).then(load).catch(fail);
                        }
                      }}
                    >
                      ×
                    </IconButton>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {preview && (
        <VersionPreview
          sceneId={p.sceneId}
          version={preview}
          files={p.files}
          canRestore={p.canEdit}
          onRestore={() => void restore(preview)}
          onClose={() => setPreview(null)}
          onError={fail}
        />
      )}
    </>
  );
};

const VersionPreview = (p: {
  sceneId: string;
  version: Version;
  files: () => EngineFiles;
  canRestore: boolean;
  onRestore: () => void;
  onClose: () => void;
  onError: (e: unknown) => void;
}) => {
  const box = useRef<HTMLDivElement>(null);
  const [empty, setEmpty] = useState(false);
  useEffect(() => {
    let live = true;
    api
      .version(p.sceneId, p.version.id)
      .then(async (v) => {
        const elements = restoreScene(v.elements).filter((el) => !el.isDeleted);
        if (!elements.length) {
          setEmpty(true);
          return;
        }
        const svg = await exportSvg({
          elements,
          appState: { ...v.appState, exportBackground: true },
          files: p.files(),
          exportPadding: 24,
        });
        if (live && box.current) {
          svg.removeAttribute("width");
          svg.removeAttribute("height");
          box.current.replaceChildren(svg);
        }
      })
      .catch(p.onError);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.sceneId, p.version.id]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4" onClick={p.onClose}>
      <div className="flex max-h-full w-[min(1000px,100%)] flex-col gap-3 overflow-y-auto rounded-4xl bg-popover p-5 text-popover-foreground shadow-xl" role="dialog" data-modal aria-label="Prévia da versão" onClick={(e) => e.stopPropagation()}>
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="min-w-0 truncate text-base font-medium">{p.version.auto ? "Ponto automático" : p.version.label}</h2>
          <span className="text-xs text-muted-foreground">{when(p.version.createdAt)}</span>
          <span className="flex-1" />
          {p.canRestore && (
            <Action variant="primary" onClick={p.onRestore}>
              Restaurar esta versão
            </Action>
          )}
          <Action variant="ghost" onClick={p.onClose}>
            Fechar
          </Action>
        </div>
        <div className="flex max-h-[70vh] min-h-60 items-center justify-center overflow-auto rounded-lg border border-border bg-white [&>svg]:h-auto [&>svg]:max-h-[68vh] [&>svg]:w-full" ref={box}>
          <span className="text-neutral-500">{empty ? "Esta versão estava vazia." : "Carregando…"}</span>
        </div>
      </div>
    </div>
  );
};
