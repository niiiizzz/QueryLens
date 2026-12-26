export class InputError extends Error {}
export const publicMessage = (e) =>
  e instanceof InputError
    ? e.message
    : "Request failed. Check SQL, permissions and database settings.";
export const bytes = (s) => new TextEncoder().encode(s).length;
function reject() {
  throw new InputError("Invalid or oversized request.");
}
export function inspect(value) {
  const stack = [[value, 0]];
  let count = 0;
  while (stack.length) {
    const [v, d] = stack.pop();
    if (++count > 150000 || d > 175) reject();
    if (typeof v === "number" && !Number.isFinite(v)) reject();
    if (v && typeof v === "object")
      for (const key of Object.keys(v)) {
        if (["__proto__", "constructor", "prototype"].includes(key)) reject();
        stack.push([v[key], d + 1]);
      }
  }
}
export function checkBody(action, body, browser = false) {
  inspect(body);
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    bytes(JSON.stringify(body)) > 2097152
  )
    reject();
  const { sql, name, source, ddl, ddls } = body;
  function keys(...allowed) {
    if (Object.keys(body).some((k) => !allowed.includes(k))) reject();
  }
  if (action === "analyze" && source === "import") {
    keys("source", "plan");
    if (!body.plan) reject();
    return;
  }
  if (source !== "demo" && (browser || source !== "local")) reject();
  if (typeof sql !== "string" || !sql.trim() || sql.length > 50000) reject();
  if (
    name !== undefined &&
    (typeof name !== "string" || !name.trim() || name.length > 70)
  )
    reject();
  if (action === "simulate") {
    keys("source", "sql", "ddl", "ddls", "name");
    if ((ddl === undefined) === (ddls === undefined)) reject();
    const items = ddls ?? [ddl];
    if (
      !Array.isArray(items) ||
      !items.length ||
      items.length > 3 ||
      items.some((d) => typeof d !== "string" || !d || d.length > 8192)
    )
      reject();
  } else {
    keys("source", "sql", "name");
    if (action === "saved" && !name) reject();
  }
}
export function restore(raw, browser = false) {
  if (raw == null) return { history: [], saved: [] };
  if (bytes(raw) > 16000000) reject();
  const { history, saved } = JSON.parse(raw);
  if (
    !Array.isArray(history) ||
    !Array.isArray(saved) ||
    history.length > 40 ||
    saved.length > 100
  )
    reject();
  for (const list of [history, saved])
    for (const q of list) {
      inspect(q);
      if (
        typeof q.id !== "string" ||
        !/^[-a-f0-9]{36}$/i.test(q.id) ||
        !Number.isFinite(q.date) ||
        typeof q.sql !== "string" ||
        q.sql.length > 50000
      )
        reject();
      if (q.name !== undefined && typeof q.name !== "string") reject();
      if (list === saved)
        checkBody(
          "saved",
          { name: q.name, source: q.source, sql: q.sql },
          browser,
        );
      else {
        checkBody(
          "analyze",
          q.source === "import"
            ? { source: q.source, plan: q.plan }
            : { source: q.source, sql: q.sql },
          browser,
        );
        if (
          !q.plan?.Plan ||
          !Array.isArray(q.nodes) ||
          !Array.isArray(q.findings) ||
          !q.nodes.length ||
          q.nodes.length > 1000 ||
          !Array.isArray(q.quality ?? [])
        )
          reject();
        if (
          q.nodes.some(
            (n, i) =>
              typeof n?.type !== "string" ||
              !n.details ||
              n.id !== i ||
              !(
                n.parent === null ||
                (Number.isInteger(n.parent) && n.parent >= 0 && n.parent < i)
              ) ||
              (n.table != null && typeof n.table !== "string"),
          ) ||
          [...q.findings, ...(q.quality ?? [])].some(
            (f) =>
              typeof f?.title !== "string" ||
              ["body", "detail", "snippet", "ddl"].some(
                (k) => f[k] != null && typeof f[k] !== "string",
              ),
          )
        )
          reject();
      }
    }
  return { history, saved };
}
export function serialize(state) {
  if (state.saved.length > 100)
    throw new InputError("Delete a saved query first. Limit is 100.");
  const raw = JSON.stringify(state);
  if (bytes(raw) > 16000000)
    throw new InputError("Workspace full. Delete an entry first.");
  return raw;
}
