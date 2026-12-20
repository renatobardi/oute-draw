// Quando o cartão "Comece seu desenho" aparece (#211, #218): no canvas sem nenhum elemento vivo, para quem edita,
// com IA ligada, sem painel nem diálogo de IA abertos e sem o cartão ter sido fechado.

/** O canvas está vazio quando todo elemento foi apagado (ou não há nenhum). */
export const isBlank = (elements: readonly { isDeleted?: boolean }[]): boolean => elements.every((e) => e.isDeleted);

export const showStartCard = (s: { canEdit: boolean; bare: boolean; ai: boolean; engineReady: boolean; blank: boolean; closed: boolean; panelOpen: boolean; aiOpen: boolean }): boolean =>
  s.canEdit && !s.bare && s.ai && s.engineReady && s.blank && !s.closed && !s.panelOpen && !s.aiOpen;
