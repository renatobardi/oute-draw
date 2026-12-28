import { useEffect, useRef } from "react";

import { watch } from "./autoRefresh.ts";

/** Chama `run` no ciclo das listas (`autoRefresh.ts`), sempre com os valores da última pintura. */
export const useAutoRefresh = (run: () => Promise<unknown>) => {
  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  });
  useEffect(() => watch(() => latest.current(), window, document), []);
};
