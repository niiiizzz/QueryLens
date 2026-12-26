#!/usr/bin/env node
import { openSync, readSync, fstatSync, closeSync, statSync } from "node:fs";
import { analyze } from "../server/analyze.js";

import { stripVTControlCharacters } from "node:util";
const clean = (s) =>
  stripVTControlCharacters(String(s)).replace(
    /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,
    " ",
  );
function readPlan(file) {
  const max = 2097152;
  if (!statSync(file).isFile()) throw Error();
  const fd = openSync(file, "r");
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > max) throw Error();
    const data = Buffer.alloc(max + 1);
    let offset = 0;
    while (offset <= max) {
      const n = readSync(fd, data, offset, data.length - offset, null);
      if (!n) return data.toString("utf8", 0, offset);
      offset += n;
    }
    throw Error();
  } finally {
    closeSync(fd);
  }
}
const usage =
  "querylens-check <plan.json> [--max-seq-scan-rows N] [--min-estimate-ratio N]";
function check(args) {
  if (args.includes("--help")) return console.log(usage);
  const limits = new Map();
  let file;
  while (args.length) {
    const arg = args.shift();
    if (["--max-seq-scan-rows", "--min-estimate-ratio"].includes(arg)) {
      const value = Number(args.shift());
      if (
        !Number.isFinite(value) ||
        value < (arg === "--min-estimate-ratio" ? 1 : 0)
      )
        throw Error("Invalid threshold for " + arg);
      limits.set(arg, value);
    } else if (!file && !arg.startsWith("-")) file = arg;
    else throw Error(usage);
  }
  if (!file) throw Error(usage);
  const input = JSON.parse(readPlan(file).replace(/^\uFEFF/, ""));
  const plan = input.plan ?? input[0]?.["QUERY PLAN"]?.[0] ?? input[0] ?? input;
  const { nodes, findings } = analyze(plan);
  console.log(
    nodes.length +
      " operations · cost " +
      plan.Plan["Total Cost"] +
      " · " +
      findings.length +
      " findings",
  );
  for (const f of findings) console.log("- " + clean(f.title));
  const max = limits.get("--max-seq-scan-rows"),
    min = limits.get("--min-estimate-ratio");
  function breach(n, message) {
    console.error("FAIL " + clean(n.table || n.type) + ": " + message);
    process.exitCode = 1;
  }
  if (min != null && !nodes.some((n) => n.actual != null && n.estimate != null))
    throw Error("Estimate ratios require EXPLAIN ANALYZE with row counts.");
  for (const n of nodes) {
    if (max != null && n.type === "Seq Scan") {
      const rows =
        n.actual == null
          ? n.estimate
          : (n.actual + (n.details["Rows Removed by Filter"] ?? 0)) *
            (n.details["Actual Loops"] ?? 1);
      if (rows == null) throw Error("Missing sequential scan row counts.");
      if (rows > max) breach(n, rows + " sequential scan rows > " + max);
    }
    if (
      min != null &&
      n.actual != null &&
      n.estimate != null &&
      n.actual !== n.estimate &&
      n.details["Actual Loops"] !== 0
    ) {
      const ratio =
        Math.max(n.actual, n.estimate) / Math.min(n.actual, n.estimate);
      if (ratio >= min) breach(n, ratio.toFixed(2) + "x row estimate error");
    }
  }
}
try {
  check(process.argv.slice(2));
} catch (e) {
  console.error(
    "Invalid arguments or plan. Use a PostgreSQL JSON file up to 2 MiB.\n" +
      usage,
  );
  process.exitCode = 2;
}
