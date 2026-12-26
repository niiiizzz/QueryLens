import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import CodeMirror from "@uiw/react-codemirror";
import { sql as language, PostgreSQL } from "@codemirror/lang-sql";
import { EditorView } from "@codemirror/view";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import {
  History,
  GitCompareArrows,
  Bookmark,
  Database,
  ChevronDown,
  Play,
  Upload,
  Copy,
  Maximize2,
  Minimize2,
  X,
  Plus,
  Trash2,
  FileCode2,
  CircleHelp,
  PanelLeft,
  Check,
  SquareTerminal,
  Settings2,
  LoaderCircle,
  AlignLeft,
} from "lucide-react";
import { SchemaExplorer } from "./Explorer";
import Results, { fmt } from "./Results";
import { examples } from "../examples";
import initialSample from "virtual:querylens-sample";
import "@fontsource-variable/inter";
import "@fontsource/jetbrains-mono/400.css";
import "./style.css";

const LazyComparison = React.lazy(() => import("./Comparison"));
function Comparison(props) {
  return (
    <React.Suspense fallback={<p>Preparing comparison…</p>}>
      <LazyComparison {...props} />
    </React.Suspense>
  );
}
const baseExtensions = [
  EditorView.lineWrapping,
  syntaxHighlighting(
    HighlightStyle.define([
      { tag: tags.keyword, color: "#72dfc8", fontWeight: "600" },
      { tag: tags.string, color: "#f2cc91" },
      { tag: tags.number, color: "#ffb398" },
      { tag: tags.comment, color: "#a2afad" },
      { tag: tags.operator, color: "#a4cbe2" },
      { tag: tags.punctuation, color: "#acb9b8" },
    ]),
  ),
];
async function api(url, body, method = body ? "POST" : "GET") {
  if (__STATIC_DEMO__)
    return (await import("./demo")).demoApi(url, body, method);
  const res = await fetch("/api/" + url, {
    method,
    headers: { "X-QueryLens": "1", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error || "Request failed");
  return data;
}
const sources = {
  demo: "Demo database",
  local: "Local PostgreSQL",
  import: "Imported plan",
};
const titles = [
  "Query analyzer",
  "Query history",
  "Compare plans",
  "Saved queries",
];
function label(q) {
  return q.name || q.sql?.replace(/\s+/g, " ").slice(0, 75) || "Imported plan";
}
function stamp(q) {
  if (q.snapshot) return "Sample plan";
  return new Date(q.date).toLocaleString();
}
function Change({ data }) {
  const metric = (p) =>
    data.estimated ? p.Plan["Total Cost"] : p["Execution Time"];
  const before = metric(data.before),
    after = metric(data.after);
  if (!before) return null;
  const delta = ((after - before) / before) * 100;
  return (
    <div className="delta">
      {data.estimated ? "Estimated cost" : "Median execution time"} ·{" "}
      {fmt(Math.abs(delta))}%{" "}
      {delta > 0 ? "higher" : delta < 0 ? "lower" : "change"}
    </div>
  );
}
function App() {
  const [page, go] = useState(0),
    [sql, edit] = useState(examples[0].sql),
    [source, setSource] = useState("demo"),
    [result, show] = useState(initialSample),
    [workspace, set] = useState({
      history: [],
      saved: [],
      sample: initialSample,
    }),
    [modal, open] = useState(""),
    [busy, wait] = useState(initialSample ? "" : "Loading demo"),
    [error, fail] = useState(""),
    [full, expand] = useState(false),
    [collapsed, toggle] = useState(false),
    [toast, note] = useState(""),
    [choices, setChoices] = useState([]),
    [simulation, sim] = useState(null),
    [pair, choose] = useState(["", ""]);
  const [catalog, setCatalog] = useState({});
  const [position, setPosition] = useState("Ln 1, Col 1");
  const editor = React.useRef(null);
  useEffect(() => {
    let current = true;
    setCatalog({});
    if (source !== "import")
      api("schema?source=" + source).then(
        ({ tables }) => {
          if (current) setCatalog({ tables });
        },
        (e) => {
          if (current) setCatalog({ error: e.message });
        },
      );
    return () => {
      current = false;
    };
  }, [source]);
  const extensions = React.useMemo(() => {
    const schema = Object.create(null);
    for (const t of catalog.tables || []) {
      const group = (schema[t.schema] ??= Object.create(null));
      group[t.name] = t.columns.map((c) => ({
        label: c.name,
        type: "property",
        detail: c.type,
      }));
    }
    return [
      ...baseExtensions,
      language({ dialect: PostgreSQL, schema, defaultSchema: "public" }),
    ];
  }, [catalog]);
  function cursor(view) {
    const pos = view.state.selection.main.head,
      line = view.state.doc.lineAt(pos);
    setPosition("Ln " + line.number + ", Col " + (pos - line.from + 1));
  }
  async function formatSQL() {
    const view = editor.current?.view;
    if (!view || !sql.trim()) return;
    const doc = view.state.doc;
    try {
      const { formatSQLText } = await import("./format");
      const insert = formatSQLText(doc.toString());
      if (editor.current?.view !== view || view.state.doc !== doc) return;
      view.dispatch({
        changes: { from: 0, to: doc.length, insert },
        selection: { anchor: 0 },
        scrollIntoView: true,
      });
      view.focus();
    } catch (e) {
      fail("SQL formatting failed: " + e.message);
    }
  }
  const { history, saved, sample } = workspace;
  const runs = [...history, ...(sample ? [sample] : [])];
  const selected = pair.map(
    (id, i) => runs.find((r) => r.id === id) || runs[i],
  );
  const matches = result && result.sql === sql && result.source === source;
  function navigate(i) {
    go(i);
    open("");
    expand(false);
    fail("");
    if (innerWidth <= 900) toggle(false);
  }
  function load(q) {
    navigate(0);
    edit(q.sql);
    setSource(q.source || "demo");
    sim(null);
    show(q.plan ? q : null);
  }
  async function task(name, fn) {
    wait(name);
    fail("");
    try {
      await fn();
    } catch (e) {
      fail(e.message);
    } finally {
      wait("");
    }
  }
  useEffect(() => {
    async function restoreWorkspace() {
      const w = await api("workspace");
      set(initialSample ? { ...w, sample: initialSample } : w);
      if (w.temporary)
        fail(
          "Session-only storage. Existing workspace data will stay untouched.",
        );
      if (!initialSample) show(w.sample);
    }
    if (initialSample)
      restoreWorkspace().catch(() => fail("Workspace unavailable."));
    else task("Loading demo", restoreWorkspace);
  }, []);
  useEffect(() => {
    const timeout = setTimeout(() => note(""), 2300);
    return () => clearTimeout(timeout);
  }, [toast]);
  function execute(plan) {
    if (busy) return;
    task("Analyzing", async () => {
      const q = await api(
        "analyze",
        plan ? { source: "import", plan } : { sql, source },
      );
      set({ ...workspace, history: [q, ...history].slice(0, 40) });
      load(q);
    });
  }
  useEffect(() => {
    function key(e) {
      if (e.altKey && e.shiftKey && e.code === "KeyF" && !modal && !page) {
        e.preventDefault();
        formatSQL();
        return;
      }
      if (e.key === "Escape") {
        open("");
        expand(false);
        fail("");
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key === "Enter" &&
        !modal &&
        !page &&
        sql.trim()
      ) {
        e.preventDefault();
        execute();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  function copy(s) {
    navigator.clipboard
      .writeText(s)
      .then(() => note("Copied to clipboard"))
      .catch(() => fail("Clipboard unavailable"));
  }
  function simulate(ddl) {
    setChoices([ddl]);
    sim(null);
    dialog("Index simulation");
  }
  function remove(type, q) {
    task("Deleting", async () =>
      set({
        ...workspace,
        [type]: await api(type + "/" + q.id, undefined, "DELETE"),
      }),
    );
  }
  const dialog = (title) => {
    fail("");
    open(title);
  };
  function newQuery() {
    load({ sql: "", source: source === "import" ? "demo" : source });
  }
  return (
    <div className={"app " + (collapsed ? "collapsed" : "")}>
      <aside>
        <div className="logo">
          <img src={import.meta.env.BASE_URL + "lens.svg"} alt="" />
          QueryLens
        </div>
        <button className="new" onClick={newQuery}>
          <Plus />
          New query
        </button>
        <h4>Workspace</h4>
        {titles.map((t, i) => {
          const Icon = [SquareTerminal, History, GitCompareArrows, Bookmark][i];
          return (
            <button
              key={t}
              aria-current={page === i ? "page" : undefined}
              className={page === i ? "active" : ""}
              onClick={() => navigate(i)}
            >
              <Icon />
              {t}
            </button>
          );
        })}
        <h4>Example queries</h4>
        {examples.map((q, i) => (
          <button
            key={q.name}
            onClick={() => load(i === 0 && sample ? sample : q)}
          >
            <FileCode2 />
            {q.name}
          </button>
        ))}
        {source !== "import" && (
          <SchemaExplorer key={source} {...{ ...catalog, copy }} />
        )}
        <div className="bottom">
          <button onClick={() => dialog("Database settings")}>
            <Settings2 />
            Database settings
          </button>
          <button onClick={() => dialog("Quick guide")}>
            <CircleHelp />
            Quick guide
          </button>
        </div>
      </aside>
      {collapsed && <div className="shade" onClick={() => toggle(false)} />}
      <main>
        <div className="content">
          <div className="heading">
            <button
              className="sidebarToggle"
              title="Toggle sidebar"
              onClick={() => toggle(!collapsed)}
            >
              <PanelLeft />
            </button>
            <h1>{titles[page]}</h1>
            {!page ? (
              <>
                <button
                  className="outline"
                  title="Import plan"
                  onClick={() => dialog("Import plan")}
                >
                  <Upload />
                  Import plan
                </button>
                <button
                  disabled={!sql.trim()}
                  className="outline"
                  title="Save query"
                  onClick={() => dialog("Save query")}
                >
                  <Bookmark />
                  Save query
                </button>
              </>
            ) : (
              <button className="primary" onClick={newQuery}>
                <Plus />
                New query
              </button>
            )}
            <button className="db" onClick={() => dialog("Database settings")}>
              <Database />
              {sources[source]}
              <ChevronDown />
            </button>
          </div>
          {!page && (
            <>
              {source !== "import" ? (
                <section className={"editor " + (full ? "full" : "")}>
                  <header>
                    <span>
                      <FileCode2 />
                      {examples.find((q) => q.sql === sql)?.name ||
                        saved.find((q) => q.sql === sql && q.source === source)
                          ?.name ||
                        "SQL editor"}
                    </span>
                    <button
                      className="push"
                      title="Format SQL (Shift+Alt+F)"
                      disabled={!sql.trim()}
                      onClick={formatSQL}
                    >
                      <AlignLeft />
                      Format SQL
                    </button>
                    <button title="Copy SQL" onClick={() => copy(sql)}>
                      <Copy />
                    </button>
                    <button
                      title="Expand or restore editor"
                      onClick={() => expand(!full)}
                    >
                      {full ? <Minimize2 /> : <Maximize2 />}
                    </button>
                  </header>
                  <CodeMirror
                    ref={editor}
                    onCreateEditor={cursor}
                    onUpdate={(u) => {
                      if (u.selectionSet || u.docChanged) cursor(u.view);
                    }}
                    value={sql}
                    extensions={extensions}
                    placeholder="Write a SELECT query…"
                    onChange={edit}
                    theme="none"
                    basicSetup={{
                      foldGutter: false,
                      highlightActiveLine: false,
                      highlightActiveLineGutter: false,
                      defaultHighlightStyle: false,
                    }}
                  />
                  <footer>
                    <div className="editorStatus">
                      <span>{position}</span>
                      <span>{sources[source]}</span>
                      <span>
                        {result?.snapshot ? "Sample plan" : "Last run"}{" "}
                        {result?.source === source &&
                        result.plan["Execution Time"] != null
                          ? fmt(result.plan["Execution Time"]) + " ms"
                          : "—"}
                      </span>
                    </div>
                    <button
                      className="primary push"
                      disabled={!!busy || !sql.trim()}
                      onClick={() => execute()}
                    >
                      <Play fill="currentColor" />
                      Analyze query{" "}
                      <kbd aria-hidden="true">
                        {/Mac/.test(navigator.platform) ? "⌘" : "Ctrl"} ↵
                      </kbd>
                    </button>
                  </footer>
                </section>
              ) : (
                <button className="outline" onClick={newQuery}>
                  Exit imported plan
                </button>
              )}
              {matches ? (
                <Results
                  key={result.id}
                  {...{
                    result,
                    simulate,
                    copy,
                    simulation:
                      simulation?.resultId === result.id ? simulation : null,
                  }}
                />
              ) : (
                !busy && (
                  <p>
                    Run the query to see its execution plan and recommendations.
                  </p>
                )
              )}
            </>
          )}
          {(page === 1 || page === 3) && (
            <section className="card list">
              {page === 1 && history.length > 0 && (
                <button
                  disabled={!!busy}
                  onClick={() => {
                    if (
                      window.confirm(
                        "Delete all query history? Saved queries will stay.",
                      )
                    ) {
                      choose(["", ""]);
                      remove("history", { id: "all" });
                    }
                  }}
                >
                  Clear history
                </button>
              )}
              {(page === 1 ? history : saved).map((q) => (
                <div key={q.id}>
                  <button onClick={() => load(q)}>
                    <FileCode2 />
                    <div>
                      {label(q)}
                      <small>
                        {sources[q.source]} · {stamp(q)}{" "}
                        {q.plan &&
                          " · " + fmt(q.plan["Execution Time"]) + " ms"}
                      </small>
                    </div>
                  </button>
                  <button
                    title="Delete"
                    onClick={() => remove(page === 1 ? "history" : "saved", q)}
                  >
                    <Trash2 />
                  </button>
                </div>
              ))}
              {!(page === 1 ? history : saved).length && (
                <p>
                  {page === 1
                    ? "Run a query or import a plan to start your history."
                    : "Use Save query in the analyzer to keep a query here."}
                </p>
              )}
            </section>
          )}
          {page === 2 && (
            <section className="card comparisons">
              {runs.length < 2 ? (
                <p>
                  Run a query or import another plan to compare it with the
                  demo.
                </p>
              ) : (
                <>
                  {selected.map((q, i) => (
                    <label key={i}>
                      {i ? "After" : "Before"}
                      <select
                        value={q.id}
                        onChange={(e) =>
                          choose(
                            selected.map((r, j) =>
                              i === j ? e.target.value : r.id,
                            ),
                          )
                        }
                      >
                        {runs.map((r) => (
                          <option key={r.id} value={r.id}>
                            {stamp(r)} · {sources[r.source]} · {label(r)}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                  <Comparison a={selected[0].plan} b={selected[1].plan} />
                </>
              )}
            </section>
          )}
        </div>
      </main>
      {modal && (
        <div
          className="overlay"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) open("");
          }}
        >
          <section className="modal card" role="dialog" aria-label={modal}>
            <header>
              <h2>{modal}</h2>
              <button className="push" title="Close" onClick={() => open("")}>
                <X />
              </button>
            </header>
            {modal === "Database settings" && (
              <>
                {(__STATIC_DEMO__ ? ["demo"] : ["demo", "local"]).map((s) => (
                  <button
                    key={s}
                    className="outline option"
                    disabled={s === "local" && !workspace.local}
                    onClick={() => {
                      if (source === "import") edit("");
                      setSource(s);
                      navigate(0);
                    }}
                  >
                    <Database />
                    {sources[s]}
                    {source === s && <Check className="push" />}
                  </button>
                ))}
                <p>
                  The embedded demo contains 60,000 orders and 4,000 customers.
                  Example queries switch to this database.
                </p>
                {__STATIC_DEMO__ ? (
                  <p>
                    This demo runs in your browser. History and saved queries
                    stay on this device. Avoid sensitive SQL. Exports include
                    query text and plan details.
                  </p>
                ) : (
                  <p>
                    Set DATABASE_URL in .env and restart to enable local
                    PostgreSQL. Use a dedicated read-only role. EXPLAIN ANALYZE
                    executes your SELECT. Only run trusted SQL.
                  </p>
                )}
              </>
            )}
            {modal === "Quick guide" && (
              <>
                <p>
                  Choose an example or write a SELECT. Press Ctrl + Enter to
                  analyze it. Shift + Alt + F formats SQL. Ctrl + Space opens
                  suggestions. Expand an operation for filters, join conditions
                  and buffer statistics.
                </p>
                <p>
                  Self time subtracts child durations from each operation.
                  Parallel plans may overlap. Rows are per loop.
                </p>
                <p>
                  Test candidate indexes under Recommendations. Demo indexes are
                  rolled back. Local simulations require HypoPG and compare
                  planner costs only.
                </p>
                <p>
                  History stores the last 40 plans and SQL locally. Exports
                  include query text and plan details.
                </p>
              </>
            )}
            {modal === "Save query" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const name = e.target.elements.title.value;
                  task("Saving", async () => {
                    set({
                      ...workspace,
                      saved: await api("saved", { name, source, sql }),
                    });
                    open("");
                    note("Query saved");
                  });
                }}
              >
                <input
                  name="title"
                  autoFocus
                  required
                  maxLength="70"
                  placeholder="Query name"
                />
                <button className="primary">Save query</button>
              </form>
            )}
            {modal === "Import plan" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  try {
                    const raw = e.target.elements.json.value;
                    if (new TextEncoder().encode(raw).length > 2097152)
                      throw Error();
                    const v = JSON.parse(raw);
                    const plan =
                      v.plan ?? v[0]?.["QUERY PLAN"]?.[0] ?? v[0] ?? v;
                    if (!plan?.Plan) throw Error();
                    execute(plan);
                  } catch {
                    fail("Paste a valid PostgreSQL JSON plan up to 2 MiB.");
                  }
                }}
              >
                <p>
                  Paste PostgreSQL EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
                  output or a QueryLens report.
                </p>
                <textarea maxLength={2097152} required name="json" rows="9" />
                <button className="primary">Import plan</button>
              </form>
            )}
            {modal === "Index simulation" && (
              <>
                <p>Select up to three indexes to test together.</p>
                {result?.findings
                  .filter((f) => f.ddl)
                  .map((f) => (
                    <label className="candidate" key={f.ddl}>
                      <input
                        type="checkbox"
                        checked={choices.includes(f.ddl)}
                        disabled={
                          !!busy ||
                          (!choices.includes(f.ddl) && choices.length >= 3)
                        }
                        onChange={(e) => {
                          sim(null);
                          setChoices(
                            e.target.checked
                              ? [...choices, f.ddl]
                              : choices.filter((x) => x !== f.ddl),
                          );
                        }}
                      />
                      <code>{f.ddl}</code>
                    </label>
                  ))}
                <button
                  className="primary"
                  disabled={!choices.length || !!busy}
                  onClick={() =>
                    task("Testing indexes", async () =>
                      sim({
                        ...(await api("simulate", {
                          source,
                          sql,
                          ddls: choices,
                        })),
                        resultId: result.id,
                      }),
                    )
                  }
                >
                  Run simulation ({choices.length})
                </button>
                {simulation && (
                  <>
                    <Change data={simulation} />
                    <Comparison
                      a={simulation.before}
                      b={simulation.after}
                      estimated={simulation.estimated}
                    />
                    <p>
                      {simulation.estimated
                        ? "HypoPG estimates only. No physical index created."
                        : "Median execution time from three runs per plan. Cache effects can change timings. All test indexes were rolled back."}
                    </p>
                    <details>
                      <summary>Inspect new plan</summary>
                      <pre>{JSON.stringify(simulation.after, null, 2)}</pre>
                    </details>
                  </>
                )}
              </>
            )}
          </section>
        </div>
      )}
      {(error || busy || toast) && (
        <div className="toast" role="status">
          {busy && <LoaderCircle />}
          {error || busy || toast}
          {error && (
            <button onClick={() => fail("")}>
              <X />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
class Boundary extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <main role="alert">
        Unable to display this workspace. Reload the page or check the stored
        plan.
      </main>
    ) : (
      this.props.children
    );
  }
}
createRoot(document.getElementById("root")).render(
  <Boundary>
    <App />
  </Boundary>,
);
