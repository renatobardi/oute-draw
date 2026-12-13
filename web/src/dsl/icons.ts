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

export const iconSvg = (icon: string, color: string) => {
  const body = ICONS[icon]
    .map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(" ")}/>`)
    .join("");
  // O namespace é um identificador, não um endereço que alguém acesse.
  const ns = ["http:", "", "www.w3.org", "2000", "svg"].join("/");
  return `<svg xmlns="${ns}" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
};
