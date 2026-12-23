import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

/** Builds the page of this experiment alone, for run.mjs. */
export default defineConfig({
  root: fileURLToPath(new URL("../../../..", import.meta.url)),
  base: "./",
  build: {
    target: "es2023", outDir: ".builds/arithmetic", emptyOutDir: true, chunkSizeWarningLimit: 1500,
    rollupOptions: { input: fileURLToPath(new URL("./page.html", import.meta.url)) },
  },
});
