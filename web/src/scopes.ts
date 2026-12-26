// Os escopos de um token de API ou de uma conexão: o que o agente pode fazer em nome da pessoa.
import type { Scope } from "./api";

export const SCOPES: { id: Scope; label: string; hint: string }[] = [
  { id: "read", label: "Ler", hint: "Listar, ler o código e exportar." },
  { id: "write", label: "Escrever", hint: "Criar desenhos e coleções, mudar o código, mandar para a lixeira e restaurar." },
  { id: "comment", label: "Comentar", hint: "Escrever comentários nos desenhos." },
  { id: "delete", label: "Apagar de vez", hint: "Apagar para sempre o que já está na lixeira. Não tem volta." },
];

/** Escopos que a pessoa só dá marcando de propósito: nenhuma tela os traz marcados. */
export const OPT_IN: Scope[] = ["delete"];

/** O que vem marcado quando a tela oferece estes escopos: tudo, menos o que se concede de propósito. */
export const preChecked = (offered: Scope[]): Scope[] => offered.filter((s) => !OPT_IN.includes(s));

export const scopeLabel = (s: Scope) => SCOPES.find((x) => x.id === s)?.label ?? s;
