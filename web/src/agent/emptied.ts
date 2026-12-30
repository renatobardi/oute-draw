// Quanto um documento gravado ocuparia com todos os blocos apagados, contado no documento já aberto: nada é apagado e
// nenhuma outra cópia dele é aberta. É a conta de quem grava sem poder ler (applyMarkdown.ts).
import * as Y from "yjs";

import { DOC_FIELD } from "../document/schema.ts";

/** Os bytes de um número, como o Yjs o escreve. */
const num = (n: number) => {
  let bytes = 1;
  for (; n >= 128; n = Math.floor(n / 128)) bytes++;
  return bytes;
};

/** Os bytes de um texto, com o tamanho na frente. */
const str = (s: string) => {
  let bytes = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) bytes++;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) (bytes += 4), i++;
    else bytes += 3;
  }
  return num(bytes) + bytes;
};

const id = (i: Y.ID | null) => (i ? num(i.client) + num(i.clock) : 0);

type Type = Y.AbstractType<any>;

export interface Emptied {
  /** O documento inteiro depois de apagado: nunca menos do que ele ocuparia de verdade. */
  size: number;
  /** A mudança que só apaga: o que vai ao lado dos registros quando um deles não pôde ser lido. */
  erasing: number;
}

/**
 * Do que está nos blocos do documento sobra uma marca por bloco, e o resto vira um trecho vazio, que se junta ao
 * vizinho. O que está fora deles (outra raiz, um atributo da raiz, o que espera por um registro que falta) fica inteiro.
 * Onde o Yjs talvez junte dois trechos, a conta fica com os dois.
 */
export const emptiedSize = (doc: Y.Doc): Emptied => {
  const fragment: Type = doc.getXmlFragment(DOC_FIELD);
  const roots = new Map<Type, number>();
  doc.share.forEach((type, key) => roots.set(type, str(key)));

  /** O que cada item escreve antes do conteúdo. */
  const head = (item: Y.Item) => {
    let bytes = 1 + id(item.origin) + id(item.rightOrigin);
    if (!item.origin && !item.rightOrigin) {
      const parent = item.parent as Type;
      bytes += 1 + (parent._item ? id(parent._item.id) : (roots.get(parent) ?? 0));
      if (item.parentSub !== null) bytes += str(item.parentSub);
    }
    return bytes;
  };
  const content = (item: Y.Item) => {
    const encoder = new Y.UpdateEncoderV1();
    item.content.write(encoder, 0);
    return encoder.toUint8Array().length;
  };

  /** Se o que pende deste tipo some com os blocos: ele está dentro de um bloco do documento. */
  const inside = new Map<Type, boolean>();
  const goes = (type: Type): boolean => {
    const path: Type[] = [];
    let answer = false;
    for (let t = type; ; ) {
      const known = inside.get(t);
      const item = t._item;
      // Sem item é outra raiz: a do documento não chega aqui.
      if (known !== undefined || !item) {
        answer = known ?? false;
        break;
      }
      path.push(t);
      const parent = item.parent as Type;
      if (parent === fragment) {
        answer = item.parentSub === null;
        break;
      }
      t = parent;
    }
    for (const t of path) inside.set(t, answer);
    return answer;
  };

  let structs = num(doc.store.clients.size);
  let erased = 0;
  let erasers = 0;
  doc.store.clients.forEach((list, client) => {
    let count = 0;
    let bytes = 0;
    // O trecho vazio que se forma: o que se apaga agora junta-se ao que já estava vazio antes dele. O que já estava
    // vazio depois do último apagado fica contado um a um.
    let joined = 0;
    let any = false;
    let [afterLength, afterBytes, afterCount] = [0, 0, 0];
    const close = () => {
      if (any) (bytes += 1 + num(joined)), count++;
      bytes += afterBytes;
      count += afterCount;
      [joined, any, afterLength, afterBytes, afterCount] = [0, false, 0, 0, 0];
    };
    // Os trechos apagados, um atrás do outro, são uma faixa só.
    let ranges = 0;
    let rangeBytes = 0;
    let [from, length] = [-1, 0];
    const flush = () => {
      if (from >= 0) (rangeBytes += num(from) + num(length)), ranges++;
      from = -1;
    };
    for (const s of list) {
      let deleted = true;
      const parent = s instanceof Y.Item ? (s.parent as Type) : null;
      if (!(s instanceof Y.Item) || !parent || (parent !== fragment && goes(parent))) {
        if (s instanceof Y.Item && !s.deleted) {
          joined += afterLength + s.length;
          any = true;
          [afterLength, afterBytes, afterCount] = [0, 0, 0];
        } else {
          afterLength += s.length;
          afterBytes += 1 + num(s.length);
          afterCount++;
        }
      } else {
        close();
        count++;
        if (parent === fragment && s.parentSub === null) bytes += head(s) + num(s.length);
        else {
          bytes += head(s) + content(s);
          deleted = s.deleted;
        }
      }
      if (!deleted) flush();
      else if (from < 0) [from, length] = [s.id.clock, s.length];
      else length += s.length;
    }
    close();
    flush();
    structs += num(count) + num(client) + num(list[0]?.id.clock ?? 0) + bytes;
    if (ranges) (erased += num(client) + num(ranges) + rangeBytes), erasers++;
  });
  erased += num(erasers);
  const pending = (doc.store.pendingStructs?.update.length ?? 0) + (doc.store.pendingDs?.length ?? 0);
  return { size: structs + erased + pending, erasing: 1 + erased + pending };
};
