// As cores em hex de `dsl/colors.ts` são cópias dos tokens em OKLCH: o desenho, a exportação e o cursor do
// documento só aceitam hex. Este teste converte cada token e falha quando a cópia se afasta dele (#239).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { EXPORT_LOOK, INK, PAPER, PRESENCE_HEX, ROLE_COLORS } from "../dsl/colors.ts";
import type { Role } from "../dsl/model.ts";

/** Diferença máxima por canal (0 a 255): cobre o arredondamento da conversão, não uma cor trocada. */
const TOLERANCE = 2;

/** OKLCH para sRGB em hex, com corte no gamut, como o navegador pinta. */
export const oklchToHex = (l: number, c: number, h: number): string => {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S, -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S, -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S];
  return `#${linear
    .map((v) => {
      const x = Math.min(1, Math.max(0, v));
      const srgb = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
      return Math.round(srgb * 255).toString(16).padStart(2, "0");
    })
    .join("")}`;
};

const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");

/** Os tokens de um bloco (`:root` ou `.dark`), já em hex. Só os escritos em `oklch(l c h)` ou em hex. */
const tokens = (css: string, selector: ":root" | ".dark"): Map<string, string> => {
  const found = new Map<string, string>();
  for (const block of css.matchAll(/(^|\n)(:root|\.dark)\s*\{([^}]*)\}/g)) {
    if (block[2] !== selector) continue;
    for (const m of block[3].matchAll(/(--[\w-]+):\s*(?:oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)|(#[0-9a-fA-F]{6}))\s*;/g)) found.set(m[1], m[5]?.toLowerCase() ?? oklchToHex(+m[2], +m[3], +m[4]));
  }
  return found;
};

const css = read("./theme.css") + read("./tokens/colors.css");
const light = tokens(css, ":root");
const dark = tokens(css, ".dark");

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const distance = (a: string, b: string) => Math.max(...channels(a).map((v, i) => Math.abs(v - channels(b)[i])));

const same = (hex: string, token: string, from: Map<string, string>) => {
  const want = from.get(token);
  assert.ok(want, `o token ${token} não foi achado no CSS`);
  assert.ok(distance(hex, want) <= TOLERANCE, `${hex} se afastou de ${token} (${want})`);
};

const TOKEN_OF: Record<Role, string> = { externo: "external", servico: "service", seguranca: "security", dados: "data", mensageria: "messaging", destaque: "highlight" };

test("a conversão de OKLCH bate com valores conhecidos", () => {
  assert.equal(oklchToHex(1, 0, 0), "#ffffff");
  assert.equal(oklchToHex(0, 0, 0), "#000000");
  // Conferido no Chromium (fillStyle num canvas): o `--laser`.
  assert.equal(oklchToHex(0.62, 0.2, 27), "#e6443d");
});

test("o traço e o suave de cada papel são os tokens --role-* do tema claro", () => {
  for (const role of Object.keys(ROLE_COLORS) as Role[]) {
    same(ROLE_COLORS[role].stroke, `--role-${TOKEN_OF[role]}`, light);
    same(ROLE_COLORS[role].soft, `--role-${TOKEN_OF[role]}-soft`, light);
  }
});

test("a tinta e o papel são --primary e --canvas-background do tema claro", () => {
  same(INK, "--primary", light);
  same(PAPER, "--canvas-background", light);
});

test("a exportação usa o papel, o texto e a linha dos dois temas", () => {
  same(EXPORT_LOOK.light.paper, "--canvas-background", light);
  same(EXPORT_LOOK.light.text, "--muted-foreground", light);
  same(EXPORT_LOOK.light.line, "--primary", light);
  same(EXPORT_LOOK.dark.paper, "--canvas-background", dark);
  same(EXPORT_LOOK.dark.text, "--muted-foreground", dark);
  same(EXPORT_LOOK.dark.line, "--foreground", dark);
});

test("o cursor do documento usa as cores de presença", () => {
  same(PRESENCE_HEX[0], "--presence-blue", light);
  same(PRESENCE_HEX[1], "--presence-sakura", light);
});

test("uma cor trocada é acusada: a tolerância só cobre arredondamento", () => {
  assert.ok(distance("#1f6cb0", "#2f6db5") > TOLERANCE, "o azul antigo dos modelos tem de ficar fora da tolerância");
  assert.throws(() => same("#2f6db5", "--role-service", light));
});
