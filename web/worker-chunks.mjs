// O worker de subsetting de fontes da biblioteca de canvas (#492). Ele importa só pedaços da própria
// biblioteca, nenhum que use a página. O empacotador, porém, juntava um desses pedaços (o `require` que
// o resto do app também usa) no pacote do editor: o worker então carregava o app inteiro, que usa
// `document`, morria ao iniciar e o recorte das fontes ia para a thread principal. Aqui os módulos que
// o worker importa ficam em pedaços separados do app, e o build falha se o app voltar a entrar neles.
import { readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const library = fileURLToPath(new URL("./node_modules/@excalidraw/excalidraw/dist/prod/", import.meta.url));
const ENTRY = "subset-worker.chunk.js";
const STATIC_IMPORT = /(?:from|import)\s*["'](\.{1,2}\/[^"']+)["']/g;

/** O arquivo do worker na biblioteca e tudo o que ele importa, direta ou indiretamente. */
export const workerModules = (entry = resolve(library, ENTRY)) => {
  const found = new Set([entry]);
  for (const file of found) {
    for (const [, spec] of readFileSync(file, "utf8").matchAll(STATIC_IMPORT)) found.add(resolve(dirname(file), spec));
  }
  return found;
};

/**
 * Os pedaços compartilhados com o worker, para `build.rolldownOptions.output.codeSplitting.groups`.
 * Um por módulo: o editor importa de saída só o `require` (603 bytes), e o resto, que passa de 1 MB,
 * continua a ser pedido só na exportação.
 */
export const workerGroup = () => {
  const entry = resolve(library, ENTRY);
  const modules = workerModules(entry);
  modules.delete(entry); // o próprio worker continua no pedaço dele
  // Sem as dependências por tabela: a lista já é fechada, e com elas o `require` iria para o pedaço grande.
  return { includeDependenciesRecursively: false, name: (id) => (modules.has(id) ? basename(id, ".js") : null) };
};

/**
 * Os módulos de fora da biblioteca que o worker carregaria ao iniciar, segundo o pacote gerado.
 * Os módulos virtuais (`\0…`) são o apoio do próprio empacotador.
 */
export const strayModules = (bundle, entryFile) => {
  const chunks = new Set([entryFile]);
  const stray = [];
  for (const file of chunks) {
    const chunk = bundle[file];
    for (const next of chunk.imports) chunks.add(next);
    for (const id of chunk.moduleIds) if (!id.startsWith(library) && !id.startsWith("\0")) stray.push(`${file}: ${id}`);
  }
  return stray;
};

export const workerGuard = () => ({
  name: "oute-draw-worker-guard",
  apply: "build",
  generateBundle(_, bundle) {
    const entry = Object.values(bundle).find((c) => c.type === "chunk" && c.facadeModuleId?.endsWith(`/dist/prod/${ENTRY}`));
    if (!entry) return this.error(`a biblioteca de canvas mudou: ${ENTRY} não virou um pedaço próprio`);
    const stray = strayModules(bundle, entry.fileName);
    if (stray.length) this.error(`o worker de fontes carregaria código de fora da biblioteca:\n${stray.slice(0, 10).join("\n")}`);
  },
});
