// Compara, pixel a pixel, as capturas `antes` e `depois` de uma pasta (lib.mjs: diffPNG, no Firefox).
// Uso: PLAYWRIGHT_CORE=… [PLAYWRIGHT_EXECUTABLE=…] node comparar-capturas.mjs <pasta> <nome com ANTES no lugar da fase>...
//   ex.: node comparar-capturas.mjs docs/design/capturas/pr-505 01-home-novo-desenho-claro-ANTES-1280
import { join } from "node:path";
import { diffPNG, launch } from "./lib.mjs";

const [dir, ...names] = process.argv.slice(2);
const b = await launch(process.env.PLAYWRIGHT_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE } : {});
let ruim = 0;
for (const n of names) {
  const r = await diffPNG(b, join(dir, `${n.replace("ANTES", "antes")}.png`), join(dir, `${n.replace("ANTES", "depois")}.png`));
  if (!r.mesmoTamanho || r.pixelsDiferentes) ruim++;
  console.log(`${n}: ${JSON.stringify(r)}`);
}
await b.close();
process.exit(ruim ? 1 : 0);
