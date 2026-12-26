import { checkBody, publicMessage } from "../server/guards";
import { createEngine, seed } from "../server/engine";
import { PGlite } from "@electric-sql/pglite";
import wasmUrl from "@electric-sql/pglite/pglite.wasm?url";
import assets from "virtual:querylens-assets";
import { analyze } from "../server/analyze";

async function download(url, compressed = false) {
  const response = await fetch(url);
  if (!response.ok) throw Error("Demo asset unavailable");
  if (compressed) {
    // PGlite can unpack a compressed data directory directly.
    const blob = await response.blob();
    return blob.slice(0, blob.size, "application/gzip");
  }
  const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).blob();
}

async function openDemo() {
  if (!assets || typeof DecompressionStream === "undefined") return seed();
  try {
    const [loadDataDir, fsBundle, pgliteWasmModule] = await Promise.all([
      download(assets.data, true),
      download(assets.files),
      WebAssembly.compileStreaming(fetch(wasmUrl)),
    ]);
    return await PGlite.create({ loadDataDir, fsBundle, pgliteWasmModule });
  } catch {
    // Keep the original startup path for older browsers and interrupted downloads.
    console.warn("Restoring the demo failed. Building it locally.");
    return seed();
  }
}
const { run, schema } = createEngine(undefined, {
  openDemo,
  demoTables: assets?.tables,
});
const entry = (source, sql, data) => ({
  id: crypto.randomUUID(),
  source,
  sql,
  date: Date.now(),
  ...data,
});
async function handle(url, body) {
  const { source, sql, plan, ddls } = body || {};
  if (["analyze", "simulate", "saved"].includes(url))
    checkBody(url, body, true);
  switch (url) {
    case "schema?source=demo":
      return { tables: await schema("demo") };
    case "analyze":
      return source === "import"
        ? entry(source, "", { plan, ...analyze(plan) })
        : entry(source, sql, await run(sql, source));
    case "simulate":
      return run(sql, source, ddls ?? body.ddl);
    case "saved":
      if (!body.name?.trim() || !sql?.trim() || sql.length > 50000)
        throw Error("Provide a query and a short name.");
      return entry(source, sql, { name: body.name.trim() });
    default:
      throw Error("Unavailable in the browser demo.");
  }
}
self.onmessage = async ({ data }) => {
  if (typeof data?.id !== "string" || typeof data.url !== "string") return;
  const { id, url, body } = data;
  try {
    self.postMessage({ id, result: await handle(url, body) });
  } catch (e) {
    self.postMessage({ id, error: publicMessage(e) });
  }
};
