import React from "react";
import { fmt, metrics } from "./Results";
function Delta({ a, b, label = "" }) {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  const value = a ? (100 * (b - a)) / a : b;
  return (
    <em className={"diff " + (value < 0 ? "less" : value > 0 ? "more" : "")}>
      {value > 0 ? "+" : ""}
      {fmt(value)}
      {a ? "%" : ""} {label}
    </em>
  );
}
function operations(root) {
  const map = new Map();
  function walk(n) {
    const name = n["Relation Name"],
      type = n["Node Type"],
      loops = n["Actual Loops"] ?? 1;
    const key = JSON.stringify([n.Schema, name, n.Alias, name ? null : type]);
    const children = n.Plans || [];
    const time = n["Actual Total Time"];
    const self =
      time == null
        ? null
        : Math.max(
            0,
            time * loops -
              children.reduce(
                (s, c) =>
                  s + (c["Actual Total Time"] || 0) * (c["Actual Loops"] ?? 1),
                0,
              ),
          );
    const items = map.get(key) || [];
    items.push({
      name: name || type,
      type,
      self,
      cost: n["Total Cost"],
      removed:
        n["Actual Rows"] == null
          ? null
          : (n["Rows Removed by Filter"] || 0) * loops,
    });
    map.set(key, items);
    children.forEach(walk);
  }
  walk(root);
  return map;
}
function NodeDiff({ a, b }) {
  const after = operations(b);
  return [...operations(a)].flatMap(([key, group]) =>
    group.map((n, i) => {
      const next = after.get(key)?.[i];
      if (!next) return null;
      return (
        <div key={key + i} className="nodeDiff">
          <b>{n.name}</b>
          <span>
            {n.type === next.type
              ? n.name === n.type
                ? ""
                : n.type
              : n.type + " → " + next.type}
          </span>
          <section>
            <Delta a={n.self} b={next.self} label="self time" />
            <Delta a={n.cost} b={next.cost} label="cost" />
            {(n.removed || next.removed) > 0 && (
              <Delta a={n.removed} b={next.removed} label="rows discarded" />
            )}
          </section>
        </div>
      );
    }),
  );
}
function scans(node) {
  return [
    node["Relation Name"]
      ? node["Relation Name"] + " · " + node["Node Type"]
      : null,
    ...(node.Plans || []).flatMap(scans),
  ].filter(Boolean);
}
export default function Comparison({ a, b, estimated = false }) {
  const values = (p) => [
    ...(estimated ? [] : metrics(p).slice(0, 3)),
    ["Total cost", p.Plan["Total Cost"], ""],
    ["Table access", scans(p.Plan).join(", ") || p.Plan["Node Type"], ""],
  ];
  const rows = values(a),
    after = values(b);
  return (
    <div className="compare">
      <div>
        <b>Metric</b>
        <b>Before</b>
        <b>After</b>
      </div>
      {rows.map(([label, value, u], i) => (
        <div key={label}>
          <span>{label}</span>
          <strong>
            {fmt(value)} {u}
          </strong>
          <strong>
            {fmt(after[i][1])} {u} <Delta a={value} b={after[i][1]} />
          </strong>
        </div>
      ))}
      <NodeDiff a={a.Plan} b={b.Plan} />
    </div>
  );
}
