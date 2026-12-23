// O que se sabe de quem está à porta. Só tipos e uma regra pura: o teste roda isto direto no Node.
import type { Me } from "./api";

/**
 * Who is at the door. The proxy answers /api/me with 401 when there is no session
 * (the request asks for JSON) and with 403 when the e-mail is not on the access
 * list. Anything else that fails is treated as "no session", so the public pages
 * still render while the API is down.
 */
export type Session =
  | { state: "loading" }
  | { state: "in"; me: Me }
  | { state: "out" }
  | { state: "denied" };

/**
 * O que uma conferência que falhou diz da sessão. Só 401 e 403 falam dela: um servidor fora do ar por
 * uns segundos (todo deploy) não pode tirar do editor quem já entrou. `status` é 0 quando não houve resposta.
 */
export const afterFailure = (now: Session, status: number): Session =>
  status === 403 ? { state: "denied" } : status !== 401 && now.state === "in" ? now : { state: "out" };
