import { useCallback, useEffect, useState } from "react";

import { ApiError, api, type ShareLink } from "../api";
import { Input, Select } from "../ui/components";
import { IconButton } from "./Chrome";
import { Action } from "./controls";
import { EmbedSection } from "./EmbedSection";

const expiryOptions = [
  { label: "Nunca expira", days: 0 },
  { label: "Expira em 1 dia", days: 1 },
  { label: "Expira em 7 dias", days: 7 },
  { label: "Expira em 30 dias", days: 30 },
];

export const linkUrl = (l: ShareLink) => `${location.origin}/s/${l.token}`;

export const ShareDialog = (p: { sceneId: string; title: string; canEdit: boolean; onClose: () => void }) => {
  const [links, setLinks] = useState<ShareLink[] | null>(null);
  const [mode, setMode] = useState<"view" | "edit">("view");
  const [password, setPassword] = useState("");
  const [days, setDays] = useState(0);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const fail = (e: unknown) => setError(e instanceof ApiError ? e.message : "Algo deu errado.");

  const load = useCallback(() => api.shares(p.sceneId).then(setLinks).catch(fail), [p.sceneId]);
  useEffect(() => {
    void load();
  }, [load]);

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
      prompt("Copie o texto:", text);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4" onClick={p.onClose}>
      <div className="flex max-h-full w-[min(560px,100%)] flex-col gap-3 overflow-y-auto rounded-4xl bg-popover p-5 text-popover-foreground shadow-xl" role="dialog" data-modal aria-label="Compartilhar" onClick={(e) => e.stopPropagation()}>
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="text-base font-medium">Compartilhar</h2>
          <span className="flex-1" />
          <IconButton label="Fechar" className="size-[30px] text-lg" onClick={p.onClose}>
            ×
          </IconButton>
        </div>
        <p className="text-xs text-muted-foreground">
          Quem tem login no workspace já abre este desenho pelo endereço da página. Os links abaixo dão acesso a quem
          não tem login, sem precisar de conta.
        </p>
        <p className="rounded-lg bg-muted px-3 py-2 text-xs text-foreground">
          <strong className="font-medium">O link também abre o documento deste desenho.</strong> Quem recebe um link que
          pode editar também escreve nele, e o documento não tem histórico de versões.
        </p>
        {error && <div role="alert" className="rounded-lg bg-destructive/10 px-4 py-2 text-destructive">{error}</div>}

        {p.canEdit && (
          <div className="flex flex-wrap gap-2 [&>*]:grow [&>*]:basis-[calc(50%-0.25rem)] max-[480px]:[&>*]:basis-full">
            <Select value={mode} onChange={(e) => setMode(e.target.value as "view" | "edit")} aria-label="Permissão">
              <option value="view">Somente leitura</option>
              <option value="edit">Pode editar e comentar</option>
            </Select>
            <Select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Validade">
              {expiryOptions.map((o) => (
                <option key={o.days} value={o.days}>
                  {o.label}
                </option>
              ))}
            </Select>
            <Input
              type="text"
              autoComplete="off"
              placeholder="Senha (opcional)"
              value={password}
              maxLength={72}
              onChange={(e) => setPassword(e.target.value)}
            />
            <Action variant="primary" size="default" onClick={() => void create()}>
              Criar link
            </Action>
          </div>
        )}

        {links === null ? (
          <p className="text-muted-foreground">Carregando…</p>
        ) : links.length === 0 ? (
          <p className="text-muted-foreground">Nenhum link criado.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {links.map((l) => (
              <div key={l.id} className="flex flex-col gap-1 rounded-lg border border-border bg-background px-2.5 py-2">
                <div className="flex min-w-0 items-center gap-2">
                  <strong>{l.mode === "edit" ? "Pode editar" : "Somente leitura"}</strong>
                  <span className="text-xs text-muted-foreground">
                    {l.hasPassword && "com senha · "}
                    {l.expiresAt ? `expira ${new Date(l.expiresAt).toLocaleDateString("pt-BR")}` : "não expira"}
                  </span>
                </div>
                <Input className="font-mono text-xs" readOnly value={linkUrl(l)} onFocus={(e) => e.target.select()} />
                <div className="flex flex-wrap items-center gap-2">
                  <Action variant="ghost" onClick={() => void copy(l.id, linkUrl(l))}>
                    {copied === l.id ? "Copiado" : "Copiar link"}
                  </Action>
                  <Action variant="ghost" onClick={() => void copy(`${l.id}p`, `${linkUrl(l)}?present=1`)}>
                    {copied === `${l.id}p` ? "Copiado" : "Link de apresentação"}
                  </Action>
                  <Action
                    variant="ghost"
                    onClick={() =>
                      void copy(
                        `${l.id}e`,
                        `<iframe src="${linkUrl(l)}?embed=1" width="100%" height="600" style="border:0" allowfullscreen></iframe>`,
                      )
                    }
                  >
                    {copied === `${l.id}e` ? "Copiado" : "Código de incorporação"}
                  </Action>
                  <span className="flex-1" />
                  {p.canEdit && (
                    <Action
                      variant="destructive"
                      onClick={() => {
                        if (confirm("Revogar este link? Quem o tiver perde o acesso na hora.")) {
                          api.deleteShare(p.sceneId, l.id).then(load).catch(fail);
                        }
                      }}
                    >
                      Revogar
                    </Action>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        <EmbedSection sceneId={p.sceneId} title={p.title} canEdit={p.canEdit} copied={copied} onCopy={(key, text) => void copy(key, text)} />
      </div>
    </div>
  );
};
