import { Pencil, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError, api, type Version } from "../api";
import { exportSvg, restoreScene, type EngineFiles } from "../engine";
import { Badge, Dialog, Icon } from "../ui/components";
import { useAsk } from "../ui/dialogs";
import { daysLabel } from "../workspace";
import { IconButton, useEscape } from "./Chrome";
import { Action } from "./controls";
import { GuestBadge } from "./GuestBadge";
import { besideBadge } from "./labels";
import { PanelBody, PanelFooter, PanelToolbar } from "./panel";

interface Props {
  sceneId: string;
  canEdit: boolean;
  files: () => EngineFiles;
  /** Called after a restore so the editor pulls the restored scene. */
  onRestored: () => void;
  /** Saves pending edits first, so "save version" captures what is on screen. */
  flush: () => Promise<void>;
  onError: (message: string) => void;
  /** Depois de quantos dias o servidor exclui um ponto automático; 0 é nunca. */
  autoDays?: number;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

export const HistoryPanel = (p: Props) => {
  const ask = useAsk();
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [preview, setPreview] = useState<Version | null>(null);
  const fail = (e: unknown) => p.onError(e instanceof ApiError ? e.message : "Não foi possível atualizar o histórico. Tente de novo.");

  const load = useCallback(
    () => api.versions(p.sceneId).then(setVersions).catch(fail),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p.sceneId],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const saveVersion = async () => {
    const label = await ask.name({ title: "Nomear versão atual", label: "Nome desta versão", initial: `Versão de ${when(new Date().toISOString())}`, confirm: "Salvar versão" });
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
    if (!(await ask.confirm({ title: `Restaurar “${v.label || when(v.createdAt)}”?`, description: "O estado atual fica guardado no histórico.", confirm: "Restaurar", tone: "primary" }))) return;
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
      {ask.element}
      {p.canEdit && (
        <PanelToolbar>
          <Action onClick={() => void saveVersion()}>
            <Icon icon={Pencil} />
            Nomear versão atual
          </Action>
        </PanelToolbar>
      )}
      <PanelBody className="gap-1 px-2.5">
        {versions === null ? (
          <p className="px-2 text-muted-foreground">Carregando…</p>
        ) : (
          <>
            <div className="flex shrink-0 flex-col gap-0.5 p-2">
              <div className="flex items-center gap-2">
                <span className="flex-1 font-medium">Agora</span>
                <Badge>atual</Badge>
              </div>
              <span className="text-xs text-muted-foreground">O desenho como está na tela</span>
            </div>
            {versions.length === 0 && <p className="px-2 text-muted-foreground">Nenhuma versão guardada ainda.</p>}
            {versions.map((v) => (
              <div key={v.id} className="flex shrink-0 flex-col gap-0.5 p-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-medium">{v.auto ? "Ponto automático" : v.label}</span>
                  {!v.auto && <Badge variant="outline">nomeada</Badge>}
                </div>
                <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {besideBadge(v)} {v.guest === true && <GuestBadge />} {v.authorName && "· "}
                  {when(v.createdAt)}
                </span>
                <div className="mt-1 flex items-center gap-1.5">
                  <Action variant="ghost" size="xs" onClick={() => setPreview(v)}>
                    Prévia
                  </Action>
                  {p.canEdit && (
                    <>
                      <Action size="xs" onClick={() => void restore(v)}>
                        Restaurar
                      </Action>
                      <span className="flex-1" />
                      <IconButton
                        label="Excluir versão"
                        className="size-6"
                        onClick={async () => {
                          if (await ask.confirm({ title: "Excluir esta versão do histórico?", confirm: "Excluir" })) {
                            api.deleteVersion(p.sceneId, v.id).then(load).catch(fail);
                          }
                        }}
                      >
                        <Icon icon={X} />
                      </IconButton>
                    </>
                  )}
                </div>
              </div>
            ))}
          </>
        )}
      </PanelBody>
      <PanelFooter>
        <p className="text-xs text-muted-foreground">
          Um ponto automático é guardado no início de cada período de edição{p.autoDays ? ` e sai depois de ${daysLabel(p.autoDays)}; o que tem nome fica` : ""}.
          {p.canEdit && " Restaurar cria um ponto novo no histórico, então também dá para desfazer."}
        </p>
      </PanelFooter>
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
  useEscape(true, p.onClose);
  return (
    <Dialog
      open
      closeOnBackdrop
      onOpenChange={(o) => !o && p.onClose()}
      title={p.version.auto ? "Ponto automático" : p.version.label}
      description={when(p.version.createdAt)}
      className="w-[min(62.5rem,calc(100%-2rem))]"
    >
      <div className="flex flex-col gap-3">
        <div className="flex max-h-[60vh] min-h-60 items-center justify-center overflow-auto rounded-lg border border-border bg-white [&>svg]:h-auto [&>svg]:max-h-[58vh] [&>svg]:w-full" ref={box}>
          <span className="text-neutral-500">{empty ? "Esta versão estava vazia." : "Carregando…"}</span>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Action variant="ghost" onClick={p.onClose}>
            Fechar
          </Action>
          {p.canRestore && (
            <Action variant="primary" onClick={p.onRestore}>
              Restaurar esta versão
            </Action>
          )}
        </div>
      </div>
    </Dialog>
  );
};
