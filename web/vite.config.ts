import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { engineAssets } from "./engine-assets.mjs";
import { workerGroup, workerGuard } from "./worker-chunks.mjs";

// O script do tema (src/theme-boot.js) roda no <head> antes da primeira pintura. No build ele vira um
// arquivo de /assets/ com o resumo do conteúdo no nome (o cache de /assets/ é de um ano, e o proxy de
// login já deixa /assets/ passar para as páginas sem login); o index.html fica sem script escrito na
// página, que a política de conteúdo do app recusa. No servidor de desenvolvimento ele vai na página.
const themeBoot = (): Plugin => {
  const source = readFileSync(new URL("./src/theme-boot.js", import.meta.url), "utf8");
  const fileName = `assets/theme-boot-${createHash("sha256").update(source).digest("hex").slice(0, 12)}.js`;
  let build = false;
  return {
    name: "draw-theme-boot",
    configResolved(config) {
      build = config.command === "build";
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName, source });
    },
    transformIndexHtml() {
      return [build ? { tag: "script", attrs: { src: `/${fileName}` }, injectTo: "head" } : { tag: "script", children: source, injectTo: "head" }];
    },
  };
};

// In development the Go server runs on :8080 (make dev) and Vite proxies the API to it.
export default defineConfig({
  plugins: [engineAssets(), react(), tailwindcss(), themeBoot(), workerGuard()],
  // The dev pre-bundle does not run the plugins above; the library needs the same rewrite there.
  optimizeDeps: { rolldownOptions: { plugins: [engineAssets()] } },
  server: {
    port: 5173,
    proxy: { "/api": { target: "http://127.0.0.1:8080", ws: true } },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    chunkSizeWarningLimit: 4000,
    // O worker de fontes não pode levar junto o app (worker-chunks.mjs, #492).
    rolldownOptions: { output: { codeSplitting: { groups: [workerGroup()] } } },
  },
  define: { "process.env.IS_PREACT": JSON.stringify("false") },
});
