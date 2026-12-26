import { checkBody, publicMessage } from "../server/guards";
import { createEngine } from "../server/engine";
import { analyze } from "../server/analyze";
import { examples } from "../examples";
const { run, schema } = createEngine();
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
    case "workspace":
      return entry("demo", examples[0].sql, await run(examples[0].sql, "demo"));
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
