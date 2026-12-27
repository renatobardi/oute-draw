// Lê um .zip sem dependência: a lista vem do diretório central, porque o servidor escreve em fluxo e
// deixa o tamanho de cada arquivo só no fim.
import { crc32, inflateRawSync } from "node:zlib";
import { assert } from "./harness.mjs";

/** Os arquivos do zip, por nome, já descompactados. Falha se o zip está cortado ou um arquivo não confere. */
export function unzip(bytes) {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  assert.ok(end >= 0 && end + 22 <= bytes.length, "o arquivo não é um zip inteiro: falta o diretório central");
  const files = new Map();
  let at = bytes.readUInt32LE(end + 16);
  for (let n = bytes.readUInt16LE(end + 10); n > 0; n--) {
    assert.equal(bytes.readUInt32LE(at), 0x02014b50, "o diretório central do zip está quebrado");
    const [method, crc, packed, size] = [bytes.readUInt16LE(at + 10), bytes.readUInt32LE(at + 16), bytes.readUInt32LE(at + 20), bytes.readUInt32LE(at + 24)];
    const [nameLen, extraLen, commentLen] = [28, 30, 32].map((o) => bytes.readUInt16LE(at + o));
    const local = bytes.readUInt32LE(at + 42);
    const name = bytes.toString("utf8", at + 46, at + 46 + nameLen);
    assert.ok(method === 0 || method === 8, `${name}: compactação ${method} desconhecida`);
    const from = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const raw = bytes.subarray(from, from + packed);
    const data = method === 8 ? inflateRawSync(raw) : Buffer.from(raw);
    assert.ok(data.length === size && crc32(data) === crc, `${name}: o conteúdo não confere com o diretório do zip`);
    files.set(name, data);
    at += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}
