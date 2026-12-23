import { Copy, Check, Link as LinkIcon, Lock } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { ApiError, api, type ShareLink } from "../api";
import { Badge, Dialog, Icon, Input, Label, Select } from "../ui/components";
import { useAsk } from "../ui/dialogs";
import { IconButton, useEscape } from "./Chrome";
import { Action } from "./controls";
import { EmbedSection } from "./EmbedSection";
import { expiryLabel } from "./labels";

const expiryOptions = [
  { label: "Nunca expira", days: 0 },
  { label: "Expira em 1 dia", days: 1 },
  { label: "Expira em 7 dias", days: 7 },
  { label: "Expira em 30 dias", days: 30 },
];

/** O servidor não conseguiu ler o endereço guardado (a chave dele mudou): o link vale, mas não há o que copiar. */
const HIDDEN_LINK = "Este link funciona, mas o endereço não pode mais ser mostrado. Para ter um endereço que dê para copiar, crie outro link.";

export const linkUrl = (l: ShareLink) => `${location.origin}/s/${l.token}`;

/** `viewer`: quem só lê não vê os links nem os tokens (são segredos de quem edita), e a janela diz isso. */
export const ShareDialog = (p: { sceneId: string; title: string; canEdit: boolean; viewer?: boolean; onClose: () => void }) => {
  const [links, setLinks] = useState<ShareLink[] | null>(null);
  const [mode, setMode] = useState<"view" | "edit">("view");
  const [password, setPassword] = useState("");
  const [days, setDays] = useState(0);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [manual, setManual] = useState("");
  const ask = useAsk();
  const fail = (e: unknown) => setError(e instanceof ApiError ? e.message : "Não foi possível atualizar os links. Tente de novo.");

  useEscape(true, p.onClose);

  const load = useCallback(() => api.shares(p.sceneId).then(setLinks).catch(fail), [p.sceneId]);
  useEffect(() => {
    // Para quem só lê, a lista de links nem é pedida ao servidor.
    if (!p.viewer) void load();
  }, [load, p.viewer]);

  if (p.viewer) {
    return (
      <Dialog
        open
        closeOnBackdrop
        onOpenChange={(o) => !o && p.onClose()}
        title={`Compartilhar “${p.title}”`}
        description="Membros do workspace já têm acesso."
        className="relative m-auto w-[min(35rem,calc(100%-2rem))] [&_h2]:[overflow-wrap:anywhere]"
      >
        <p className="rounded-lg bg-muted px-3 py-2 text-foreground">Só editores veem e criam os links deste desenho. Peça a um editor ou admin do workspace.</p>
      </Dialog>
    );
  }

  const create = async () => {
    try {
      await api.createShare(p.sceneId, {
        mode,
        password: password || undefined,
        expiresAt: days ? new Date(Date.now() + days * 86400_000).toISOString() : null,
      });
      setPassword("");
      setError("");
      await load();
    } catch (e) {
      fail(e);
    }
  };

  const copy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(""), 1500);
    } catch {
      // A área de transferência foi recusada: o texto aparece num campo, já selecionado, para copiar à mão.
      setManual(text);
    }
  };

  const field = "flex min-w-0 flex-col gap-1.5 text-xs font-medium text-muted-foreground [&>select]:text-foreground [&>input]:text-foreground";

  return (
    <Dialog
      open
      closeOnBackdrop
      onOpenChange={(o) => !o && p.onClose()}
      title={`Compartilhar “${p.title}”`}
      description="Membros do workspace já têm acesso. Links abrem sem login, só com um token válido."
      className="relative m-auto w-[min(35rem,calc(100%-2rem))] [&_h2]:[overflow-wrap:anywhere]"
    >
      {ask.element}
      <div className="flex flex-col gap-4">
        {manual && (
          <Label className="flex flex-col gap-2 rounded-lg bg-muted px-3 py-2 text-xs">
            O navegador não deixou copiar. Copie o texto daqui:
            <Input readOnly autoFocus aria-label="Texto para copiar" value={manual} className="font-mono text-xs" onFocus={(e) => e.target.select()} onBlur={() => setManual("")} />
          </Label>
        )}
        <p className="rounded-lg bg-muted px-3 py-2 text-xs text-foreground">
          <strong className="font-medium">O link também abre o documento deste desenho.</strong> Quem recebe um link que pode editar também escreve nele, e o documento não
          tem histórico de versões.
        </p>
        {error && <div role="alert" className="rounded-lg bg-destructive/10 px-4 py-2 text-destructive-ink">{error}</div>}

        {p.canEdit && (
          <section aria-label="Novo link" className="flex flex-col gap-2.5 rounded-2xl bg-muted/50 p-3.5">
            <h3 className="font-medium">Novo link</h3>
            <div className="grid grid-cols-2 gap-2.5 max-[480px]:grid-cols-1">
              <label className={field}>
                Permissão
                <Select value={mode} onChange={(e) => setMode(e.target.value as "view" | "edit")}>
                  <option value="view">Pode ver</option>
                  <option value="edit">Pode editar e comentar</option>
                </Select>
              </label>
              <label className={field}>
                Validade
                <Select value={days} onChange={(e) => setDays(Number(e.target.value))}>
                  {expiryOptions.map((o) => (
                    <option key={o.days} value={o.days}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              </label>
            </div>
            <label className={field}>
              Senha (opcional)
              <Input type="password" autoComplete="new-password" placeholder="Sem senha" value={password} maxLength={72} onChange={(e) => setPassword(e.target.value)} />
            </label>
            <div className="flex justify-end">
              <Action variant="primary" onClick={() => void create()}>
                <Icon icon={LinkIcon} />
                Criar link
              </Action>
            </div>
          </section>
        )}

        <section aria-label="Links criados" className="flex flex-col gap-2">
          <h3 className="font-medium">Links criados</h3>
          {links === null ? (
            <p className="text-muted-foreground">Carregando…</p>
          ) : links.length === 0 ? (
            <p className="text-muted-foreground">Nenhum link criado.</p>
          ) : (
            links.map((l) => (
              <div key={l.id} className="flex flex-col gap-1.5 rounded-xl px-3 py-2.5 ring-1 ring-foreground/10">
                <div className="flex items-center gap-2.5">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={l.mode === "edit" ? "default" : "secondary"}>{l.mode === "edit" ? "Pode editar" : "Pode ver"}</Badge>
                      {l.hasPassword && (
                        <Badge variant="outline">
                          <Icon icon={Lock} />
                          senha
                        </Badge>
                      )}
                      <span className="text-xs text-muted-foreground" title={l.expiresAt ? new Date(l.expiresAt).toLocaleString("pt-BR") : undefined}>
                        {expiryLabel(l.expiresAt, Date.now())}
                      </span>
                    </div>
                    {l.token ? (
                      <code className="truncate font-mono text-xs text-muted-foreground" title={linkUrl(l)}>
                        {linkUrl(l)}
                      </code>
                    ) : (
                      <p className="text-xs text-muted-foreground">{HIDDEN_LINK}</p>
                    )}
                  </div>
                  {l.token && (
                    <IconButton label={copied === l.id ? "Copiado" : "Copiar link"} onClick={() => void copy(l.id, linkUrl(l))}>
                      <Icon icon={copied === l.id ? Check : Copy} />
                    </IconButton>
                  )}
                  {p.canEdit && (
                    <Action
                      variant="destructive"
                      size="xs"
                      onClick={async () => {
                        if (await ask.confirm({ title: "Revogar este link?", description: "Quem o tiver perde o acesso na hora.", confirm: "Revogar" })) {
                          api.deleteShare(p.sceneId, l.id).then(load).catch(fail);
                        }
                      }}
                    >
                      Revogar
                    </Action>
                  )}
                </div>
                {l.token && (
                  <div className="flex flex-wrap gap-1.5">
                    <Action variant="ghost" size="xs" onClick={() => void copy(`${l.id}p`, `${linkUrl(l)}?present=1`)}>
                      {copied === `${l.id}p` ? "Copiado" : "Link de apresentação"}
                    </Action>
                    <Action
                      variant="ghost"
                      size="xs"
                      onClick={() => void copy(`${l.id}e`, `<iframe src="${linkUrl(l)}?embed=1" width="100%" height="600" style="border:0" allowfullscreen></iframe>`)}
                    >
                      {copied === `${l.id}e` ? "Copiado" : "Código de incorporação"}
                    </Action>
                  </div>
                )}
              </div>
            ))
          )}
        </section>
        <EmbedSection sceneId={p.sceneId} title={p.title} canEdit={p.canEdit} copied={copied} onCopy={(key, text) => void copy(key, text)} />
      </div>
    </Dialog>
  );
};
