import React, { useState } from "react";
import { ChevronDown, Table2, Database, Copy } from "lucide-react";

const quote = (s) => '"' + s.replaceAll('"', '""') + '"';
export function SchemaExplorer({ tables, error, copy }) {
  const [filter, search] = useState("");
  return (
    <details className="schema">
      <summary>
        <Database />
        Schema explorer
        <ChevronDown className="push" />
      </summary>
      {error ? (
        <p>{error}</p>
      ) : !tables ? (
        <p>Reading schema…</p>
      ) : (
        <>
          <input
            placeholder="Filter tables"
            aria-label="Filter tables"
            value={filter}
            onChange={(e) => search(e.target.value)}
          />
          {tables
            .filter((t) =>
              (t.schema + "." + t.name)
                .toLowerCase()
                .includes(filter.toLowerCase()),
            )
            .map((t) => (
              <details key={JSON.stringify([t.schema, t.name])}>
                <summary>
                  <Table2 />
                  <span>
                    {t.schema !== "public" && t.schema + "."}
                    {t.name}
                  </span>
                  <small>
                    {t.estimate >= 0
                      ? "≈" + Math.round(t.estimate).toLocaleString()
                      : "—"}
                  </small>
                </summary>
                <button
                  title="Copy qualified table name"
                  onClick={() => copy(quote(t.schema) + "." + quote(t.name))}
                >
                  <Copy />
                  Copy table name
                </button>
                {t.columns.map((c) => (
                  <button
                    key={c.name}
                    title="Copy column name"
                    onClick={() => copy(quote(c.name))}
                  >
                    {c.name}
                    <small>{c.type}</small>
                  </button>
                ))}
                {t.indexes.map((idx) => (
                  <details key={idx.name}>
                    <summary>{idx.name}</summary>
                    <code>{idx.definition}</code>
                  </details>
                ))}
              </details>
            ))}
          {!tables.length && <p>No visible tables.</p>}
        </>
      )}
    </details>
  );
}
