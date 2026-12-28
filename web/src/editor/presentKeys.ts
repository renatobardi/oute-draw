export type PresentAction = "next" | "prev" | "exit" | "press";

/** Os controles que Enter e Espaço acionam. */
const PRESSABLE = "button, a[href], [role=button]";

/**
 * O que uma tecla faz na apresentação. `press`: Enter ou Espaço com o foco num botão, que é dele e não passa o slide
 * (#575). As setas e o Esc valem com o foco em qualquer lugar. `null`: a tecla não é da apresentação.
 */
export const presentKey = (key: string, target: EventTarget | null): PresentAction | null => {
  if (key === "Escape") return "exit";
  if ((key === "Enter" || key === " ") && (target as Partial<Element> | null)?.closest?.(PRESSABLE)) return "press";
  if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(key)) return "next";
  if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(key)) return "prev";
  return null;
};
