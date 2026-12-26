import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { requireReader, validate } from "../server/database.js";
import { analyze } from "../server/analyze.js";
import {
  restore,
  checkBody,
  publicMessage,
  inspect,
} from "../server/guards.js";
import { summary } from "../src/report.js";
test("role checks reject the owner and allow a restricted reader in isolated PGlite", async () => {
  const db = new PGlite();
  try {
    await db.exec(
      "CREATE ROLE ql_reader; CREATE TABLE example(id int); GRANT SELECT ON example TO ql_reader",
    );
    await db.transaction(async (tx) => {
      await assert.rejects(requireReader(tx), /dedicated/);
      await tx.query("SET LOCAL ROLE ql_reader");
      await requireReader(tx);
    });
  } finally {
    await db.close();
  }
});
test("both parser modes restrict functions and explicit schemas", async () => {
  for (const demo of [true, false]) {
    for (const sql of [
      "select pg_sleep(1)",
      "select other.lower('test')",
      "select * from private.example",
    ])
      await assert.rejects(validate(sql, demo));
    await validate("select count(*) from public.orders", demo);
  }
});
test("untrusted requests, errors and saved data", () => {
  assert.throws(() => restore('{"history":[{}],"saved":[]}'));
  assert.throws(() => restore("broken"));
  assert.throws(() => inspect(JSON.parse('{"constructor":{}}')));
  assert.throws(() =>
    checkBody("simulate", { sql: "select 1", source: "demo", ddls: [] }),
  );
  assert.throws(() =>
    checkBody("analyze", { sql: "select 1", source: "local" }, true),
  );
  assert.throws(() =>
    checkBody("analyze", { sql: "select 1", source: "demo", host: "example" }),
  );
  assert.ok(
    !publicMessage(Error("sensitive-marker")).includes("sensitive-marker"),
  );
});
test("plan bounds and inert Markdown finding labels", () => {
  const plan = {
    Plan: {
      "Node Type": "Seq Scan",
      "Relation Name": "[sample](https://example.org)",
      "Total Cost": 100,
    },
  };
  const md = summary({ plan, ...analyze(plan) });
  assert.ok(md.includes("\x60\x60\x60text\n- Sequential scan on [sample]"));
  plan.Plan["Actual Rows"] = -1;
  assert.throws(() => analyze(plan));
});
