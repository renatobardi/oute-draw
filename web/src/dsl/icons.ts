// Ícones dos nós: o desenho do Lucide virado em SVG, na cor do papel. No canvas é uma imagem do
// próprio arquivo (`files`), então vai junto no `.draw`, na exportação e para quem colabora.

import {
  Bell,
  Bot,
  Box,
  Bug,
  Calendar,
  CalendarClock,
  ChartColumn,
  CircleCheck,
  CircleDollarSign,
  Clock,
  Cloud,
  Code,
  Container,
  Database,
  File,
  FileText,
  Flag,
  FlaskConical,
  Folder,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  Globe,
  HardDrive,
  Hourglass,
  KeyRound,
  Layers,
  Lightbulb,
  Link,
  ListChecks,
  Lock,
  Mail,
  MessageSquare,
  Monitor,
  Network,
  OctagonX,
  Package,
  RefreshCw,
  Rocket,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Star,
  Target,
  Terminal,
  TrendingUp,
  TriangleAlert,
  User,
  Users,
  Wrench,
  Zap,
} from "lucide";

import type { Role } from "./model.ts";
import { brand, cloud, teamIcon } from "./packs.ts";
import { pieceById, pieceSvg, pieceTones, type ToneMode } from "./pieces/index.ts";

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
  bug: Bug,
  test: FlaskConical,
  branch: GitBranch,
  merge: GitMerge,
  commit: GitCommitHorizontal,
  review: GitPullRequest,
  release: Rocket,
  package: Package,
  alert: TriangleAlert,
  metric: ChartColumn,
  trend: TrendingUp,
  deadline: CalendarClock,
  calendar: Calendar,
  cost: CircleDollarSign,
  approval: CircleCheck,
  blocker: OctagonX,
  robot: Bot,
  document: FileText,
  goal: Target,
  idea: Lightbulb,
  search: Search,
  link: Link,
  flag: Flag,
  chat: MessageSquare,
  notification: Bell,
  waiting: Hourglass,
  checklist: ListChecks,
  tool: Wrench,
  cycle: RefreshCw,
  star: Star,
};

/** Forma de um id de ícone. O que vem de um arquivo de fora só passa se tiver esta. */
export const isIconId = (v: unknown): v is string =>
  typeof v === "string" && (Object.hasOwn(ICONS, v) || /^(si|team|cloud):[a-z0-9_-]{1,64}$/.test(v) || (v.startsWith("piece:") && !!pieceById(v.slice(6))));

/** Peça isométrica (#451): três tons e contorno, que vêm do papel e do estilo, não de uma cor só. */
export const isPiece = (icon: string) => icon.startsWith("piece:");

const isTeam = (icon: string) => icon.startsWith("team:");

/**
 * Ícone com as cores dele: o do time (PNG) e o de nuvem (SVG oficial, que os termos do Azure
 * proíbem recolorir). Não há o que repintar, e num quadrado cheio elas sumiriam.
 */
export const isTeamIcon = (icon: string) => isTeam(icon) || icon.startsWith("cloud:");

// O namespace é um identificador, não um endereço que alguém acesse.
const NS = ["http:", "", "www.w3.org", "2000", "svg"].join("/");
const open = `<svg xmlns="${NS}" width="24" height="24" viewBox="0 0 24 24"`;

/** O SVG do ícone na cor do papel. `null`: o pacote carregado não tem esse ícone. */
export const iconSvg = (icon: string, color: string): string | null => {
  if (icon.startsWith("si:")) {
    const found = brand(icon.slice(3));
    return found ? `${open} fill="${color}"><path d="${found[1]}"/></svg>` : null;
  }
  if (icon.startsWith("cloud:")) return cloud(icon.slice(6))?.[1] ?? null;
  if (isPiece(icon)) return pieceSvg(icon.slice(6), pieceTones("externo", "pastel"));
  if (!Object.hasOwn(ICONS, icon)) return null;
  const body = ICONS[icon]
    .map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${v === "currentColor" ? color : v}"`).join(" ")}/>`)
    .join("");
  return `${open} fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
};

/** `btoa` só lê Latin-1; alguns SVG oficiais têm outros caracteres. */
export const svgDataURL = (svg: string) => `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;

/** O arquivo da peça no papel e no modo de cor dados. `null`: não há peça com esse id. */
export const pieceFile = (icon: string, role: Role, mode: ToneMode) => {
  const svg = isPiece(icon) ? pieceSvg(icon.slice(6), pieceTones(role, mode)) : null;
  return svg === null ? null : { id: `dsl-piece-${icon.slice(6)}-${role}-${mode}`, mimeType: "image/svg+xml", dataURL: `data:image/svg+xml;base64,${btoa(svg)}`, created: 1 };
};

export const iconFile = (icon: string, color: string) => {
  if (isPiece(icon)) return pieceFile(icon, "externo", "pastel");
  if (icon.startsWith("cloud:")) {
    // O SVG vai como veio, na cor dele: o id não leva a cor do papel.
    const svg = iconSvg(icon, color);
    return svg === null ? null : { id: `dsl-icon-cloud-${icon.slice(6)}`, mimeType: "image/svg+xml", dataURL: svgDataURL(svg), created: 1 };
  }
  if (isTeam(icon)) {
    const own = teamIcon(icon.slice(5));
    return own ? { id: `dsl-icon-team-${own.slug}-${own.hash}`, mimeType: "image/png", dataURL: `data:image/png;base64,${own.png ?? ""}`, created: 1 } : null;
  }
  const svg = iconSvg(icon, color);
  if (svg === null) return null;
  return { id: `dsl-icon-${icon.replace(":", "-")}-${color.slice(1)}`, mimeType: "image/svg+xml", dataURL: `data:image/svg+xml;base64,${btoa(svg)}`, created: 1 };
};

/** `iconFile` para quem pinta o desenho inteiro: o arquivo de cada par de ícone e cor é montado uma vez, e não a cada parte. */
export const iconFiles = () => {
  const made = new Map<string, ReturnType<typeof iconFile>>();
  return (icon: string, color: string) => {
    const key = `${color} ${icon}`;
    if (!made.has(key)) made.set(key, iconFile(icon, color));
    return made.get(key) as ReturnType<typeof iconFile>;
  };
};
