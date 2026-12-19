import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { zipSync } from "fflate";

import { MAX_ZIP, SOURCES, buildPack, checkSvg, fetchZip, slugify, stampOf } from "../cloud-icons.mjs";

const enc = (s) => new TextEncoder().encode(s);
const svg = (n) => `<?xml version="1.0"?><svg xmlns="x" viewBox="0 0 8 8"><title>é ${n}</title><path d="M0 0h${n}"/></svg>`;
const zip = (files) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, enc(v)])));

const zips = () => ({
  aws: zip({
    "Architecture-Service-Icons_07312026/Arch_Compute/64/Arch_AWS-Lambda_64.svg": svg(1),
    "Architecture-Service-Icons_07312026/Arch_Compute/32/Arch_AWS-Lambda_32.svg": svg(2),
    "Architecture-Service-Icons_07312026/Arch_Storage/64/Arch_Amazon-Simple-Storage-Service_64.svg": svg(3),
    // O mesmo ícone em duas categorias entra uma vez; dois desenhos de mesmo nome entram os dois.
    "Architecture-Service-Icons_07312026/Arch_Networking/64/Arch_Amazon-Route-53_64.svg": svg(4),
    "Architecture-Service-Icons_07312026/Arch_General/64/Arch_Amazon-Route-53_64.svg": svg(4),
    "Architecture-Service-Icons_07312026/Arch_Analytics/64/Arch_Amazon-Athena_64.svg": svg(5),
    "Architecture-Service-Icons_07312026/Arch_Databases/64/Arch_Amazon-Athena_64.svg": svg(6),
    "__MACOSX/Architecture-Service-Icons_07312026/Arch_Compute/64/Arch_AWS-Batch_64.svg": svg(7),
    "Resource-Icons_07312026/Res_Compute/Res_AWS-Lambda_Lambda-Function_48.svg": svg(8),
    "Architecture-Service-Icons_07312026/Arch_Compute/64/Arch_AWS-Lambda_64.png": "png",
  }),
  azure: zip({
    "Azure_Public_Service_Icons/Icons/compute/10029-icon-service-Function-Apps.svg": svg(9),
    "Azure_Public_Service_Icons/Icons/compute/10021-icon-service-Azure-Cosmos-DB.svg": svg(10),
    "Azure_Public_Service_Icons/Icons/other/01234-icon-service-Metrics.svg": svg(11),
    "Azure_Public_Service_Icons/Icons/monitor/05678-icon-service-Metrics.svg": svg(12),
  }),
  gcp: zip({
    "Unique Icons/BigQuery/SVG/BigQuery-512-color.svg": svg(13),
    "Unique Icons/Cloud Run/SVG/CloudRun-512-color-rgb.svg": svg(14),
    "Unique Icons/BigQuery/PNG/BigQuery-512-color.png": "png",
    "Unique Icons/BigQuery/SVG/.DS_Store": "x",
  }),
});

test("o pacote: slug com o fornecedor, título, e o SVG exatamente como veio", () => {
  const pack = buildPack(zips());
  assert.deepEqual(Object.keys(pack).sort(), [
    "aws-athena-analytics",
    "aws-athena-databases",
    "aws-lambda",
    "aws-route-53",
    "aws-simple-storage-service",
    "azure-cosmos-db",
    "azure-function-apps",
    "azure-metrics-01234",
    "azure-metrics-05678",
    "gcp-bigquery",
    "gcp-cloud-run",
  ]);
  assert.deepEqual(pack["aws-lambda"], ["AWS Lambda", svg(1)]);
  assert.deepEqual(pack["aws-simple-storage-service"], ["Amazon Simple Storage Service", svg(3)]);
  assert.deepEqual(pack["azure-function-apps"], ["Azure Function Apps", svg(9)]);
  assert.deepEqual(pack["azure-cosmos-db"], ["Azure Cosmos DB", svg(10)]);
  assert.deepEqual(pack["gcp-cloud-run"], ["Google Cloud Run", svg(14)]);
  assert.deepEqual(pack["gcp-bigquery"], ["Google Cloud BigQuery", svg(13)]);
});

test("o pacote: um zip sem nenhum ícone do conjunto não vira pacote vazio em silêncio", () => {
  const empty = { ...zips(), gcp: zip({ "Unique Icons/BigQuery/PNG/x.png": "png" }) };
  const pack = buildPack(empty);
  assert.equal(Object.keys(pack).some((s) => s.startsWith("gcp-")), false);
});

test("o pacote: recusa o SVG que roda código, busca de fora ou não é SVG", () => {
  for (const bad of [
    '<svg><script>alert(1)</script></svg>',
    '<svg onload="x()"></svg>',
    '<svg><foreignObject/></svg>',
    '<svg><image href="https://exemplo.invalido/x.png"/></svg>',
    '<svg><a href="javascript:x()"/></svg>',
    "<html></html>",
    `<svg>${"a".repeat(100_001)}</svg>`,
  ]) assert.throws(() => checkSvg(bad, "x.svg"), /x\.svg/, bad.slice(0, 40));
  checkSvg('<svg><use href="#a"/><image href="data:image/png;base64,AA=="/></svg>', "ok.svg");
  assert.throws(() => buildPack({ ...zips(), gcp: zip({ "Unique Icons/BigQuery/SVG/a.svg": "<svg><script/></svg>" }) }), /a\.svg/);
});

test("o pacote: slug fora da forma ou maior que o limite para o build", () => {
  const long = { ...zips(), aws: zip({ [`Architecture-Service-Icons_1/Arch_X/64/Arch_${"A".repeat(70)}_64.svg`]: svg(1) }) };
  assert.throws(() => buildPack(long), /slug fora da forma/);
  assert.equal(slugify("Cloud Services (extended support)"), "cloud-services-extended-support");
});

test("o download: o pacote que não é o fixado para o build, e diz qual", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cloud-icons-"));
  writeFileSync(join(dir, SOURCES[1].file), enc("outro conteúdo"));
  await assert.rejects(fetchZip(SOURCES[1], dir), /azure: o pacote baixado não é o fixado.*esperado f293d992/);
});

test("os pacotes fixados: três fornecedores, endereço https e SHA-256 completo", () => {
  assert.deepEqual(SOURCES.map((s) => s.vendor), ["aws", "azure", "gcp"]);
  for (const s of SOURCES) {
    assert.match(s.url, /^https:\/\//);
    assert.match(s.sha256, /^[0-9a-f]{64}$/);
  }
  assert.match(stampOf(), /^[0-9a-f]{64}$/);
});

test("nenhum SVG dos pacotes oficiais nem o pacote gerado está no Git", () => {
  const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n");
  assert.deepEqual(tracked.filter((f) => /cloud\.gen|(^|\/)Arch_|icon-service-|Unique Icons|Architecture-Service-Icons/.test(f)), []);
  const ignored = execFileSync("git", ["check-ignore", "src/dsl/cloud.gen.json", "src/dsl/cloud.gen.stamp"], { encoding: "utf8" });
  assert.match(ignored, /cloud\.gen\.json/);
});

/** Um servidor local que serve `body` (com ou sem `Content-Length`); devolve a fonte que aponta para ele. */
const serving = async (body, { declare }) => {
  const server = createServer((req, res) => {
    if (declare) res.setHeader("content-length", body.length);
    res.end(body);
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const source = { ...SOURCES[1], url: `http://127.0.0.1:${server.address().port}/pacote.zip` };
  return { source, close: () => new Promise((ok) => server.close(ok)) };
};

for (const declare of [true, false]) {
  test(`o download: o pacote acima do teto para o build antes de extrair (${declare ? "com" : "sem"} Content-Length)`, async () => {
    const big = new Uint8Array(MAX_ZIP + 1);
    const { source, close } = await serving(big, { declare });
    try {
      await assert.rejects(fetchZip(source, ""), /azure: o pacote tem .* acima do teto de 50000000/);
    } finally {
      await close();
    }
  });
}

test("o download: o pacote do tamanho do teto passa pelo limite e só cai na conferência do hash", async () => {
  const edge = new Uint8Array(MAX_ZIP);
  const { source, close } = await serving(edge, { declare: true });
  try {
    await assert.rejects(fetchZip(source, ""), /o pacote baixado não é o fixado/);
  } finally {
    await close();
  }
});

test("o download: o arquivo em cache acima do teto também para o build", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cloud-icons-"));
  writeFileSync(join(dir, SOURCES[1].file), new Uint8Array(MAX_ZIP + 1));
  await assert.rejects(fetchZip(SOURCES[1], dir), /acima do teto/);
});
