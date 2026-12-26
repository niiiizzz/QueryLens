import { headers } from "./headers.js";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
import { defineConfig } from "vite";

export default defineConfig(({ mode }) => {
  const demo = mode === "demo" || process.env.VITE_STATIC_DEMO === "true";
  return {
    // libpg-query starts loading a literal relative URL when its worker module is imported.
    plugins: demo
      ? [
          {
            name: "querylens-parser-wasm",
            generateBundle() {
              this.emitFile({
                type: "asset",
                fileName: "assets/libpg-query.wasm",
                source: readFileSync(
                  require.resolve("libpg-query/wasm/libpg-query.wasm"),
                ),
              });
            },
          },
        ]
      : [],
    preview: { headers },
    envPrefix: "QUERYLENS_PUBLIC_",
    base: demo ? "./" : "/",
    define: { __STATIC_DEMO__: JSON.stringify(demo) },
    worker: {
      format: "es",
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes("/libpg-query/")) return "parser";
          },
        },
      },
    },
    build: {
      assetsInlineLimit: 0,
      sourcemap: false,
      outDir: demo ? "dist-demo" : "dist",
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes("/node_modules/")) return;
            if (/\/(react|react-dom|scheduler)\//.test(id)) return "react";
            if (/\/(?:@codemirror|@lezer|@uiw)\//.test(id)) return "codemirror";
            if (id.includes("/lucide-react/")) return "icons";
          },
        },
      },
    },
  };
});
