import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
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

/** Icons are for the browser and the home screen, which keep them. They are twice as large as the game. */
const LARGE = /^icon-(?!48)/;

/** Lists what the page is made of for src/sw.js, which keeps it for when there is no net. */
const offline: Plugin = {
  name: "offline",
  apply: "build",
  enforce: "post",
  writeBundle({ dir }, bundle) {
    const files = ["./", ...Object.keys(bundle).filter((name) => name !== "index.html"), ...readdirSync("public").filter((name) => !LARGE.test(name))];
    const version = createHash("sha256").update(JSON.stringify(files)).update(readFileSync(`${dir}/index.html`)).digest("hex").slice(0, 12);
    writeFileSync(`${dir}/sw.js`, readFileSync("src/sw.js", "utf8").replace('"VERSION"', JSON.stringify(version)).replace('["FILES"]', JSON.stringify(files)));
  },
};

export default defineConfig({
  base: "./",
  plugins: [sizes, offline],
  build: { target: "es2023", chunkSizeWarningLimit: 1500 },
});
