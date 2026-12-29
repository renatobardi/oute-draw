// O veredito do relatório e a leitura do zip: os dois já deixaram passar o que não foi provado.
import assert from "node:assert/strict";
import { test } from "node:test";
import { crc32, deflateRawSync } from "node:zlib";
import { Run } from "../lib/harness.mjs";
import { render } from "../lib/report.mjs";
import { unzip } from "../lib/zip.mjs";

const verdict = (statuses, extra = {}) => {
  const run = Object.assign(new Run({ base: "https://draw.example.com", host: "draw.example.com", suites: [], browser: "chromium" }), extra);
  run.results = statuses.map((status, i) => ({ suite: "s", suiteTitle: "S", name: `j${i}`, status, ms: 1, steps: [], shots: [] }));
  return /class="verdict [a-z]+">([^<]+)</.exec(render(run, new Date()))[1];
};

test("“tudo passou” só quando toda jornada rodou e passou", () => {
  assert.equal(verdict(["ok", "ok"]), "tudo passou");
  assert.equal(verdict(["ok", "pulado"]), "passou, com 1 jornada que não rodou");
  assert.equal(verdict(["ok", "pulado", "bloqueado"]), "passou, com 2 jornadas que não rodaram");
  assert.equal(verdict(["ok", "pulado", "falhou"]), "há falha");
  assert.equal(verdict(["ok"], { fatal: "sem sessão" }), "há falha");
});

/** Um zip como o do servidor: escrito em fluxo, com os tamanhos zerados no cabeçalho de cada arquivo. */
const zip = (entries) => {
  const parts = [];
  const central = [];
  let at = 0;
  for (const [name, text] of entries) {
    const [n, data] = [Buffer.from(name), Buffer.from(text)];
    const packed = deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(n.length, 26);
    const sizes = Buffer.alloc(16);
    [0x08074b50, crc32(data), packed.length, data.length].forEach((v, i) => sizes.writeUInt32LE(v, i * 4));
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(8, 10);
    [crc32(data), packed.length, data.length].forEach((v, i) => dir.writeUInt32LE(v, 16 + i * 4));
    dir.writeUInt16LE(n.length, 28);
    dir.writeUInt32LE(at, 42);
    parts.push(local, n, packed, sizes);
    central.push(dir, n);
    at += 30 + n.length + packed.length + 16;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
};

test("o zip é lido pelo conteúdo, e não pelo tamanho", () => {
  const bytes = zip([["LEIA-ME.txt", "x".repeat(5000)], ["desenhos/ação.draw", '{"elements":[]}']]);
  const files = unzip(bytes);
  assert.deepEqual([...files.keys()], ["LEIA-ME.txt", "desenhos/ação.draw"]);
  assert.equal(files.get("desenhos/ação.draw").toString(), '{"elements":[]}');
  assert.throws(() => unzip(bytes.subarray(0, -30)), /não é um zip inteiro/);
  assert.throws(() => unzip(Buffer.from(`PK${"x".repeat(1000)}`)), /não é um zip inteiro/);
});

test("a jornada que falhou abre no relatório com a captura “no momento da falha”", () => {
  const run = new Run({ base: "https://draw.example.com", host: "draw.example.com", suites: [], browser: "chromium" });
  run.results = [{ suite: "03-desenhos", suiteTitle: "Desenhos", name: "Criar de cada modelo", status: "falhou", ms: 1, steps: [], error: "locator.click: Timeout", shots: [{ label: "no momento da falha", width: 1280, data: "QUJD" }] }];
  const html = render(run, new Date());
  assert.match(html, /<details class="test falhou" open>/);
  assert.match(html, /<img [^>]*alt="no momento da falha"[^>]*src="data:image\/jpeg;base64,QUJD"/);
  assert.match(html, /<figcaption>no momento da falha · 1280 px<\/figcaption>/);
});
