import { headers } from "./headers.js";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
import { defineConfig } from "vite";
import { examples } from "./examples.js";
import { packArchive } from "./server/demo-archive.js";

// Only the fixed example and the in-memory demo engine participate in the build.
async function prepareDemo() {
  const { createEngine, seed } = await import("./server/engine.js");
  // The build database is disposable. Avoid shipping bulk-load replication logs.
  const db = await seed({
    postgresqlconf: [
      "wal_level=minimal",
      "max_wal_senders=0",
      "wal_skip_threshold=0",
    ],
  });
  try {
    const dump = await db.dumpDataDir("none");
    const archive = gzipSync(
      packArchive(Buffer.from(await dump.arrayBuffer())),
      {
        level: 9,
      },
    );
    const engine = createEngine(undefined, { openDemo: () => db });
    const tables = await engine.schema("demo");
    const sql = examples[0].sql;
    const sample = {
      id: "demo-sample",
      snapshot: true,
      source: "demo",
      sql,
      date: Date.now(),
      ...(await engine.run(sql, "demo")),
    };
    return { sample, archive, tables };
  } finally {
    await db.close();
  }
}

function demoSample(enabled, prepare) {
  const id = "virtual:querylens-sample";
  return {
    name: "querylens-sample",
    resolveId(source) {
      if (source === id) return "\0" + id;
    },
    async load(source) {
      if (source !== "\0" + id) return;
      if (!enabled) return "export default null";
      const { sample } = await prepare();
      return "export default " + JSON.stringify(sample);
    },
  };
}

function demoAssets(prepare) {
  const id = "virtual:querylens-assets";
  return {
    name: "querylens-assets",
    resolveId(source) {
      if (source === id) return "\0" + id;
    },
    async load(source) {
      if (source !== "\0" + id) return;
      if (!prepare) return "export default null";
      const asset = (name, source) => {
        const ref = this.emitFile({ type: "asset", name, source });
        return "import.meta.ROLLUP_FILE_URL_" + ref;
      };
      const { archive, tables } = await prepare();
      const fs = readFileSync(
        require.resolve("@electric-sql/pglite/pglite.data"),
      );
      // Use .bin so hosts don't automatically decode these gzip streams.
      return `export default {
        tables: ${JSON.stringify(tables)},
        data: ${asset("demo-seed.bin", archive)},
        files: ${asset("postgres-files.bin", gzipSync(fs, { level: 9 }))},
      }`;
    },
  };
}

export default defineConfig(({ mode, command }) => {
  const demo = mode === "demo" || process.env.VITE_STATIC_DEMO === "true";
  let prepared;
  const prepare = () => (prepared ??= prepareDemo());
  return {
    // libpg-query starts loading a literal relative URL when its worker module is imported.
    plugins: [
      demoSample(demo, prepare),
      demoAssets(demo && command === "build" ? prepare : null),
      demo && {
        name: "querylens-early-start",
        apply: "build",
        transformIndexHtml: {
          // Inject after bundling so Vite keeps the worker bootstrap independent
          // of React and CodeMirror. The dynamic import reuses the same module.
          order: "post",
          handler(_, { bundle }) {
            const outputs = Object.values(bundle);
            const bootstrap = outputs.find(
              (file) =>
                file.type === "chunk" &&
                file.facadeModuleId?.endsWith("/src/demo.js"),
            );
            if (!bootstrap) throw Error("Missing demo bootstrap chunk");
            const preload = outputs
              .filter((file) =>
                /^assets\/(demo-seed-|postgres-files-|pglite-).+\.(bin|wasm)$/.test(
                  file.fileName,
                ),
              )
              .map((file) => ({
                tag: "link",
                attrs: {
                  rel: "preload",
                  as: "fetch",
                  crossorigin: "anonymous",
                  href: "./" + file.fileName,
                },
                injectTo: "head",
              }));
            return [
              ...preload,
              {
                tag: "script",
                attrs: {
                  type: "module",
                  async: true,
                  crossorigin: "anonymous",
                  src: "./" + bootstrap.fileName,
                },
                injectTo: "head",
              },
            ];
          },
        },
      },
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
