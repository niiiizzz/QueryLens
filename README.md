# QueryLens

[Try the browser demo](https://querylens-hq.vercel.app/) · [Run locally](#run-locally) · [Performance measurements](#production-performance) · [Check plans in CI](#check-plans-in-ci)

Explore a PostgreSQL execution plan, find expensive operations and test up to three candidate indexes together. Run the included store dataset in a browser, connect a local development database or inspect an exported JSON plan offline.

![QueryLens showing the customer orders query and its execution plan](docs/analyzer.png)

## Architecture

The same React workbench runs in two modes. The local app sends requests to Express. The static demo sends messages to a Web Worker on the visitor's device. Both use the same SQL checks and plan analysis code.

```mermaid
flowchart TD
    UI["React workbench · CodeMirror"]
    UI -->|Local app · HTTP| API["Express API"]
    UI -->|Static demo · messages| Worker["Browser Web Worker"]
    API -.-> File[("workspace.json")]
    UI -.->|Static history| Storage[("Browser localStorage")]

    API --> Engine
    Worker --> Engine
    Engine["Shared engine · server/engine.js<br/>Parse SELECT, inspect schema, run EXPLAIN"]
    Engine -->|Both modes| Demo["PGlite · WebAssembly<br/>Benchmark indexes and roll back"]
    Engine -->|Local app only| PG["PostgreSQL via node-postgres<br/>Optional HypoPG cost comparison"]
    Engine -->|SQL syntax tree| Lint["SQL quality checks"]
    Demo -->|JSON plan| Analyzer["Plan analyzer"]
    PG -->|JSON plan| Analyzer
    Import["Imported JSON plan"] --> Analyzer
    Analyzer --> Report["Plan tree, graph, findings and reports"]
    Lint --> Report
    Analyzer -->|CLI only| Gate["Threshold checks and exit code"]
```

The engine runs inside Express or the worker. Only Express supplies the PostgreSQL connection. Imported plans and the CLI go straight to the analyzer without running SQL.

**Reading a result.** Analyze shows the database's reported execution time in milliseconds. A demo simulation compares the median of three measured runs on each side. A local HypoPG simulation compares estimated planner costs. A 70% drop in cost does not establish a 70% drop in runtime.

## Production performance

The original demo initialized PostgreSQL, generated 64,000 rows and ran the default query before showing results. The current version separates the sample from live execution.

1. **Render a sample.** Vite runs the customer orders query during the build. The UI labels the resulting plan **Sample plan**. Selecting **Analyze query** runs the editor SQL and replaces the sample with **Last run**.
2. **Prepare the database once per build.** PGlite exports a seeded database and schema metadata. The build stores each unique 512-byte archive block once, records their original order and compresses the result. The local build's seed file shrank from 5.74 MB to 3.93 MB.
3. **Start work early.** The HTML preloads the database assets and starts the demo module alongside the UI. The browser decompresses data while compiling PostgreSQL WebAssembly. A worker reconstructs the database and executes queries. If restoration fails, the worker recreates the dataset from SQL.

Five fresh Chromium profiles each visited the public Vercel site, ran **Customer orders**, repeated it and then repeated the sequence after a reload. The first click was scheduled two animation frames after the sample appeared. The timer stopped when **Last run** appeared and the button was enabled. Measurements below are medians in milliseconds across separate deployment checks.

| Click to live result | Previous build (`be81087`) | Optimized build (`ac65ff6`) | Change |
| --- | ---: | ---: | ---: |
| Fresh profile | 2,531 | 1,849 | 27% lower |
| Reload in same profile | 1,114 | 780 | 30% lower |

Fresh-profile results ranged from 1,541 to 2,313 ms. Reloads ranged from 710 to 856 ms. All five reloads met the one-second target. All five fresh profiles exceeded it. Repeat queries across the ten page visits had a median of 62.5 ms. These are observations from one test environment. Network, browser cache, device speed and time spent reading the sample affect the experience.

**Which time does the UI show?** In one fresh session the first click took 1,974 ms while PostgreSQL reported 87.7 ms of execution. The click timer includes any remaining startup work, SQL validation, planning, execution, analysis and UI updates. The PostgreSQL timer covers execution inside the database. Optimizing startup changes what the user waits for even when the SQL is identical.

## Run locally

Use Node.js 22 LTS and npm. From a fresh checkout, run

```sh
npm ci
npm run dev
```

Open [QueryLens on port 4310](http://127.0.0.1:4310). The first startup seeds 60,000 orders and 4,000 customers. No database credentials are needed for the demo. The dev command builds the frontend once and starts Express. After frontend changes, rebuild with `npm run build`. Use `npm start` to serve an existing build.

## Try a benchmark

1. Run **Customer orders**. Expand the orders scan in **Execution plan** to inspect filters and discarded rows. Select a segment in the self-time breakdown to open its operation. Switch to **Graph** to trace data flowing from scans to the root.
2. Open **Recommendations** and select **Simulate index**. Check one to three candidates. Compare the change in cost, scan strategy, discarded rows and self time. Check whether the planner actually used each index.
3. Close the dialog. **Copy Markdown** includes the SQL, timings, cache hit ratio, cost, rows, findings and latest simulation for the current result. Print the analyzer page to save the summary as a PDF. Review SQL literals and object names before sharing.
4. Save a query or compare two runs from history. **Export** downloads the analysis as JSON. **Import plan** accepts a QueryLens report or the output of `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`. Imported plans do not execute SQL.

The schema explorer lists columns, types, approximate row counts and indexes. Click a column to copy its name. Type `orders.` to suggest real columns. Quality checks cover wildcard projections, unbounded results and sorts, implicit joins, expressions on filtered columns, leading wildcards and the NULL hazard in `NOT IN`.

| Shortcut | Action |
| --- | --- |
| Ctrl / Cmd + Enter | Analyze the current SQL |
| Shift + Alt + F | Format PostgreSQL SQL |
| Ctrl + Space | Request editor suggestions |
| Ctrl / Cmd + P | Print the current report |
| Esc | Close a dialog or restore the editor |

## Publish the browser demo

```sh
npm run build:demo
npx vite preview --mode demo
```

For Vercel, import the GitHub repository with the repository root as the project directory. `vercel.json` selects `npm run build:demo`, serves `dist-demo` and sets browser security headers. Leave database credentials and other secrets out of Vercel. The shipped JavaScript, WebAssembly and browser storage are visible in DevTools.

Upload **only** the contents of `dist-demo/` to a static host. For Vercel use the build command above and output directory `dist-demo`. For GitHub Pages use that directory as the Pages artifact. Relative asset paths support project subdirectories. Serve over HTTPS or localhost with WebAssembly MIME support. Opening the HTML directly from disk will not load the worker.

The static build runs the default query against the seeded demo database at build time. Its **Sample plan** renders immediately while a worker downloads and initializes PostgreSQL in the background. Click **Analyze query** to measure a fresh run on your device. Only user-initiated runs and imports enter history.

The demo build packages a database containing only the generated customers and orders, plus their schema metadata. It stores repeated archive blocks once before compression. The page starts fetching the database assets and compiling PostgreSQL alongside the UI. The worker restores a fresh in-memory database. Every **Analyze query** executes the editor SQL against that database. Simulations still build real indexes and roll back. If the archive cannot be restored, the worker recreates the same dataset locally.

The first visit downloads several megabytes of WebAssembly and database files. An immediate first query may wait for these downloads. The execution time shown in the plan measures PostgreSQL execution only. Keep the hashed `.bin` assets alongside the worker when publishing. Vercel caches these files and the hashed PostgreSQL WebAssembly module across visits. History and saved SQL live in browser local storage for that origin. Avoid sensitive SQL on shared browsers. Local PostgreSQL is unavailable in this build. No server credentials are needed.

## Local PostgreSQL

Copy `.env.example` to `.env` only if a file does not already exist. Use a dedicated low-privilege reader on a trusted development database.

```dotenv
DATABASE_URL=postgresql://reader:YOUR_ENCODED_PASSWORD@127.0.0.1:5432/YOUR_DATABASE
PORT=4310
```

Restart Express and select **Database settings → Local PostgreSQL**. Examples always switch back to the demo.

| Symptom | Check |
| --- | --- |
| Local connection disabled | Set `DATABASE_URL` in the project root and restart the server. |
| Connection refused | Confirm the service is running and use its actual port. Some installations use 5433. |
| `password authentication failed` | Check the role, password and target cluster. Try `psql -h 127.0.0.1 -p 5432 -U reader -d YOUR_DATABASE -W` with the raw password. |
| Special characters in a URL | Percent-encode the username and password separately, once. For example, `a@b:c#d%/` becomes `a%40b%3Ac%23d%25%2F`. Keep the connection URL separators intact. |
| HypoPG unavailable | Install the extension for the matching server major version. A database administrator can run `CREATE EXTENSION IF NOT EXISTS hypopg;` in the target database. Install it in `public` and ensure the reader can execute `public.hypopg_create_index` and `public.hypopg_reset`. Ordinary analysis works without HypoPG. |

### Reader setup

QueryLens accepts loopback PostgreSQL URLs without query parameters. It checks privileges before running local queries. Use a separate login with no administrative memberships, no database or public schema creation rights and no write access to public tables. Keep the public schema writable only by trusted administrators. The checks catch common excessive grants but cannot verify every function, operator or inherited permission.

For a development database containing the two example tables, a database administrator can use psql in the target database. Substitute your actual database and table names. The password prompt keeps the password out of command history.

```sql
CREATE ROLE querylens_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
\password querylens_reader
GRANT CONNECT ON DATABASE your_database TO querylens_reader;
GRANT USAGE ON SCHEMA public TO querylens_reader;
GRANT SELECT ON public.orders, public.customers TO querylens_reader;
```

Use this login in your local `.env`. QueryLens restricts explicit table schemas to `public` and permits a subset of unqualified function calls such as count, sum and lower. Catalog visibility depends on PostgreSQL privileges. Install HypoPG separately as an administrator.

**Run trusted SQL only.** EXPLAIN ANALYZE executes the SELECT. The parser rejects stacked statements, writes, modifying CTEs and locking clauses. Local analysis uses a read-only transaction and an eight-second statement timeout. These controls cannot prevent all side effects of user-defined functions. Express listens on loopback and has no user authentication. Keep it private. Local history stores the last 40 runs plus saved queries in plaintext in `.data/workspace.json`.

### Data retention and limits

- Set `QUERYLENS_SESSION_ONLY=1` before starting Express to keep the workspace in memory until shutdown. If stored data fails validation, QueryLens leaves the original untouched and switches to temporary storage. Use **Clear history** to remove runs from an active workspace. Delete saved queries separately.
- Review SQL, object names and literals before sharing reports. Imports and CLI inputs are limited to 2 MiB. Workspaces allow 100 saved queries and 16 MB in total. Browser quotas can be lower.
- The local API allows four concurrent database jobs and one simulation at a time. It limits requests per minute to 180 overall and 60 across schema, analysis and simulation. The static worker resets after a 30-second request deadline.
- Keep Express on loopback. Do not expose it through a tunnel or reverse proxy. Use the browser demo for public access.

## Interpret results

- Demo simulations create physical indexes in one transaction, measure three executions per side and roll back. The median trial excludes index build and write costs. Cache warmth affects timings.
- Local simulations use session-scoped HypoPG indexes and compare planner cost estimates. A cost decrease does not measure elapsed time saved.
- Self time subtracts child durations after accounting for loops. Parallel operations can overlap. Row counts are per loop. Cache hit ratio uses root shared hits divided by hits plus reads.
- Candidate keys prioritize equality, range and sort columns. Existing leading keys suppress duplicate suggestions. INCLUDE columns and redundancy warnings are heuristics. Review selectivity, write overhead and index definitions before acting.

## Check plans in CI

The CLI runs with Node built-ins and the shared analyzer. From this checkout, pass a PostgreSQL JSON plan or QueryLens export.

```sh
node bin/querylens-check.js plan.json --max-seq-scan-rows 10000
npx --no-install querylens-check measured.json --min-estimate-ratio 10
```

The scan gate fails above the specified count. It uses observed rows plus discarded filter rows across loops, or estimated output rows for a cost-only plan. The estimate gate requires measured rows and fails at or above the specified factor in either direction. Exit codes are 0 for success, 1 for a breached threshold and 2 for unusable input or options. No database connection is opened.

## Project map and checks

- `src/main.jsx`, `Explorer.jsx` and `Results.jsx` handle editing, schema browsing and visual plans. Formatting and comparisons load on demand.
- `src/demo.js` and `demo.worker.js` handle browser-only storage and execution.
- `server/index.js` serves Express and the local workspace. `server/database.js` owns the PostgreSQL connection. `server/engine.js` shares validation, catalog inspection, PGlite and simulation between builds.
- `server/guards.js` validates request bodies and stored records. `headers.js` shares the Vercel header policy with Express and Vite preview.
- `server/analyze.js` and `server/lint.js` provide plan and SQL checks. `src/report.js` builds the Markdown summary.

Run `npm test` for backend, CLI and reporting checks. Build both targets, install Chromium with `npx playwright install chromium --only-shell`, then run `npm run test:e2e`. GitHub Actions exercises both builds against demo data. Local PostgreSQL and HypoPG require a separately configured database.

