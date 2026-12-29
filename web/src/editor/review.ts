// Textos da revisão de arquitetura e segurança (#27): o aviso depois do botão Revisar.
import type { ReviewResult } from "../api";

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** O que a revisão fez, em uma frase: quantos comentários criou e quantos achados já estavam em aberto. */
export const reviewSummary = (r: Pick<ReviewResult, "created" | "skipped">): string => {
  const made = r.created.length;
  if (made === 0 && r.skipped === 0) return "Revisão feita: nenhum achado.";
  if (made === 0) return `Revisão feita: ${plural(r.skipped, "achado já está", "achados já estão")} em aberto nos comentários.`;
  const head = `Revisão feita: ${plural(made, "comentário novo", "comentários novos")}`;
  return r.skipped > 0 ? `${head}; ${plural(r.skipped, "achado já estava", "achados já estavam")} em aberto.` : `${head}.`;
};

/** Por que a revisão não rodou, em português (o servidor responde em inglês). */
export const reviewFailureText = (status: number, swimlane = false, table = false, grid = false): string => {
  switch (status) {
    case 402:
      return "O crédito de IA do workspace acabou. Ponha sua própria chave nas Configurações.";
    case 403:
      return "Só quem edita o desenho pode pedir a revisão.";
    case 422:
      if (swimlane) return "A revisão ainda não vale para a raia: ela confere arquitetura e segurança.";
      if (table) return "A revisão ainda não vale para a tabela: ela confere arquitetura e segurança.";
      if (grid) return "A revisão ainda não vale para a grade: ela confere arquitetura e segurança.";
      return "Este desenho não tem diagrama feito por código para revisar.";
    case 429:
      return "A IA pediu para esperar. Tente de novo em instantes.";
    case 501:
      return "A IA não está ligada neste servidor.";
    case 502:
      return "A IA não respondeu direito. Nada foi comentado; tente de novo.";
    default:
      return "Não foi possível revisar o desenho agora.";
  }
};
