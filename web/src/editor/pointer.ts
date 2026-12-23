// O que vai junto com o ponteiro para os outros na cena. Sem imports: o teste roda isto direto no Node.

/** Quantos elementos selecionados o ponteiro anuncia; o servidor fecha a conexão que manda um ponteiro grande demais. */
export const MAX_POINTER_SELECTION = 100;

/** A seleção que acompanha o ponteiro: no máximo os primeiros MAX_POINTER_SELECTION ids. */
export function pointerSelection(selected: Record<string, unknown> | undefined): Record<string, true> {
  const out: Record<string, true> = {};
  let n = 0;
  for (const id in selected) {
    if (!Object.hasOwn(selected, id) || !selected[id] || id.length > 64) continue;
    out[id] = true;
    if (++n >= MAX_POINTER_SELECTION) break;
  }
  return out;
}
