// Shared WebAssembly runtime loader used by both the live isometric Stage and the GM-only
// off-scene `--policy` validation service. Keeps binding composition in one place without
// duplicating generated-module imports.

const WASM = new URL("../wasm/", import.meta.url);
const decoder = new TextDecoder();

const CACHE_MOUNT_PATH = "/cache";
const CACHE_OPFS_DIRECTORY = "foundry-isomap.cache";
const MAX_HYDRATED_BYTES = 160 * 1024 * 1024;
const STORAGE_START_TIMEOUT_MS = 2000;

const load = name => import(new URL(name, WASM).href);
const locateFile = name => new URL(name, WASM).href;
let compiled;

// A beforeunload prompt can leave the old page running whether the user chose Stay or Leave.
// Keep both VM profiles closed until fresh, intentional input in the surviving document.
let navigation;
export function navigationPending() {
  return navigation !== undefined;
}

export function suspendForNavigation(event, restore) {
  if (!navigation) {
    const controller = new AbortController();
    navigation = { controller, hidden: false };
    const options = { signal: controller.signal, capture: true };
    const resume = input => {
      if (!input.isTrusted || input.repeat || navigation.hidden || document.visibilityState !== "visible") return;
      const recover = navigation.restore;
      navigation = undefined;
      controller.abort();
      recover?.(input);
    };
    window.addEventListener("pointerdown", resume, options);
    window.addEventListener("keydown", resume, options);
    window.addEventListener("pageshow", e => {
      if (e.persisted) navigation.hidden = false;
    }, options);
  }
  if (restore) navigation.restore = restore;
  if (event.type === "pagehide") {
    navigation.hidden = true;
    if (!event.persisted) {
      navigation.controller.abort();
      navigation.restore = undefined;
    }
  }
}

/**
 * While a navigation prompt is pending, makes `restore` the recovery that the next intentional
 * input runs (in place of any earlier one). Without a pending prompt it does nothing.
 */
export function setNavigationRestore(restore) {
  if (navigation) navigation.restore = restore;
}

/** Per page, share only immutable code and trace data, never VM state, mounts or bindings. */
function compiledImage() {
  return compiled ??= load("isomap.mjs").then(async image => ({
    create: image.default,
    bundle: await image.compile({ locateFile }),
  })).catch(error => {
    compiled = undefined;
    throw error;
  });
}

/**
 * Error names (checked via `error?.name`, never realm-specific `instanceof`) that represent
 * storage, worker, CSP, lock, quota, wrong-kind path, hydration-cap, or unsupported-OPFS failures
 * before storage startup completes.
 */
const STORAGE_FALLBACK_ERROR_NAMES = new Set([
  "OPFSStoreBusyError",
  "RangeError",
  "FormatError",
  "UnknownFormatError",
  "FSError",
  "SecurityError",
  "NotAllowedError",
  "NotSupportedError",
  "NoModificationAllowedError",
  "InvalidModificationError",
  "QuotaExceededError",
  "InvalidStateError",
  "InvalidAccessError",
  "DataError",
  "DataCloneError",
  "EncodingError",
  "NetworkError",
  "NotFoundError",
  "NotReadableError",
  "TypeMismatchError",
  "AbortError",
  "UnknownError",
  "DOMException",
  "SyntaxError",
  "TypeError",
  "Error",
]);

/** Whether this browser context can attempt an OPFS-backed Titan VFS mount. */
function canUseOpfsCache() {
  return globalThis.isSecureContext === true
    && typeof globalThis.Worker === "function"
    && typeof globalThis.navigator?.storage?.getDirectory === "function";
}

/** Never retry faults from the engine or from a module's initializers. */
function isStorageStartupFailure(error, storageReady, timedOut) {
  if (storageReady) return false;
  if (timedOut) return true;
  if (typeof error?.code === "string" && error.code.startsWith("TITAN_BROWSER_")) return false;
  return typeof error?.name === "string" && STORAGE_FALLBACK_ERROR_NAMES.has(error.name);
}

/**
 * A Stage supplies panel roots and gameplay + authority bindings. The `policy` profile
 * accepts only the private authority binding and needs no DOM, graphics grants or VFS.
 * When `atlasCache` is true in an eligible secure context, mounts an OPFS cache at `/cache` with
 * a single ephemeral (no-VFS) fallback on storage-only startup failure or a 2 s startup stall.
 */
export async function createWasmInstance(roots, customBindings, {
  profile = "stage",
  signal,
  onStdout,
  onStderr,
  atlasCache = false,
  maxHydratedBytes = MAX_HYDRATED_BYTES,
  storageTimeoutMs = STORAGE_START_TIMEOUT_MS,
} = {}) {
  if (profile !== "stage" && profile !== "policy") throw new TypeError(`Unknown Wasm profile: ${profile}`);
  signal?.throwIfAborted();
  const [{ create, bundle }, authority, ...ui] = await Promise.all([
    compiledImage(),
    load("isomap/authority_host.bindings.mjs"),
    ...profile === "policy" ? [] : [
      load("cui/cui.bindings.mjs"),
      load("cui/cui-panel.bindings.mjs"),
      load("cui/cui-webgl.bindings.mjs"),
      load("gpu/webgl.bindings.mjs"),
      load("isomap/bridge.bindings.mjs"),
    ],
  ]);
  signal?.throwIfAborted();
  const generated = [authority.createGenerated()];
  for (const m of ui) generated.push(m.createGenerated(roots, { allowAmbient: m.requestedGlobalAnchors }));
  const composed = authority.composeBindings(generated, customBindings);
  const log = fn => chunk => {
    const text = (typeof chunk === "string" ? chunk : decoder.decode(chunk)).replace(/\n$/, "");
    if (text) fn?.(text);
  };
  const stdout = log(onStdout);
  const stderr = log(onStderr);
  const options = { ...bundle, ...composed, stdout, stderr, locateFile };

  // Before initialize returns the caller cannot see this owner. Forcing disposal
  // also settles the pending storage-worker request (titan#481).
  const start = owner => {
    let disposing;
    const abort = () => {
      disposing = owner.dispose({ force: true }).catch(error => {
        if (error?.code !== "TITAN_BROWSER_DISPOSED_DIRTY") console.error(error);
      });
    };
    signal?.addEventListener("abort", abort, { once: true });
    return owner.initialize().finally(() => {
      signal?.removeEventListener("abort", abort);
      return disposing;
    });
  };

  if (profile === "stage" && atlasCache && canUseOpfsCache()) {
    let storageReady = false;
    let timedOut = false;
    let storageTimer;
    // The Titan loader awaits storage.start() before invoking the imports factory. A precompiled
    // image skips locateFile for both Wasm and trace, so neither URL can mark this boundary.
    const vfsInstance = create({
      ...options,
      imports() {
        storageReady = true;
        clearTimeout(storageTimer);
        return {};
      },
      vfs: {
        mounts: {
          [CACHE_MOUNT_PATH]: {
            backend: "opfs",
            directory: CACHE_OPFS_DIRECTORY,
          },
        },
        maxHydratedBytes,
      },
    });
    const initPromise = start(vfsInstance);
    const timeoutMs = Number.isFinite(storageTimeoutMs) && storageTimeoutMs > 0
      ? storageTimeoutMs
      : STORAGE_START_TIMEOUT_MS;
    const watchdogPromise = new Promise((_, reject) => {
      if (storageReady) return;
      storageTimer = setTimeout(() => {
        storageTimer = null;
        if (storageReady) return;
        timedOut = true;
        const err = new Error("OPFS storage startup timed out");
        err.name = "TimeoutError";
        reject(err);
      }, timeoutMs);
    });
    watchdogPromise.catch(() => {});

    try {
      await Promise.race([initPromise, watchdogPromise]);
      signal?.throwIfAborted();
      clearTimeout(storageTimer);
      storageTimer = null;
      return vfsInstance;
    } catch (error) {
      clearTimeout(storageTimer);
      storageTimer = null;
      signal?.throwIfAborted();
      if (!isStorageStartupFailure(error, storageReady, timedOut)) {
        try { await vfsInstance.dispose?.(); } catch { /* best-effort cleanup */ }
        throw error;
      }
      // Force-close the failed/hung storage worker and settle both disposal and init before retrying.
      // `dispose({ force: true })` may reject with `TITAN_BROWSER_DISPOSED_DIRTY` when init was pending.
      try {
        await vfsInstance.dispose?.({ force: true });
      } catch {
        /* expected DISPOSED_DIRTY on forced storage teardown */
      }
      // Settle the original attempt before deciding whether a new VM is allowed.
      await initPromise.catch(() => {});
      signal?.throwIfAborted();
    }
  }

  const instance = create(options);
  try {
    await start(instance);
    signal?.throwIfAborted();
    return instance;
  } catch (error) {
    signal?.throwIfAborted();
    try { await instance.dispose(); } catch { /* keep original initialization error */ }
    throw error;
  }
}
