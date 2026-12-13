/** Only the look of the canvas travels with a scene; view position and tools do not. */
export const pickAppState = (state: object | undefined) => {
  const s = state as Record<string, unknown> | undefined;
  const out: Record<string, unknown> = {};
  for (const k of ["viewBackgroundColor", "gridSize", "gridStep", "gridModeEnabled"]) {
    if (s && s[k] !== undefined) out[k] = s[k];
  }
  return out;
};
