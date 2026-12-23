// This module and the HTML revalidate; all imports below share one immutable deployment per app.
import { normalizeLang, t } from "/assets/i18n-catalog.mjs";

const runtimes = JSON.parse("__STUDIO_RUNTIMES__");
const titles = JSON.parse("__STUDIO_TITLES__");
const samples = Object.freeze({
  map: Object.freeze({
    scifi: { url: "/samples/scifi-dungeon.isomap.webp", name: "scifi-dungeon.isomap.webp", action: "map" },
    library: { url: "/samples/arcane-library.isomap.webp", name: "arcane-library.isomap.webp", action: "map" },
  }),
  token: Object.freeze({
    kenney: { url: "/samples/kenney-adventurer.webp", name: "kenney-adventurer.webp", action: "sheet" },
    duster: { url: "/samples/duster.webp", name: "duster.webp", action: "sheet" },
    doc: { url: "/samples/doc.webp", name: "doc.webp", action: "sheet" },
    wraith: { url: "/samples/wraith.webp", name: "wraith.webp", action: "sheet" },
    sparky: { url: "/samples/sparky.webp", name: "sparky.webp", action: "sheet" },
    smoca: { url: "/samples/smoca.webp", name: "smoca.webp", action: "sheet" },
    preserved: { url: "/samples/preserved.webp", name: "preserved.webp", action: "sheet" },
    preserved_mercenary: { url: "/samples/preserved_mercenary.webp", name: "preserved_mercenary.webp", action: "sheet" },
  }),
});
const accepts = Object.freeze({
  map: Object.freeze({ map: ".isomap.webp,.zip", tileset: ".webp,.png,.json", tiles: ".webp,.png,.json", tokens: ".webp,.png" }),
  token: Object.freeze({ sheet: ".webp,.png" }),
});
const maxFile = 64 * 1024 * 1024;
const maxBatch = 128 * 1024 * 1024;
const empty = new Uint8Array();

const root = document.querySelector("[data-app]");
if (!root || (root.dataset.app !== "map" && root.dataset.app !== "token")) {
  throw Error("Unknown Studio app target");
}
const appKind = root.dataset.app;
const appSlug = appKind === "map" ? "editor" : "tokens";
const moduleName = appKind === "map" ? "map-editor" : "token-editor";
const runtime = runtimes[appKind];
if (typeof runtime !== "string" || !runtime.startsWith(`/apps/${appKind}/`)) {
  throw Error("Missing app runtime path");
}

const panel = document.querySelector("#studio-panel");
const input = document.querySelector("#studio-files");
const status = document.querySelector("#studio-status");
const alert = document.querySelector("#studio-error");
const guard = document.querySelector("#map-viewport-guard");
const save = document.createElement("a");
save.id = "studio-save";
save.className = "studio-save";
save.hidden = true;
status.after(save);

const lifecycle = new AbortController();
const { signal } = lifecycle;
let instance, receive, lastUrl, pickerAction;
let lang = normalizeLang(root.dataset.lang || document.documentElement.lang || "en");
let ready = false, busy = false, dirty = false, sending = false, sequence = 0;
let statusTimer = 0;
let saveTimer = 0;

function routeFor(code, slug = appSlug) {
  return code === "pt-BR" ? `/pt-br/${slug}/` : `/${slug}/`;
}

function appTitle(code = lang) {
  return titles[appKind]?.[code] || t(code, appKind === "map" ? "app.map.title" : "app.token.title");
}

function note(element, text, transient = false) {
  if (element === status && statusTimer) {
    clearTimeout(statusTimer);
    statusTimer = 0;
  }
  element.textContent = text;
  element.hidden = !text;
  if (element === status && text && transient && !busy) {
    statusTimer = setTimeout(() => {
      statusTimer = 0;
      if (!busy) {
        status.textContent = "";
        status.hidden = true;
      }
    }, 4000);
  }
}

function hideSave() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = 0;
  }
  save.hidden = true;
}

status.addEventListener("click", () => note(status, ""), { signal });
alert.addEventListener("click", () => note(alert, ""), { signal });
save.addEventListener("click", event => {
  if (event.isTrusted) setTimeout(hideSave, 150);
}, { signal });

function showError(error) {
  if (signal.aborted && (error === signal.reason || error?.code === "TITAN_BROWSER_DISPOSED")) return;
  note(alert, error?.message || String(error));
}

function isViewportTooSmall() {
  return appKind === "map" && (
    window.innerWidth < 768
    || window.innerHeight < 500
    || (window.innerWidth < 900 && window.innerHeight > window.innerWidth)
  );
}

function syncGuardText() {
  if (!guard) return;
  const heading = guard.querySelector("[data-guard-title]");
  const body = guard.querySelector("[data-guard-body]");
  const tokensLink = guard.querySelector("[data-guard-tokens]");
  const galleryLink = guard.querySelector("[data-guard-gallery]");
  if (heading) heading.textContent = t(lang, "map.guard.title");
  if (body) body.textContent = t(lang, "map.guard.body");
  if (tokensLink) {
    tokensLink.textContent = t(lang, "map.guard.open_tokens");
    tokensLink.setAttribute("href", routeFor(lang, "tokens"));
  }
  if (galleryLink) {
    galleryLink.textContent = t(lang, "map.guard.open_gallery");
    galleryLink.setAttribute("href", routeFor(lang, "gallery"));
  }
}

function updateGuard() {
  if (!guard) return false;
  const blocked = isViewportTooSmall();
  guard.hidden = !blocked;
  if (blocked) root.dataset.guarded = "true";
  else delete root.dataset.guarded;
  return blocked;
}

function waitForDesktopViewport() {
  if (!updateGuard()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onResize = () => {
      if (!updateGuard()) {
        window.removeEventListener("resize", onResize);
        signal.removeEventListener("abort", onAbort);
        resolve();
      }
    };
    const onAbort = () => {
      window.removeEventListener("resize", onResize);
      reject(signal.reason);
    };
    window.addEventListener("resize", onResize, { signal });
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function setLocale(nextLang) {
  if (nextLang !== "en" && nextLang !== "pt-BR") throw Error("Unsupported locale");
  lang = nextLang;
  root.dataset.lang = lang;
  document.documentElement.lang = lang;
  document.title = appTitle(lang);
  try { localStorage.setItem("isomap.lang", lang); } catch {}
  syncGuardText();
  if (!save.hidden) save.textContent = t(lang, "boot.save_ready");
  const nextPath = routeFor(lang);
  if (location.pathname !== nextPath) {
    history.replaceState(null, "", nextPath + location.search + location.hash);
  }
}

function openUrl(path) {
  if (typeof path !== "string" || !/^\/[a-z0-9/_#-]*$/.test(path) || path.startsWith("//")) {
    throw Error("Unsupported navigation path");
  }
  location.assign(path);
}

// Public, copyable display facts. Never mirror documents, paths or arbitrary user strings.
function selection(data) {
  const facts = {};
  const bounded = n => Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER;
  for (const key of ["revision", "layer", "cols", "rows", "tileWidth", "tileHeight", "tokens",
    "raw", "frame", "compact", "scale", "selectedCount", "selectedCells", "focus", "elevation",
    "dirty", "sandbox", "fullscreen", "clipEditor", "playing"]) {
    const v = data[key];
    if (bounded(v) || typeof v === "boolean") facts[key] = v;
  }
  const enums = {
    mode: /^(?:map|token|editor|tuner)$/,
    tool: /^[a-z_]{1,24}$/,
    viewMode: /^(?:full|sight)$/,
    lang: /^(?:en|pt-BR)$/,
    facing: /^(?:n|ne|e|se|s|sw|w|nw)$/,
  };
  for (const [key, pattern] of Object.entries(enums)) {
    const v = data[key];
    if (typeof v === "string" && pattern.test(v)) facts[key] = v;
  }
  for (const [key, length] of [["camera", 3], ["viewport", 4], ["anchor", 2], ["handle", 2]]) {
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
      note(status, "");
      const sample = new URLSearchParams(location.search).get("sample");
      if (sample && Object.hasOwn(samples[appKind], sample)) queueMicrotask(() => loadSample(sample));
      break;
    }
    case "busy":
      busy = data.busy === true;
      note(status, busy ? (data.message || t(lang, "app.status.working")) : "");
      break;
    case "dirty":
      dirty = data.dirty === true;
      if (dirty) hideSave();
      break;
    case "error":
      note(alert, data.message ?? t(lang, "boot.operation_failed"));
      break;
    case "selection":
      selection(data);
      if (typeof data.message === "string" && data.message) note(status, data.message, true);
      break;
    case "issues":
      if (typeof data.message === "string") note(status, data.message, true);
      break;
  }
}

function chooseFiles(action) {
  const allowed = accepts[appKind];
  if (!Object.hasOwn(allowed, action)) throw Error("Unknown file operation");
  if (!ready || busy || sending) return;
  pickerAction = action;
  input.accept = allowed[action];
  input.multiple = action !== "sheet" && action !== "map";
  input.value = "";
  input.click();
}

// This always runs outside a binding. A live reentry reports failure and delivers
// a terminal error on a later event-loop turn instead of stranding the save modal.
async function saveOutcome(ticket, action, text) {
  while (!signal.aborted) {
    try {
      if (!await receive.call(action, ticket, text, empty, true)) {
        throw Error("The editor rejected the save outcome");
      }
      return;
    } catch (error) {
      if (signal.aborted && error?.code === "TITAN_BROWSER_DISPOSED") return;
      showError(error);
      if (error?.code !== "TITAN_BROWSER_REENTRY" && action === "save:error") throw error;
      action = "save:error";
      text = error?.message || String(error);
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  }
}

function saveFile(ticket, name, mime, bytes, json) {
  if (signal.aborted) return;
  const facts = JSON.parse(json);
  // Studio saves WebP only: maps as .isomap.webp, token sheets and tilesets as .webp.
  if (mime !== "image/webp") throw Error("Unsupported export type");
  const ext = facts.kind === "map" ? ".isomap.webp" : ".webp";
  const stem = name.split(/[\\/]/).at(-1).replace(/(?:\.(?:isomap\.webp|webp|png|zip))+$/i, "")
    .replace(/[^\p{L}\p{N} _.-]/gu, "_").replace(/^\.+/, "").trim().slice(0, 120);
  if (lastUrl) URL.revokeObjectURL(lastUrl);
  lastUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
  note(alert, "");
  save.download = (stem || "isomap") + ext;
  save.href = lastUrl;
  save.textContent = t(lang, "boot.save_ready");
  save.title = save.download;
  clearTimeout(saveTimer);
  save.hidden = false;
  // Keep a usable link briefly if this asynchronous export no longer has user activation,
  // then auto-dismiss so it never lingers after the download completes.
  save.click();
  saveTimer = setTimeout(hideSave, 4500);
  const filename = save.download;
  queueMicrotask(() => { void saveOutcome(ticket, "save:ok", filename).catch(showError); });
}

async function get(url) {
  const response = await fetch(url, { signal, redirect: "error", credentials: "omit" });
  if (!response.ok) throw Error(t(lang, "boot.http_error", { url, status: response.status }));
  return response;
}

function loadSample(id) {
  const table = samples[appKind];
  if (typeof id !== "string" || !Object.hasOwn(table, id)) return;
  const { url, name, action } = table[id];
  void transfer(action, async () => {
    const response = await get(url);
    if (Number(response.headers.get("Content-Length")) > maxFile) throw Error(t(lang, "boot.sample_limit"));
    return [new File([await response.blob()], name)];
  });
}

async function transfer(action, select) {
  if (!ready || busy || sending || signal.aborted) return;
  const batch = String(++sequence);
  sending = true;
  note(alert, "");
  hideSave();
  let partial = false;
  try {
    const files = await select();
    if (!files.length) return;
    if (files.length > 256 || files.some(file => file.size > maxFile)
        || files.reduce((n, f) => n + f.size, 0) > maxBatch) {
      throw Error(t(lang, "boot.file_limit"));
    }
    for (const [index, file] of files.entries()) {
      signal.throwIfAborted();
      const bytes = new Uint8Array(await file.arrayBuffer());
      signal.throwIfAborted();
      const last = index === files.length - 1;
      partial = true;
      if (!await receive.call(action, batch, file.name, bytes, last)) {
        throw Error(t(lang, "boot.rejected"));
      }
      partial = !last;
    }
  } catch (error) {
    if (partial && !signal.aborted) await receive.call("abort", batch, "", empty, true).catch(showError);
    showError(error);
  } finally {
    sending = false;
  }
}

function listen() {
  window.addEventListener("resize", () => updateGuard(), { signal });
  input.addEventListener("change", () => {
    const files = Array.from(input.files);
    input.value = "";
    void transfer(pickerAction || (appKind === "token" ? "sheet" : "auto"), () => files);
  }, { signal });
  window.addEventListener("dragover", event => event.preventDefault(), { signal });
  window.addEventListener("drop", event => {
    event.preventDefault();
    const files = Array.from(event.dataTransfer?.files ?? []);
    void transfer(appKind === "token" ? "sheet" : "auto", () => files);
  }, { signal });
  // The Titan loader abandons parked JSPI drives on non-persisted pagehide. Don't destroy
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
  if (lastUrl) URL.revokeObjectURL(lastUrl);
  receive?.release();
  instance?.dispose({ force: true }).catch(showError);
}

async function start() {
  listen();
  syncGuardText();
  await waitForDesktopViewport();
  signal.throwIfAborted();

  if (typeof globalThis.WebAssembly?.Suspending !== "function" || typeof WebAssembly.promising !== "function"
      || !globalThis.DecompressionStream) {
    throw Error(t(lang, "boot.jspi_required"));
  }
  const probe = document.createElement("canvas").getContext("webgl2");
  if (!probe) throw Error(t(lang, "boot.webgl_required"));
  probe.getExtension("WEBGL_lose_context")?.loseContext();

  note(status, t(lang, "boot.loading", { app: appTitle(lang) }));
  const debugTrace = new URLSearchParams(location.search).get("debug") === "trace";
  const fetches = [
    import(`${runtime}${moduleName}.mjs`),
    import(`${runtime}studio/webio.bindings.mjs`),
    Promise.all(["cui/cui", "cui/cui-page", "cui/cui-webgl", "gpu/webgl"].map(p => import(`${runtime}${p}.bindings.mjs`))),
    get(`${runtime}${moduleName}.wasm.bin`),
  ];
  if (debugTrace) fetches.push(get(`${runtime}${moduleName}.wasm.trace.bin`));
  const [app, webio, modules, compressed, traceCompressed] = await Promise.all(fetches);

  const wasmStream = compressed.body.pipeThrough(new DecompressionStream("gzip"));
  const wasmPromise = WebAssembly.compileStreaming(
    new Response(wasmStream, { headers: { "Content-Type": "application/wasm" } })
  );
  const tracePromise = traceCompressed
    ? new Response(traceCompressed.body.pipeThrough(new DecompressionStream("gzip")))
        .arrayBuffer()
        .then(bytes => new Uint8Array(bytes))
    : Promise.resolve(null);
  const [wasmModule, traceBytes] = await Promise.all([wasmPromise, tracePromise]);
  signal.throwIfAborted();

  const roots = { root: panel };
  const generated = modules.map(m => m.createGenerated(roots, { allowAmbient: m.requestedGlobalAnchors }));
  generated.push(webio.createGenerated());
  const grants = webio.composeBindings(generated, {
    connect(fn) { receive = fn; },
    chooseFiles,
    saveFile,
    publishStatus,
    setLocale,
    openUrl,
    loadSample,
  });
  instance = app.default({
    ...grants,
    wasmModule,
    traceBytes,
    requireTrace: debugTrace,
    directBlobBorrow: true,
  });
  const result = await instance.run(["--lang", lang]);
  if (result.kind === "failed" || result.status !== 0) {
    throw Error(new TextDecoder().decode(result.bytes) || t(lang, "boot.startup_failed"));
  }
}

start().catch(error => {
  showError(error);
  note(status, "");
}).finally(close);
