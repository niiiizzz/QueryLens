const number = (n) =>
  Number.isFinite(n)
    ? n.toLocaleString("en-US", { maximumFractionDigits: 3 })
    : "—";
const ms = (n) => (n == null ? "—" : number(n) + " ms");
function block(sql, language = "sql") {
  let size = 3;
  for (const m of sql.matchAll(/`+/g)) size = Math.max(size, m[0].length + 1);
  const fence = "`".repeat(size);
  return fence + language + "\n" + sql.trim() + "\n" + fence;
}
export function summary(result, simulation) {
  const { sql, plan, findings, quality = [] } = result;
  const root = plan.Plan,
    hits = root["Shared Hit Blocks"],
    reads = root["Shared Read Blocks"];
  const lines = [
    result.snapshot
      ? "## QueryLens · Demo sample plan"
      : "## QueryLens · PostgreSQL plan",
    "",
    sql ? block(sql) : "Imported plan · SQL unavailable",
    "",
    "- Execution time: " + ms(plan["Execution Time"]),
    "- Planner cost: " + number(root["Total Cost"]),
    "- Cache hit ratio: " +
      (hits + reads ? number((100 * hits) / (hits + reads)) + "%" : "—"),
    "- Rows returned: " + number(root["Actual Rows"]),
    "",
    "### Top findings",
    "",
  ];
  const issues = [...findings, ...quality].slice(0, 5);
  if (!issues.length) lines.push("No checks triggered.");
  if (issues.length)
    lines.push(
      block(
        issues
          .map((f) => "- " + f.title + " — " + (f.body || f.detail))
          .join("\n"),
        "text",
      ),
    );
  if (simulation) {
    const { estimated, before, after, ddl } = simulation;
    const metric = (p) =>
      estimated ? p.Plan["Total Cost"] : p["Execution Time"];
    const value = estimated ? number : ms;
    const a = metric(before),
      b = metric(after);
    const delta = a
      ? " (" + (b > a ? "+" : "") + number(((b - a) * 100) / a) + "%)"
      : "";
    lines.push(
      "",
      "### Index simulation",
      "",
      block(ddl),
      "",
      (estimated
        ? "HypoPG estimated cost"
        : "Demo median execution time (3 runs each)") +
        ": " +
        value(a) +
        " → " +
        value(b) +
        delta,
    );
  }
  return lines.join("\n");
}
