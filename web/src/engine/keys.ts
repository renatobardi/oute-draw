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
  | "sendToBack";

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

export const commandKey = (cmd: KeyCommand, mac: boolean): KeySpec => {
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
  }
};

/** Dica de tecla para a interface: "⌘⌥]" no Mac, "Ctrl Shift ]" no resto. */
export const formatHint = (spec: KeySpec, mac: boolean): string => {
  if (mac) return [spec.mod ? "⌘" : "", spec.alt ? "⌥" : "", spec.shift ? "⇧" : "", spec.label].join("");
  return [spec.mod ? "Ctrl" : "", spec.alt ? "Alt" : "", spec.shift ? "Shift" : "", spec.label].filter(Boolean).join(" ");
};
