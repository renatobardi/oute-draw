// O que a tela de autorização (`AuthorizePage`) lê de fora: o pedido no endereço, o código de um erro do
// servidor e o endereço do aplicativo para onde ela vai. Fica à parte da tela para ter teste.
import type { ConnectionRequest } from "../api";

const FIELDS = ["client_id", "redirect_uri", "response_type", "state", "code_challenge", "code_challenge_method", "scope", "resource"] as const;

/** O pedido como veio no endereço: só os campos conhecidos, e só a primeira ocorrência de cada um. */
export const readRequest = (search: string): ConnectionRequest => {
  const params = new URLSearchParams(search);
  return Object.fromEntries(FIELDS.map((f) => [f, params.get(f) ?? ""])) as ConnectionRequest;
};

/** O que a tela diz de um pedido que não dá para atender, pelo código do servidor. */
export const problemText = (code: string | undefined): string => {
  switch (code) {
    case "invalid_client":
      return "Este aplicativo não está registrado no Draw. Volte a ele e peça a conexão de novo.";
    case "invalid_request":
      return "O pedido de conexão veio incompleto, ou com um endereço de retorno que o aplicativo não registrou. Volte ao aplicativo e peça a conexão de novo.";
    default:
      return "Não foi possível ler o pedido de conexão. Volte ao aplicativo e tente de novo.";
  }
};

// Esquemas que rodam ou leem algo nesta página em vez de levar a pessoa a outro lugar.
const NEVER = new Set(["javascript:", "data:", "vbscript:", "blob:", "file:", "about:", "view-source:"]);

/**
 * O endereço do aplicativo para onde a tela vai, ou null se ele não serve. O servidor só devolve um endereço
 * que o aplicativo registrou, e já recusa estes esquemas no registro; a tela confere de novo antes de navegar.
 */
export const leaveTo = (raw: unknown): string | null => {
  if (typeof raw !== "string" || !raw || raw !== raw.trim() || /[\u0000-\u0020\u007f]/.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null; // relativo, ou não é um endereço
  }
  if (NEVER.has(url.protocol)) return null;
  // Na web, só https; http é para o aplicativo instalado nesta máquina.
  if (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return null;
  return raw;
};

/** O que a tela mostra de um pedido recusado: o motivo e, se o aplicativo deve saber dele, o caminho de volta. */
export interface Refusal {
  text: string;
  back?: { to: string; where: string };
}

/**
 * Qualquer um registra um aplicativo com o endereço que quiser e manda a outra pessoa um pedido com defeito: se a
 * tela fosse sozinha ao endereço, o Draw serviria de ponte para um site de terceiro (RFC 9700, 4.11.2). Por isso
 * a volta de um erro só acontece num clique, com o destino à vista.
 */
export const refusalOf = (text: string, redirect: unknown): Refusal => {
  const to = leaveTo(redirect);
  if (!to) return { text };
  const url = new URL(to);
  // Como no consentimento: fora da web, o esquema sozinho não diz o destino, e a pessoa lê o endereço inteiro.
  return { text, back: { to, where: url.protocol === "https:" || url.protocol === "http:" ? url.host : to } };
};
