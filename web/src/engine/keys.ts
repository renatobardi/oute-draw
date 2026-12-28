// Atalhos que os comandos do app disparam na biblioteca de desenho, por plataforma. A biblioteca
// só reconhece o atalho do sistema: Cmd no Mac, Ctrl no resto. Topo e fundo no Mac usam Cmd+Alt.
// Puro (sem DOM): o adaptador monta o evento, e a interface mostra a mesma tecla como dica.

export type KeyCommand =
  | "undo"
  | "redo"
  | "duplicate"
  | "delete"
  | "bringToFront"
  | "bringForward"
  | "sendBackward"
  | "sendToBack"
  | "group"
  | "ungroup"
  | "toggleLock"
  | "flipHorizontal"
  | "flipVertical"
  | "alignLeft"
  | "alignCenterX"
  | "alignRight"
  | "alignTop"
  | "alignCenterY"
  | "alignBottom"
  | "distributeX"
  | "distributeY";

/** Comandos que são atalho da biblioteca; os dois "centralizar" não têm atalho (ver `center.ts`). */
export type ShortcutCommand = Exclude<KeyCommand, "alignCenterX" | "alignCenterY">;

export interface KeySpec {
  /** Valor de `KeyboardEvent.key`. */
  key: string;
  /** Valor de `KeyboardEvent.code`; sem ele, a biblioteca confere só o `key`. */
  code?: string;
  /** Ctrl no Windows e Linux, Cmd no Mac. */
  mod?: boolean;
  shift?: boolean;
  alt?: boolean;
  /** Como aparece na dica: a letra ou o símbolo, em maiúsculas quando for letra. */
  label: string;
}

/** Mesma regra da biblioteca (`isDarwin`), para o app e o adaptador decidirem igual. */
export const isMacPlatform = (platform: string) => /Mac|iPod|iPhone|iPad/.test(platform);

export const IS_MAC = typeof navigator !== "undefined" && isMacPlatform(navigator.platform);

export const commandKey = (cmd: ShortcutCommand, mac: boolean): KeySpec => {
  switch (cmd) {
    case "undo":
      return { key: "z", code: "KeyZ", mod: true, label: "Z" };
    case "redo":
      return { key: "z", code: "KeyZ", mod: true, shift: true, label: "Z" };
    case "duplicate":
      return { key: "d", code: "KeyD", mod: true, label: "D" };
    case "delete":
      return { key: "Delete", code: "Delete", label: "Del" };
    case "bringForward":
      return { key: "]", code: "BracketRight", mod: true, label: "]" };
    case "sendBackward":
      return { key: "[", code: "BracketLeft", mod: true, label: "[" };
    case "bringToFront":
      return mac
        ? { key: "}", code: "BracketRight", mod: true, alt: true, label: "]" }
        : { key: "}", code: "BracketRight", mod: true, shift: true, label: "]" };
    case "sendToBack":
      return mac
        ? { key: "{", code: "BracketLeft", mod: true, alt: true, label: "[" }
        : { key: "{", code: "BracketLeft", mod: true, shift: true, label: "[" };
    case "group":
      return { key: "g", code: "KeyG", mod: true, label: "G" };
    case "ungroup":
      return { key: "G", code: "KeyG", mod: true, shift: true, label: "G" };
    case "toggleLock":
      return { key: "l", code: "KeyL", mod: true, shift: true, label: "L" };
    case "flipHorizontal":
      return { key: "H", code: "KeyH", shift: true, label: "H" };
    case "flipVertical":
      return { key: "V", code: "KeyV", shift: true, label: "V" };
    case "alignLeft":
      return { key: "ArrowLeft", code: "ArrowLeft", mod: true, shift: true, label: "←" };
    case "alignRight":
      return { key: "ArrowRight", code: "ArrowRight", mod: true, shift: true, label: "→" };
    case "alignTop":
      return { key: "ArrowUp", code: "ArrowUp", mod: true, shift: true, label: "↑" };
    case "alignBottom":
      return { key: "ArrowDown", code: "ArrowDown", mod: true, shift: true, label: "↓" };
    case "distributeX":
      return { key: "h", code: "KeyH", alt: true, label: "H" };
    case "distributeY":
      return { key: "v", code: "KeyV", alt: true, label: "V" };
  }
};

/** Dica de tecla para a interface: "⌘⌥]" no Mac, "Ctrl Shift ]" no resto. */
export const formatHint = (spec: KeySpec, mac: boolean): string => {
  if (mac) return [spec.mod ? "⌘" : "", spec.alt ? "⌥" : "", spec.shift ? "⇧" : "", spec.label].join("");
  return [spec.mod ? "Ctrl" : "", spec.alt ? "Alt" : "", spec.shift ? "Shift" : "", spec.label].filter(Boolean).join(" ");
};

/** Onde a seta do teclado é de quem está com o foco: um campo, ou um painel do editor (todos são `<aside>`). */
export const OWNS_ARROWS = "input, textarea, select, [contenteditable=true], aside";

/**
 * A soltura de uma seta do teclado que não é do canvas: com janela aberta ou o foco num campo ou num painel (#573). Quando ela
 * chega à biblioteca, que escuta o documento inteiro, as setas do desenho selecionadas são religadas e mudam de versão. As
 * outras teclas passam: ela precisa saber que Ctrl ou espaço foi solto.
 */
export const arrowReleasedElsewhere = (key: string, target: EventTarget | null, dialogOpen: boolean) =>
  /^Arrow(Up|Down|Left|Right)$/.test(key) && (dialogOpen || !!(target as Partial<Element> | null)?.closest?.(OWNS_ARROWS));
