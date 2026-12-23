import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

/** Builds the pages of the GPU track alone, for bench/gpu.mjs and bench/gpu-field.mjs. */
export default defineConfig({
  root: fileURLToPath(new URL("..", import.meta.url)),
  base: "./",
  build: {
    target: "es2023", outDir: ".builds/webgpu", emptyOutDir: true, chunkSizeWarningLimit: 1500,
    rollupOptions: { input: ["./gpu.html", "../field.html"].map((page) => fileURLToPath(new URL(page, import.meta.url))) },
  },
});
