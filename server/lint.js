// Reuse the validated PostgreSQL parse tree. Never inspect SQL inside literals.
export function visit(value, fn) {
  if (!value || typeof value !== "object" || fn(value) === false) return;
  for (const child of Object.values(value)) visit(child, fn);
}
export const hasStar = (stmt) =>
  stmt.targetList?.some((t) => t.ResTarget.val.ColumnRef?.fields.at(-1).A_Star);
const aggregates = new Set([
  "count",
  "min",
  "max",
  "sum",
  "avg",
  "array_agg",
  "json_agg",
  "jsonb_agg",
  "string_agg",
  "bool_or",
  "bool_and",
  "every",
  "stddev",
  "variance",
]);
export function lint(stmt) {
  const issues = new Map();
  function add(rule, title, detail, snippet, severity = "warning") {
    issues.set(rule, { rule, title, detail, snippet, severity });
  }
  let aggregate = !!stmt.groupClause;
  visit(stmt.targetList, (n) => {
    if (n.SelectStmt) return false;
    if (
      n.FuncCall &&
      !n.FuncCall.over &&
      aggregates.has(n.FuncCall.funcname.at(-1).String.sval)
    )
      aggregate = true;
  });
  if (stmt.fromClause && !stmt.limitCount && !aggregate)
    add(
      "missing-limit",
      "Unbounded result",
      "Consider a limit when browsing a large result set.",
      "LIMIT 100",
      "info",
    );
  if (stmt.sortClause && !stmt.limitCount)
    add(
      "unbounded-sort",
      "ORDER BY without LIMIT",
      "If you only need the top rows, bound the sort.",
      "ORDER BY … LIMIT 100",
      "info",
    );
  visit(stmt, (n) => {
    if (n.targetList && hasStar(n))
      add(
        "select-star",
        "Wildcard projection",
        "Select only needed columns. A wildcard can prevent an index-only scan.",
        "SELECT *",
      );
    if (n.fromClause?.length > 1)
      add(
        "implicit-join",
        "Implicit comma join",
        "Use an explicit JOIN with an ON condition to make the relationship clear.",
        "FROM a JOIN b ON …",
      );
    if (!n.whereClause) return;
    visit(n.whereClause, (v) => {
      if (v.SelectStmt) return false;
      const expr = v.A_Expr,
        op = expr?.name?.[0]?.String.sval;
      const pattern = expr?.rexpr?.A_Const?.sval?.sval;
      if (
        ["AEXPR_LIKE", "AEXPR_ILIKE"].includes(expr?.kind) &&
        ["%", "_"].includes(pattern?.[0])
      )
        add(
          "leading-wildcard",
          "Leading wildcard",
          "A B-tree cannot seek to a fixed prefix. Consider a trigram index for substring search.",
          "LIKE '%…'",
        );
      const sub = v.BoolExpr?.args?.[0]?.SubLink;
      if (
        v.BoolExpr?.boolop === "NOT_EXPR" &&
        sub?.subLinkType === "ANY_SUBLINK" &&
        !sub.operName
      )
        add(
          "not-in",
          "NOT IN can discard unexpected rows",
          "A NULL in the subquery makes unmatched comparisons unknown. Consider a correlated NOT EXISTS and check NULL semantics.",
          "NOT IN (SELECT …)",
        );
      if (v.FuncCall || ["+", "-", "*", "/", "%", "^"].includes(op)) {
        let column = false;
        visit(v, (x) => {
          if (x.SelectStmt) return false;
          if (x.ColumnRef) column = true;
        });
        if (column)
          add(
            "non-sargable",
            "Expression on a filtered column",
            "Compare the bare column when possible, or evaluate an expression index.",
            v.FuncCall
              ? v.FuncCall.funcname.at(-1).String.sval + "(…)"
              : "column " + op + " …",
          );
      }
    });
  });
  return [...issues.values()];
}
