import { restore, serialize } from "../server/guards";
import wasmUrl from "@electric-sql/pglite/pglite.wasm?url";
import assets from "virtual:querylens-assets";

async function download(url) {
  const response = await fetch(url);
  if (!response.ok) throw Error("Demo asset unavailable");
  // Decode as bytes. Reading a preloaded response as a Blob can fail in Chromium.
  const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

// Start transfers in parallel with the React bundle and worker module graph.
// Native decompression overlaps WASM compilation. Move the buffers to the worker.
async function prepare(target) {
  if (!assets || typeof DecompressionStream === "undefined")
    return target.postMessage({ init: true });
  try {
    const [data, files, wasm] = await Promise.all([
      download(assets.data),
      download(assets.files),
      WebAssembly.compileStreaming(fetch(wasmUrl)),
    ]);
    target.postMessage(
      { init: true, data, files, wasm, tables: assets.tables },
      [data, files],
    );
  } catch {
    target.postMessage({ init: true });
  }
}
let worker;
const pending = new Map();
function reset() {
  worker?.terminate();
  worker = null;
  for (const { reject, timer } of pending.values()) {
    clearTimeout(timer);
    reject(Error("Demo worker stopped. Retry the query or reload the page."));
  }
  pending.clear();
}
function start() {
  worker = new Worker(new URL("./demo.worker.js", import.meta.url), {
    type: "module",
  });
  worker.onmessage = ({ data }) => {
    const task = pending.get(data?.id);
    if (!task) return;
    clearTimeout(task.timer);
    pending.delete(data.id);
    if (data.error) task.reject(Error(data.error));
    else task.resolve(data.result);
  };
  worker.onerror = reset;
  worker.onmessageerror = reset;
  prepare(worker);
}
function send(url, body) {
  if (
    pending.size >= 4 ||
    [...pending.values()].some((t) => t.url === url && url === "simulate")
  )
    throw Error("Demo busy. Try again shortly.");
  if (!worker) start();
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    pending.set(id, { url, resolve, reject, timer: setTimeout(reset, 30000) });
    worker.postMessage({ id, url, body });
  });
}
if (assets) start();
const key = "querylens.demo.v1";
let state = restore(null),
  temporary = false;
try {
  state = restore(localStorage.getItem(key), true);
} catch {
  temporary = true;
}
function store(type, items) {
  const raw = serialize({ ...state, [type]: items });
  if (!temporary)
    try {
      localStorage.setItem(key, raw);
    } catch {
      throw Error(
        "Browser storage full. Delete saved entries or clear site data.",
      );
    }
  state[type] = items;
  return items;
}
export async function demoApi(url, body, method) {
  if (url === "workspace") return { ...state, temporary, local: false };
  if (method === "DELETE") {
    const [type, id] = url.split("/");
    if (type === "history" && id === "all") return store(type, []);
    return store(
      type,
      state[type].filter((item) => item.id !== id),
    );
  }
  const result = await send(url, body);
  if (url === "saved") return store("saved", [result, ...state.saved]);
  if (url === "analyze")
    store("history", [result, ...state.history].slice(0, 40));
  return result;
}
