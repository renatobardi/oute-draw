// Ícones dos nós: o desenho do Lucide virado em SVG, na cor do papel. No canvas é uma imagem do
// próprio arquivo (`files`), então vai junto no `.draw`, na exportação e para quem colabora.

import {
  Box,
  Clock,
  Cloud,
  Code,
  Container,
  Database,
  File,
  Folder,
  Globe,
  HardDrive,
  KeyRound,
  Layers,
  Lock,
  Mail,
  Monitor,
  Network,
  Server,
  Settings,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Terminal,
  User,
  Users,
  Zap,
} from "lucide";

import { brand, teamIcon } from "./packs.ts";

type IconNode = [string, Record<string, string | number | undefined>][];

/** Por nome canônico (`ICON_WORDS` em `vocab.ts`). */
export const ICONS: Record<string, IconNode> = {
  globe: Globe,
  server: Server,
  shield: ShieldCheck,
  box: Box,
  database: Database,
  user: User,
  users: Users,
  cloud: Cloud,
  queue: Layers,
  key: KeyRound,
  lock: Lock,
  mail: Mail,
  file: File,
  folder: Folder,
  network: Network,
  phone: Smartphone,
  monitor: Monitor,
  code: Code,
  terminal: Terminal,
  clock: Clock,
  gear: Settings,
  ai: Sparkles,
  function: Zap,
  disk: HardDrive,
  container: Container,
};

/** Forma de um id de ícone. O que vem de um arquivo de fora só passa se tiver esta. */
export const isIconId = (v: unknown): v is string => typeof v === "string" && (Object.hasOwn(ICONS, v) || /^(si|team):[a-z0-9_-]{1,64}$/.test(v));

export const isTeamIcon = (icon: string) => icon.startsWith("team:");

// O namespace é um identificador, não um endereço que alguém acesse.
const NS = ["http:", "", "www.w3.org", "2000", "svg"].join("/");
const open = `<svg xmlns="${NS}" width="24" height="24" viewBox="0 0 24 24"`;

/**
 * O SVG do ícone na cor do papel. O do time sai como foi guardado, com as cores dele.
 * `null`: o pacote não tem esse ícone (excluído, ou sem acesso à biblioteca do time).
 */
export const iconSvg = (icon: string, color: string): string | null => {
  if (isTeamIcon(icon)) return teamIcon(icon.slice(5))?.svg ?? null;
  if (icon.startsWith("si:")) {
    const found = brand(icon.slice(3));
    return found ? `${open} fill="${color}"><path d="${found[1]}"/></svg>` : null;
  }
  if (!Object.hasOwn(ICONS, icon)) return null;
  const body = ICONS[icon]
    .map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(" ")}/>`)
    .join("");
  return `${open} fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
};

/** `btoa` só aceita Latin-1, e o SVG do time pode ter qualquer texto. */
const base64 = (s: string) => btoa(encodeURIComponent(s).replace(/%([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))));

/** djb2: distingue no nome do arquivo um ícone do time apagado e enviado de novo. */
const hash = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
};

export const iconFile = (icon: string, color: string) => {
  const svg = iconSvg(icon, color);
  if (svg === null) return null;
  const variant = isTeamIcon(icon) ? hash(svg) : color.slice(1);
  return { id: `dsl-icon-${icon.replace(":", "-")}-${variant}`, mimeType: "image/svg+xml", dataURL: `data:image/svg+xml;base64,${base64(svg)}`, created: 1 };
};
