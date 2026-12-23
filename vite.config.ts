import { gzipSync } from "node:zlib";
import { defineConfig, type Plugin } from "vite";

/** Tells the loading screen how large the files are that the page waits for, in compressed kilobytes. */
const sizes: Plugin = {
  name: "sizes",
  enforce: "post",
  transformIndexHtml: {
    order: "post",
    handler(html, { path, bundle }) {
      if (path !== "/index.html" || !bundle) return html;
      const kilobytes = (text: string | Uint8Array) => Math.ceil(gzipSync(text).length / 1000);
      const sized = html.replace(/<(?:script|link)\b[^>]*?(?:src|href)="\.\/([^"]+)"/g, (tag, name: string) => {
        const file = bundle[name];
        return file ? `${tag} data-size="${kilobytes(file.type === "chunk" ? file.code : file.source)}"` : tag;
      });
      return sized.replace("<html", `<html data-size="${kilobytes(sized)}"`);
    },
  },
};

export default defineConfig({
  base: "./",
  plugins: [sizes],
  build: { target: "es2023", chunkSizeWarningLimit: 1500 },
});
