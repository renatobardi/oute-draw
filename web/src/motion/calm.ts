// A preferência do sistema por menos movimento (#385).
import { useSyncExternalStore } from "react";

const query = () => (typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null);
const subscribe = (listener: () => void) => {
  const q = query();
  q?.addEventListener("change", listener);
  return () => q?.removeEventListener("change", listener);
};

/** O sistema pede menos movimento. Muda na hora em que a pessoa muda a preferência. */
export const useCalm = () => useSyncExternalStore(subscribe, () => !!query()?.matches);
