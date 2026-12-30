// O que um desenho pode conter, conferido antes de qualquer elemento chegar ao canvas. Puro: sem DOM.
//
// A biblioteca de desenho sabe desenhar mais tipos de elemento do que o app usa, e alguns deles
// carregam outra página ou rodam marcação. Quem escreve no desenho (inclusive convidado, com link de
// edição) escolhe o tipo, então o app tem uma lista fechada. O servidor aplica a mesma lista
// (`internal/scene/safe.go`); esta é a do navegador, para o que não passa por ele (arquivo aberto,
// colagem, biblioteca de formas) e para o caso de o servidor deixar passar.

/** Os tipos de elemento de um desenho. */
export const ELEMENT_TYPES: ReadonlySet<string> = new Set([
  "rectangle",
  "ellipse",
  "diamond",
  "arrow",
  "line",
  "freedraw",
  "text",
  "image",
  "frame",
]);

/** As chaves de `customData` que o app lê: papel do nó, código do diagrama, ícone, o que a importação do draw.io guarda e o traço e a trama postos à mão. */
const CUSTOM_KEYS: ReadonlySet<string> = new Set(["role", "dsl", "icon", "drawio", "byHand"]);

/** O que `byHand` pode dizer: os estilos de traço e de trama do canvas. */
const HAND_VALUES: ReadonlyMap<string, ReadonlySet<unknown>> = new Map([
  ["strokeStyle", new Set<unknown>(["solid", "dashed", "dotted"])],
  ["fillStyle", new Set<unknown>(["solid", "hachure", "cross-hatch", "zigzag"])],
]);

export const MAX_LINK = 2048;

// Endereço absoluto http, https ou mailto. As duas barras são obrigatórias, para que nenhum navegador
// leia o endereço como relativo à página do app; espaço, caractere de controle e barra invertida não entram.
// eslint-disable-next-line no-control-regex
const LINK = /^(?:https?:\/\/|mailto:)[^\x00-\x20\x7f\\]+$/i;

/** Diz se o endereço pode ser o link de um elemento. */
export const validLink = (link: unknown): link is string => typeof link === "string" && link.length <= MAX_LINK && LINK.test(link);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** `byHand` só com os valores de `HAND_VALUES`: o mesmo objeto quando nada sai, `null` quando nada fica. */
const safeByHand = (raw: unknown): unknown => {
  if (!isObject(raw)) return null;
  const all = Object.entries(raw);
  const kept = all.filter(([k, v]) => HAND_VALUES.get(k)?.has(v));
  return !kept.length ? null : kept.length === all.length ? raw : Object.fromEntries(kept);
};

/** Diz se o canvas pode receber um elemento deste tipo. */
export const allowedType = (type: unknown): boolean => typeof type === "string" && ELEMENT_TYPES.has(type);

/**
 * O elemento como o canvas pode receber, ou `null` quando o tipo está fora da lista. `customData` perde
 * as chaves que o app não usa (e `byHand`, o que não é traço nem trama), e o link que não é um endereço aceito vira `null`. O elemento que não
 * precisa de mudança volta o mesmo objeto.
 */
export const safeElement = <T>(raw: T): T | null => {
  if (!isObject(raw) || !allowedType(raw.type)) return null;
  let out: Record<string, unknown> = raw;
  const edit = () => (out === raw ? (out = { ...raw }) : out);
  if (raw.customData !== undefined && raw.customData !== null) {
    if (!isObject(raw.customData)) delete edit().customData;
    else {
      const data = raw.customData;
      const note = Object.hasOwn(data, "byHand") ? safeByHand(data.byHand) : undefined;
      if (note === null || note !== data.byHand || Object.keys(data).some((k) => !CUSTOM_KEYS.has(k))) {
        edit().customData = Object.fromEntries(
          Object.entries(data).flatMap(([k, v]) => (!CUSTOM_KEYS.has(k) || (k === "byHand" && note === null) ? [] : [[k, k === "byHand" ? note : v]])),
        );
      }
    }
  }
  if (raw.link !== undefined && raw.link !== null && !validLink(raw.link)) edit().link = null;
  return out as T;
};

/** O ponto único: toda lista de elementos vinda de fora passa por aqui antes de chegar ao canvas. */
export const safeElements = <T>(raw: readonly T[] | null | undefined): T[] => {
  if (!Array.isArray(raw)) return [];
  const out: T[] = [];
  for (const el of raw) {
    const safe = safeElement(el as T);
    if (safe !== null) out.push(safe);
  }
  return out;
};

/** Diz se a lista tem algum elemento vivo que o canvas não pode receber: o que `safeElements` tiraria. */
export const hasForeign = (elements: readonly { type?: unknown }[]) => elements.some((el) => !allowedType(el.type));

/** Os itens da biblioteca de formas, cada um só com elementos aceitos; o item que fica vazio sai. */
export const safeLibrary = <T>(items: readonly T[] | null | undefined): T[] => {
  if (!Array.isArray(items)) return [];
  const out: T[] = [];
  for (const item of items) {
    if (!isObject(item)) continue;
    const elements = safeElements(item.elements as unknown[]);
    if (elements.length) out.push({ ...item, elements } as T);
  }
  return out;
};
