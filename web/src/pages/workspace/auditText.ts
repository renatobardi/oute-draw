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
/** Alguém com linhas no registro, ainda no workspace ou não. */
export interface AuditPerson {
  id: string;
  name: string;
  email: string;
}

export interface AuditPage {
  events: AuditEvent[];
  /** Por onde continua ("" na última página). */
  next: string;
  /** Só na primeira página: quem tem linhas no registro, com ou sem filtro. */
  people?: AuditPerson[];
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

/** O que se escolhe para filtrar o registro. As datas são "AAAA-MM-DD", como o campo de data as dá. */
export interface AuditFilter {
  action: string;
  actor: string;
  from: string;
  to: string;
}
export const NO_AUDIT_FILTER: AuditFilter = { action: "", actor: "", from: "", to: "" };

/** As ações que o filtro oferece: as que têm texto aqui. A de ligar ou desligar a IA é uma só. */
export const ACTION_OPTIONS: readonly (readonly [string, string])[] = [["", "Todas"], ...Object.entries(ACTIONS).sort(([, a], [, b]) => a.localeCompare(b, "pt-BR"))];

// O servidor aceita em `from` e `to` um instante do ano 2000 ao 9999, em UTC (`auditFilter`, em internal/server/audit.go).
const FIRST_INSTANT = Date.UTC(2000, 0, 1);
const LAST_INSTANT = Date.UTC(9999, 11, 31, 23, 59, 59, 999);

/**
 * O começo do dia de uma data do campo no fuso de quem olha, `after` dias depois; "" quando o campo não tem uma
 * data dele. O instante sai sempre dentro do que o servidor aceita: a leste de UTC o dia 01/01/2000 começa em
 * 1999, e a oeste o dia 31/12/9999 acaba no ano 10000. O registro não tem linha fora dessa faixa, então nada se perde.
 */
const instant = (date: string, after = 0): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return "";
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const real = new Date(year, month - 1, day);
  // O ano digitado pela metade (0002, 0202) e o dia que não existe (30 de fevereiro) ficam de fora.
  if (year < 2000 || real.getFullYear() !== year || real.getMonth() !== month - 1 || real.getDate() !== day) return "";
  const at = new Date(year, month - 1, day + after).getTime();
  return new Date(Math.min(Math.max(at, FIRST_INSTANT), LAST_INSTANT)).toISOString();
};

/** O filtro como vai no pedido; "" quando não filtra. "Até" leva o dia inteiro. */
export const auditQuery = (f: AuditFilter): string => {
  const out = new URLSearchParams();
  if (f.action) out.set("action", f.action);
  if (f.actor) out.set("actor", f.actor);
  const from = instant(f.from);
  if (from) out.set("from", from);
  const to = instant(f.to, 1);
  if (to) out.set("to", to);
  return out.toString();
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
