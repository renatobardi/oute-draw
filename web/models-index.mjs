// Gera `src/models/index.gen.ts`, o índice do catálogo, dos arquivos de `src/models/` (#414): um modelo novo é
// só um arquivo `<id>.ts` com `export default`, sem linha compartilhada para duas sessões disputarem.
// Roda no `predev`, `prebuild`, `precheck` e `pretest`, como `npm run icons`.
import { readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Arquivos da pasta que não são modelos.
const NOT_MODELS = new Set(["index.ts", "types.ts", "build.ts", "preview.ts"]);
const isModelFile = (name) => name.endsWith(".ts") && !name.endsWith(".test.ts") && !name.endsWith(".gen.ts") && !NOT_MODELS.has(name);

const modelFiles = (dir) =>
  readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && isModelFile(e.name))
    .map((e) => e.name)
    .sort();

/** O texto do índice para os arquivos de `dir`, em ordem de nome de arquivo (a ordem na tela vem de `order`). */
export const indexSource = (dir) => {
  const files = modelFiles(dir);
  const lines = files.map((f, i) => `import m${i} from "./${f}";`);
  const list = files.map((_, i) => `m${i}`).join(", ");
  return `// Gerado por \`npm run models\` (models-index.mjs); não editar nem versionar.\n${lines.join("\n")}\nimport type { Model } from "./types.ts";\n\nexport const FILES: readonly string[] = ${JSON.stringify(files)};\nexport const ALL: readonly Model[] = [${list}];\n`;
};

const here = dirname(fileURLToPath(import.meta.url));
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = join(here, "src", "models");
  writeFileSync(join(dir, "index.gen.ts"), indexSource(dir));
  console.log(`${modelFiles(dir).length} modelos no índice`);
}
