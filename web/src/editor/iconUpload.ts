// O envio de um ícone do time, fora do React: o teto do arquivo e o que dizer quando não vai.
import type { ApiError } from "../api.ts";

const refused = (e: unknown): e is ApiError => e instanceof Error && typeof (e as { status?: unknown }).status === "number";

/** O mesmo teto do servidor (svgicon.MaxSize). */
export const MAX_UPLOAD = 64 * 1024;

/** A frase do servidor, em inglês: é por ela que se sabe o que o SVG tem de errado. */
const said = (e: { detail?: string; message: string }) => e.detail ?? e.message;

export const uploadError = (e: unknown) => {
  if (!refused(e)) return "Não foi possível enviar o ícone.";
  switch (e.status) {
    case 400:
      if (said(e).includes("letters or numbers")) return "O nome do arquivo precisa ter letras ou números.";
      if (said(e).includes("text, clipping")) return "Esse SVG usa texto, recorte, máscara ou padrão. Exporte de novo com o texto em contorno e sem esses efeitos.";
      if (said(e).includes("too much to draw")) return "Esse SVG é pesado demais para converter. Simplifique o desenho e envie de novo.";
      return "Não dá para usar esse arquivo: não é um SVG com desenho.";
    case 409:
      return "Já há um ícone do time com esse nome.";
    case 413:
      return "O SVG passa de 64 KB.";
    case 422:
      return "A biblioteca do time está cheia. Exclua um ícone antes.";
    case 503:
      return "Há outros ícones sendo convertidos. Tente de novo em alguns segundos.";
    default:
      return e.message;
  }
};
