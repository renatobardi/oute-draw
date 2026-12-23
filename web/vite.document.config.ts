import { defineConfig } from "vite";

// O leitor do documento num script só, para o servidor Go (internal/dsl). Vai para a mesma pasta do
// pacote da linguagem, que é montado antes: por isso não a esvazia. Entra no binário e nunca é servido.
export default defineConfig({
  publicDir: false,
  build: {
    outDir: "dist-agent",
    emptyOutDir: false,
    target: "es2017",
    chunkSizeWarningLimit: 4000,
    lib: { entry: "src/agent/document.ts", formats: ["iife"], name: "drawDocumentBundle", fileName: () => "document.js" },
    rolldownOptions: { output: { codeSplitting: false } },
  },
});
