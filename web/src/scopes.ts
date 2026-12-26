// Os escopos de um token de API ou de uma conexão: o que o agente pode fazer em nome da pessoa.
import type { Scope } from "./api";

export const SCOPES: { id: Scope; label: string; hint: string }[] = [
  { id: "read", label: "Ler", hint: "Listar, ler o código e exportar." },
  { id: "write", label: "Escrever", hint: "Criar desenhos e coleções e mudar o código." },
  { id: "comment", label: "Comentar", hint: "Escrever comentários nos desenhos." },
];

export const scopeLabel = (s: Scope) => SCOPES.find((x) => x.id === s)?.label ?? s;
