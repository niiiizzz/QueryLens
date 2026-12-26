import { inspect, InputError } from "./guards.js";
import { hasStar, visit } from "./lint.js";

const quote = (s) => '"' + s.replaceAll('"', '""') + '"';
const prefix = (keys, index) =>
  index.usable && keys.length && keys.every((k, i) => index.keys[i] === k);

function recommend(n, table, stmt, add, checked) {
  const indexes = table.indexes;
  if (!checked.has(table)) {
    checked.add(table);
    for (const idx of indexes) {
      if (!idx.usable || idx.unique_index || idx.covering) continue;
      const other = indexes.find(
        (x) =>
          x !== idx &&
          prefix(idx.keys, x) &&
          (x.keys.length > idx.keys.length ||
            x.unique_index ||
            x.covering ||
            x.name < idx.name),
      );
      if (other)
        add(
          "Potentially redundant index: " + idx.name,
          "Leading keys overlap " +
            other.name +
            ". Review sort direction, operator classes and usage before changing indexes.",
        );
    }
  }
  if (n["Node Type"] !== "Seq Scan") return;
  const known = new Set(table.columns.map((c) => c.name));
  const column = (expr) => {
    const parts = expr?.ColumnRef?.fields.map((f) => f.String?.sval);
    if (!parts || !known.has(parts.at(-1))) return;
    if (parts.length > 1 && parts.at(-2) !== (n.Alias || table.name)) return;
    return parts.at(-1);
  };
  const equal = [],
    range = [],
    sort = [],
    used = new Set();
  function filters(x) {
    if (x?.BoolExpr?.boolop === "AND_EXPR")
      return x.BoolExpr.args.forEach(filters);
    const e = x?.A_Expr;
    if (!e) return;
    const op = e.name?.[0]?.String.sval;
    const field = column(e.lexpr) || column(e.rexpr);
    const other = column(e.lexpr) ? e.rexpr : e.lexpr;
    if (
      !field ||
      !(
        other?.A_Const ||
        other?.TypeCast?.arg?.A_Const ||
        other?.ParamRef ||
        e.kind === "AEXPR_BETWEEN"
      )
    )
      return;
    if (op === "=") equal.push(field);
    else if (["<", ">", "<=", ">="].includes(op) || e.kind === "AEXPR_BETWEEN")
      range.push(field);
  }
  filters(stmt.whereClause);
  for (const s of stmt.sortClause || []) sort.push(column(s.SortBy.node));
  const keys = [...new Set([...equal, ...range, ...sort].filter(Boolean))];
  if (!keys.length || keys.length > 32) return false;
  const overlap = indexes.find((i) => prefix(keys, i));
  if (overlap) {
    add(
      "Index already available on " + table.name,
      overlap.name +
        " has the same leading keys. Compare selectivity and table size before adding another index.",
    );
    return true;
  }
  visit(stmt, (x) => {
    if (x.SelectStmt) return false;
    const field = column(x);
    if (field) used.add(field);
  });
  const include = [...used].filter((k) => !keys.includes(k));
  const star = hasStar(stmt);
  const cover =
    !star &&
    include.length > 0 &&
    include.length <= 4 &&
    keys.length + include.length <= 32;
  const ddl =
    "CREATE INDEX ON " +
    [table.schema, table.name].map(quote).join(".") +
    " (" +
    keys.map(quote).join(", ") +
    ")" +
    (cover ? " INCLUDE (" + include.map(quote).join(", ") + ")" : "") +
    ";";
  const removed = n["Rows Removed by Filter"];
  add(
    "Sequential scan on " + table.name,
    (removed == null
      ? ""
      : removed.toLocaleString("en-US") + " rows discarded per loop. ") +
      "Test a B-tree with filter and ordering keys." +
      (star
        ? " SELECT * limits covering options. Name the required columns."
        : cover
          ? " INCLUDE may enable an index-only scan at the cost of a larger index."
          : ""),
    ddl,
  );
  return true;
}

export function analyze(plan, { stmt, tables = [] } = {}) {
  inspect(plan);
  const metric = (v) => Number.isFinite(v) && v >= 0 && v <= 1e30;
  const checked = new Set(),
    suggested = new Set();
  if (!plan?.Plan)
    throw new InputError("Missing Plan. Paste PostgreSQL EXPLAIN JSON.");
  for (const key of ["Execution Time", "Planning Time"])
    if (plan[key] != null && !metric(plan[key]))
      throw new InputError("Invalid plan timing.");
  const nodes = [],
    findings = [];
  function walk(n, depth = 0, parent = null) {
    if (
      !n ||
      typeof n["Node Type"] !== "string" ||
      depth > 80 ||
      nodes.length >= 1000 ||
      !metric(n["Total Cost"])
    )
      throw new InputError(
        "Expected a PostgreSQL JSON plan with costs (up to 1,000 operations).",
      );
    if (n.Plans != null && !Array.isArray(n.Plans))
      throw new InputError("Invalid child plans.");
    for (const key of [
      "Actual Rows",
      "Plan Rows",
      "Actual Total Time",
      "Actual Loops",
      "Shared Hit Blocks",
      "Shared Read Blocks",
      "Rows Removed by Filter",
    ])
      if (n[key] != null && !metric(n[key]))
        throw new InputError("Invalid plan metric.");
    for (const key of [
      "Relation Name",
      "Schema",
      "Filter",
      "Alias",
      "Index Name",
      "Join Type",
      "Sort Space Type",
    ])
      if (n[key] != null && typeof n[key] !== "string")
        throw new InputError("Invalid plan attribute.");
    const id = nodes.length,
      type = n["Node Type"],
      table = n["Relation Name"],
      actual = n["Actual Rows"],
      estimate = n["Plan Rows"];
    const loops = n["Actual Loops"] ?? 1;
    const time =
      n["Actual Total Time"] == null ? null : n["Actual Total Time"] * loops;
    const children = n.Plans ?? [];
    const self =
      time === null
        ? null
        : Math.max(
            0,
            time -
              children.reduce(
                (sum, c) =>
                  sum +
                  (c["Actual Total Time"] ?? 0) * (c["Actual Loops"] ?? 1),
                0,
              ),
          );
    const { Plans, ...details } = n;
    nodes.push({
      id,
      depth,
      parent,
      type,
      table,
      actual,
      estimate,
      time,
      self,
      details,
    });
    const add = (title, body, ddl) => {
      if (ddl && suggested.has(ddl)) return;
      if (ddl) suggested.add(ddl);
      findings.push({ id, title, body, ddl });
    };
    const metadata = tables.find(
      (t) => t.name === table && t.schema === n.Schema,
    );
    const advised =
      metadata && stmt && recommend(n, metadata, stmt, add, checked);
    if (
      !advised &&
      type === "Seq Scan" &&
      table &&
      (Math.max(actual ?? 0, estimate) + (n["Rows Removed by Filter"] || 0) >=
        500 ||
        n["Total Cost"] > 50)
    ) {
      // Imported plans lack validated SQL and catalog metadata.
      const fields = stmt
        ? []
        : [
            ...new Set(
              Array.from(
                (n.Filter || "").matchAll(
                  /(?:^|[ (])(?:\w+\.)?([a-z_]\w*)\s*(?:::text\)?\s*)?=\s*(?=['\d$])/g,
                ),
                (m) => m[1],
              ),
            ),
          ];
      const ddl = fields.length
        ? "CREATE INDEX ON " +
          [n.Schema, table].filter(Boolean).map(quote).join(".") +
          " (" +
          fields.map(quote).join(", ") +
          ");"
        : undefined;
      add(
        "Sequential scan on " + table,
        "Check filter selectivity and join keys. Reading most of a table can justify a sequential scan." +
          (ddl
            ? " Verify existing indexes before using this imported suggestion."
            : ""),
        ddl,
      );
    }
    if (
      nodes[parent]?.type !== "Limit" &&
      loops &&
      actual != null &&
      Math.max(actual, estimate) >= 10 * Math.max(1, Math.min(actual, estimate))
    )
      add(
        "Row estimate mismatch",
        `Expected ${estimate} rows per loop and observed ${actual}. Check column statistics and correlations.`,
      );
    if (type === "Nested Loop" && children[1]?.["Actual Loops"] > 500)
      add(
        "Repeated inner scan",
        "Check the inner join key for an index and compare its per-loop cost.",
      );
    if (n["Hash Batches"] > 1 || n["Sort Space Type"] === "Disk")
      add(
        "Disk spill in " + type,
        "Reduce intermediate rows or benchmark a session-local work_mem adjustment.",
      );
    children.forEach((child) => walk(child, depth + 1, id));
  }
  walk(plan.Plan);
  return { nodes, findings };
}
