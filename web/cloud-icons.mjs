// Gera o pacote de ícones de nuvem (AWS, Azure e Google Cloud) a partir dos pacotes oficiais, baixados
// no build. Nenhum SVG deles entra no Git (decisão do Bardi na #93): o endereço e o SHA-256 de cada
// pacote ficam fixados aqui, e o build para se o arquivo baixado for outro. Cada ícone vai para o
// pacote exatamente como veio no arquivo oficial: os termos do Azure proíbem recolorir, cortar,
// girar ou distorcer, então nada aqui mexe no desenho. Origem e termos: `NOTICE`.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { unzipSync } from "fflate";

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, "src", "dsl", "cloud.gen.json");
const STAMP = join(here, "src", "dsl", "cloud.gen.stamp");

/** Mude a regra de leitura abaixo e este número muda o carimbo: o pacote gerado antes é refeito. */
const GENERATOR = 1;
const MAX_SVG = 100_000;
const MAX_SLUG = 64;
/** Teto de cada pacote baixado (o maior hoje, o da AWS, tem cerca de 14 MB). Passou, o build para antes de extrair. */
export const MAX_ZIP = 50_000_000;

/**
 * Os pacotes oficiais. Trocar de versão é trocar `url` e `sha256` juntos, ler os termos de novo e
 * atualizar a data e a versão em `NOTICE`.
 * - AWS: `Icon-package_07312026` (31/07/2026), só os ícones de serviço de 64 px.
 * - Azure: `Azure_Public_Service_Icons_V25`.
 * - Google Cloud: `core-products-icons.zip`, os ícones únicos de produto (o arquivo não traz versão).
 */
export const SOURCES = [
  {
    vendor: "aws",
    file: "aws.zip",
    url: "https://d1.awsstatic.com/onedam/marketing-channels/website/public/shared/architecture-icon-release/Icon-package_07312026.5846e92413caa21490223536cc97f1269e44fa92.zip",
    sha256: "d2d166c453526471749d520e0db022c459abef759d2946cf2dd1d1c992dc6526",
  },
  {
    vendor: "azure",
    file: "azure.zip",
    url: "https://arch-center.azureedge.net/icons/Azure_Public_Service_Icons_V25.zip",
    sha256: "f293d99252b3638557dd08ccbff9f2529083473d39b373fb2af29a7200351339",
  },
  {
    vendor: "gcp",
    file: "gcp.zip",
    url: "https://services.google.com/fh/files/misc/core-products-icons.zip",
    sha256: "6531a10f58bc599c24d9a455d81dd757c1a03c3c43da9cddf639b859c1c1eece",
  },
];

export const slugify = (text) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** Tira do nome o prefixo do fornecedor, que o slug e o título repõem de forma única. */
const bare = (name, words) => name.replace(new RegExp(`^(?:${words.join("|")})[- ]+`, "i"), "");

/**
 * Os leitores: caminho dentro do zip → `{ name, title, tag }` ou `null` (o arquivo não é ícone do
 * conjunto). `tag` separa dois ícones diferentes com o mesmo nome.
 */
const READERS = {
  // Architecture-Service-Icons_<data>/Arch_<categoria>/64/Arch_<Nome>_64.svg
  aws: (path) => {
    const m = /(?:^|\/)Architecture-Service-Icons_[^/]+\/Arch_([^/]+)\/64\/Arch_([^/]+)_64\.svg$/.exec(path);
    if (!m) return null;
    const name = bare(m[2], ["AWS", "Amazon"]);
    return { name, title: m[2].replaceAll("-", " "), tag: m[1] };
  },
  // Azure_Public_Service_Icons/Icons/<categoria>/<número>-icon-service-<Nome>.svg
  azure: (path) => {
    const m = /(?:^|\/)Icons\/([^/]+)\/(\d+)-icon-service-([^/]+)\.svg$/.exec(path);
    if (!m) return null;
    const name = bare(m[3], ["Azure", "Microsoft"]);
    return { name, title: `Azure ${name.replaceAll("-", " ")}`, tag: m[2] };
  },
  // Unique Icons/<Produto>/SVG/<arquivo>.svg
  gcp: (path) => {
    const m = /(?:^|\/)Unique Icons\/([^/]+)\/SVG\/[^/]+\.svg$/.exec(path);
    if (!m) return null;
    const name = bare(m[1], ["Google Cloud", "Google"]);
    return { name, title: `Google Cloud ${bare(name, ["Cloud"])}`, tag: m[1] };
  },
};

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Recusa o que um ícone não faz: roda código, busca coisa de fora ou não é um SVG. */
export const checkSvg = (svg, where) => {
  if (!/<svg[\s>]/.test(svg)) throw new Error(`${where}: não é um SVG`);
  if (svg.length > MAX_SVG) throw new Error(`${where}: maior que ${MAX_SVG} bytes`);
  if (/<script|<foreignObject|<iframe|<embed|<object|\son[a-z]+\s*=|javascript:|<!ENTITY|(?:href|src)\s*=\s*["']\s*(?!#|data:)[a-z]+:/i.test(svg)) {
    throw new Error(`${where}: elemento ou atributo fora do que um ícone usa`);
  }
};

/**
 * Do conteúdo dos três zips ao pacote `slug → [título, SVG]`. O SVG é o texto do arquivo, sem
 * mudança. `zips`: `vendor → bytes`, cada um já conferido contra o hash.
 */
export const buildPack = (zips) => {
  const found = new Map();
  for (const { vendor } of SOURCES) {
    const read = READERS[vendor];
    const entries = unzipSync(zips[vendor], { filter: (f) => !f.name.startsWith("__MACOSX/") && f.name.toLowerCase().endsWith(".svg") });
    for (const path of Object.keys(entries).sort()) {
      const meta = read(path);
      if (!meta) continue;
      const svg = new TextDecoder("utf-8", { fatal: true }).decode(entries[path]);
      checkSvg(svg, path);
      const base = `${vendor}-${slugify(meta.name)}`;
      const list = found.get(base) ?? [];
      list.push({ ...meta, svg, path });
      found.set(base, list);
    }
  }

  const pack = {};
  for (const [base, list] of [...found].sort(([a], [b]) => (a < b ? -1 : 1))) {
    // O mesmo ícone em duas categorias entra uma vez. Dois desenhos com o mesmo nome entram os dois,
    // cada um com a categoria ou o número do arquivo no slug.
    const distinct = [...new Map(list.map((e) => [e.svg, e])).values()];
    for (const e of distinct) {
      const slug = distinct.length === 1 ? base : `${base}-${slugify(e.tag)}`;
      if (!/^[a-z0-9-]+$/.test(slug) || slug.length > MAX_SLUG) throw new Error(`slug fora da forma: ${slug} (${e.path})`);
      if (Object.hasOwn(pack, slug)) throw new Error(`slug repetido: ${slug} (${e.path})`);
      pack[slug] = [e.title, e.svg];
    }
  }
  return pack;
};

const tooBig = (vendor, size) => {
  const e = new Error(`${vendor}: o pacote tem ${size} bytes, acima do teto de ${MAX_ZIP}. Confira a origem antes de subir o teto em web/cloud-icons.mjs.`);
  e.tooBig = true;
  return e;
};

/** Lê a resposta aos poucos e para no teto, sem juntar na memória o que passa dele. */
const readCapped = async (vendor, res) => {
  const declared = Number(res.headers.get("content-length"));
  if (declared > MAX_ZIP) throw tooBig(vendor, declared);
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.byteLength;
    if (size > MAX_ZIP) {
      await res.body.cancel().catch(() => {});
      throw tooBig(vendor, `mais de ${MAX_ZIP}`);
    }
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
};

export const fetchZip = async (source, cacheDir) => {
  const cached = cacheDir ? join(cacheDir, source.file) : "";
  let bytes;
  if (cached && existsSync(cached)) {
    if (statSync(cached).size > MAX_ZIP) throw tooBig(source.vendor, statSync(cached).size);
    bytes = new Uint8Array(readFileSync(cached));
  }
  else {
    let last;
    for (let attempt = 1; attempt <= 3 && !bytes; attempt++) {
      try {
        const res = await fetch(source.url, { signal: AbortSignal.timeout(180_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        bytes = await readCapped(source.vendor, res);
      } catch (e) {
        if (e.tooBig) throw e;
        last = e;
      }
    }
    if (!bytes) throw new Error(`${source.vendor}: não baixou ${source.url}: ${last?.message ?? last}`);
    if (cacheDir && sha256(bytes) === source.sha256) {
      mkdirSync(cacheDir, { recursive: true });
      writeFileSync(cached, bytes);
    }
  }
  const got = sha256(bytes);
  if (got !== source.sha256) {
    throw new Error(`${source.vendor}: o pacote baixado não é o fixado (SHA-256 ${got}, esperado ${source.sha256}). Confira os termos e atualize web/cloud-icons.mjs e NOTICE.`);
  }
  return bytes;
};

/** O que decide se o pacote já gerado ainda vale. */
export const stampOf = () => sha256(JSON.stringify({ GENERATOR, sources: SOURCES.map(({ vendor, url, sha256 }) => ({ vendor, url, sha256 })) }));

const main = async () => {
  const stamp = stampOf();
  if (existsSync(OUT) && existsSync(STAMP) && readFileSync(STAMP, "utf8") === stamp) {
    console.log("ícones de nuvem: pacote já gerado");
    return;
  }
  const cacheDir = process.env.OUTE_CLOUD_ICONS_DIR || "";
  const zips = {};
  for (const source of SOURCES) zips[source.vendor] = await fetchZip(source, cacheDir);
  const pack = buildPack(zips);
  const count = (vendor) => Object.keys(pack).filter((s) => s.startsWith(`${vendor}-`)).length;
  for (const { vendor } of SOURCES) if (count(vendor) === 0) throw new Error(`${vendor}: nenhum ícone lido do pacote`);
  writeFileSync(OUT, JSON.stringify(pack));
  writeFileSync(STAMP, stamp);
  console.log(`ícones de nuvem: ${count("aws")} AWS, ${count("azure")} Azure, ${count("gcp")} Google Cloud`);
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
