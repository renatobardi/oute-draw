// Gera o pacote de ícones de marcas a partir do Simple Icons (CC0). Só entra o que o pacote não
// marca com licença própria, e nada da biblioteca de canvas (a interface não remete a ela).
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = dirname(dirname(require.resolve("simple-icons")));
const data = JSON.parse(readFileSync(join(root, "simple-icons", "data", "simple-icons.json"), "utf8"));

const out = {};
for (const icon of Array.isArray(data) ? data : data.icons) {
  const license = icon.license?.type;
  if (license && license !== "CC0-1.0") continue;
  if (/excalidraw/i.test(icon.slug)) continue;
  const svg = readFileSync(join(root, "simple-icons", "icons", `${icon.slug}.svg`), "utf8");
  const path = /<path d="([^"]+)"/.exec(svg)?.[1];
  if (!path) throw new Error(`sem desenho: ${icon.slug}`);
  out[icon.slug] = [icon.title, path];
}
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "dsl", "brands.gen.json"), JSON.stringify(out));
console.log(`${Object.keys(out).length} ícones de marcas`);
