// "Incorporar como imagem", na janela Compartilhar: o token que só entrega o desenho desenhado.
import { useCallback, useEffect, useState } from "react";

import { ApiError, api, type Embed } from "../api";
import { useAsk } from "../ui/dialogs";
import { Action } from "./controls";
import { Switch } from "../ui/components";
import { embedHtml, embedMarkdown, embedUrl } from "./embed";

export const EmbedSection = (p: { sceneId: string; title: string; canEdit: boolean; copied: string; onCopy: (key: string, text: string) => void }) => {
  const ask = useAsk();
  const [embeds, setEmbeds] = useState<Embed[] | null>(null);
  const [error, setError] = useState("");
  const [animated, setAnimated] = useState(false);
  const fail = (e: unknown) => setError(e instanceof ApiError ? e.message : "Não foi possível atualizar a incorporação. Tente de novo.");
  const load = useCallback(() => api.embeds(p.sceneId).then(setEmbeds).catch(fail), [p.sceneId]);
  useEffect(() => {
    void load();
  }, [load]);
  const run = (action: Promise<unknown>) => action.then(() => setError(""), fail).then(load);

  return (
    <section className="flex flex-col gap-2 border-t border-border pt-3" aria-label="Incorporar como imagem">
      {ask.element}
      <h3 className="text-sm font-medium">Incorporar como imagem</h3>
      <p className="text-xs text-muted-foreground">
        Para README, wiki ou site: <strong className="font-medium text-foreground">quem tiver o endereço vê o desenho sem login</strong>, sempre
        na versão atual. O token só entrega a imagem; não abre o editor, o documento nem os comentários.
      </p>
      <p className="rounded-lg bg-muted px-3 py-2 text-xs text-foreground">
        <strong className="font-medium">O token não tem validade nem senha</strong>, e revogar os links não o revoga: revogue o próprio token.
        A imagem carrega o que está coberto por outra forma; para esconder um dado, exclua o elemento.
      </p>
      {error && <div role="alert" className="rounded-lg bg-destructive/10 px-4 py-2 text-destructive-ink">{error}</div>}
      {embeds?.some((e) => e.token) && (
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 flex-col">
            <span>Fluxo animado</span>
            <span className="text-xs text-muted-foreground">Pontos andam pelas setas, na ordem do fluxo. Vale para o que você copiar daqui em diante.</span>
          </span>
          <Switch checked={animated} onCheckedChange={setAnimated} label="Fluxo animado" />
        </div>
      )}
      {embeds?.map((e) => {
        const url = embedUrl(location.origin, e.token, animated);
        return (
          <div key={e.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-2">
            {e.token ? (
              <>
                <span className="min-w-0 basis-full truncate font-mono text-xs" title={url}>
                  {url}
                </span>
                <Action variant="ghost" onClick={() => p.onCopy(`${e.id}m`, embedMarkdown(p.title, url))}>
                  {p.copied === `${e.id}m` ? "Copiado" : "Copiar Markdown"}
                </Action>
                <Action variant="ghost" onClick={() => p.onCopy(`${e.id}h`, embedHtml(p.title, url, animated ? embedUrl(location.origin, e.token) : ""))}>
                  {p.copied === `${e.id}h` ? "Copiado" : "Copiar HTML"}
                </Action>
              </>
            ) : (
              <p className="min-w-0 basis-full text-xs text-muted-foreground">
                Este token funciona, mas o endereço não pode mais ser mostrado. Para ter um endereço que dê para copiar, crie outro token.
              </p>
            )}
            {p.canEdit && (
              <Action
                variant="destructive"
                onClick={async () => {
                  if (await ask.confirm({ title: "Revogar este token?", description: "A imagem some das páginas que a usam.", confirm: "Revogar" })) void run(api.deleteEmbed(p.sceneId, e.id));
                }}
              >
                Revogar
              </Action>
            )}
          </div>
        );
      })}
      {p.canEdit && (
        <div>
          <Action onClick={() => void run(api.createEmbed(p.sceneId))}>
            Criar token de incorporação
          </Action>
        </div>
      )}
    </section>
  );
};
