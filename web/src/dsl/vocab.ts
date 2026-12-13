// Vocabulário PT/EN da linguagem: palavras-chave, papéis, ícones e chaves do bloco `estilo`.

import type { DiagramStyle, Lang, Role } from "./model.ts";

export const KEYWORDS = {
  pt: { group: "grupo", style: "estilo", icon: "icone", role: "papel" },
  en: { group: "group", style: "style", icon: "icon", role: "role" },
} as const;

/** Minúsculas e sem acento, para `Serviço`, `servico` e `ícone` valerem. */
export const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** `[canônico, português, inglês]`. */
type Word<T extends string> = readonly [T, string, string];

const ROLE_WORDS: Word<Role>[] = [
  ["externo", "externo", "external"],
  ["servico", "servico", "service"],
  ["seguranca", "seguranca", "security"],
  ["dados", "dados", "data"],
  ["mensageria", "mensageria", "messaging"],
  ["destaque", "destaque", "highlight"],
];

/** Os nomes em inglês são os do Lucide, de onde vem o desenho (`icons.ts`). */
export const ICON_WORDS: Word<string>[] = [
  ["globe", "globo", "globe"],
  ["server", "servidor", "server"],
  ["shield", "escudo", "shield"],
  ["box", "cubo", "box"],
  ["database", "banco", "database"],
  ["user", "usuario", "user"],
  ["users", "usuarios", "users"],
  ["cloud", "nuvem", "cloud"],
  ["queue", "fila", "queue"],
  ["key", "chave", "key"],
  ["lock", "cadeado", "lock"],
  ["mail", "email", "mail"],
  ["file", "arquivo", "file"],
  ["folder", "pasta", "folder"],
  ["network", "rede", "network"],
  ["phone", "celular", "phone"],
  ["monitor", "computador", "monitor"],
  ["code", "codigo", "code"],
  ["terminal", "terminal", "terminal"],
  ["clock", "relogio", "clock"],
  ["gear", "engrenagem", "gear"],
  ["ai", "ia", "ai"],
  ["function", "funcao", "function"],
  ["disk", "disco", "disk"],
  ["container", "conteiner", "container"],
];

interface StyleKey {
  key: keyof DiagramStyle;
  pt: string;
  en: string;
  values: Word<string>[];
}

export const STYLE_KEYS: StyleKey[] = [
  { key: "direction", pt: "direcao", en: "direction", values: [["right", "direita", "right"], ["left", "esquerda", "left"], ["down", "baixo", "down"], ["up", "cima", "up"]] },
  { key: "color", pt: "cor", en: "color", values: [["pastel", "pastel", "pastel"], ["strong", "forte", "strong"], ["outline", "contorno", "outline"]] },
  { key: "finish", pt: "acabamento", en: "finish", values: [["clean", "limpo", "clean"], ["sketch", "esboco", "sketch"]] },
  { key: "font", pt: "tipo", en: "font", values: [["inter", "inter", "inter"], ["mono", "mono", "mono"], ["handwritten", "manuscrita", "handwritten"]] },
  { key: "connector", pt: "conector", en: "connector", values: [["elbow", "cotovelo", "elbow"], ["straight", "reto", "straight"], ["arc", "arco", "arc"]] },
  { key: "text", pt: "texto", en: "text", values: [["s", "p", "s"], ["m", "m", "m"], ["l", "g", "l"]] },
];

const lookup = <T extends string>(words: Word<T>[], text: string): T | undefined => {
  const t = fold(text);
  return words.find(([, pt, en]) => pt === t || en === t)?.[0];
};

export const roleFrom = (text: string) => lookup(ROLE_WORDS, text);
export const iconFrom = (text: string) => lookup(ICON_WORDS, text);
export const styleKeyFrom = (text: string) => {
  const t = fold(text);
  return STYLE_KEYS.find((k) => k.pt === t || k.en === t);
};
export const styleValueFrom = (key: StyleKey, text: string) => lookup(key.values, text);

const word = <T extends string>(words: Word<T>[], value: string, lang: Lang) => {
  const found = words.find(([canonical]) => canonical === value);
  return found ? found[lang === "pt" ? 1 : 2] : value;
};

export const roleWord = (role: Role, lang: Lang) => word(ROLE_WORDS, role, lang);
export const iconWord = (icon: string, lang: Lang) => word(ICON_WORDS, icon, lang);
export const styleWord = (key: StyleKey, value: string, lang: Lang) => word(key.values, value, lang);

export const roleList = (lang: Lang) => ROLE_WORDS.map(([, pt, en]) => (lang === "pt" ? pt : en)).join(", ");
export const iconList = (lang: Lang) => ICON_WORDS.map(([, pt, en]) => (lang === "pt" ? pt : en)).join(", ");
