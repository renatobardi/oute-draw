// Leitor de XML mínimo para arquivos não confiáveis. Não há DTD nem entidades próprias (são
// recusadas), então não existe expansão nem leitura externa; há teto de profundidade e de nós.
// Sem imports: os testes rodam isto direto no Node, onde não existe DOMParser.

export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

export const XML_LIMITS = { depth: 64, nodes: 400_000, attrs: 200 };

export class XmlError extends Error {}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

const entity = (body: string): string => {
  if (body[0] !== "#") return NAMED[body] ?? `&${body};`;
  const code = body[1] === "x" || body[1] === "X" ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
  return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
};

export const decodeEntities = (s: string) => (s.includes("&") ? s.replace(/&(#?[A-Za-z0-9]{1,12});/g, (_, body: string) => entity(body)) : s);

// Texto que pode ir num atributo entre aspas ou no conteúdo; caracteres que o XML não aceita saem.
export const escapeXml = (s: string) =>
  s
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/\n/g, "&#10;")
    .replace(/\t/g, "&#9;")
    .replace(/\r/g, "&#13;");

const NAME_END = /[\s/>=]/g;
const SPACE = /\s*/y;

const skipSpace = (s: string, at: number) => {
  SPACE.lastIndex = at;
  SPACE.exec(s);
  return SPACE.lastIndex;
};

const nameAt = (s: string, at: number): [string, number] => {
  NAME_END.lastIndex = at;
  const m = NAME_END.exec(s);
  const end = m ? m.index : s.length;
  return [s.slice(at, end), end];
};

const until = (s: string, mark: string, from: number) => {
  const at = s.indexOf(mark, from);
  if (at < 0) throw new XmlError("XML incompleto");
  return at;
};

/** Lê uma etiqueta de abertura em `at` (no `<`). */
export const readTag = (s: string, at: number): { node: XmlNode; end: number; closed: boolean } => {
  let [name, pos] = nameAt(s, at + 1);
  if (!name) throw new XmlError("XML inválido");
  const attrs: Record<string, string> = Object.create(null);
  let count = 0;
  for (;;) {
    pos = skipSpace(s, pos);
    if (s[pos] === ">") return { node: { name, attrs, children: [], text: "" }, end: pos + 1, closed: false };
    if (s.startsWith("/>", pos)) return { node: { name, attrs, children: [], text: "" }, end: pos + 2, closed: true };
    const [key, afterKey] = nameAt(s, pos);
    let p = skipSpace(s, afterKey);
    if (!key || s[p] !== "=") throw new XmlError("atributo inválido");
    p = skipSpace(s, p + 1);
    const quote = s[p];
    if (quote !== '"' && quote !== "'") throw new XmlError("atributo sem aspas");
    const close = until(s, quote, p + 1);
    // Quebra de linha escrita direto no atributo vale espaço; `&#10;` continua quebra.
    attrs[key] = decodeEntities(s.slice(p + 1, close).replace(/[\t\r\n]/g, " "));
    if (++count > XML_LIMITS.attrs) throw new XmlError("atributos demais");
    pos = close + 1;
  }
};

export const parseXml = (source: string): XmlNode => {
  const stack: XmlNode[] = [];
  let root: XmlNode | undefined;
  let nodes = 0;
  let at = 0;
  const addText = (text: string) => {
    const top = stack[stack.length - 1];
    if (top) top.text += text;
    else if (text.trim()) throw new XmlError("texto fora do XML");
  };
  while (at < source.length) {
    const lt = source.indexOf("<", at);
    if (lt < 0) {
      addText(decodeEntities(source.slice(at)));
      break;
    }
    if (lt > at) addText(decodeEntities(source.slice(at, lt)));
    if (source.startsWith("<!--", lt)) at = until(source, "-->", lt + 4) + 3;
    else if (source.startsWith("<![CDATA[", lt)) {
      const end = until(source, "]]>", lt + 9);
      addText(source.slice(lt + 9, end));
      at = end + 3;
    } else if (source.startsWith("<!", lt)) throw new XmlError("declarações DTD e de entidade não são aceitas");
    else if (source.startsWith("<?", lt)) at = until(source, "?>", lt + 2) + 2;
    else if (source[lt + 1] === "/") {
      const end = until(source, ">", lt + 2);
      const open = stack.pop();
      if (!open || open.name !== source.slice(lt + 2, end).trim()) throw new XmlError("etiquetas fora de ordem");
      at = end + 1;
    } else {
      const { node, end, closed } = readTag(source, lt);
      if (++nodes > XML_LIMITS.nodes) throw new XmlError("elementos demais");
      const parent = stack[stack.length - 1];
      if (parent) parent.children.push(node);
      else if (root) throw new XmlError("mais de uma raiz");
      else root = node;
      if (!closed) {
        stack.push(node);
        if (stack.length > XML_LIMITS.depth) throw new XmlError("estrutura aninhada demais");
      }
      at = end;
    }
  }
  if (!root || stack.length) throw new XmlError("XML incompleto");
  return root;
};
