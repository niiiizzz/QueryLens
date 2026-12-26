import { InputError } from "./guards.js";
import pg from "pg";
import { createEngine } from "./engine.js";
export { validate } from "./engine.js";

async function connect(execute) {
  if (!process.env.DATABASE_URL)
    throw new InputError("Set DATABASE_URL in .env and restart QueryLens.");
  const url = new URL(process.env.DATABASE_URL);
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.search ||
    !["postgres:", "postgresql:"].includes(url.protocol)
  )
    throw new InputError(
      "Use a loopback PostgreSQL URL without query parameters.",
    );
  const client = new pg.Client({
    host:
      url.hostname === "localhost"
        ? "127.0.0.1"
        : url.hostname.replace(/[\[\]]/g, ""),
    port: Number(url.port || 5432),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1)),
    connectionTimeoutMillis: 4000,
    query_timeout: 10000,
  });
  let begun = false;
  client.on("error", () => {});
  try {
    await client.connect();
    await client.query("BEGIN READ ONLY");
    begun = true;
    await requireReader(client);
    return await execute(client);
  } finally {
    if (begun) await client.query("ROLLBACK").catch(() => {});
    await client.end().catch(() => {});
  }
}

export const { run, schema } = createEngine(connect);

export async function requireReader(client) {
  await client.query("SET LOCAL statement_timeout='8s'");
  await client.query("SET LOCAL search_path=pg_catalog,public");
  const { rows } = await client.query(`
 SELECT NOT (
 has_schema_privilege('public','CREATE') OR has_database_privilege(current_database(),'CREATE')
 OR EXISTS (SELECT FROM pg_roles WHERE pg_has_role(oid,'MEMBER') AND
 (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR rolname IN
 ('pg_read_server_files','pg_write_server_files','pg_execute_server_program','pg_signal_backend','pg_read_all_data','pg_write_all_data')))
 OR EXISTS (SELECT FROM pg_class WHERE relnamespace='public'::regnamespace
 AND relkind IN ('r','p','v','f') AND has_table_privilege(oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER'))
 ) AS allowed`);
  if (rows[0]?.allowed !== true)
    throw new InputError(
      "Use a dedicated read-only PostgreSQL login without administrative, create or write privileges.",
    );
}
