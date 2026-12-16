// Hosts an embedded Studio editor (Map Editor or Token Editor) in a Foundry element: loads its
// WebAssembly image on demand from module/wasm/studio/ (nothing is fetched during play), supplies
// the Studio host bindings (studio/src/studio/webio.d.ts), and disposes the VM and its WebGL
// context. The owner decides what a save stores and what the editor's statuses do.
import { assetName } from "./asset-store.mjs";

const STUDIO = new URL("../wasm/studio/", import.meta.url);
const WASM = new URL("../wasm/", import.meta.url);
const MAX_FILE = 64 * 1024 * 1024;
const MAX_BATCH = 128 * 1024 * 1024;
const empty = new Uint8Array();

/** Local files the editors open, by app and file operation. */
const ACCEPTS = Object.freeze({
  map: Object.freeze({ map: ".isomap.webp,.zip", tileset: ".webp,.png,.json", tiles: ".webp,.png,.json", tokens: ".webp,.png" }),
  token: Object.freeze({ sheet: ".webp,.png" }),
});

/** Per page, the editors share only immutable code: imported modules and the compiled Wasm. */
const images = new Map();

function editorImage(kind) {
  let image = images.get(kind);
  if (image) return image;
  const name = kind === "map" ? "map-editor" : "token-editor";
  const load = url => import(url.href);
  image = Promise.all([
    load(new URL(`${name}.mjs`, STUDIO)),
    load(new URL("studio/webio.bindings.mjs", STUDIO)),
    Promise.all([
      new URL("cui/cui.bindings.mjs", WASM), new URL("cui-page.bindings.mjs", STUDIO),
      new URL("cui/cui-webgl.bindings.mjs", WASM), new URL("gpu/webgl.bindings.mjs", WASM),
    ].map(load)),
    fetch(new URL(`${name}.wasm.bin`, STUDIO)).then(response => {
      if (!response.ok) throw new Error(`${name}.wasm.bin: HTTP ${response.status}`);
      const wasm = response.body.pipeThrough(new DecompressionStream("gzip"));
      return WebAssembly.compileStreaming(new Response(wasm, { headers: { "Content-Type": "application/wasm" } }));
    }),
  ]).then(([app, webio, modules, wasmModule]) => ({ app, webio, modules, wasmModule }));
  image.catch(() => images.delete(kind));
  images.set(kind, image);
  return image;
}

/** Whether this browser runs the editors: JSPI, WebGL2 and gzip streams. */
export function editorSupported() {
  if (typeof globalThis.WebAssembly?.Suspending !== "function" || typeof WebAssembly.promising !== "function"
      || !globalThis.DecompressionStream || !globalThis.WebGL2RenderingContext) return false;
  const gl = document.createElement("canvas").getContext("webgl2");
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  return Boolean(gl);
}

/** The Studio language for Foundry's. */
function editorLang() {
  return game.i18n.lang === "pt-BR" ? "pt-BR" : "en";
}

// Public, copyable display facts (as the standalone Studio publishes them); never paths or names.
function displayFacts(data) {
  const facts = {};
  const bounded = n => Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER;
  for (const key of ["revision", "layer", "cols", "rows", "tileWidth", "tileHeight", "tokens", "raw", "frame",
    "compact", "scale", "selectedCount", "selectedCells", "focus", "elevation", "dirty", "sandbox",
    "fullscreen", "clipEditor", "playing"]) {
    const v = data[key];
    if (bounded(v) || typeof v === "boolean") facts[key] = v;
  }
  for (const [key, pattern] of Object.entries({
    mode: /^(?:map|token|editor|tuner)$/, tool: /^[a-z_]{1,24}$/, viewMode: /^(?:full|sight)$/,
    lang: /^(?:en|pt-BR)$/, facing: /^(?:n|ne|e|se|s|sw|w|nw)$/,
  })) {
    const v = data[key];
    if (typeof v === "string" && pattern.test(v)) facts[key] = v;
  }
  for (const [key, length] of [["camera", 3], ["viewport", 4], ["anchor", 2], ["handle", 2]]) {
    const v = data[key];
    if (Array.isArray(v) && v.length === length && v.every(bounded)) facts[key] = v;
  }
  return facts;
}

/**
 * An embedded editor in `root`. Its `root` carries `data-ready`, `data-dirty`, `data-busy` and
 * `data-pending`, and `data-selection` with the editor's public display facts. `scope` (default
 * `root`) is the element whose focus keeps Foundry's keybindings away from the editor.
 * `preload` resolves to the File it opens first (or null); `onStatus(topic, data)` hears every
 * status (and "exit" when the program stops by itself), and `onSave(save)` resolves to
 * `{action: "save:ok"|"save:cancel", text}` or rejects (`save:error`). `save` carries `ticket`,
 * `name`, `mime`, `bytes` and `facts`; its owner calls `save.fence()` after every await and before
 * every document write, and sets `save.committing` just before a write whose outcome only the
 * server knows. If Foundry goes offline meanwhile, the host settles the save once: it downloads
 * the bytes, reports `save:error`, and `fence()` throws OfflineSave from then on.
 */
export class EditorHost {
  #controller = new AbortController();
  #instance = null;
  #receive = null;
  #gl = null;
  #urls = new Set();
  #sequence = 0;
  #sending = false;
  #picker = null;
  #pickerAction = "";
  #disposed = null;
  #preload;
  #onStatus;
  #onSave;
  #save = null;

  /** Whether the editor has started and taken its preload. */
  ready = false;
  /** Whether the editor's document has unsaved changes. */
  dirty = false;
  /** Whether the editor is reading or exporting. */
  busy = false;
  /** The ticket of the save the host is storing, or null. */
  pending = null;

  constructor({ kind, root, scope = root, preload = null, onStatus, onSave }) {
    this.kind = kind;
    this.root = root;
    this.scope = scope;
    this.#preload = preload;
    this.#onStatus = onStatus;
    this.#onSave = onSave;
    this.panel = document.createElement("div");
    this.panel.className = "isomap-editor-panel";
    this.alert = document.createElement("p");
    this.alert.className = "isomap-editor-alert";
    this.alert.hidden = true;
    this.alert.setAttribute("role", "alert");
    this.status = document.createElement("p");
    this.status.className = "isomap-editor-status";
    this.status.textContent = game.i18n.localize("ISOMAP.Editor.Loading");
    root.append(this.panel, this.status, this.alert);
  }

  get signal() {
    return this.#controller.signal;
  }

  /** Shows `text` over the editor until the next error (or clears it). */
  showError(error) {
    const text = typeof error === "string" ? error : String(error?.message ?? error ?? "");
    this.alert.textContent = text;
    this.alert.hidden = !text;
  }

  /** Loads and runs the editor; on failure the owner disposes it. */
  async start() {
    const { signal } = this.#controller;
    const root = this.root;
    // Foundry ends its own held actions (movement) before the editor takes the keyboard.
    game.keyboard?.releaseKeys();
    root.tabIndex = -1;
    root.dataset.keyboardFocus = "true";
    // Foundry ignores keys while a focused element asks for keyboard focus.
    this.scope.addEventListener("focusin", event => {
      if (event.target instanceof HTMLElement) event.target.dataset.keyboardFocus = "true";
    }, { signal });
    root.addEventListener("dragover", event => event.preventDefault(), { signal });
    root.addEventListener("drop", event => {
      event.preventDefault();
      event.stopPropagation();
      const files = Array.from(event.dataTransfer?.files ?? []);
      void this.#transfer(this.kind === "token" ? "sheet" : "auto", () => files);
    }, { signal });
    this.#picker = document.createElement("input");
    this.#picker.type = "file";
    this.#picker.hidden = true;
    this.#picker.className = "isomap-editor-files";
    this.#picker.addEventListener("change", () => {
      const files = Array.from(this.#picker.files);
      this.#picker.value = "";
      void this.#transfer(this.#pickerAction || (this.kind === "token" ? "sheet" : "auto"), () => files);
    }, { signal });
    root.append(this.#picker);

    if (!editorSupported()) throw new Error(game.i18n.localize("ISOMAP.Editor.NotSupported"));
    const { app, webio, modules, wasmModule } = await editorImage(this.kind);
    signal.throwIfAborted();
    const roots = { root: this.panel };
    const generated = modules.map(m => m.createGenerated(roots, { allowAmbient: m.requestedGlobalAnchors }));
    generated.push(webio.createGenerated());
    const grants = webio.composeBindings(generated, {
      connect: fn => { this.#receive = fn; },
      chooseFiles: action => this.#chooseFiles(action),
      saveFile: (ticket, name, mime, bytes, json) => this.#saveFile(ticket, name, mime, bytes, json),
      publishStatus: (topic, json) => this.#publishStatus(topic, json),
      // The embedded editors follow Foundry's language and have no samples or site links.
      setLocale: () => {},
      openUrl: () => { throw new Error("Unsupported navigation"); },
      loadSample: () => {},
    });
    this.#instance = app.default({ ...grants, wasmModule, traceBytes: null, requireTrace: false, directBlobBorrow: true });
    this.running = this.#instance.run(["--lang", editorLang(), "--host=embedded"]).then(result => {
      if (signal.aborted) return;
      const message = result.kind === "failed" || result.status !== 0
        ? new TextDecoder().decode(result.bytes ?? empty) || "The editor stopped" : "";
      this.#onStatus("exit", { message });
    }, error => {
      if (!signal.aborted) this.#onStatus("exit", { message: String(error?.message ?? error) });
    });
  }

  #chooseFiles(action) {
    const allowed = ACCEPTS[this.kind];
    if (!Object.hasOwn(allowed, action)) throw new Error("Unknown file operation");
    if (!this.ready || this.busy || this.#sending || this.signal.aborted) return;
    this.#pickerAction = action;
    this.#picker.accept = allowed[action];
    this.#picker.multiple = action !== "sheet" && action !== "map";
    this.#picker.value = "";
    this.#picker.click();
  }

  /**
   * Sends files to the editor as one batch, always outside a binding. Local files go as `host-N`;
   * the opening preload goes as `preload`, which the editor drops once a local file reached it.
   */
  async #transfer(action, select, batch = `host-${++this.#sequence}`) {
    if (!this.ready || this.busy || this.#sending || this.pending || this.signal.aborted) return;
    this.#sending = true;
    this.showError("");
    let partial = false;
    try {
      const files = await select();
      if (!files.length) return;
      if (files.length > 256 || files.some(file => file.size > MAX_FILE)
          || files.reduce((n, file) => n + file.size, 0) > MAX_BATCH) {
        throw new Error("Maximum 256 files, 64 MiB per file and 128 MiB per batch");
      }
      for (const [index, file] of files.entries()) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        this.signal.throwIfAborted();
        const last = index === files.length - 1;
        partial = true;
        if (!await this.#receive.call(action, batch, file.name, bytes, last)) {
          throw new Error("The editor rejected the file");
        }
        partial = !last;
      }
    } catch (error) {
      if (this.signal.aborted) return;
      if (partial) await this.#receive.call("abort", batch, "", empty, true).catch(e => this.showError(e));
      this.showError(error);
    } finally {
      this.#sending = false;
    }
  }

  #publishStatus(topic, json) {
    if (this.signal.aborted) return;
    const data = JSON.parse(json);
    switch (topic) {
      case "ready":
        if (this.ready) return;
        this.ready = true;
        this.root.dataset.ready = "true";
        this.status.remove();
        // The editor drew its first frame, so this returns its context and creates none.
        this.#gl = this.panel.querySelector("canvas")?.getContext("webgl2") ?? null;
        queueMicrotask(() => this.#deliverPreload());
        break;
      case "busy":
        this.busy = data.busy === true;
        this.root.dataset.busy = String(this.busy);
        break;
      case "dirty":
        this.dirty = data.dirty === true;
        this.root.dataset.dirty = String(this.dirty);
        break;
      case "error":
        this.showError(typeof data.message === "string" ? data.message : "");
        break;
      case "selection":
        this.root.dataset.selection = JSON.stringify(displayFacts(data));
        break;
    }
    this.#onStatus(topic, data);
  }

  async #deliverPreload() {
    const preload = this.#preload;
    this.#preload = null;
    if (!preload) return;
    try {
      const file = await preload;
      if (!file || this.signal.aborted) return;
      await this.#transfer(this.kind === "map" ? "map" : "sheet", () => [file], "preload");
    } catch (error) {
      if (!this.signal.aborted) this.#onStatus("preload-failed", { code: "fetch", message: String(error?.message ?? error) });
    }
  }

  #saveFile(ticket, name, mime, bytes, json) {
    if (this.signal.aborted) return;
    const save = {
      ticket, name, mime,
      // The borrowed bytes live only for this call; the copy stays until the save settles.
      bytes: bytes.slice(),
      facts: JSON.parse(json),
      committing: false,
      settled: false,
      offline: false,
      watch: 0,
      fence: () => {
        if (!this.#online(save)) throw new OfflineSave();
      },
    };
    this.#save = save;
    this.pending = ticket;
    this.root.dataset.pending = ticket;
    // A document write waits forever once Foundry's transport is gone (a leave prompt closes
    // it even on Stay), so the save is watched until it settles.
    save.watch = setInterval(() => this.#online(save), 1000);
    // Never answer inside the binding.
    queueMicrotask(async () => {
      let action = "save:error", text = "";
      try {
        const outcome = await this.#onSave(save);
        ({ action, text = "" } = outcome);
      } catch (error) {
        text = String(error?.message ?? error);
      }
      if (save.settled) return;
      this.#settled(save);
      await this.#deliver(ticket, action, text);
    });
  }

  /** Marks `save` settled and stops watching it. */
  #settled(save) {
    save.settled = true;
    clearInterval(save.watch);
    if (this.#save === save) this.#save = null;
  }

  /**
   * Whether `save` may still reach Foundry. The first time it may not, the save settles offline:
   * its bytes download as a rescue file and the editor gets `save:error`, keeping its document.
   */
  #online(save) {
    if (save.offline) return false;
    if (save.settled || serverConnected()) return true;
    save.offline = true;
    this.#settled(save);
    if (this.signal.aborted) return false;
    const file = rescueName(save);
    this.download(file, save.mime, save.bytes);
    const text = game.i18n.format(save.committing ? "ISOMAP.Editor.OfflineInFlight" : "ISOMAP.Editor.Offline", { name: file });
    ui.notifications.error(text);
    void this.#deliver(save.ticket, "save:error", text);
    return false;
  }

  /**
   * Answers save `ticket`. A live reentry is retried on a later turn as an error, so the editor's
   * modal never stays pending; only a retired VM's disposal is ignored.
   */
  async #deliver(ticket, action, text) {
    try {
      while (!this.signal.aborted) {
        try {
          if (await this.#receive.call(action, ticket, text, empty, true)) return;
          if (action === "save:error") {
            console.error(`foundry-isomap | the editor ignored the outcome of save ${ticket}`);
            return;
          }
          action = "save:error";
          text = "The editor rejected the save outcome";
        } catch (error) {
          if (this.signal.aborted && error?.code === "TITAN_BROWSER_DISPOSED") return;
          if (error?.code !== "TITAN_BROWSER_REENTRY") console.error("foundry-isomap |", error);
          if (error?.code !== "TITAN_BROWSER_REENTRY" && action === "save:error") {
            this.showError(error);
            return;
          }
          action = "save:error";
          text = String(error?.message ?? error);
        }
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    } finally {
      if (this.pending === ticket) {
        this.pending = null;
        delete this.root.dataset.pending;
      }
    }
  }

  /** Downloads `bytes` as `name` through a hidden link (an object URL kept until disposal). */
  download(name, mime, bytes) {
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    this.#urls.add(url);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.hidden = true;
    // Foundry opens every other clicked link in a new tab instead (Game#_onClickHyperlink).
    link.addEventListener("click", event => event.stopPropagation());
    this.root.append(link);
    link.click();
    link.remove();
  }

  /**
   * Stops the editor: releases Foundry's held keys while the editor still has focus, then the
   * callback, listeners, VM and (before any DOM removal) its retained WebGL context.
   */
  dispose() {
    return this.#disposed ??= this.#dispose();
  }

  async #dispose() {
    // Keys pressed in the editor end without a Foundry action: release them while an element
    // that asks for keyboard focus has it.
    const keyboard = game.keyboard;
    if (keyboard?.downKeys.size) {
      if (!this.scope.contains(document.activeElement)) this.root.focus({ preventScroll: true });
      keyboard.releaseKeys({ force: false });
    }
    if (this.scope.contains(document.activeElement)) document.activeElement.blur();
    try {
      this.#receive?.release();
    } catch (error) {
      console.error("foundry-isomap |", error);
    }
    this.#controller.abort();
    if (this.#save) this.#settled(this.#save);
    this.ready = false;
    delete this.root.dataset.ready;
    try {
      await this.#instance?.dispose({ force: true });
    } catch (error) {
      if (error?.code !== "TITAN_BROWSER_DISPOSED_DIRTY") console.error("foundry-isomap |", error);
    }
    this.#instance = null;
    this.#gl?.getExtension("WEBGL_lose_context")?.loseContext();
    this.#gl = null;
    for (const url of this.#urls) URL.revokeObjectURL(url);
    this.#urls.clear();
    this.panel.remove();
    this.status.remove();
    this.alert.remove();
    this.#picker?.remove();
  }
}

/**
 * Whether Foundry can store documents now. Every `beforeunload` closes Foundry's socket transport
 * silently (engine.io `closeOnBeforeunload`), so after Stay on a leave prompt the page stays up
 * while each document write would wait forever.
 */
export function serverConnected() {
  const socket = game.socket;
  return Boolean(socket?.connected) && socket.io?.engine?.transport?.readyState === "open";
}

/** Thrown by `save.fence()` once the save settled offline; the host already reported it. */
export class OfflineSave extends Error {
  constructor() {
    super("Foundry is offline");
    this.name = "OfflineSave";
  }
}

/** The rescue file name of an offline save: the name it would have been stored under. */
function rescueName({ name, mime, facts }) {
  try {
    return assetName(facts?.kind === "map" ? "map" : "sheet", mime, name, facts?.sha256);
  } catch {
    return String(name || "isomap-save.webp").split(/[\\/]/).at(-1);
  }
}

/** Fetches `path` (a stored source) for a preload, refusing more than 64 MiB. */
export async function fetchPreload(path) {
  const response = await fetch(foundry.utils.getRoute(path));
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  if (Number(response.headers.get("Content-Length")) > MAX_FILE) throw new Error(`${path}: larger than 64 MiB`);
  const blob = await response.blob();
  if (blob.size > MAX_FILE) throw new Error(`${path}: larger than 64 MiB`);
  const name = decodeURIComponent(path.split("?")[0].split("/").at(-1));
  return new File([blob], name);
}
