// "Centralizar" é da biblioteca, mas não tem atalho nem função pública. O app registra uma ação
// própria que só repassa para a dela: assim as setas presas e os grupos seguem as regras do motor,
// num passo só do desfazer. Puro: sem DOM nem biblioteca.

export type CenterCommand = "alignCenterX" | "alignCenterY";

const LIBRARY_ACTION: Record<CenterCommand, string> = {
  alignCenterX: "alignHorizontallyCentered",
  alignCenterY: "alignVerticallyCentered",
};

/** Todos os nomes internos da biblioteca de que o app depende (aqui e em `rebind.ts`). */
export const LIBRARY_ACTION_NAMES = [...Object.values(LIBRARY_ACTION), "increaseFontSize", "decreaseFontSize"];

/** Tecla que nenhum teclado manda: só o adaptador a dispara. */
export const centerKey = (cmd: CenterCommand) => `oute:${cmd}`;

interface Actions {
  actionManager: { actions: Record<string, { perform: (...args: never[]) => unknown }> };
}

/** A ação a registrar no motor para um dos dois comandos. */
export const centerAction = (cmd: CenterCommand) => ({
  name: centerKey(cmd),
  label: "",
  trackEvent: false as const,
  keyTest: (event: { key: string }) => event.key === centerKey(cmd),
  perform: (elements: unknown, appState: unknown, _value: unknown, app: Actions) => {
    const perform = app.actionManager.actions[LIBRARY_ACTION[cmd]].perform as (...args: unknown[]) => unknown;
    return perform(elements, appState, null, app);
  },
});
