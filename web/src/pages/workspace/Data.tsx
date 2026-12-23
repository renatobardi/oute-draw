// Os dados do workspace e da pessoa: exportar, excluir e, no prazo, voltar atrás. O servidor confere tudo de
// novo; aqui só aparece o que o papel da pessoa permite.
import { ArchiveRestore, Download, Trash2, UserX } from "lucide-react";
import { useState } from "react";

import { ApiError, api, type Me } from "../../api";
import { navigate } from "../../nav";
import { Button, Card, Icon } from "../../ui/components";
import { TypedConfirmDialog } from "../../ui/dialogs";
import { NEW_WORKSPACE_PATH, appPath, type LeavingWorkspace } from "../../workspace";
import { SIGN_OUT } from "../Standalone";

const text = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

/** "30/12/2026"; vazio quando o servidor não disse a data. */
const day = (iso: string) => (iso ? new Date(iso).toLocaleDateString("pt-BR") : "");

const Problem = ({ children }: { children: string }) =>
  children ? (
    <p role="alert" className="text-destructive [overflow-wrap:anywhere]">
      {children}
    </p>
  ) : null;

/**
 * Baixa pelo navegador, que grava direto no disco: um workspace pode ter centenas de megabytes. Antes, o
 * servidor diz se pode começar; a recusa vira uma frase na tela em vez de um download que falha.
 */
const useDownload = (check: () => Promise<void>, url: () => string, started: string, failed: string) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const run = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    setNote("");
    try {
      await check();
      const a = document.createElement("a");
      a.href = url();
      a.download = "";
      a.click();
      setNote(started);
    } catch (e) {
      setError(text(e, failed));
    }
    setBusy(false);
  };
  return { busy, error, note, run };
};

/** Exportar o workspace: só para um dono. Num workspace suspenso também vale. */
export const ExportWorkspace = () => {
  const download = useDownload(
    api.canExportWorkspace,
    api.exportWorkspaceUrl,
    "A exportação começou: acompanhe nos downloads do navegador. Se ela for interrompida, comece de novo.",
    "Não foi possível exportar o workspace. Tente de novo.",
  );
  return (
    <Card className="flex flex-col gap-3 p-5">
      <div className="flex items-center gap-2">
        <Icon icon={Download} />
        <h2 className="text-base font-semibold">Exportar o workspace</h2>
      </div>
      <p className="text-muted-foreground">
        Um arquivo .zip com todos os desenhos (os da lixeira também) e as imagens deles, os documentos, os comentários e a lista de membros. Os desenhos voltam a abrir em Importar. O histórico de versões, os links e os tokens não vão.
      </p>
      <Problem>{download.error}</Problem>
      {download.note && <p role="status">{download.note}</p>}
      <Button variant="outline" size="sm" className="self-start" disabled={download.busy} onClick={() => void download.run()}>
        Exportar o workspace
      </Button>
    </Card>
  );
};

/** Excluir o workspace: só para um dono, e com ele ativo. */
export const DeleteWorkspace = ({ me, onAccount }: { me: Me; onAccount: () => void }) => {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const workspace = me.workspace;
  if (!workspace) return null;
  const remove = async (typed: string) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api.deleteWorkspace(typed);
      // O workspace some na hora. A lista dos que estão em exclusão aparece nas Configurações de outro, ou em "Criar workspace".
      const other = me.workspaces.find((w) => w.slug !== workspace.slug);
      navigate(other ? appPath(other.slug, { kind: "settings" }) : NEW_WORKSPACE_PATH);
      // Depois de sair da tela dele: a sessão relida já não o tem na lista, e o traz entre os que estão em exclusão.
      onAccount();
    } catch (e) {
      setError(text(e, "Não foi possível excluir o workspace. Tente de novo."));
      setBusy(false);
    }
  };
  return (
    <Card className="flex flex-col gap-3 p-5">
      <div className="flex items-center gap-2">
        <Icon icon={Trash2} />
        <h2 className="text-base font-semibold">Excluir o workspace</h2>
      </div>
      <p className="text-muted-foreground">
        Na hora, ninguém mais entra e os links param de abrir. Por 7 dias um dono ainda pode manter o workspace; depois tudo o que é dele é excluído de vez. Se quiser guardar os desenhos, exporte antes: em exclusão, não dá mais.
      </p>
      <Problem>{error}</Problem>
      <Button variant="destructive" size="sm" className="self-start" disabled={busy} onClick={() => setAsking(true)}>
        {busy ? "Excluindo…" : "Excluir o workspace…"}
      </Button>
      {asking && (
        <TypedConfirmDialog
          title={`Excluir o workspace “${workspace.name}”?`}
          description="Todos os membros perdem o acesso agora, e os links e tokens param. Você tem 7 dias para voltar atrás."
          label="Digite o endereço do workspace para confirmar"
          expected={workspace.slug}
          confirm="Excluir o workspace"
          onConfirm={(typed) => void remove(typed)}
          onClose={() => setAsking(false)}
        />
      )}
    </Card>
  );
};

/** Os workspaces em exclusão de que a pessoa é dona, com "Manter". Sem nenhum, não aparece. */
export const LeavingWorkspaces = ({ list, onKept, plain = false }: { list: LeavingWorkspace[]; onKept: (slug: string) => void; plain?: boolean }) => {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [kept, setKept] = useState("");
  const keep = async (w: LeavingWorkspace) => {
    if (busy) return;
    setBusy(w.slug);
    setError("");
    setKept("");
    try {
      await api.keepWorkspace(w.slug);
      setKept(`O workspace “${w.name}” foi mantido. Ele voltou para a sua lista.`);
      onKept(w.slug);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 404 ? `O prazo de “${w.name}” acabou, ou outra pessoa já o manteve. Recarregue a página.` : text(e, "Não foi possível manter o workspace. Tente de novo."));
    }
    setBusy("");
  };
  if (!list.length && !kept && !error) return null;
  const body = (
    <>
      <div className="flex items-center gap-2">
        <Icon icon={ArchiveRestore} />
        <h2 className="text-base font-semibold">Workspaces em exclusão</h2>
      </div>
      {list.length > 0 && (
        <ul className="flex flex-col divide-y divide-border">
          {list.map((w) => (
            <li key={w.slug} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
              <span className="flex min-w-0 grow basis-48 flex-col leading-snug">
                <span className="font-medium [overflow-wrap:anywhere]">{w.name}</span>
                <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  /w/{w.slug}
                  {w.keepUntil && ` · dá para manter até ${day(w.keepUntil)}`}
                </span>
              </span>
              <Button variant="outline" size="sm" aria-label={`Manter o workspace ${w.name}`} disabled={!!busy} onClick={() => void keep(w)}>
                {busy === w.slug ? "Mantendo…" : "Manter"}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Problem>{error}</Problem>
      {kept && <p role="status">{kept}</p>}
    </>
  );
  return plain ? <section className="flex flex-col gap-2 border-t border-border pt-4">{body}</section> : <Card className="flex flex-col gap-2 p-5">{body}</Card>;
};

/** Exportar os próprios dados e excluir a conta. Aparece no Perfil e, para quem não tem workspace, em "Criar workspace". */
export const MyData = ({ email, plain = false, beforeAcceptance = false }: { email: string; plain?: boolean; /** Na tela do aceite, em que as telas do workspace ainda não abrem. */ beforeAcceptance?: boolean }) => {
  const download = useDownload(api.canExportAccount, api.exportAccountUrl, "O arquivo está nos downloads do navegador.", "Não foi possível exportar os seus dados. Tente de novo.");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [blocking, setBlocking] = useState<{ slug: string; name: string } | null>(null);
  const remove = async (typed: string) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setBlocking(null);
    try {
      await api.deleteAccount(typed);
      location.assign(SIGN_OUT);
    } catch (e) {
      const where = e instanceof ApiError && e.status === 409 ? e.workspace : undefined;
      if (where) setBlocking(where);
      else setError(text(e, "Não foi possível excluir a conta. Tente de novo."));
      setBusy(false);
    }
  };
  const body = (
    <>
      <div className="flex items-center gap-2">
        <Icon icon={UserX} />
        <h2 className="text-base font-semibold">Seus dados</h2>
      </div>
      <p className="text-muted-foreground">Baixe em JSON o que o Draw guarda de você: o perfil, os workspaces em que você está, a sua biblioteca e os comentários que escreveu. Os desenhos são do workspace: quem exporta é um dono, em Configurações.</p>
      <Problem>{download.error}</Problem>
      {download.note && <p role="status">{download.note}</p>}
      <Button variant="outline" size="sm" className="self-start" disabled={download.busy} onClick={() => void download.run()}>
        Exportar meus dados
      </Button>
      <p className="pt-2 text-muted-foreground">
        Excluir a conta tira você de todos os workspaces, revoga os seus tokens e troca o seu nome por “Pessoa removida” no que você escreveu. Os desenhos ficam com o workspace. Não dá para desfazer.
      </p>
      <Problem>{error}</Problem>
      {blocking && (
        <div role="alert" className="flex flex-col items-start gap-2 rounded-xl bg-destructive/10 px-3.5 py-2.5 text-destructive-ink [overflow-wrap:anywhere]">
          <span>A conta não foi excluída: você é a única pessoa dona do workspace “{blocking.name}”, que tem outras pessoas. Torne uma delas dona em Membros, ou exclua o workspace em Configurações, e tente de novo.{beforeAcceptance && " Para abrir essas telas é preciso aceitar os documentos; se não quiser, escreva para o contato que está na Política de privacidade."}</span>
          {!beforeAcceptance && <span className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => navigate(appPath(blocking.slug, { kind: "members" }))}>
              Abrir Membros
            </Button>
            <Button variant="outline" size="sm" onClick={() => navigate(appPath(blocking.slug, { kind: "settings" }))}>
              Abrir Configurações
            </Button>
          </span>}
        </div>
      )}
      <Button variant="destructive" size="sm" className="self-start" disabled={busy} onClick={() => setAsking(true)}>
        {busy ? "Excluindo…" : "Excluir minha conta…"}
      </Button>
      {asking && (
        <TypedConfirmDialog
          title="Excluir a sua conta?"
          description="Isso não pode ser desfeito. Os workspaces em que só você está são excluídos junto, com os desenhos. Se entrar de novo depois, você começa uma conta nova."
          label="Digite o seu e-mail para confirmar"
          expected={email}
          confirm="Excluir minha conta"
          onConfirm={(typed) => void remove(typed)}
          onClose={() => setAsking(false)}
        />
      )}
    </>
  );
  return plain ? <section className="flex flex-col gap-3 border-t border-border pt-4">{body}</section> : <Card className="flex flex-col gap-3 p-5">{body}</Card>;
};
