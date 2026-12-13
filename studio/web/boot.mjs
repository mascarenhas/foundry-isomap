// This module and the HTML revalidate; all imports below share one immutable deployment.
const runtime = "__STUDIO_RUNTIME__";
const titles = JSON.parse("__STUDIO_TITLES__");
const samples = Object.freeze({
  scifi: { url: "/samples/scifi-dungeon.zip", name: "scifi-dungeon.zip", action: "map" },
  library: { url: "/samples/arcane-library.zip", name: "arcane-library.zip", action: "map" },
  kenney: { url: "/samples/kenney-adventurer.png", name: "kenney-adventurer.png", action: "sheet" },
  duster: { url: "/samples/duster.png", name: "duster.png", action: "sheet" },
});
const accepts = { map: ".zip", tileset: ".png,.json", tiles: ".png,.json", tokens: ".png", sheet: ".png" };
const maxFile = 64 * 1024 * 1024;
const maxBatch = 128 * 1024 * 1024;
const empty = new Uint8Array();
const root = document.querySelector("[data-studio]");
const input = document.querySelector("#studio-files");
const status = document.querySelector("#studio-status");
const alert = document.querySelector("#studio-error");
const canvas = document.querySelector("#studio-canvas");
const textarea = document.querySelector("#studio-input");
const save = document.createElement("a");
save.id = save.className = "studio-save";
save.hidden = true;
status.after(save);
const lifecycle = new AbortController();
const { signal } = lifecycle;
let instance, receive, lastUrl, pickerAction;
let ready = false, busy = false, dirty = false, sending = false, sequence = 0;

function note(element, text) {
  element.textContent = text;
  element.hidden = !text;
}

function showError(error) {
  if (signal.aborted && (error === signal.reason || error.code === "TITAN_BROWSER_DISPOSED")) return;
  note(alert, error.message || String(error));
}

function controls() {
  for (const button of root.querySelectorAll("[data-open], [data-sample]")) {
    button.disabled = !ready || busy || sending;
  }
}

function setMode(mode) {
  if (!Object.hasOwn(titles, mode)) throw Error("Unknown Studio mode");
  root.dataset.studio = mode;
  document.title = titles[mode];
  for (const link of root.querySelectorAll("[data-mode], nav a")) {
    if (link.getAttribute("href") === `/${mode}/` || link.dataset.mode === mode) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  // A popstate has already selected this URL, so confirmation never pushes a duplicate.
  if (location.pathname !== `/${mode}/`) history.pushState(null, "", `/${mode}/`);
}

// Public, copyable display facts. Never mirror documents, paths or arbitrary status payloads.
function selection(data) {
  const facts = {};
  const bounded = n => Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER;
  for (const key of ["mode", "revision", "tool", "layer", "profile", "cols", "rows", "tileWidth",
    "tileHeight", "viewMode", "tokens", "raw", "frame"]) {
    const v = data[key];
    if (bounded(v) || typeof v === "boolean") facts[key] = v;
    else if (["mode", "tool", "profile", "viewMode"].includes(key)
        && typeof v === "string" && /^[\w .-]{1,32}$/.test(v)) facts[key] = v;
  }
  for (const [key, length] of [["camera", 3], ["viewport", 4], ["anchor", 2]]) {
    const v = data[key];
    if (Array.isArray(v) && v.length === length && v.every(bounded)) facts[key] = v;
  }
  status.dataset.selection = JSON.stringify(facts);
}

function publishStatus(topic, json) {
  if (signal.aborted) return;
  const data = JSON.parse(json);
  switch (topic) {
    case "ready": {
      if (ready) break;
      ready = true;
      root.dataset.ready = "true";
      setMode(data.mode);
      controls();
      note(status, "");
      const sample = new URLSearchParams(location.search).get("sample");
      if (Object.hasOwn(samples, sample)) queueMicrotask(() => loadSample(sample));
      break;
    }
    case "mode": setMode(data.mode); break;
    case "busy":
      busy = data.busy === true;
      controls();
      note(status, busy ? data.message || "Working…" : "");
      break;
    case "dirty": dirty = data.dirty === true; break;
    case "error": note(alert, data.message ?? "Could not complete the operation."); break;
    case "selection": selection(data); if (data.message) note(status, data.message); break;
    case "issues": if (data.message) note(status, data.message); break;
  }
}

function chooseFiles(action) {
  if (!Object.hasOwn(accepts, action)) throw Error("Unknown file operation");
  if (!ready || busy || sending) return;
  pickerAction = action;
  input.accept = accepts[action];
  input.multiple = action !== "sheet" && action !== "map";
  input.value = "";
  input.click();
}

function saveFile(name, mime, bytes) {
  if (signal.aborted) return;
  const ext = mime === "image/png" ? ".png" : mime === "application/zip" ? ".zip" : null;
  if (!ext) throw Error("Unsupported export type");
  const stem = name.split(/[\\/]/).at(-1).replace(/\.(png|zip)$/i, "")
    .replace(/[^\p{L}\p{N} _.-]/gu, "_").replace(/^\.+/, "").trim().slice(0, 120);
  if (lastUrl) URL.revokeObjectURL(lastUrl);
  lastUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
  note(alert, "");
  save.download = (stem || "isomap") + ext;
  save.href = lastUrl;
  save.textContent = "Save ready";
  save.title = save.download;
  save.hidden = false;
  // Keep a usable link if this asynchronous export no longer has user activation.
  save.click();
}

async function get(url) {
  const response = await fetch(url, { signal, redirect: "error", credentials: "omit" });
  if (!response.ok) throw Error(`Could not load ${url} (HTTP ${response.status}).`);
  return response;
}

async function loadSample(id) {
  if (!Object.hasOwn(samples, id)) return;
  const { url, name, action } = samples[id];
  await transfer(action, async () => {
    const response = await get(url);
    if (Number(response.headers.get("Content-Length")) > maxFile) throw Error("Sample exceeds the file limit.");
    return [new File([await response.blob()], name)];
  });
}

async function transfer(action, select) {
  if (!ready || busy || sending || signal.aborted) return;
  const batch = String(++sequence);
  sending = true;
  controls();
  note(alert, "");
  let partial = false;
  try {
    const files = await select();
    if (!files.length) return;
    if (files.length > 256 || files.some(file => file.size > maxFile)
        || files.reduce((n, f) => n + f.size, 0) > maxBatch) {
      throw Error("Select at most 256 files, 64 MiB each and 128 MiB total.");
    }
    for (const [index, file] of files.entries()) {
      signal.throwIfAborted();
      const bytes = new Uint8Array(await file.arrayBuffer());
      signal.throwIfAborted();
      const last = index === files.length - 1;
      partial = true;
      if (!await receive.call(action, batch, file.name, bytes, last)) throw Error("Studio rejected this file selection.");
      partial = !last;
    }
  } catch (error) {
    if (partial && !signal.aborted) await receive.call("abort", batch, "", empty, true).catch(showError);
    showError(error);
  } finally {
    sending = false;
    controls();
  }
}

async function changeMode(mode) {
  if (!Object.hasOwn(titles, mode)) return;
  try {
    if (!ready || busy || sending || !await receive.call("mode", String(++sequence), mode, empty, true)) {
      if (location.pathname !== `/${root.dataset.studio}/`) history.replaceState(null, "", `/${root.dataset.studio}/`);
      throw Error("Finish the current operation before switching tools.");
    }
  } catch (error) { showError(error); }
}

function listen() {
  root.addEventListener("click", event => {
    const trigger = event.target.closest("[data-mode], [data-open], [data-sample], nav a");
    if (!trigger) return;
    if (trigger.dataset.open) return chooseFiles(trigger.dataset.open);
    if (trigger.dataset.sample) return void loadSample(trigger.dataset.sample);
    const mode = trigger.dataset.mode || /^\/(editor|tuner)\/$/.exec(trigger.getAttribute("href"))?.[1];
    if (!mode || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    trigger.closest("details")?.removeAttribute("open");
    void changeMode(mode);
  }, { signal });
  window.addEventListener("popstate", () => changeMode(location.pathname.split("/")[1]), { signal });
  input.addEventListener("change", () => {
    const files = Array.from(input.files);
    input.value = "";
    void transfer(pickerAction, () => files);
  }, { signal });
  window.addEventListener("dragover", event => event.preventDefault(), { signal });
  window.addEventListener("drop", event => {
    event.preventDefault();
    const files = Array.from(event.dataTransfer.files);
    void transfer("auto", () => files);
  }, { signal });
  // Titan 0.6.7 abandons parked JSPI drives on non-persisted pagehide. Don't destroy
  // unsaved buffers on a cancelled beforeunload or a page entering the BFCache.
  window.addEventListener("beforeunload", event => {
    if (dirty) { event.preventDefault(); event.returnValue = true; }
  }, { signal });
  window.addEventListener("pagehide", event => { if (!event.persisted) close(); }, { signal });
}

function close() {
  if (signal.aborted) return;
  lifecycle.abort();
  ready = false;
  controls();
  if (lastUrl) URL.revokeObjectURL(lastUrl);
  receive?.release();
  instance?.dispose({ force: true }).catch(showError);
}

async function start() {
  listen();
  controls();
  if (typeof globalThis.WebAssembly?.Suspending !== "function" || typeof WebAssembly.promising !== "function"
      || !globalThis.DecompressionStream) throw Error("Studio needs a current Chromium browser with WebAssembly JSPI. Samples remain available on the Samples page.");
  const probe = document.createElement("canvas").getContext("webgl2");
  if (!probe) throw Error("Studio needs WebGL2. Enable graphics acceleration or download the samples instead.");
  probe.getExtension("WEBGL_lose_context")?.loseContext();
  note(status, "Loading Isometric Studio…");
  const [app, webio, modules, compressed, trace] = await Promise.all([
    import(`${runtime}isostudio.mjs`), import(`${runtime}studio/webio.bindings.mjs`),
    Promise.all(["cui/cui", "cui/cui-panel", "cui/cui-webgl", "gpu/webgl"].map(path => import(`${runtime}${path}.bindings.mjs`))),
    get(`${runtime}isostudio.wasm.bin`), get(`${runtime}isostudio.wasm.trace`),
  ]);
  const stream = compressed.body.pipeThrough(new DecompressionStream("gzip"));
  const [wasmModule, traceBytes] = await Promise.all([
    WebAssembly.compileStreaming(new Response(stream, { headers: { "Content-Type": "application/wasm" } })),
    trace.arrayBuffer().then(bytes => new Uint8Array(bytes)),
  ]);
  signal.throwIfAborted();
  const roots = { canvas, textarea };
  const generated = modules.map(m => m.createGenerated(roots, { allowAmbient: m.requestedGlobalAnchors }));
  generated.push(webio.createGenerated());
  const grants = webio.composeBindings(generated, {
    connect(fn) { receive = fn; }, chooseFiles, saveFile, publishStatus,
  });
  instance = app.default({ ...grants, wasmModule, traceBytes, requireTrace: true, directBlobBorrow: true });
  const result = await instance.run([root.dataset.studio]);
  if (result.kind === "failed" || result.status !== 0) throw Error(new TextDecoder().decode(result.bytes) || "Studio startup failed.");
}

start().catch(error => {
  showError(error);
  note(status, "");
}).finally(close);
