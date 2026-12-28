// O que cada linha da auditoria diz em português. Só imports de tipos e sem DOM: o teste roda isto direto no Node.
// As ações são as de `internal/server/audit.go`; um teste do servidor confere que cada uma tem texto aqui.
import { ROLE_LABEL } from "../../workspace.ts";

export interface AuditEvent {
  id: string;
  at: string;
  action: string;
  /** O nome de hoje; "Pessoa removida" quando a conta foi excluída, "Plataforma" quando foi quem administra a plataforma. */
  actor: string;
  actorEmail: string;
  targetKind: string;
  targetId: string;
  /** O nome do alvo, enquanto ele existe. */
  target: string;
  detail: Record<string, unknown>;
  ip: string;
}
export interface AuditPage {
  events: AuditEvent[];
  /** Por onde continua ("" na última página). */
  next: string;
}

const ACTIONS: Record<string, string> = {
  "scene.trashed": "Moveu o desenho para a lixeira",
  "scene.purged": "Excluiu o desenho de vez",
  "scene.restored": "Restaurou o desenho da lixeira",
  "version.restored": "Restaurou uma versão do desenho",
  "version.deleted": "Excluiu uma versão do desenho",
  "comment.deleted": "Excluiu um comentário",
  "collection.deleted": "Excluiu a coleção",
  "icon.deleted": "Excluiu um ícone da biblioteca",
  "style.deleted": "Excluiu um estilo do time",
  "template.deleted": "Excluiu um modelo do time",
  "link.created": "Criou um link",
  "link.revoked": "Revogou um link",
  "embed.created": "Criou uma incorporação",
  "embed.revoked": "Revogou uma incorporação",
  "invite.created": "Convidou uma pessoa",
  "invite.cancelled": "Cancelou um convite",
  "invite.accepted": "Aceitou um convite e entrou",
  "member.role_changed": "Mudou o papel de uma pessoa",
  "member.removed": "Removeu uma pessoa do workspace",
  "member.left": "Saiu do workspace",
  "token.created": "Criou um token de API",
  "token.revoked": "Revogou um token de API",
  "oauth.authorized": "Autorizou a conexão de um aplicativo",
  "ai_key.saved": "Salvou a própria chave de IA",
  "ai_key.deleted": "Excluiu a própria chave de IA",
  "ai.switched": "Ligou ou desligou a IA",
  "workspace.created": "Criou o workspace",
  "workspace.renamed": "Mudou o nome do workspace",
  "workspace.deletion_asked": "Pediu a exclusão do workspace",
  "workspace.exported": "Exportou o workspace",
  "workspace.kept": "Cancelou a exclusão do workspace",
  "account.deleted": "Excluiu a conta",
  "platform.suspended": "Suspendeu o workspace",
  "platform.reactivated": "Reativou o workspace",
  "platform.deletion_marked": "Marcou o workspace para exclusão",
};

const text = (v: unknown): string => (typeof v === "string" ? v : "");
const lookup = (map: Record<string, string>, key: string): string => (Object.hasOwn(map, key) ? map[key] : key);

/** O que a pessoa fez. Ação que esta versão da tela não conhece aparece pelo nome dela. */
export const actionText = (e: AuditEvent): string => {
  if (e.action === "ai.switched" && typeof e.detail?.on === "boolean") return e.detail.on ? "Ligou a IA no workspace" : "Desligou a IA no workspace";
  return lookup(ACTIONS, e.action);
};

/** O que mais se sabe da ação: o papel, o modo do link, os escopos. Vazio quando não há o que dizer. */
export const detailText = (e: AuditEvent): string => {
  const d = e.detail ?? {};
  // O que um agente fez com um token de API (`via: "api"`, gravado pelo servidor) aparece como do agente, não como da pessoa dona do token.
  if (d.via === "api") return "por agente (token de API)";
  switch (e.action) {
    case "link.created":
      return [d.mode === "edit" ? "para editar" : d.mode === "view" ? "só para ver" : "", d.password === true ? "com senha" : ""].filter(Boolean).join(", ");
    case "invite.created":
    case "invite.accepted":
      return text(d.role) && `como ${lookup(ROLE_LABEL, text(d.role))}`;
    case "member.role_changed":
      return text(d.from) && text(d.to) ? `de ${lookup(ROLE_LABEL, text(d.from))} para ${lookup(ROLE_LABEL, text(d.to))}` : "";
    case "token.created":
    case "oauth.authorized":
      return Array.isArray(d.scopes) ? `escopos: ${d.scopes.filter((s) => typeof s === "string").join(", ")}` : "";
    case "ai_key.saved":
    case "ai_key.deleted":
      return text(d.provider);
    default:
      return "";
  }
};

const KINDS: Record<string, string> = { scene: "Desenho", collection: "Coleção", token: "Token", user: "Pessoa", icon: "Ícone", invite: "Convite", client: "Aplicativo" };

/** Em que alvo: o nome de hoje. O registro não guarda nomes, então o que já saiu aparece pelo começo do id. */
export const targetText = (e: AuditEvent): string => {
  if (!e.targetKind) return "";
  if (e.target) return e.target;
  if (e.targetKind === "user") return "Pessoa removida";
  return `${lookup(KINDS, e.targetKind)} ${text(e.targetId).slice(0, 8)}`;
};
