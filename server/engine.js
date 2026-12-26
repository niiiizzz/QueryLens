import { InputError } from "./guards.js";
import { PGlite } from "@electric-sql/pglite";
import { parse } from "pgsql-parser";
import { analyze } from "./analyze.js";

import { lint } from "./lint.js";
export async function validate(sql, demo) {
  if (typeof sql !== "string" || sql.length > 50000)
    throw new InputError("Enter a SELECT under 50,000 characters.");
  const { stmts } = await parse(sql).catch(() => {
    throw new InputError("Invalid PostgreSQL syntax.");
  });
  const fail = () => {
    throw new InputError("Only one read-only SELECT is supported.");
  };
  if (stmts.length !== 1 || !stmts[0].stmt.SelectStmt) fail();
  function check(obj) {
    if (!obj || typeof obj !== "object") return;
    for (const [key, value] of Object.entries(obj)) {
      if (
        [
          "InsertStmt",
          "UpdateStmt",
          "DeleteStmt",
          "MergeStmt",
          "intoClause",
          "lockingClause",
        ].includes(key)
      )
        fail();
      if (
        key === "FuncCall" &&
        (value.funcname.length !== 1 ||
          !/^(count|sum|avg|min|max|round|date_trunc|lower|upper|length|now|rank|row_number|dense_rank|abs|to_char|string_agg|array_agg)$/.test(
            value.funcname.at(-1).String.sval,
          ))
      )
        throw new InputError(
          "Function unavailable. Use a supported unqualified built-in.",
        );
      if (
        key === "RangeVar" &&
        value.schemaname &&
        value.schemaname !== "public"
      )
        throw new InputError("Only public tables are supported.");
      check(value);
    }
  }
  check(stmts);
  return stmts[0];
}
export async function seed(options = {}) {
  const db = new PGlite(options);
  await db.exec(`CREATE TABLE customers(id int,name text,region text);
 CREATE TABLE orders(id int,customer_id int,status text,total_amount numeric(10,2),created_at timestamp);
 INSERT INTO customers SELECT i,'Customer '||i,(ARRAY['West','North','East','South'])[1+i%4] FROM generate_series(1,4000) i;
 INSERT INTO orders SELECT i,1+(i*73)%4000,CASE WHEN i%13=0 THEN 'completed' WHEN i%3=0 THEN 'pending' ELSE 'shipped' END,(i*47)%20000/10.0,timestamp '2026-01-01'-i*interval '7 minutes' FROM generate_series(1,60000) i;
 ALTER TABLE customers ADD PRIMARY KEY (id);
 ALTER TABLE orders ADD PRIMARY KEY (id);
 ALTER TABLE orders ADD FOREIGN KEY (customer_id) REFERENCES customers;
 ANALYZE orders; ANALYZE customers;`);
  return db;
}
export function createEngine(connect, { openDemo = seed, demoTables } = {}) {
  let demo;
  async function transaction(source, work, writableDemo = false) {
    const local = source === "local";
    if (!local && source !== "demo")
      throw new InputError(
        "Choose a live database. Imported plans cannot execute SQL.",
      );
    const execute = async (db) => {
      await db.query("SET LOCAL statement_timeout='8s'");
      await db.query("SET LOCAL lock_timeout='2s'");
      return work(db, local);
    };
    if (!local) {
      const db = await (demo ??= openDemo());
      return db.transaction(async (tx) => {
        if (!writableDemo) await tx.query("SET TRANSACTION READ ONLY");
        const result = await execute(tx);
        await tx.rollback();
        return result;
      });
    }
    if (!connect)
      throw new InputError("Local connections are unavailable in this demo.");
    return connect(execute);
  }
  async function catalog(db, relations = null) {
    const { rows } = await db.query(
      `
 SELECT c.table_schema AS schema,c.table_name AS name,t.reltuples AS estimate,
 json_agg(json_build_object('name',c.column_name,'type',c.data_type) ORDER BY c.ordinal_position) AS columns
 FROM information_schema.columns c
 JOIN pg_namespace ns ON ns.nspname=c.table_schema
 JOIN pg_class t ON t.relnamespace=ns.oid AND t.relname=c.table_name
 WHERE t.relkind IN ('r','p') AND ns.nspname = 'public' AND has_table_privilege(t.oid, 'SELECT')
 AND ($1::text[] IS NULL OR t.relname = ANY($1::text[]))
 AND ns.nspname !~ '^pg_(toast|temp)'
 GROUP BY c.table_schema,c.table_name,t.reltuples ORDER BY 1,2`,
      [relations],
    );
    const indexes = await db.query(
      `
 SELECT p.schemaname AS schema,p.tablename AS relation,p.indexname AS name,p.indexdef AS definition,
 i.indisunique AS unique_index, i.indisvalid AND i.indpred IS NULL AND i.indexprs IS NULL AND am.amname='btree' AS usable,
 ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY k(num,pos)
 JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.num
 WHERE k.pos<=i.indnkeyatts ORDER BY k.pos) AS keys,
 i.indnatts>i.indnkeyatts AS covering
 FROM pg_indexes p JOIN pg_namespace ns ON ns.nspname=p.schemaname
 JOIN pg_class ic ON ic.relnamespace=ns.oid AND ic.relname=p.indexname
 JOIN pg_index i ON i.indexrelid=ic.oid JOIN pg_am am ON am.oid=ic.relam
 WHERE p.schemaname = 'public'
 AND ($1::text[] IS NULL OR p.tablename = ANY($1::text[])) ORDER BY p.indexname`,
      [relations],
    );
    const tables = new Map(
      rows.map((t) => [
        JSON.stringify([t.schema, t.name]),
        { ...t, indexes: [] },
      ]),
    );
    for (const { schema, relation, ...idx } of indexes.rows)
      tables.get(JSON.stringify([schema, relation]))?.indexes.push(idx);
    return [...tables.values()];
  }
  // The packaged demo schema is fixed. Local connections always read live metadata.
  async function schema(source) {
    if (source === "demo" && demoTables) {
      await (demo ??= openDemo());
      return demoTables;
    }
    return transaction(source, (db) => catalog(db));
  }

  async function run(sql, source, candidate) {
    const parsed = await validate(sql, source === "demo");
    const stmt = parsed.stmt.SelectStmt;
    const ddls =
      candidate == null
        ? []
        : Array.isArray(candidate)
          ? candidate
          : [candidate];
    if (
      candidate != null &&
      (!ddls.length || ddls.length > 3 || new Set(ddls).size !== ddls.length)
    )
      throw new InputError("Choose one to three distinct indexes.");
    return transaction(
      source,
      async (db, local) => {
        const explain = async (measured) => {
          const text =
            "EXPLAIN (" +
            (measured ? "ANALYZE, BUFFERS, " : "") +
            "VERBOSE, FORMAT JSON) " +
            sql;
          const result = await db.query(
            local ? { text, queryMode: "extended" } : text,
          );
          return result.rows[0]["QUERY PLAN"][0];
        };
        async function benchmark() {
          if (local || !candidate) return explain(!candidate);
          const trials = [
            await explain(true),
            await explain(true),
            await explain(true),
          ];
          return trials.sort(
            (a, b) => a["Execution Time"] - b["Execution Time"],
          )[1];
        }
        const before = await benchmark();
        function relations(node) {
          return [
            node["Relation Name"],
            ...(node.Plans || []).flatMap(relations),
          ];
        }
        const names = [...new Set(relations(before.Plan).filter(Boolean))];
        const tables =
          !local && demoTables
            ? demoTables.filter((table) => names.includes(table.name))
            : names.length
              ? await catalog(db, names)
              : [];
        const data = analyze(before, { stmt, tables });
        if (!candidate) return { plan: before, ...data, quality: lint(stmt) };
        const allowed = new Set(
          data.findings.map((f) => f.ddl).filter(Boolean),
        );
        if (ddls.some((ddl) => !allowed.has(ddl)))
          throw new InputError(
            "Candidate no longer matches the plan. Analyze again.",
          );
        if (local) {
          if (
            !(
              await db.query(
                "SELECT 1 FROM pg_extension WHERE extname='hypopg' AND extnamespace='public'::regnamespace",
              )
            ).rowCount
          )
            throw new InputError(
              "HypoPG is required for local simulations. Enable it in your database or use the demo.",
            );
        }
        try {
          for (const ddl of ddls) {
            if (local)
              await db.query("SELECT * FROM public.hypopg_create_index($1)", [
                ddl,
              ]);
            else await db.query(ddl);
          }
          const after = await benchmark();
          return {
            before,
            after,
            ddl: ddls.join("\n"),
            ddls,
            estimated: local,
          };
        } finally {
          // A failed transaction can reject reset. Closing the dedicated session also clears HypoPG.
          if (local)
            await db.query("SELECT public.hypopg_reset()").catch(() => {});
        }
      },
      !!candidate,
    );
  }

  return { schema, run };
}
