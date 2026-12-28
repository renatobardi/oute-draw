// Vocabulário PT/EN da linguagem: palavras-chave, papéis, ícones e chaves do bloco `estilo`.

import type { DiagramStyle, Lang, Role, Shape } from "./model.ts";
import { PIECES } from "./pieces/index.ts";
import { brand, brandEntries, brandPack, cloud, cloudEntries, cloudPack, teamIcon, teamIcons } from "./packs.ts";

export const KEYWORDS = {
  pt: { group: "grupo", style: "estilo", icon: "icone", role: "papel", caption: "legenda", shape: "forma", title: "titulo", note: "nota", highlight: "destaque", sequence: "sequencia", swimlane: "raia", table: "tabela", columns: "colunas", row: "linha", key: "chave", ref: "ref", grid: "grade", rows: "linhas", axes: "eixos", column: "coluna", span: "largura" },
  en: { group: "group", style: "style", icon: "icon", role: "role", caption: "caption", shape: "shape", title: "title", note: "note", highlight: "highlight", sequence: "sequence", swimlane: "swimlane", table: "table", columns: "columns", row: "row", key: "key", ref: "ref", grid: "grid", rows: "rows", axes: "axes", column: "column", span: "span" },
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
  ["pessoa", "pessoa", "person"],
  ["ia", "ia", "ai"],
];

/** `caixa` é o padrão e não se grava; `decisao` é o losango e `terminal`, a elipse. */
const SHAPE_WORDS: Word<"box" | Shape>[] = [
  ["box", "caixa", "box"],
  ["decision", "decisao", "decision"],
  ["terminal", "terminal", "terminal"],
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
  ["bug", "bug", "bug"],
  ["test", "teste", "test"],
  ["branch", "ramo", "branch"],
  ["merge", "mesclagem", "merge"],
  ["commit", "commit", "commit"],
  ["review", "revisao", "review"],
  ["release", "lancamento", "release"],
  ["package", "pacote", "package"],
  ["alert", "alerta", "alert"],
  ["metric", "metrica", "metric"],
  ["trend", "tendencia", "trend"],
  ["deadline", "prazo", "deadline"],
  ["calendar", "calendario", "calendar"],
  ["cost", "custo", "cost"],
  ["approval", "aprovacao", "approval"],
  ["blocker", "bloqueio", "blocker"],
  ["robot", "robo", "robot"],
  ["document", "documento", "document"],
  ["goal", "objetivo", "goal"],
  ["idea", "ideia", "idea"],
  ["search", "busca", "search"],
  ["link", "link", "link"],
  ["flag", "bandeira", "flag"],
  ["chat", "conversa", "chat"],
  ["notification", "notificacao", "notification"],
  ["waiting", "espera", "waiting"],
  ["checklist", "checklist", "checklist"],
  ["tool", "ferramenta", "tool"],
  ["cycle", "ciclo", "cycle"],
  ["star", "estrela", "star"],
];

/** As peças isométricas (#451): `peca-servidor` em português, `piece-server` em inglês; o id canônico é `piece:<id>`. */
const PIECE_WORDS = (): Word<string>[] => PIECES.map((p) => [`piece:${p.id}`, p.pt, p.en]);

interface StyleKey {
  key: keyof DiagramStyle;
  pt: string;
  en: string;
  values: Word<string>[];
}

export const STYLE_KEYS: StyleKey[] = [
  { key: "direction", pt: "direcao", en: "direction", values: [["right", "direita", "right"], ["left", "esquerda", "left"], ["down", "baixo", "down"], ["up", "cima", "up"]] },
  { key: "view", pt: "vista", en: "view", values: [["flat", "plana", "flat"], ["isometric", "isometrica", "isometric"]] },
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
export const styleWord = (key: StyleKey, value: string, lang: Lang) => word(key.values, value, lang);

/** `undefined`: nome desconhecido; `"box"`: a caixa, que é a ausência de forma. */
export const shapeFrom = (text: string) => lookup(SHAPE_WORDS, text);
export const shapeWord = (shape: Shape, lang: Lang) => word(SHAPE_WORDS, shape, lang);
export const shapeList = (lang: Lang) => SHAPE_WORDS.map(([, pt, en]) => (lang === "pt" ? pt : en)).join(", ");

export const roleList = (lang: Lang) => ROLE_WORDS.map(([, pt, en]) => (lang === "pt" ? pt : en)).join(", ");

// Ícones. No desenho o genérico é o nome do Lucide, a marca é `si:<slug>`, o de nuvem é
// `cloud:<slug>` e o do time, `team:<slug>`. No código valem o nome ou o slug; quando dois pacotes
// têm o mesmo, o genérico vence a marca, que vence o de nuvem, que vence o do time, e os prefixos
// abaixo escolhem o outro. O slug de nuvem já leva o fornecedor (`aws-lambda`, `azure-monitor`,
// `gcp-bigquery`), então só colide com um genérico ou uma marca de nome igual a ele.
const BRAND_PREFIXES = ["marca-", "brand-"];
const CLOUD_PREFIXES = ["nuvem-", "cloud-"];
const TEAM_PREFIXES = ["time-", "team-"];

// Título → slug, montado uma vez por pacote: varrer as marcas a cada nome pesaria no servidor.
let titles: { of: ReturnType<typeof brandPack>; bySlug: Map<string, string> } | undefined;
const brandBy = (t: string) => {
  if (brand(t)) return t;
  const pack = brandPack();
  if (titles?.of !== pack) {
    const bySlug = new Map<string, string>();
    for (const [slug, [title]] of brandEntries()) if (!bySlug.has(fold(title))) bySlug.set(fold(title), slug);
    titles = { of: pack, bySlug };
  }
  return titles.bySlug.get(t);
};
// Título → slug do pacote de nuvem, pela mesma razão das marcas.
let cloudTitles: { of: ReturnType<typeof cloudPack>; bySlug: Map<string, string> } | undefined;
const cloudBy = (t: string) => {
  if (cloud(t)) return t;
  const pack = cloudPack();
  if (cloudTitles?.of !== pack) {
    const bySlug = new Map<string, string>();
    for (const [slug, [title]] of cloudEntries()) if (!bySlug.has(fold(title))) bySlug.set(fold(title), slug);
    cloudTitles = { of: pack, bySlug };
  }
  return cloudTitles.bySlug.get(t);
};
const teamBy = (t: string) => (teamIcon(t) ? t : teamIcons().find((i) => fold(i.name) === t)?.slug);

const prefixed = (t: string, prefixes: string[]) => {
  const prefix = prefixes.find((p) => t.startsWith(p));
  return prefix ? t.slice(prefix.length) : undefined;
};

export const iconFrom = (text: string): string | undefined => {
  const t = fold(text);
  const generic = lookup(ICON_WORDS, t);
  if (generic) return generic;
  const piece = lookup(PIECE_WORDS(), t);
  if (piece) return piece;
  const slug = brandBy(t);
  if (slug) return `si:${slug}`;
  const inCloud = cloudBy(t);
  if (inCloud) return `cloud:${inCloud}`;
  const own = teamBy(t);
  if (own) return `team:${own}`;
  const asBrand = prefixed(t, BRAND_PREFIXES);
  const found = asBrand === undefined ? undefined : brandBy(asBrand);
  if (found) return `si:${found}`;
  const asCloud = prefixed(t, CLOUD_PREFIXES);
  const inPack = asCloud === undefined ? undefined : cloudBy(asCloud);
  if (inPack) return `cloud:${inPack}`;
  const asTeam = prefixed(t, TEAM_PREFIXES);
  const mine = asTeam === undefined ? undefined : teamBy(asTeam);
  return mine ? `team:${mine}` : undefined;
};

export const iconWord = (icon: string, lang: Lang) => {
  const colon = icon.indexOf(":");
  if (colon < 0) return word(ICON_WORDS, icon, lang);
  if (icon.startsWith("piece:")) return word(PIECE_WORDS(), icon, lang);
  const slug = icon.slice(colon + 1);
  const taken = !!lookup(ICON_WORDS, slug);
  if (icon.startsWith("si:")) return taken ? `${lang === "pt" ? "marca" : "brand"}-${slug}` : slug;
  // Nuvem pelo slug ou pelo título; sem o prefixo, o nome voltaria como genérico ou marca.
  if (icon.startsWith("cloud:")) return taken || brandBy(slug) ? `${lang === "pt" ? "nuvem" : "cloud"}-${slug}` : slug;
  // Marca pelo slug ou pelo título ("A-Frame"): sem o prefixo, o nome voltaria como marca.
  return taken || brandBy(slug) || cloudBy(slug) ? `${lang === "pt" ? "time" : "team"}-${slug}` : slug;
};

export const iconList = (lang: Lang) =>
  `${ICON_WORDS.map(([, pt, en]) => (lang === "pt" ? pt : en)).join(", ")}, ${lang === "pt" ? "ou o nome de uma marca, de uma nuvem (aws-lambda), de uma peça (peca-servidor) ou do time" : "or the name of a brand, a cloud icon (aws-lambda), a piece (piece-server) or the team"}`;
