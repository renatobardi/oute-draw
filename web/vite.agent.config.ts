import { defineConfig } from "vite";

// The diagram language as one plain script, for the Go server to run (internal/dsl). It is
// embedded in the binary and never served.
export default defineConfig({
  publicDir: false,
  build: {
    outDir: "dist-agent",
    emptyOutDir: true,
    target: "es2017",
    chunkSizeWarningLimit: 4000,
    lib: { entry: "src/agent/index.ts", formats: ["iife"], name: "drawAgent", fileName: () => "dsl.js" },
    rolldownOptions: { output: { codeSplitting: false } },
  },
});
