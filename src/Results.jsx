import { summary } from "./report";
import React, { useState } from "react";
import {
  ArrowDownWideNarrow,
  GitMerge,
  Table2,
  Hash,
  ChevronsDown,
  ChevronRight,
  ChevronDown,
  TriangleAlert,
  Download,
  FlaskConical,
  Copy,
} from "lucide-react";

export const fmt = (n) =>
  n == null ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: 2 });
export function metrics(p) {
  const root = p.Plan,
    h = root["Shared Hit Blocks"],
    r = root["Shared Read Blocks"];
  return [
    ["Execution time", p["Execution Time"], "ms"],
    ["Planning time", p["Planning Time"], "ms"],
    ["Rows returned", root["Actual Rows"], ""],
    ["Cache hit ratio", h + r ? (100 * h) / (h + r) : null, "%"],
  ];
}
function Graph({ nodes, total, onChoose, color }) {
  const points = nodes.map((n) => ({ ...n, children: [] }));
  for (const n of points)
    if (n.parent != null) points[n.parent].children.push(n);
  let leaves = 0;
  function place(n) {
    n.y = n.depth * 122 + 50;
    n.children.forEach(place);
    n.x = n.children.length
      ? (n.children[0].x + n.children.at(-1).x) / 2
      : 105 + 210 * leaves++;
  }
  place(points[0]);
  return (
    <div className="scroll flow">
      <div
        style={{
          position: "relative",
          width: leaves * 210,
          height: Math.max(...points.map((n) => n.y)) + 50,
          margin: "auto",
        }}
      >
        <svg width="100%" height="100%" aria-hidden="true">
          <defs>
            <marker
              id="arrow"
              markerUnits="userSpaceOnUse"
              markerWidth="10"
              markerHeight="10"
              refX="8"
              refY="5"
              orient="auto"
            >
              <path d="M0 0 L9 5 L0 10Z" fill="#899593" />
            </marker>
          </defs>
          {points.slice(1).map((n) => {
            const p = points[n.parent];
            return (
              <path
                key={n.id}
                d={`M${n.x} ${n.y - 40} V${n.y - 62} H${p.x} V${p.y + 41}`}
                stroke="#899593"
                fill="none"
                markerEnd="url(#arrow)"
                strokeWidth={1 + Math.min(5, Math.log10(1 + (n.actual || 0)))}
              />
            );
          })}
        </svg>
        {points.map((n) => {
          const share = total ? (100 * n.self) / total : 0;
          return (
            <button
              key={n.id}
              style={{
                left: n.x - 95,
                top: n.y - 40,
                borderTopColor: color(nodes[n.id]),
              }}
              onClick={() => onChoose(n.id)}
              title={"Inspect " + n.type}
            >
              <b>
                {n.type} {n.table}
              </b>
              <span>
                {fmt(n.actual)} rows ·{" "}
                {n.self == null ? "Unmeasured" : share.toFixed(1) + "% self"}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
function download(result) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(result, null, 2)], { type: "application/json" }),
  );
  link.download = "querylens-" + result.date + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 500);
}
const icons = {
  Limit: ChevronsDown,
  Sort: ArrowDownWideNarrow,
  "Hash Join": GitMerge,
  Hash: Hash,
};
export default function Results({ result, simulate, copy, simulation }) {
  const [graph, setGraph] = useState(false);
  const { nodes, plan, findings, quality = [] } = result;
  const [tab, setTab] = useState(0),
    [selected, select] = useState(null),
    [hidden, hide] = useState([]);
  const total = nodes.reduce((s, n) => s + (n.self || 0), 0);
  const measured = nodes[0].time != null;
  const skip = new Set();
  const active = nodes[selected];
  const ranked = nodes
    .filter((n) => n.self > 0)
    .sort((a, b) => b.self - a.self);
  const [hovered, highlight] = useState(null);
  const focus = nodes[hovered] || ranked[0];
  const color = (n) =>
    n === ranked[0]
      ? "var(--peak)"
      : n === ranked[1]
        ? "var(--brand)"
        : n === ranked[2]
          ? "#309b8b"
          : "#76b9ae";
  function inspect(id) {
    select(id);
    hide([]);
    setTab(0);
    setGraph(false);
    requestAnimationFrame(() =>
      document
        .getElementById("operation-" + id)
        ?.scrollIntoView({ block: "nearest" }),
    );
  }
  return (
    <>
      <pre className="printReport">{summary(result, simulation)}</pre>
      <section className={total > 0 ? "metrics" : "metrics plain"}>
        {metrics(plan).map(([label, n, u]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>
              {fmt(n)} <small>{n != null && u}</small>
            </strong>
          </div>
        ))}
        {total > 0 && (
          <div className="breakdown">
            <span>
              {hovered == null ? "Highest self time" : "Self time"}
              <b>
                {fmt(focus.self)} ms · {((focus.self * 100) / total).toFixed(1)}
                %
              </b>
            </span>
            <button
              className="hotspot"
              style={{ "--key": color(focus) }}
              onClick={() => inspect(focus.id)}
            >
              {focus.type}
              {focus.table ? " on " + focus.table : ""}
            </button>
            <div className="segments" onMouseLeave={() => highlight(null)}>
              {ranked.map((n) => (
                <button
                  key={n.id}
                  style={{ flex: (n.self / total) * 100, background: color(n) }}
                  title={
                    n.type + " " + (n.table || "") + " · " + fmt(n.self) + " ms"
                  }
                  aria-label={
                    "Inspect " + n.type + " " + (n.table || "") + " timing"
                  }
                  onMouseEnter={() => highlight(n.id)}
                  onFocus={() => highlight(n.id)}
                  onBlur={() => highlight(null)}
                  onClick={() => inspect(n.id)}
                />
              ))}
            </div>
          </div>
        )}
      </section>
      <section className="results">
        <header className="tabs">
          {["Execution plan", "Recommendations", "Raw JSON"].map((name, i) => {
            return (
              <button
                key={name}
                className={tab === i ? "current" : ""}
                onClick={() => setTab(i)}
              >
                {name}
                {i === 1 && <em>{findings.length + quality.length}</em>}
              </button>
            );
          })}
          {tab === 0 && (
            <div className="viewMode">
              {["Tree", "Graph"].map((label, i) => (
                <button
                  key={label}
                  aria-pressed={graph === !!i}
                  onClick={() => setGraph(!!i)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <button
            className="push"
            title="Copy Markdown Summary"
            aria-label="Copy Markdown Summary"
            onClick={() => copy(summary(result, simulation))}
          >
            <Copy />
            <span>Copy Markdown</span>
          </button>
          <button
            aria-label="Export JSON report"
            title="Export JSON report"
            onClick={() => download(result)}
          >
            <Download />
            <span>Export</span>
          </button>
        </header>
        {tab === 0 && graph && (
          <Graph nodes={nodes} total={total} onChoose={inspect} color={color} />
        )}
        {tab === 0 && !graph && (
          <div className="scroll">
            <div className="tree">
              <div className="row head">
                <span>Operation</span>
                <span>Est. rows</span>
                <span>Actual rows</span>
                <span>Self time</span>
                <span>Time share</span>
              </div>
              {nodes.map((n) => {
                if (hidden.includes(n.parent) || skip.has(n.parent)) {
                  skip.add(n.id);
                  return null;
                }
                const Icon = icons[n.type] || Table2,
                  share = total ? (100 * n.self) / total : 0,
                  warning = findings.find((f) => f.id === n.id);
                const child = nodes[n.id + 1]?.parent === n.id;
                return (
                  <React.Fragment key={n.id}>
                    <div
                      id={"operation-" + n.id}
                      onMouseEnter={() => {
                        if (n.self > 0) highlight(n.id);
                      }}
                      onMouseLeave={() => highlight(null)}
                      className={
                        "row " +
                        (selected === n.id ? "chosen " : "") +
                        (hovered === n.id ? "tracked " : "") +
                        (ranked[0] === n ? "slow" : "")
                      }
                      onClick={() => select(selected === n.id ? null : n.id)}
                    >
                      <div
                        style={{ "--depth": Math.min(n.depth, 8) * 20 + "px" }}
                      >
                        {child ? (
                          <button
                            aria-label="Toggle subtree"
                            onClick={(e) => {
                              e.stopPropagation();
                              hide(
                                hidden.includes(n.id)
                                  ? hidden.filter((id) => id !== n.id)
                                  : [...hidden, n.id],
                              );
                            }}
                          >
                            {hidden.includes(n.id) ? (
                              <ChevronRight />
                            ) : (
                              <ChevronDown />
                            )}
                          </button>
                        ) : (
                          <i />
                        )}
                        <button
                          className="operation"
                          aria-expanded={selected === n.id}
                        >
                          <Icon />
                          {n.type} {n.table && <small>on {n.table}</small>}
                          {warning && (
                            <TriangleAlert
                              className="warning"
                              aria-label={warning.title}
                              role="img"
                            >
                              <title>{warning.title}</title>
                            </TriangleAlert>
                          )}
                        </button>
                      </div>
                      <span>{fmt(n.estimate)}</span>
                      <span>{fmt(n.actual)}</span>
                      <span>
                        {fmt(n.self)} {measured ? "ms" : ""}
                      </span>
                      <div className="bar">
                        <div className="track" aria-hidden="true">
                          <i
                            style={{
                              width: share + "%",
                              background: color(n),
                            }}
                          />
                        </div>
                        {measured ? share.toFixed(1) + "%" : "—"}
                      </div>
                    </div>
                    {active === n && (
                      <div className="details">
                        {findings
                          .filter((f) => f.id === n.id)
                          .map((f) => (
                            <button key={f.title} onClick={() => setTab(1)}>
                              {f.title} · View recommendation <ChevronRight />
                            </button>
                          ))}
                        {Object.entries(n.details).map(([k, v]) => (
                          <div key={k}>
                            <span>{k}</span>
                            <code>{String(v)}</code>
                          </div>
                        ))}
                      </div>
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        )}
        {tab === 1 && (
          <div className="findings">
            {!findings.length && !quality.length && (
              <p>No issues matched the current checks.</p>
            )}
            {quality.length > 0 && (
              <>
                <h4>Query quality</h4>
                {quality.map((f) => (
                  <article key={f.rule}>
                    <strong>
                      <em>{f.severity}</em>
                      {f.title}
                    </strong>
                    <p>{f.detail}</p>
                    <code>{f.snippet}</code>
                  </article>
                ))}
                {findings.length > 0 && <h4>Execution plan</h4>}
              </>
            )}
            {findings.map((f) => (
              <article key={f.id + f.title}>
                <strong>
                  <TriangleAlert className="warning" />
                  {f.title}
                </strong>
                <p>{f.body}</p>
                {f.ddl && (
                  <>
                    <pre>{f.ddl}</pre>
                    <button className="outline" onClick={() => copy(f.ddl)}>
                      <Copy />
                      Copy SQL
                    </button>{" "}
                    {result.source !== "import" && (
                      <button
                        className="primary"
                        onClick={() => simulate(f.ddl)}
                      >
                        <FlaskConical />
                        Simulate index
                      </button>
                    )}
                  </>
                )}
              </article>
            ))}
          </div>
        )}
        {tab === 2 && <pre>{JSON.stringify(plan, null, 2)}</pre>}
      </section>
    </>
  );
}
