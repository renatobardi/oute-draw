// A decisão "tratou ou não" do `apply` do painel de código, separada do React para ter teste (#477).
//
// `false`: outra aplicação está em curso e o código nem foi lido, então ele fica na fila para uma próxima
// tentativa. `true`: o código foi tratado (desenhado, ou os erros foram mostrados) ou não há o que tratar,
// como em quem só lê o desenho.
export type ApplyGate = { running: boolean; canEdit: boolean; hasErrors: boolean };

export type ApplyStep = "busy" | "readonly" | "errors" | "draw";

/** O que fazer com o código antes de desenhar. */
export const applyStep = ({ running, canEdit, hasErrors }: ApplyGate): ApplyStep => {
  if (running) return "busy";
  if (!canEdit) return "readonly";
  if (hasErrors) return "errors";
  return "draw";
};

/** `treated` do código que ficou na fila: só `busy` o deixa lá. */
export const stepTreated = (step: ApplyStep): boolean => step !== "busy";
