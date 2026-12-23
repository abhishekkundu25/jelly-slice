import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

/** Builds the blind test alone: npx vite build -c dev/twins.vite.ts */
export default defineConfig({
  root: fileURLToPath(new URL("..", import.meta.url)),
  base: "./",
  build: {
    target: "es2023", outDir: ".builds/renormalise-twins", emptyOutDir: true, chunkSizeWarningLimit: 1500,
    rollupOptions: { input: fileURLToPath(new URL("./twins.html", import.meta.url)) },
  },
});
