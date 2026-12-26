import { headers } from "./headers.js";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
import { defineConfig } from "vite";
import { examples } from "./examples.js";

// Only the fixed example and the in-memory demo engine participate in the build.
function demoSample(enabled) {
  const id = "virtual:querylens-sample";
  return {
    name: "querylens-sample",
    resolveId(source) {
      if (source === id) return "\0" + id;
    },
    async load(source) {
      if (source !== "\0" + id) return;
      if (!enabled) return "export default null";
      const { createEngine } = await import("./server/engine.js");
      const sql = examples[0].sql;
      const sample = {
        id: "demo-sample",
        snapshot: true,
        source: "demo",
        sql,
        date: Date.now(),
        ...(await createEngine().run(sql, "demo")),
      };
      return "export default " + JSON.stringify(sample);
    },
  };
}

export default defineConfig(({ mode }) => {
  const demo = mode === "demo" || process.env.VITE_STATIC_DEMO === "true";
  return {
    // libpg-query starts loading a literal relative URL when its worker module is imported.
    plugins: [
      demoSample(demo),
      demo && {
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
    ],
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
