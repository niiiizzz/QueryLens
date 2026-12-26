import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { summary } from "../src/report.js";
const plan = {
  Plan: {
    "Node Type": "Seq Scan",
    "Relation Name": "orders",
    "Total Cost": 42,
    "Plan Rows": 1000,
    "Actual Rows": 50,
    "Rows Removed by Filter": 9951,
    "Shared Hit Blocks": 4,
    "Shared Read Blocks": 1,
  },
  "Execution Time": 3,
};
test("CLI supports PostgreSQL JSON and distinguishes threshold failures from invalid input", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ql-cli-")),
    file = join(dir, "plan.json");
  t.after(() => {
    unlinkSync(file);
    rmdirSync(dir);
  });
  const run = (...args) =>
    spawnSync(process.execPath, ["bin/querylens-check.js", file, ...args], {
      encoding: "utf8",
    });
  writeFileSync(file, JSON.stringify([plan]));
  assert.equal(run().status, 0);
  assert.equal(run("--max-seq-scan-rows", "10001").status, 0);
  assert.equal(run("--max-seq-scan-rows", "10000").status, 1);
  assert.equal(run("--min-estimate-ratio", "20").status, 1);
  assert.equal(run("--min-estimate-ratio", "bad").status, 2);
  writeFileSync(
    file,
    JSON.stringify([
      { Plan: { "Node Type": "Seq Scan", "Total Cost": 1, "Plan Rows": 500 } },
    ]),
  );
  assert.equal(run("--max-seq-scan-rows", "499").status, 1);
  assert.equal(run("--min-estimate-ratio", "10").status, 2);
  writeFileSync(file, JSON.stringify(plan) + " ".repeat(2097152));
  assert.equal(run().status, 2);
});
test("Markdown includes metrics, SQL and the correct kind of simulation delta", () => {
  const result = { sql: "SELECT id FROM orders", plan, findings: [] };
  const md = summary(result, {
    estimated: true,
    before: plan,
    after: { Plan: { "Total Cost": 21 } },
    ddl: "CREATE INDEX ON orders (id);",
  });
  for (const text of [
    result.sql,
    "80%",
    "Rows returned: 50",
    "Planner cost: 42",
    "HypoPG estimated cost: 42 → 21 (-50%)",
  ])
    assert.ok(md.includes(text));
  assert.ok(!summary(result).includes("Index simulation"));
});
