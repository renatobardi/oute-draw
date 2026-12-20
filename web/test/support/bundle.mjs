// Monta o pacote do teste do diálogo de IA com o Vite (o mesmo da build) e sai: roda como processo à parte
// porque o Vite deixa threads abertas e o `node --test` esperaria por elas.
import { join } from "node:path";
import { build } from "vite";

const [root, entry, outDir] = process.argv.slice(2);
await build({
  root,
  configFile: false,
  logLevel: "warn",
  define: { "process.env.IS_PREACT": "false", "process.env.NODE_ENV": '"test"' },
  build: {
    outDir,
    emptyOutDir: true,
    minify: false,
    lib: { entry: join(root, entry), formats: ["es"], fileName: "entry" },
    rollupOptions: { output: { codeSplitting: false } },
  },
});
process.exit(0);
