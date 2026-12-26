import { checkBody, publicMessage } from "../server/guards";
import { createEngine, seed } from "../server/engine";
import { PGlite } from "@electric-sql/pglite";
import { unpackArchive } from "../server/demo-archive";
import { analyze } from "../server/analyze";

async function openDemo({ data, files, wasm }) {
  try {
    if (!data) throw Error("Missing archive");
    const fsBundle = new Blob([files]);
    const loadDataDir = new Blob([unpackArchive(data)]);
    return await PGlite.create({
      loadDataDir,
      fsBundle,
      pgliteWasmModule: wasm,
    });
  } catch {
    // Keep the original startup path for older browsers and interrupted downloads.
    console.warn("Restoring the demo failed. Building it locally.");
    return seed();
  }
}
let initialize;
const engine = new Promise((resolve) => {
  initialize = resolve;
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
  // Local saves and plan imports don't depend on the database download.
  if (url === "saved") return entry(source, sql, { name: body.name.trim() });
  if (url === "analyze" && source === "import")
    return entry(source, "", { plan, ...analyze(plan) });
  const { run, schema } = await engine;
  switch (url) {
    case "schema?source=demo":
      return { tables: await schema("demo") };
    case "analyze":
      return entry(source, sql, await run(sql, source));
    case "simulate":
      return run(sql, source, ddls ?? body.ddl);
    default:
      throw Error("Unavailable in the browser demo.");
  }
}
self.onmessage = async ({ data }) => {
  if (data?.init && initialize) {
    const ready = openDemo(data);
    ready.catch(() => {}); // The first pending database request reports startup failures.
    initialize(
      createEngine(undefined, {
        openDemo: () => ready,
        demoTables: data.tables,
      }),
    );
    initialize = null;
    return;
  }
  if (typeof data?.id !== "string" || typeof data.url !== "string") return;
  const { id, url, body } = data;
  try {
    self.postMessage({ id, result: await handle(url, body) });
  } catch (e) {
    self.postMessage({ id, error: publicMessage(e) });
  }
};
