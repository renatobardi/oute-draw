// O avatar sem React: as cores das iniciais e o desenho gerado, para testar com `node --test`.
import type { AvatarColor, AvatarKind } from "../api";
import { apiPath, currentWorkspace } from "../workspace.ts";

/** Cores do avatar. Todas dão 4,5:1 ou mais com o texto branco das iniciais, nos dois temas. */
export const AVATAR_COLORS: { key: Exclude<AvatarColor, "">; label: string; css: string }[] = [
  { key: "azul", label: "Azul", css: "oklch(0.5 0.12 245)" },
  { key: "sakura", label: "Sakura", css: "oklch(0.52 0.15 0)" },
  { key: "verde", label: "Verde", css: "oklch(0.48 0.1 155)" },
  { key: "ambar", label: "Âmbar", css: "oklch(0.5 0.1 70)" },
  { key: "violeta", label: "Violeta", css: "oklch(0.5 0.14 300)" },
  { key: "grafite", label: "Grafite", css: "oklch(0.4 0.01 60)" },
];

export const avatarColorCss = (key: AvatarColor): string | undefined => AVATAR_COLORS.find((c) => c.key === key)?.css;

/** Gravatar, GitHub e imagem enviada têm uma figura no servidor; iniciais e gerado são desenhados aqui. */
export const hasPicture = (kind: AvatarKind) => kind === "gravatar" || kind === "github" || kind === "upload";

/** O endereço da figura. A versão vai junto: figura nova, endereço novo, e o navegador guarda a antiga para sempre. */
/** A figura é servida dentro do workspace aberto; sem workspace não há endereço, e o avatar cai nas iniciais. */
export const avatarUrl = (id: string, version: number) => {
  try {
    return apiPath(currentWorkspace(), `/api/users/${encodeURIComponent(id)}/avatar?v=${version}`);
  } catch {
    return "";
  }
};

// FNV-1a de 32 bits: o desenho depende só do texto, igual em todo navegador.
const hash = (text: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
};

export const GRID = 5;

/**
 * O desenho gerado: uma grade de 5 × 5, espelhada na vertical, tirada do identificador da pessoa.
 * A mesma pessoa tem sempre o mesmo desenho; a cor, sem escolha, também sai do identificador.
 */
export const generated = (seed: string): { cells: boolean[]; color: Exclude<AvatarColor, ""> } => {
  const cells = new Array<boolean>(GRID * GRID).fill(false);
  let bits = hash(seed);
  let on = 0;
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < 3; x++) {
      const filled = (bits & 1) === 1;
      bits = (bits >>> 1) | ((bits & 1) << 31);
      cells[y * GRID + x] = filled;
      cells[y * GRID + (GRID - 1 - x)] = filled;
      if (filled) on++;
    }
  }
  // Um identificador que não acende quase nada ainda vira um desenho: a coluna do meio.
  if (on < 3) for (let y = 0; y < GRID; y++) cells[y * GRID + 2] = true;
  return { cells, color: AVATAR_COLORS[hash(seed + "/cor") % AVATAR_COLORS.length].key };
};
