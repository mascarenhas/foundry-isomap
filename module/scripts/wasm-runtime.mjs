// Shared WebAssembly runtime loader used by both the live isometric Stage and the GM-only
// off-scene `--policy` validation service. Keeps binding composition in one place without
// duplicating generated-module imports.

const WASM = new URL("../wasm/", import.meta.url);
const decoder = new TextDecoder();

const CACHE_MOUNT_PATH = "/cache";
const CACHE_OPFS_DIRECTORY = "foundry-isomap.cache";
const MAX_HYDRATED_BYTES = 160 * 1024 * 1024;
const STORAGE_START_TIMEOUT_MS = 2000;

/**
 * Error names (checked via `error?.name`, never realm-specific `instanceof`) that represent
 * storage, worker, CSP, lock, quota, wrong-kind path, hydration-cap, or unsupported-OPFS failures
 * before Wasm load.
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

/** Whether `error` is a retryable storage-start failure that occurred before Wasm load began. */
function isStorageStartupFailure(error, wasmRequested, timedOut) {
  if (wasmRequested) return false;
  if (timedOut) return true;
  if (typeof error?.code === "string" && error.code.startsWith("TITAN_BROWSER_")) return false;
  return typeof error?.name === "string" && STORAGE_FALLBACK_ERROR_NAMES.has(error.name);
}

/**
 * Loads the generated browser bindings and instantiates the `isomap` Wasm runtime with `roots`
 * (`{ canvas, textarea }`) and `customBindings` (either an object or `(bridgeModule) => object`).
 * When `atlasCache` is true in an eligible secure context, mounts an OPFS cache at `/cache` with
 * a single ephemeral (no-VFS) fallback on storage-only startup failure or a 2 s startup stall.
 */
export async function createWasmInstance(roots, customBindings, {
  onStdout,
  onStderr,
  atlasCache = false,
  maxHydratedBytes = MAX_HYDRATED_BYTES,
  storageTimeoutMs = STORAGE_START_TIMEOUT_MS,
} = {}) {
  const load = name => import(new URL(name, WASM).href);
  const [cui, panel, webgl, gpu, bridge, image] = await Promise.all([
    load("cui/cui.bindings.mjs"),
    load("cui/cui-panel.bindings.mjs"),
    load("cui/cui-webgl.bindings.mjs"),
    load("gpu/webgl.bindings.mjs"),
    load("isomap/bridge.bindings.mjs"),
    load("isomap.mjs"),
  ]);
  const generated = [cui, panel, webgl, gpu, bridge]
    .map(m => m.createGenerated(roots, { allowAmbient: m.requestedGlobalAnchors }));
  const custom = typeof customBindings === "function" ? customBindings(bridge) : customBindings;
  const composed = cui.composeBindings(generated, custom);
  const log = fn => chunk => {
    const text = (typeof chunk === "string" ? chunk : decoder.decode(chunk)).replace(/\n$/, "");
    if (text) fn?.(text);
  };
  const stdout = log(onStdout);
  const stderr = log(onStderr);
  const resolveAsset = name => new URL(name, WASM).href;

  if (atlasCache === true && canUseOpfsCache()) {
    let wasmRequested = false;
    let timedOut = false;
    let storageTimer = null;
    const locateFile = name => {
      if (typeof name === "string" && (name.endsWith(".wasm") || name.endsWith(".wasm.trace"))) {
        wasmRequested = true;
        clearTimeout(storageTimer);
        storageTimer = null;
      }
      return resolveAsset(name);
    };
    // Synchronous `create` validation errors (invalid options/vfs/bindings) propagate without retry.
    const vfsInstance = image.default({
      ...composed,
      stdout,
      stderr,
      locateFile,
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
    const initPromise = vfsInstance.initialize();
    initPromise.catch(() => {});
    const timeoutMs = Number.isFinite(storageTimeoutMs) && storageTimeoutMs > 0
      ? storageTimeoutMs
      : STORAGE_START_TIMEOUT_MS;
    const watchdogPromise = new Promise((_, reject) => {
      if (wasmRequested) return;
      storageTimer = setTimeout(() => {
        storageTimer = null;
        if (wasmRequested) return;
        timedOut = true;
        const err = new Error("OPFS storage startup timed out");
        err.name = "TimeoutError";
        reject(err);
      }, timeoutMs);
    });
    watchdogPromise.catch(() => {});

    try {
      await Promise.race([initPromise, watchdogPromise]);
      clearTimeout(storageTimer);
      storageTimer = null;
      return vfsInstance;
    } catch (error) {
      clearTimeout(storageTimer);
      storageTimer = null;
      if (!isStorageStartupFailure(error, wasmRequested, timedOut)) {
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
      try {
        await initPromise;
      } catch {
        /* settled after forced teardown */
      }
    }
  }

  const instance = image.default({
    ...composed,
    stdout,
    stderr,
    locateFile: resolveAsset,
  });
  await instance.initialize();
  return instance;
}
