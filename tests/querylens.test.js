import { lint } from "../server/lint.js";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, unlinkSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validate } from "../server/database.js";
import { analyze } from "../server/analyze.js";
import { examples } from "../examples.js";

test("SQL parser accepts a read-only CTE and rejects writes and stacked statements", async () => {
  await validate("WITH t AS (SELECT 1) SELECT * FROM t;", true);
  for (const sql of [
    "UPDATE t SET i=5",
    "select 1;select 2",
    "SELECT * INTO x FROM t",
    "WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x",
    "SELECT * FROM t FOR UPDATE",
    "select pg_sleep(2)",
  ])
    await assert.rejects(validate(sql, true));
});
test("checks estimates, repeated loops and disk spills", () => {
  const result = analyze({
    Plan: {
      "Node Type": "Nested Loop",
      "Total Cost": 200,
      "Actual Total Time": 40,
      "Plan Rows": 5,
      "Actual Rows": 100,
      Plans: [
        {
          "Node Type": "Sort",
          "Total Cost": 4,
          "Actual Total Time": 10,
          "Sort Space Type": "Disk",
        },
        {
          "Node Type": "Index Scan",
          "Total Cost": 1,
          "Actual Total Time": 0.01,
          "Actual Loops": 1000,
        },
      ],
    },
  });
  assert.equal(result.nodes[0].self, 20);
  assert.equal(result.findings.length, 3);
});
test("rejects malformed imports", () => {
  for (const plan of [
    {},
    { Plan: { "Node Type": "Scan", "Total Cost": 1, "Actual Rows": {} } },
  ])
    assert.throws(() => analyze(plan));
});
test("lint recognizes AST patterns and ignores strings and aggregate stars", async () => {
  const rules = async (sql) =>
    lint((await validate(sql, true)).stmt.SelectStmt).map((f) => f.rule);
  const result = await rules(
    "SELECT * FROM orders o, customers c WHERE lower(c.name) LIKE '%a' AND o.customer_id NOT IN (SELECT id FROM customers) ORDER BY o.id",
  );
  assert.deepEqual(result.sort(), [
    "implicit-join",
    "leading-wildcard",
    "missing-limit",
    "non-sargable",
    "not-in",
    "select-star",
    "unbounded-sort",
  ]);
  assert.deepEqual(await rules("SELECT count(*), 'SELECT *' FROM orders"), []);
  assert.deepEqual(
    await rules("SELECT id FROM orders WHERE total_amount+1>10 LIMIT 5"),
    ["non-sargable"],
  );
});
test("equality precedes range and sort, covering is explicit and leading indexes suppress duplicates", async () => {
  const table = {
    name: "orders",
    schema: "public",
    columns: ["id", "status", "created_at"].map((name) => ({ name })),
    indexes: [],
  };
  const plan = {
    Plan: {
      "Node Type": "Seq Scan",
      "Relation Name": "orders",
      Schema: "public",
      "Total Cost": 500,
    },
  };
  async function check(sql) {
    const stmt = (await validate(sql, true)).stmt.SelectStmt;
    return analyze(plan, { stmt, tables: [table] }).findings;
  }
  const sql =
    "SELECT id FROM orders WHERE created_at > '2025-01-01' AND status='completed' ORDER BY created_at DESC";
  assert.match(
    (await check(sql))[0].ddl,
    /\("status", "created_at"\) INCLUDE \("id"\)/,
  );
  assert.match(
    (await check("SELECT * FROM orders WHERE status='completed'"))[0].body,
    /SELECT \*/,
  );
  table.indexes.push({
    name: "long",
    usable: true,
    keys: ["status", "created_at"],
  });
  assert.ok(
    !(await check("SELECT id FROM orders WHERE status='completed'")).some(
      (f) => f.ddl,
    ),
  );
  table.indexes.push({ name: "short", usable: true, keys: ["status"] });
  const findings = await check(sql);
  assert.ok(!findings.some((f) => f.ddl));
  assert.ok(findings.some((f) => f.title.includes("redundant")));
});
test("isolated API, history, query library and index rollback", async (t) => {
  const cwd = process.cwd(),
    temp = mkdtempSync(join(tmpdir(), "querylens-"));
  process.chdir(temp);
  process.env.NODE_ENV = "test";
  const { app } = await import("../server/index.js");
  const server = app.listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
    process.chdir(cwd);
  });
  await new Promise((ok, fail) =>
    server.once("listening", ok).once("error", fail),
  );
  const url = "http://127.0.0.1:" + server.address().port + "/api/";
  async function request(
    path,
    body,
    method = body ? "POST" : "GET",
    expected = 200,
  ) {
    const r = await fetch(url + path, {
      method,
      headers: { "X-QueryLens": "1", "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await r.json();
    assert.equal(r.status, expected, data.error);
    return data;
  }
  assert.equal((await fetch(url + "workspace")).status, 403);
  const headers = { "X-QueryLens": "1" };
  for (const extra of [
    { origin: "https://example.org" },
    { referer: "https://example.org/" },
    { "sec-fetch-site": "cross-site" },
  ]) {
    assert.equal(
      (await fetch(url + "workspace", { headers: { ...headers, ...extra } }))
        .status,
      403,
    );
  }
  const response = await fetch(url + "workspace", { headers });
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.has("x-powered-by"), false);
  assert.match(
    response.headers.get("content-security-policy"),
    /frame-ancestors 'none'/,
  );
  assert.equal(
    (await fetch(url + "analyze", { method: "POST", headers, body: "text" }))
      .status,
    415,
  );
  const malformed = await fetch(url + "analyze", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: "private-marker",
  });
  assert.equal(malformed.status, 400);
  assert.ok(!(await malformed.text()).includes("private-marker"));
  const { sample } = await request("workspace");
  assert.equal(sample.plan.Plan["Actual Rows"], 50);
  const query = { ...examples[0], source: "demo" };
  const catalog = await request("schema?source=demo");
  const orders = catalog.tables.find((t) => t.name === "orders");
  assert.equal(orders.estimate, 60000);
  assert.ok(
    orders.columns.some((c) => c.name === "status" && c.type === "text"),
  );
  assert.deepEqual(orders.indexes[0].keys, ["id"]);
  const ddl = sample.findings.find((f) => f.ddl).ddl;
  await request(
    "simulate",
    { ...query, ddl: "CREATE INDEX ON orders(id)" },
    "POST",
    400,
  );
  const sim = await request("simulate", { ...query, ddl });
  assert.equal(sim.after.Plan["Actual Rows"], 50);
  assert.match(JSON.stringify(sim.after), /orders_status_created_at/);
  const ddls = sample.findings.map((f) => f.ddl).filter(Boolean);
  assert.equal(ddls.length, 2);
  const multi = await request("simulate", { ...query, ddls });
  assert.deepEqual(multi.ddls, ddls);
  assert.equal(multi.after.Plan["Actual Rows"], 50);
  assert.deepEqual(await request("schema?source=demo"), catalog);
  for (const invalid of [
    [],
    [ddl, ddl],
    [ddl, "x", "y", "z"],
    [ddl, "SELECT 1"],
  ])
    await request("simulate", { ...query, ddls: invalid }, "POST", 400);
  for (const example of examples) {
    const result = await request("analyze", { ...example, source: "demo" });
    assert.ok(!JSON.stringify(result.plan).includes("orders_status_idx"));
  }
  assert.equal(
    (
      await fetch(url + "preview", {
        method: "POST",
        headers: { "X-QueryLens": "1" },
      })
    ).status,
    404,
  );
  const imported = await request("analyze", {
    source: "import",
    plan: sample.plan,
  });
  assert.equal(imported.nodes.length, sample.nodes.length);
  const [saved] = await request("saved", query);
  assert.equal(
    JSON.parse(readFileSync(".data/workspace.json")).history.length,
    4,
  );
  assert.deepEqual(await request("saved/" + saved.id, undefined, "DELETE"), []);
  assert.deepEqual(await request("history/all", undefined, "DELETE"), []);
  unlinkSync(".data/workspace.json");
  rmdirSync(".data");
  process.chdir(cwd);
  rmdirSync(temp);
});
