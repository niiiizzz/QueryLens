import { headers } from "../headers.js";
import {
  InputError,
  checkBody,
  publicMessage,
  restore,
  serialize,
} from "./guards.js";
import "dotenv/config";
import express from "express";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { run, schema } from "./database.js";
import { analyze } from "./analyze.js";
import { examples } from "../examples.js";

export const app = express();
const port = Number(process.env.PORT || 4310);
const directory = process.env.QUERYLENS_DATA_DIR || ".data";
fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
const file = directory + "/workspace.json";
let state = restore(null),
  temporary = process.env.QUERYLENS_SESSION_ONLY === "1";
if (!temporary && fs.existsSync(file)) {
  try {
    if (fs.statSync(file).size > 16000000) throw Error();
    state = restore(fs.readFileSync(file, "utf8"));
  } catch {
    temporary = true;
  }
}
function save(patch) {
  const next = { ...state, ...patch };
  const raw = serialize(next);
  if (!temporary) {
    const tmp = file + "." + randomUUID() + ".tmp";
    try {
      fs.writeFileSync(tmp, raw, { flag: "wx", mode: 0o600 });
      fs.renameSync(tmp, file);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }
  state = next;
}
app.disable("x-powered-by");
app.enable("strict routing");
app.enable("case sensitive routing");
app.use((req, res, next) => {
  res.set(headers);
  const authority = req.headers.host;
  if (
    req.headersDistinct.host?.length !== 1 ||
    !["localhost", "127.0.0.1"].some(
      (h) => authority === h + ":" + req.socket.localPort,
    )
  )
    return res.sendStatus(403);
  next();
});
let windowStart = Date.now(),
  requests = 0,
  work = 0,
  active = 0,
  simulating = false;
app.use(
  "/api",
  (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const origin = "http://" + req.headers.host;
    if (
      req.get("X-QueryLens") !== "1" ||
      (req.headers.origin !== undefined && req.headers.origin !== origin) ||
      (req.headers.referer !== undefined &&
        !req.headers.referer.startsWith(origin + "/")) ||
      (req.headers["sec-fetch-site"] &&
        req.headers["sec-fetch-site"] !== "same-origin")
    )
      return res.status(403).json({ error: "Forbidden" });
    if (Date.now() - windowStart >= 60000) {
      windowStart = Date.now();
      requests = work = 0;
    }
    if (
      ++requests > 180 ||
      (["/simulate", "/analyze", "/schema"].includes(req.path) && ++work > 60)
    )
      return res
        .status(429)
        .json({ error: "Too many requests. Retry in a minute." });
    if (!["GET", "POST", "DELETE"].includes(req.method))
      return res.sendStatus(405);
    if (
      req.method === "POST" &&
      !["/analyze", "/simulate", "/saved"].includes(req.path)
    )
      return res.sendStatus(404);
    if (req.method === "POST" && !req.is("application/json"))
      return res.status(415).json({ error: "JSON required." });
    next();
  },
  express.json({ limit: "2mb", inflate: false }),
  (req, res, next) => {
    if (req.method === "POST") checkBody(req.path.slice(1), req.body);
    next();
  },
);
function job(fn) {
  return async (req, res) => {
    const simulation = req.path === "/api/simulate";
    if (active >= 4 || (simulation && simulating))
      return res
        .status(429)
        .json({ error: "Database busy. Try again shortly." });
    active++;
    if (simulation) simulating = true;
    try {
      await fn(req, res);
    } finally {
      active--;
      if (simulation) simulating = false;
    }
  };
}
const entry = (source, sql, data) => ({
  id: randomUUID(),
  date: Date.now(),
  source,
  sql,
  ...data,
});
const sample = run(examples[0].sql, "demo")
  .then((data) => entry("demo", examples[0].sql, data))
  .catch((e) => {
    console.error("Demo initialization failed.");
    return null;
  });
// PGlite initialization can block the event loop during a PostgreSQL handshake.
// Finish it before starting the local connection timeout on cold API requests.
app.use("/api", async (req, res, next) => {
  if (req.body?.source === "local" || req.query.source === "local")
    await sample;
  next();
});
app.get("/api/workspace", async (req, res) =>
  res.json({
    ...state,
    temporary,
    local: !!process.env.DATABASE_URL,
    sample: await sample,
  }),
);
app.post(
  "/api/analyze",
  job(async (req, res) => {
    const { source, sql, plan } = req.body;
    const result =
      source === "import"
        ? entry(source, "", { plan, ...analyze(plan) })
        : entry(source, sql, await run(sql, source));
    if (JSON.stringify(result).length > 2000000)
      throw new InputError("Plan too large to save.");
    save({ history: [result, ...state.history].slice(0, 40) });
    res.json(result);
  }),
);
app.get(
  "/api/schema",
  job(async (req, res) =>
    res.json({ tables: await schema(req.query.source ?? "demo") }),
  ),
);
app.post(
  "/api/simulate",
  job(async (req, res) => {
    const { source, sql, ddls, ddl = ddls } = req.body;
    if (!ddl) throw Error("Choose an index.");
    res.json(await run(sql, source, ddl));
  }),
);
app.post("/api/saved", (req, res) => {
  const { name, sql, source } = req.body;

  save({ saved: [entry(source, sql, { name: name.trim() }), ...state.saved] });
  res.json(state.saved);
});
app.delete("/api/:type/:id", (req, res) => {
  const { type, id } = req.params;
  if (type === "history" && id === "all") {
    save({ history: [] });
    return res.json([]);
  }
  if (!/^[a-f0-9-]{36}$/i.test(id)) return res.sendStatus(404);
  if (!["history", "saved"].includes(type)) return res.sendStatus(404);
  save({ [type]: state[type].filter((x) => x.id !== id) });
  res.json(state[type]);
});
app.use("/api", (req, res) => res.status(404).json({ error: "Not found." }));
app.use(express.static("dist", { dotfiles: "deny", redirect: false }));
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === "entity.parse.failed")
    return res.status(400).json({ error: "Invalid JSON." });
  res
    .status(err.status === 413 ? 413 : 400)
    .json({ error: publicMessage(err) });
});
if (process.env.NODE_ENV !== "test") {
  const server = app.listen(port, "127.0.0.1", () =>
    console.log("QueryLens running at http://127.0.0.1:" + port),
  );
  server.headersTimeout = 10000;
  server.requestTimeout = 20000;
  server.setTimeout(65000);
}
