// Authenticated active-GM authority for map mutations (`foundry-isomap.mapAction` and
// `foundry-isomap.template`), validated map policy caching (8-entry LRU + single-flight +
// matching live GM stage), lazy reusable off-scene GM `--policy` Wasm service, flag readers,
// and the lightweight GM Map Features / Secret Doors dialog.
import { MODULE_ID, bundlePath } from "./scene.mjs";
import { createWasmInstance } from "./wasm-runtime.mjs";

export const DOORS_FLAG = "doors";
export const DOORS_ENCODED_FLAG = "doorsEncoded";
export const DOOR_STATES_FLAG = "doorStates";
export const FEATURES_FLAG = "features";
export const SURFACE_FLAG = "surface";
export const TEMPLATES_FLAG = "templates";

export const MAP_ACTION_QUERY = `${MODULE_ID}.mapAction`;
export const TEMPLATE_QUERY = `${MODULE_ID}.template`;

const V1_DOOR_STATES = new Set(["open", "closed", "locked"]);
const V2_DOOR_STATES = new Set(["open", "closed", "locked", "secret"]);
const TEMPLATE_KINDS = new Set(["circle", "cone", "line"]);
const MAX_TEMPLATES_PER_LEVEL = 32;
const MAX_TEMPLATES_PER_PLAYER = 8;

const QUERY_TIMEOUT_MS = 10000;
const POLICY_READ_BUDGET_MS = 6000;
const WRITE_START_DEADLINE_MS = 8000;
const POLICY_LRU_LIMIT = 8;
const MAX_PENDING_POLICY_JOBS = 16;
const POLICY_IDLE_MS = 60000;

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const RESERVED_KEYS = new Set([
  "__proto__", "constructor", "prototype", "toString", "valueOf", "hasOwnProperty",
]);
const LEGACY_ENCODED_KEY_PREFIX = "k_";
const BLINDING = ["BLIND", "BURROW"];

/** Whether `obj` has `key` as a real own enumerable property (ignores V14 non-enumerable `shimData` getters). */
function hasOwnEnumerable(obj, key) {
  return Boolean(obj && typeof obj === "object" && Object.prototype.propertyIsEnumerable.call(obj, key));
}

/** Whether a Scene/Level `changed` diff actually updated enumerable `background.src` (or cleared `background`). */
function changedBackgroundSrc(changed) {
  if (!hasOwnEnumerable(changed, "background")) return false;
  const bg = changed.background;
  if (bg === null || typeof bg !== "object") return true;
  return hasOwnEnumerable(bg, "src") || Object.keys(bg).length === 0;
}

/** Whether `value` is a safe ASCII identifier usable in new v2 flag paths. */
export function isSafeId(value) {
  return typeof value === "string" && SAFE_ID.test(value) && !RESERVED_KEYS.has(value);
}

/** Whether a legacy v1 door ID can be stored verbatim as a flat key in `flags.foundry-isomap.doors`. */
function isFlatLegacyDoorKey(value) {
  return typeof value === "string" && value.length > 0
    && !value.includes(".") && !value.startsWith("-=") && !value.startsWith("==")
    && !RESERVED_KEYS.has(value);
}

/** Encodes a non-flat legacy v1 door ID (dots, `-=`/`==`, reserved names) for `flags.foundry-isomap.doorsEncoded`. */
function encodeLegacyDoorKey(id) {
  try {
    return LEGACY_ENCODED_KEY_PREFIX + encodeURIComponent(id).replace(/\./g, "%2E");
  } catch {
    return null;
  }
}

/** Decodes a `"k_..."` key from `flags.foundry-isomap.doorsEncoded` back to its authored v1 door ID. */
function decodeLegacyDoorKey(key) {
  if (typeof key !== "string" || !key.startsWith(LEGACY_ENCODED_KEY_PREFIX)) return null;
  try {
    return decodeURIComponent(key.slice(LEGACY_ENCODED_KEY_PREFIX.length));
  } catch {
    return null;
  }
}

/** Maps a Foundry Level ID (or null/empty for level-less scenes) to a safe v2 flag key. */
export function levelFlagKey(levelId) {
  if (levelId === null || levelId === undefined || levelId === "") return "_";
  return isSafeId(levelId) ? levelId : null;
}

/** Parses a Foundry Color, hex string, or integer into a 24-bit RGB integer. */
export function parseRgb24(value, fallback = 0xffffff) {
  if (value == null) return fallback;
  if (typeof value === "object" && typeof value.valueOf === "function") {
    if (value.valid === true) return Number(value) & 0xffffff;
    value = String(value);
  }
  if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0xffffff) {
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    const m6 = /^#?([0-9a-f]{6})$/i.exec(trimmed);
    if (m6) return parseInt(m6[1], 16);
    const m3 = /^#?([0-9a-f]{3})$/i.exec(trimmed);
    if (m3) {
      const [r, g, b] = m3[1];
      return parseInt(`${r}${r}${g}${g}${b}${b}`, 16);
    }
  }
  return fallback;
}

/** Packs a color into an unsigned 32-bit `0xRRGGBBAA` integer (matching `cui.rgba`). */
export function packRGBA(value, fallbackRgb = 0xffffff, alpha = 255) {
  return (((parseRgb24(value, fallbackRgb) << 8) | (alpha & 0xff)) >>> 0);
}

/** Normalizes a color value to a strict `#rrggbb` string. */
function normalizeHexColor(value, fallback = "#ff6b35") {
  const rgb = parseRgb24(value, parseRgb24(fallback, 0xff6b35));
  return `#${rgb.toString(16).padStart(6, "0")}`;
}

/** Whether the user may not change map state right now: players cannot while the game is paused. */
export function pausedForUser(user) {
  return Boolean(game.paused) && !user?.isGM;
}

/** Legacy v1 door state overrides stored on `scene` (`doors` verbatim + `doorsEncoded` for non-flat keys). */
export function doorStates(scene) {
  const doors = {};
  const stored = scene?.getFlag?.(MODULE_ID, DOORS_FLAG);
  if (stored && typeof stored === "object") {
    for (const [id, state] of Object.entries(stored)) {
      if (!id || !V1_DOOR_STATES.has(state)) continue;
      Object.defineProperty(doors, id, {
        value: state,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  const encoded = scene?.getFlag?.(MODULE_ID, DOORS_ENCODED_FLAG);
  if (encoded && typeof encoded === "object") {
    for (const [rawKey, state] of Object.entries(encoded)) {
      if (!V1_DOOR_STATES.has(state)) continue;
      const id = decodeLegacyDoorKey(rawKey);
      if (!id || isFlatLegacyDoorKey(id)) continue;
      Object.defineProperty(doors, id, {
        value: state,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  return doors;
}

/** Level-scoped v2 door state overrides (`flags.foundry-isomap.doorStates.<levelKey>`). */
export function doorStatesV2(scene, levelId) {
  const key = levelFlagKey(levelId);
  if (!key) return {};
  const all = scene?.getFlag?.(MODULE_ID, DOOR_STATES_FLAG);
  const perLevel = all && typeof all === "object" ? all[key] : null;
  const doors = {};
  if (perLevel && typeof perLevel === "object") {
    for (const [id, state] of Object.entries(perLevel)) {
      if (isSafeId(id) && V2_DOOR_STATES.has(state)) doors[id] = state;
    }
  }
  return doors;
}

/** Level-scoped v2 feature overrides (`flags.foundry-isomap.features.<levelKey>`), preserving true/false/absent. */
export function featureOverridesV2(scene, levelId) {
  const key = levelFlagKey(levelId);
  if (!key) return {};
  const all = scene?.getFlag?.(MODULE_ID, FEATURES_FLAG);
  const perLevel = all && typeof all === "object" ? all[key] : null;
  const out = {};
  if (perLevel && typeof perLevel === "object") {
    for (const [id, active] of Object.entries(perLevel)) {
      if (isSafeId(id) && typeof active === "boolean") out[id] = active;
    }
  }
  return out;
}

/** Level-qualified support band stored on a placed Token (`flags.foundry-isomap.surface`), or "". */
export function surfaceOf(document, levelId) {
  const raw = document?.getFlag?.(MODULE_ID, SURFACE_FLAG);
  if (!raw || typeof raw !== "object") return "";
  if ((raw.levelId ?? null) !== (levelId ?? null)) return "";
  return isSafeId(raw.band) ? raw.band : "";
}

/** Whether a Token is blinded by a Foundry vision-blinding status (`Token#_getVisionBlindedStates`). */
function tokenBlinded(document) {
  const statuses = document?.actor?.statuses;
  if (!statuses?.size) return false;
  return BLINDING.some(k => {
    const id = CONFIG.specialStatusEffects?.[k];
    return id && statuses.has(id);
  });
}

/** Validates and normalizes a Titan-produced policy object into an immutable structure, or null. */
export function normalizeMapPolicy(raw) {
  if (!raw || typeof raw !== "object") return null;
  const version = raw.version;
  if (version !== 1 && version !== 2) return null;

  const bands = [];
  const bandSet = new Set();
  const rawBands = Array.isArray(raw.bands) ? raw.bands : ["base"];
  for (const b of rawBands) {
    if (!isSafeId(b)) return null;
    if (!bandSet.has(b)) {
      bandSet.add(b);
      bands.push(b);
    }
  }
  if (!bandSet.has("base")) {
    bandSet.add("base");
    bands.unshift("base");
  }

  const features = [];
  const featureMap = new Map();
  const rawFeatures = Array.isArray(raw.features) ? raw.features : [];
  for (const f of rawFeatures) {
    if (!f || typeof f !== "object") return null;
    if (!isSafeId(f.id) || featureMap.has(f.id)) return null;
    if (typeof f.active !== "boolean") return null;
    const entry = Object.freeze({
      id: f.id,
      label: typeof f.label === "string" ? f.label : "",
      active: f.active,
      gmOnly: f.gmOnly !== false,
    });
    features.push(entry);
    featureMap.set(entry.id, entry);
  }

  const doors = [];
  const doorMap = new Map();
  const rawDoors = Array.isArray(raw.doors) ? raw.doors : [];
  const allowedInitial = version >= 2 ? V2_DOOR_STATES : V1_DOOR_STATES;
  for (const d of rawDoors) {
    if (!d || typeof d !== "object") return null;
    const validId = version >= 2
      ? isSafeId(d.id)
      : (typeof d.id === "string" && d.id.length > 0);
    if (!validId || doorMap.has(d.id)) return null;
    if (!allowedInitial.has(d.initial)) return null;
    const feature = typeof d.feature === "string" ? d.feature : "";
    if (feature !== "" && !featureMap.has(feature)) return null;
    const entry = Object.freeze({
      id: d.id,
      initial: d.initial,
      feature,
      invertFeature: Boolean(d.invertFeature),
    });
    doors.push(entry);
    doorMap.set(entry.id, entry);
  }

  return Object.freeze({
    version,
    bands: Object.freeze(bands),
    bandSet,
    doors: Object.freeze(doors),
    doorMap,
    features: Object.freeze(features),
    featureMap,
  });
}

// -------------------------------------------------------------------------------------------
// Policy Cache (8-entry LRU), Matching Live GM Stage Registry, & Off-Scene --policy Service
// -------------------------------------------------------------------------------------------

/** Serialized active-GM mutation queues keyed by `sceneId\0levelKey` (v1 shares `sceneId\0`). */
const mutationQueues = new Map();

/** Completed validated map policies (LRU, max 8 entries). Values: `{ policy, sceneId, levelId, bundleSrc }`. */
const policyLRU = new Map();

/** Active single-flight off-scene policy lookups keyed by cacheKey. */
const inFlightPolicy = new Map();

/** Active callers awaiting a live or off-scene policy, aborted immediately on invalidation. */
const policyWaiters = new Set();

/** Global invalidation epoch bumped on GM handover/loss/return or global invalidation. */
let globalPolicyGen = 1;

/** Per-Scene invalidation epochs (`sceneId -> int`) so unrelated scene edits do not invalidate others. */
const scenePolicyGens = new Map();

/** Per-`(sceneId, levelId)` invalidation epochs (`sceneId\0levelId -> int`). */
const levelPolicyGens = new Map();

/** Last observed active-GM and self-authority state for GM handover/return/demotion detection. */
let lastActiveGmId = null;
let lastSelfIsGm = false;
let lastSelfIsActiveGm = false;

/** Prevents duplicate `beforeunload` registrations. */
let unloadBound = false;

/**
 * Mounted stage bundle identity for the current client (GM or Player), if any:
 * `{ sceneId, levelId, bundleSrc }`. Used to reject stale UI intents when the Level's
 * `background.src` no longer matches what the stage mounted.
 */
let mountedStage = null;

/**
 * Matching mounted live GM stage entry, if any:
 * `{ sceneId, levelId, bundleSrc, sceneGen, levelGen, policy, promise, resolve, reject, settled, invalidated }`.
 */
let liveStagePolicy = null;

/** Callback notified whenever live GM map policy changes (to refresh GM toolbar/dialog). */
let onLivePolicyUpdated = null;

function levelEpochKey(sceneId, levelId) {
  return `${sceneId}\0${levelId ?? ""}`;
}

function currentGeneration(sceneId, levelId = null) {
  const sGen = scenePolicyGens.get(sceneId) ?? 0;
  const lGen = levelPolicyGens.get(levelEpochKey(sceneId, levelId)) ?? 0;
  return `${globalPolicyGen}:${sGen}:${lGen}`;
}

function cacheKeyOf(sceneId, levelId, bundleSrc, gen) {
  return `${sceneId}\0${levelId ?? ""}\0${bundleSrc}\0${gen}`;
}

function entryMatchesTarget(entry, sceneId, levelId) {
  if (!entry) return false;
  if (sceneId === null) return true;
  if (entry.sceneId !== sceneId) return false;
  return levelId === null || (entry.levelId ?? null) === levelId;
}

function deleteMapEntriesMatching(map, sceneId, levelId = null) {
  for (const [key, entry] of [...map.entries()]) {
    if (entryMatchesTarget(entry, sceneId, levelId)) map.delete(key);
  }
}

function lruGet(key) {
  if (!policyLRU.has(key)) return null;
  const value = policyLRU.get(key);
  policyLRU.delete(key);
  policyLRU.set(key, value);
  return value;
}

function lruSet(key, policy, sceneId, levelId, bundleSrc) {
  if (!policy) return;
  if (policyLRU.has(key)) policyLRU.delete(key);
  policyLRU.set(key, { policy, sceneId, levelId: levelId ?? null, bundleSrc });
  while (policyLRU.size > POLICY_LRU_LIMIT) {
    const oldest = policyLRU.keys().next().value;
    if (oldest !== undefined) policyLRU.delete(oldest);
  }
}

function abortPolicyWaiters(sceneId, levelId, code = "stale") {
  const err = Object.assign(new Error(`policy ${code}`), { code });
  for (const waiter of [...policyWaiters]) {
    if (!entryMatchesTarget(waiter, sceneId, levelId)) continue;
    policyWaiters.delete(waiter);
    waiter.abort(err);
  }
}

function awaitPolicyPromise(promise, sceneId, levelId, deadlineAt) {
  const rem = deadlineAt - Date.now();
  if (!(rem > 0)) return Promise.reject(Object.assign(new Error("policy read timeout"), { code: "timeout" }));
  return new Promise((resolve, reject) => {
    let done = false;
    let timer = null;
    const waiter = {
      sceneId,
      levelId: levelId ?? null,
      abort(err) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        policyWaiters.delete(waiter);
        reject(err);
      },
    };
    const cleanup = () => {
      clearTimeout(timer);
      policyWaiters.delete(waiter);
    };
    timer = setTimeout(() => {
      if (done) return;
      done = true;
      cleanup();
      reject(Object.assign(new Error("policy read timeout"), { code: "timeout" }));
    }, rem);
    policyWaiters.add(waiter);
    promise.then(
      value => {
        if (done) return;
        done = true;
        cleanup();
        resolve(value);
      },
      error => {
        if (done) return;
        done = true;
        cleanup();
        reject(error);
      },
    );
  });
}

/**
 * Lazy reusable active-GM Wasm service executing `--policy` with detached `<canvas>`/`<textarea>`
 * roots (zero WebGL context, zero gameplay bindings). Runs one read at a time in a bounded queue
 * with absolute receipt deadlines.
 */
class PolicyService {
  constructor() {
    this.serviceGen = 0;
    this.starting = null;
    this.instance = null;
    this.running = null;
    this.activeJob = null;
    this.pendingJobs = [];
    this.pullResolver = null;
    this.nextRequestId = 1;
    this.idleTimer = null;
  }

  clearIdle() {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  scheduleIdle() {
    this.clearIdle();
    if (!this.instance || this.activeJob || this.pendingJobs.length > 0) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (!this.activeJob && this.pendingJobs.length === 0) this.teardown("idle");
    }, POLICY_IDLE_MS);
  }

  /** Removes and rejects any undispatched pending jobs whose absolute deadline has passed. */
  pruneExpiredPending(now = Date.now()) {
    for (let i = this.pendingJobs.length - 1; i >= 0; i--) {
      const pending = this.pendingJobs[i];
      if (pending.settled || pending.deadlineAt <= now) {
        this.pendingJobs.splice(i, 1);
        if (!pending.settled) {
          pending.settled = true;
          if (pending.timer !== null) {
            clearTimeout(pending.timer);
            pending.timer = null;
          }
          pending.reject(Object.assign(new Error("policy read timed out"), { code: "timeout" }));
        }
      }
    }
  }

  /** Enqueues one off-scene bundle policy read bounded by absolute receipt `deadlineAt`. */
  lookup(url, deadlineAt, { sceneId = null, levelId = null } = {}) {
    if (game.users.activeGM !== game.user) {
      return {
        job: null,
        promise: Promise.reject(Object.assign(new Error("no active GM"), { code: "noGM" })),
      };
    }
    const now = Date.now();
    const rem = deadlineAt - now;
    if (!(rem > 0)) {
      return {
        job: null,
        promise: Promise.reject(Object.assign(new Error("policy read timed out"), { code: "timeout" })),
      };
    }
    this.pruneExpiredPending(now);
    if (this.pendingJobs.length >= MAX_PENDING_POLICY_JOBS) {
      return {
        job: null,
        promise: Promise.reject(Object.assign(new Error("policy queue full"), { code: "denied" })),
      };
    }
    this.clearIdle();
    let job = null;
    const promise = new Promise((resolve, reject) => {
      job = {
        id: this.nextRequestId++,
        url,
        sceneId,
        levelId: levelId ?? null,
        deadlineAt,
        resolve,
        reject,
        settled: false,
        timer: null,
        dispatched: false,
      };
      // Arm expiry immediately from GM receipt so queued jobs expire even before dequeue.
      job.timer = setTimeout(() => this.cancelJob(job, "timeout"), rem);
      this.pendingJobs.push(job);
      this.pump();
    });
    return { job, promise };
  }

  /** Extends an unsettled job's deadline (capped externally by caller) and reschedules its timer. */
  extendJobDeadline(job, newDeadlineAt) {
    if (!job || job.settled || !(newDeadlineAt > job.deadlineAt)) return;
    job.deadlineAt = newDeadlineAt;
    clearTimeout(job.timer);
    const rem = Math.max(1, job.deadlineAt - Date.now());
    job.timer = setTimeout(() => this.cancelJob(job, "timeout"), rem);
  }

  /** Cancels one queued or active job; tears down the active service if it was running. */
  cancelJob(job, code = "cancelled") {
    if (!job || job.settled) return;
    job.settled = true;
    if (job.timer !== null) {
      clearTimeout(job.timer);
      job.timer = null;
    }
    const err = Object.assign(new Error(`policy read ${code}`), { code });
    if (this.activeJob === job) {
      this.activeJob = null;
      job.reject(err);
      // Detach and tear down stuck/cancelled service so late replies are ignored and next job gets a fresh instance.
      this.teardown(code, false);
      this.pump();
    } else {
      const idx = this.pendingJobs.indexOf(job);
      if (idx !== -1) this.pendingJobs.splice(idx, 1);
      job.reject(err);
      if (!this.activeJob && this.pendingJobs.length === 0) this.scheduleIdle();
    }
  }

  /** Cancels queued/active jobs matching `(sceneId, levelId)` without disturbing unrelated scenes. */
  cancelMatching(sceneId, levelId = null) {
    const err = Object.assign(new Error("policy source invalidated"), { code: "stale" });
    for (let i = this.pendingJobs.length - 1; i >= 0; i--) {
      const pending = this.pendingJobs[i];
      if (!entryMatchesTarget(pending, sceneId, levelId)) continue;
      this.pendingJobs.splice(i, 1);
      if (!pending.settled) {
        pending.settled = true;
        if (pending.timer !== null) {
          clearTimeout(pending.timer);
          pending.timer = null;
        }
        pending.reject(err);
      }
    }
    if (this.activeJob && entryMatchesTarget(this.activeJob, sceneId, levelId)) {
      const active = this.activeJob;
      this.activeJob = null;
      if (!active.settled) {
        active.settled = true;
        if (active.timer !== null) {
          clearTimeout(active.timer);
          active.timer = null;
        }
        active.reject(err);
      }
      this.teardown("invalidated", false);
      this.pump();
    } else if (!this.activeJob && this.pendingJobs.length === 0) {
      this.scheduleIdle();
    }
  }

  async ensureStarted() {
    if (this.instance && this.running) return this.serviceGen;
    if (this.starting) return this.starting;
    const gen = ++this.serviceGen;
    this.starting = (async () => {
      const roots = {
        canvas: document.createElement("canvas"),
        textarea: document.createElement("textarea"),
      };
      const buildBindings = bridgeMod => {
        const required = bridgeMod?.requiredCustomBindings ?? [];
        const bindings = {};
        for (const name of required) {
          bindings[name] = () => {
            throw new Error(`policy service forbids gameplay binding: ${name}`);
          };
        }
        bindings.nextPolicyRequest = () => this.takeNextRequest(gen);
        bindings.setMapPolicy = json => this.onPolicyResult(gen, json);
        bindings.notify = () => {};
        bindings.localize = key => String(key ?? "");
        bindings.publish = () => {};
        return bindings;
      };
      const instance = await createWasmInstance(roots, buildBindings, {
        onStderr: text => console.error(`${MODULE_ID} | policy | ${text}`),
        atlasCache: false,
      });
      if (gen !== this.serviceGen) {
        try { await instance.dispose?.(); } catch { /* best-effort teardown */ }
        throw Object.assign(new Error("policy service superseded"), { code: "cancelled" });
      }
      this.instance = instance;
      this.running = Promise.resolve(instance.run(["--policy"])).then(
        () => {
          if (gen === this.serviceGen) this.onProcessExit(gen, new Error("policy service exited"));
        },
        error => {
          if (gen === this.serviceGen) this.onProcessExit(gen, error);
        },
      );
      return gen;
    })();
    try {
      return await this.starting;
    } finally {
      this.starting = null;
    }
  }

  /** Called by Wasm `--policy` loop awaiting the next `{request, url}` job (or `""` shutdown). */
  takeNextRequest(gen) {
    if (gen !== this.serviceGen) return Promise.resolve("");
    if (this.activeJob && !this.activeJob.settled && !this.activeJob.dispatched) {
      if (Date.now() >= this.activeJob.deadlineAt) {
        this.cancelJob(this.activeJob, "timeout");
        return Promise.resolve("");
      }
      this.activeJob.dispatched = true;
      return Promise.resolve(JSON.stringify({ request: this.activeJob.id, url: this.activeJob.url }));
    }
    return new Promise(resolve => {
      this.pullResolver = { gen, resolve };
    });
  }

  /** Called by Wasm `--policy` loop with `{request, policy, error?}` JSON. */
  onPolicyResult(gen, json) {
    if (gen !== this.serviceGen) return;
    let parsed;
    try {
      parsed = JSON.parse(json);
    } catch {
      return;
    }
    const job = this.activeJob;
    if (!job || job.settled || parsed?.request !== job.id) return;
    this.activeJob = null;
    if (job.timer !== null) {
      clearTimeout(job.timer);
      job.timer = null;
    }
    job.settled = true;
    if (Date.now() > job.deadlineAt) {
      job.reject(Object.assign(new Error("policy read timed out"), { code: "timeout" }));
      this.pump();
      return;
    }
    const policy = parsed?.policy ? normalizeMapPolicy(parsed.policy) : null;
    if (policy) {
      job.resolve(policy);
    } else {
      job.reject(Object.assign(new Error(parsed?.error || "invalid map policy"), { code: "denied" }));
    }
    this.pump();
  }

  onProcessExit(gen, error) {
    if (gen !== this.serviceGen) return;
    const job = this.activeJob;
    this.activeJob = null;
    if (job && !job.settled) {
      if (job.timer !== null) {
        clearTimeout(job.timer);
        job.timer = null;
      }
      job.settled = true;
      job.reject(error);
    }
    const instance = this.instance;
    this.instance = null;
    this.running = null;
    if (this.pullResolver?.gen === gen) {
      const r = this.pullResolver.resolve;
      this.pullResolver = null;
      r("");
    }
    Promise.resolve(instance?.dispose?.()).catch(() => {});
    if (this.pendingJobs.length > 0) this.pump();
  }

  pump() {
    if (this.activeJob) return;
    this.pruneExpiredPending();
    const job = this.pendingJobs.shift();
    if (!job) {
      this.scheduleIdle();
      return;
    }
    this.clearIdle();
    this.activeJob = job;

    this.ensureStarted().then(gen => {
      if (this.activeJob !== job || job.settled || job.dispatched || gen !== this.serviceGen) return;
      if (Date.now() >= job.deadlineAt) {
        this.cancelJob(job, "timeout");
        return;
      }
      if (this.pullResolver && this.pullResolver.gen === gen) {
        const resolve = this.pullResolver.resolve;
        this.pullResolver = null;
        job.dispatched = true;
        resolve(JSON.stringify({ request: job.id, url: job.url }));
      }
    }, error => {
      if (this.activeJob === job && !job.settled) {
        this.activeJob = null;
        if (job.timer !== null) {
          clearTimeout(job.timer);
          job.timer = null;
        }
        job.settled = true;
        job.reject(error);
      }
      this.pump();
    });
  }

  teardown(reason = "dispose", rejectPending = true) {
    this.clearIdle();
    const err = Object.assign(new Error(`policy service ${reason}`), { code: reason });
    this.serviceGen++;
    this.starting = null;
    if (this.pullResolver) {
      const resolve = this.pullResolver.resolve;
      this.pullResolver = null;
      resolve("");
    }
    const active = this.activeJob;
    this.activeJob = null;
    if (active && !active.settled) {
      if (active.timer !== null) {
        clearTimeout(active.timer);
        active.timer = null;
      }
      active.settled = true;
      active.reject(err);
    }
    if (rejectPending) {
      while (this.pendingJobs.length > 0) {
        const pending = this.pendingJobs.shift();
        if (!pending.settled) {
          if (pending.timer !== null) {
            clearTimeout(pending.timer);
            pending.timer = null;
          }
          pending.settled = true;
          pending.reject(err);
        }
      }
    }
    const instance = this.instance;
    const running = this.running;
    this.instance = null;
    this.running = null;
    if (instance || running) {
      Promise.resolve().finally(async () => {
        try { await instance?.dispose?.(); } catch { /* ignore */ }
        try { await running; } catch { /* ignore */ }
      }).catch(() => {});
    }
  }
}

const policyService = new PolicyService();

/** Registers the client's currently mounted Stage bundle identity (GM or Player). */
export function registerMountedStage(sceneId, levelId, bundleSrc) {
  if (!sceneId || !bundleSrc) return null;
  const entry = { sceneId, levelId: levelId ?? null, bundleSrc };
  mountedStage = entry;
  return entry;
}

/** Releases a previously registered mounted Stage identity on unmount/failure. */
export function releaseMountedStage(entry) {
  if (entry && mountedStage === entry) mountedStage = null;
}

/** Whether a live GM stage policy entry still matches its live Scene/Level source and epochs. */
function isLiveEntryValid(entry) {
  if (!entry || entry.invalidated) return false;
  const scene = game.scenes?.get?.(entry.sceneId);
  if (!scene) return false;
  if (currentBundleSrc(scene, entry.levelId) !== entry.bundleSrc) return false;
  if ((scenePolicyGens.get(entry.sceneId) ?? 0) !== entry.sceneGen) return false;
  if ((levelPolicyGens.get(levelEpochKey(entry.sceneId, entry.levelId)) ?? 0) !== entry.levelGen) return false;
  return true;
}

/** Invalidates, rejects, and clears a retained live GM stage policy entry. */
function invalidateLiveStageEntry(entry, code = "stale") {
  if (!entry) return;
  entry.invalidated = true;
  entry.policy = null;
  if (!entry.settled) {
    entry.settled = true;
    entry.reject(Object.assign(new Error(`live stage ${code}`), { code }));
  }
  if (liveStagePolicy === entry) {
    liveStagePolicy = null;
    onLivePolicyUpdated?.(null);
  }
  if (featuresDialogTarget && entryMatchesTarget(featuresDialogTarget, entry.sceneId, entry.levelId)) {
    closeMapFeaturesDialog();
  }
}

/** Registers a newly mounted live GM stage so matching queries await its policy instead of spawning a second Wasm instance. */
export function registerLiveStagePolicy(sceneId, levelId, bundleSrc) {
  if (!game.user?.isGM || !sceneId || !bundleSrc) return null;
  // Clear any older cached policy for this (scene, level) so a pending live mount is never bypassed by stale cache.
  deleteMapEntriesMatching(policyLRU, sceneId, levelId ?? null);
  if (liveStagePolicy) {
    invalidateLiveStageEntry(liveStagePolicy, "unmounted");
  }
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  // Prevent unhandledrejection if no query is awaiting this promise when it rejects on unmount/failure.
  promise.catch(() => {});
  const entry = {
    sceneId,
    levelId: levelId ?? null,
    bundleSrc,
    sceneGen: scenePolicyGens.get(sceneId) ?? 0,
    levelGen: levelPolicyGens.get(levelEpochKey(sceneId, levelId)) ?? 0,
    policy: null,
    promise,
    resolve,
    reject,
    settled: false,
    invalidated: false,
  };
  liveStagePolicy = entry;
  return entry;
}

/** Receives private `setMapPolicy(json)` from the live Stage (GM only; ignored for non-GM). */
export function receiveLiveStagePolicy(entry, json) {
  if (!game.user?.isGM || !entry || liveStagePolicy !== entry) return;
  if (!isLiveEntryValid(entry)) {
    invalidateLiveStageEntry(entry, "stale");
    return;
  }
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    return;
  }
  if (parsed?.request !== 0) return;
  const policy = parsed?.policy ? normalizeMapPolicy(parsed.policy) : null;
  if (!policy) {
    invalidateLiveStageEntry(entry, "denied");
    return;
  }
  if (!isLiveEntryValid(entry)) {
    invalidateLiveStageEntry(entry, "stale");
    return;
  }
  entry.policy = policy;
  if (game.users.activeGM === game.user) {
    const gen = currentGeneration(entry.sceneId, entry.levelId);
    lruSet(cacheKeyOf(entry.sceneId, entry.levelId, entry.bundleSrc, gen),
      policy, entry.sceneId, entry.levelId, entry.bundleSrc);
  }
  if (!entry.settled) {
    entry.settled = true;
    entry.resolve(policy);
  }
  onLivePolicyUpdated?.(policy);
}

/** Rejects and clears a live GM stage policy entry on unmount or mount failure. */
export function releaseLiveStagePolicy(entry, code = "unmounted") {
  if (!entry) return;
  invalidateLiveStageEntry(entry, code);
}

/** Returns the current live GM stage's validated policy (for GM toolbar/dialog), or null. */
export function getLiveMapPolicy() {
  if (!game.user?.isGM || !liveStagePolicy) return null;
  if (!isLiveEntryValid(liveStagePolicy)) {
    invalidateLiveStageEntry(liveStagePolicy, "stale");
    return null;
  }
  return liveStagePolicy.policy ?? null;
}

/** Whether the live GM stage has a v2 map defining features or authored secret doors. */
export function hasLiveMapControls() {
  const policy = getLiveMapPolicy();
  if (!policy || policy.version < 2) return false;
  return policy.features.length > 0 || policy.doors.some(d => d.initial === "secret");
}

/**
 * Invalidates cached, in-flight, and matching live policies scoped to `(sceneId, levelId)`
 * (or globally when `sceneId === null`), aborting matching waiters and optionally tearing down
 * the off-scene `--policy` service.
 */
export function invalidatePolicies(sceneId = null, {
  levelId = null,
  disposeService = false,
  keepLiveStage = false,
} = {}) {
  if (sceneId === null) {
    globalPolicyGen++;
    policyLRU.clear();
    inFlightPolicy.clear();
    abortPolicyWaiters(null, null, "invalidated");
    if (liveStagePolicy && (!keepLiveStage || !isLiveEntryValid(liveStagePolicy))) {
      invalidateLiveStageEntry(liveStagePolicy, "invalidated");
    }
    if (disposeService) {
      policyService.teardown("invalidated", true);
    } else {
      policyService.cancelMatching(null, null);
    }
    return;
  }

  const targetLevel = levelId ?? null;
  if (targetLevel !== null) {
    const lKey = levelEpochKey(sceneId, targetLevel);
    levelPolicyGens.set(lKey, (levelPolicyGens.get(lKey) ?? 0) + 1);
  } else {
    scenePolicyGens.set(sceneId, (scenePolicyGens.get(sceneId) ?? 0) + 1);
  }
  deleteMapEntriesMatching(policyLRU, sceneId, targetLevel);
  deleteMapEntriesMatching(inFlightPolicy, sceneId, targetLevel);
  abortPolicyWaiters(sceneId, targetLevel, "stale");
  if (liveStagePolicy && entryMatchesTarget(liveStagePolicy, sceneId, targetLevel)) {
    invalidateLiveStageEntry(liveStagePolicy, "stale");
  } else if (featuresDialogTarget && entryMatchesTarget(featuresDialogTarget, sceneId, targetLevel)) {
    closeMapFeaturesDialog();
  }
  if (disposeService) {
    policyService.teardown("invalidated", true);
  } else {
    policyService.cancelMatching(sceneId, targetLevel);
  }
}

/** Detects any cached, in-flight, or live entry on `scene` whose effective `background.src` drifted. */
function driftedTargetsForScene(scene, levelId = null) {
  if (!scene?.id) return [];
  const drifted = new Set();
  const check = entry => {
    if (!entry || !entryMatchesTarget(entry, scene.id, levelId)) return;
    if (currentBundleSrc(scene, entry.levelId) !== entry.bundleSrc) {
      drifted.add(entry.levelId ?? null);
    }
  };
  check(liveStagePolicy);
  for (const entry of policyLRU.values()) check(entry);
  for (const entry of inFlightPolicy.values()) check(entry);
  return [...drifted];
}

/** Subscribes a callback invoked whenever live GM policy changes. */
export function setLivePolicyListener(fn) {
  onLivePolicyUpdated = fn;
}

// -------------------------------------------------------------------------------------------
// Caller Authorization, Shared Queue, Policy Pre-Lock Resolution, and Mutation Executors
// -------------------------------------------------------------------------------------------

/** Serializes mutations on `queueKey` with a settled tail (zero unhandled rejections). */
function enqueueMutation(queueKey, fn) {
  const prev = mutationQueues.get(queueKey) ?? Promise.resolve();
  const next = prev.then(fn);
  const tail = next.then(() => {}, () => {}).finally(() => {
    if (mutationQueues.get(queueKey) === tail) mutationQueues.delete(queueKey);
  });
  mutationQueues.set(queueKey, tail);
  return next;
}

/**
 * Authorizes `user` to perform a map/template operation on `(scene, levelId)`.
 * Mirrors Foundry V14 `SceneNavigation` (`scene-navigation.mjs:86`),
 * `Scene#_getAvailableLevels` (`scene.mjs:459-471`), and `Canvas._determineInitialLevel`
 * (`board.mjs:1421-1435`), and always checks the requested Level's own bundle source.
 */
export function authorizeCaller(scene, levelId, user) {
  if (!(user instanceof foundry.documents.User)) return { ok: false, code: "denied" };
  if (pausedForUser(user)) return { ok: false, code: "paused" };
  if (!scene) return { ok: false, code: "denied" };
  if (!scene.canUserModify?.(game.user, "update")) return { ok: false, code: "denied" };

  const canAccessScene = user.isGM
    || scene.active
    || (scene.navigation && scene.testUserPermission(user, CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED));
  if (!canAccessScene) return { ok: false, code: "denied" };

  const hasLevels = (scene.levels?.size ?? 0) > 0;
  if (hasLevels) {
    if (typeof levelId !== "string" || !scene.levels.has(levelId)) return { ok: false, code: "denied" };
    const level = scene.levels.get(levelId);
    const bundleSrc = level?.background?.src ?? "";
    const path = bundlePath(bundleSrc);
    if (path === null) return { ok: false, code: "denied" };
    if (!user.isGM && scene.tokenVision) {
      const available = new Set();
      for (const token of scene.tokens) {
        if (!token.testUserPermission(user, CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER)) continue;
        const tokLevel = scene.levels.get(token._source?.level);
        if (tokLevel) available.add(tokLevel.id);
      }
      if (available.size > 0) {
        if (!available.has(level.id)) return { ok: false, code: "denied" };
      } else {
        const initialId = scene.initialLevel?.id ?? scene.firstLevel?.id ?? null;
        if (level.id !== initialId) return { ok: false, code: "denied" };
      }
    }
    return { ok: true, level, levelId: level.id, bundleSrc, bundlePath: path };
  }

  if (levelId !== null && levelId !== "" && levelId !== undefined) return { ok: false, code: "denied" };
  const bundleSrc = scene.background?.src ?? "";
  const path = bundlePath(bundleSrc);
  if (path === null) return { ok: false, code: "denied" };
  return { ok: true, level: null, levelId: null, bundleSrc, bundlePath: path };
}

/** Whether `user` has an owned, located, sight-enabled (non-blinded) token on `(scene, level)`. */
function playerHasSightOnLevel(scene, level, user) {
  if (user.isGM || !scene.tokenVision) return true;
  for (const token of scene.tokens) {
    if (!token.testUserPermission(user, CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER)) continue;
    if (level) {
      const located = typeof token.locatedInLevel === "function"
        ? token.locatedInLevel(level)
        : ((token._source?.level ?? null) === level.id);
      if (!located) continue;
    }
    if (!token.sight?.enabled || token.sight.visionMode === "blindness" || tokenBlinded(token)) continue;
    return true;
  }
  return false;
}

/** Resolves the current authoritative bundleSrc of `(scene, levelId)`, or null. */
function currentBundleSrc(scene, levelId) {
  if (!scene) return null;
  if ((scene.levels?.size ?? 0) > 0) {
    const level = typeof levelId === "string" ? scene.levels.get(levelId) : null;
    return level?.background?.src ?? null;
  }
  return scene.background?.src ?? null;
}

/** Resolves the validated Titan map policy for `(scene, auth)` OUTSIDE any write lock, within absolute receipt budget. */
async function resolveMapPolicy(scene, auth, receivedAt) {
  if (game.users.activeGM !== game.user) {
    return { ok: false, code: "noGM" };
  }
  const deadlineAt = receivedAt + POLICY_READ_BUDGET_MS;
  if (Date.now() >= deadlineAt) {
    return { ok: false, code: "timeout" };
  }
  const gen = currentGeneration(scene.id, auth.levelId);
  const key = cacheKeyOf(scene.id, auth.levelId, auth.bundleSrc, gen);

  // Matching live GM stage ALWAYS takes precedence over cached entries so pending live mounts
  // and freshly mounted bundles are never bypassed by stale cache.
  const live = liveStagePolicy;
  if (live && live.sceneId === scene.id && (live.levelId ?? null) === (auth.levelId ?? null)) {
    if (!isLiveEntryValid(live)) {
      invalidateLiveStageEntry(live, "stale");
    } else if (live.bundleSrc === auth.bundleSrc) {
      if (live.policy) {
        lruSet(key, live.policy, scene.id, auth.levelId, auth.bundleSrc);
        return { ok: true, policy: live.policy, generation: gen };
      }
      if (live.settled) return { ok: false, code: "denied" };
      try {
        const policy = await awaitPolicyPromise(live.promise, scene.id, auth.levelId, deadlineAt);
        if (game.users.activeGM !== game.user) return { ok: false, code: "noGM" };
        if (Date.now() > deadlineAt) return { ok: false, code: "timeout" };
        if (policy && currentGeneration(scene.id, auth.levelId) === gen
            && game.scenes.get(scene.id) === scene
            && currentBundleSrc(scene, auth.levelId) === auth.bundleSrc
            && isLiveEntryValid(live)) {
          lruSet(key, policy, scene.id, auth.levelId, auth.bundleSrc);
          return { ok: true, policy, generation: gen };
        }
        return { ok: false, code: "denied" };
      } catch (error) {
        if (game.users.activeGM !== game.user) return { ok: false, code: "noGM" };
        // Only fall back to the off-scene service if the GM switched away mid-load while source/gen/budget remain valid.
        const canFallback = error?.code === "unmounted"
          && Date.now() < deadlineAt
          && currentGeneration(scene.id, auth.levelId) === gen
          && game.scenes.get(scene.id) === scene
          && currentBundleSrc(scene, auth.levelId) === auth.bundleSrc;
        if (!canFallback) {
          return { ok: false, code: error?.code === "timeout" ? "timeout" : "denied" };
        }
      }
    }
  }

  // Off-scene (or no matching live mount): consult LRU cache before spawning/querying `--policy`.
  const cached = lruGet(key);
  if (cached && currentBundleSrc(scene, auth.levelId) === auth.bundleSrc
      && game.users.activeGM === game.user) {
    return { ok: true, policy: cached.policy, generation: gen };
  }

  if (Date.now() >= deadlineAt) {
    return { ok: false, code: "timeout" };
  }

  // Single-flight off-scene lookup through the lazy reusable GM --policy service.
  let shared = inFlightPolicy.get(key);
  if (!shared) {
    const url = new URL(foundry.utils.getRoute(auth.bundlePath), location.href).href;
    const startedAt = Date.now();
    const { job, promise: lookupPromise } = policyService.lookup(url, deadlineAt, {
      sceneId: scene.id,
      levelId: auth.levelId,
    });
    const entry = {
      sceneId: scene.id,
      levelId: auth.levelId ?? null,
      bundleSrc: auth.bundleSrc,
      gen,
      startedAt,
      deadlineAt,
      job,
      waiters: new Set(),
      settled: false,
      promise: null,
    };
    entry.promise = lookupPromise.then(policy => {
      entry.settled = true;
      if (Date.now() <= entry.deadlineAt
          && currentGeneration(scene.id, auth.levelId) === gen
          && game.users.activeGM === game.user
          && game.scenes.get(scene.id) === scene
          && currentBundleSrc(scene, auth.levelId) === auth.bundleSrc) {
        lruSet(key, policy, scene.id, auth.levelId, auth.bundleSrc);
        return policy;
      }
      throw Object.assign(new Error("stale policy source"), { code: "stale" });
    }, error => {
      entry.settled = true;
      throw error;
    }).finally(() => {
      entry.settled = true;
      if (inFlightPolicy.get(key) === entry) inFlightPolicy.delete(key);
    });
    // Prevent unhandledrejection when caller times out before shared settles.
    entry.promise.catch(() => {});
    inFlightPolicy.set(key, entry);
    shared = entry;
  } else if (!shared.settled && shared.job) {
    const capped = Math.min(deadlineAt, shared.startedAt + POLICY_READ_BUDGET_MS);
    if (capped > shared.deadlineAt) {
      shared.deadlineAt = capped;
      policyService.extendJobDeadline(shared.job, capped);
    }
  }

  const waiterToken = { deadlineAt };
  shared.waiters.add(waiterToken);
  try {
    const policy = await awaitPolicyPromise(shared.promise, scene.id, auth.levelId, deadlineAt);
    if (game.users.activeGM !== game.user) return { ok: false, code: "noGM" };
    if (Date.now() > deadlineAt) return { ok: false, code: "timeout" };
    if (currentGeneration(scene.id, auth.levelId) !== gen
        || game.scenes.get(scene.id) !== scene
        || currentBundleSrc(scene, auth.levelId) !== auth.bundleSrc) {
      return { ok: false, code: "denied" };
    }
    return { ok: true, policy, generation: gen };
  } catch (error) {
    if (game.users.activeGM !== game.user) return { ok: false, code: "noGM" };
    return { ok: false, code: error?.code === "timeout" ? "timeout" : "denied" };
  } finally {
    shared.waiters.delete(waiterToken);
    if (!shared.settled && shared.waiters.size === 0 && shared.job) {
      policyService.cancelJob(shared.job, "timeout");
    }
  }
}

/** Computes effective boolean state for every authored v2 feature on `(scene, levelId)`. */
export function effectiveFeatureStates(scene, levelId, policy) {
  const states = {};
  if (!policy || policy.version < 2) return states;
  for (const f of policy.features) states[f.id] = f.active;
  const overrides = featureOverridesV2(scene, levelId);
  for (const [id, active] of Object.entries(overrides)) {
    if (policy.featureMap.has(id)) states[id] = active;
  }
  return states;
}

/** Whether a feature-gated map element (`{feature, invertFeature}`) is currently active. */
export function isGateActive(gate, featureStates) {
  if (!gate?.feature) return true;
  const active = Boolean(featureStates[gate.feature]);
  return gate.invertFeature ? !active : active;
}

/** Effective state of an authored door on `(scene, levelId)`. */
export function effectiveDoorState(scene, levelId, policy, door) {
  if (!door) return null;
  const overrides = policy.version >= 2
    ? doorStatesV2(scene, levelId)
    : doorStates(scene);
  return Object.prototype.hasOwnProperty.call(overrides, door.id)
    ? overrides[door.id]
    : door.initial;
}

/**
 * Validates and executes one `foundry-isomap.mapAction` (`door`, `feature`, `resetFeature`)
 * on the active GM: resolves policy BEFORE acquiring the write queue, then re-validates inside.
 */
export async function handleMapAction(request, user) {
  const receivedAt = Date.now();
  if (game.users.activeGM !== game.user) return { ok: false, code: "noGM" };
  const callerId = user?.id;
  if (!(user instanceof foundry.documents.User) || !callerId) return { ok: false, code: "denied" };

  const op = request?.op;
  if (op !== "door" && op !== "feature" && op !== "resetFeature") return { ok: false, code: "denied" };
  if ((op === "feature" || op === "resetFeature") && !user.isGM) return { ok: false, code: "denied" };

  const sceneId = typeof request?.scene === "string" ? request.scene : "";
  const reqLevelId = request?.levelId ?? null;
  const scene0 = sceneId ? game.scenes.get(sceneId) : null;
  const auth0 = authorizeCaller(scene0, reqLevelId, user);
  if (!auth0.ok) return { ok: false, code: auth0.code };
  if (request?.bundleSrc !== undefined
      && (typeof request.bundleSrc !== "string" || request.bundleSrc !== auth0.bundleSrc)) {
    return { ok: false, code: "denied" };
  }

  // Pre-lock policy lookup (outside per-Scene mutation queue, bounded by 6s from receipt).
  const polRes = await resolveMapPolicy(scene0, auth0, receivedAt);
  if (!polRes.ok) return { ok: false, code: polRes.code };
  const { policy, generation: expectedGen } = polRes;
  const expectedSrc = auth0.bundleSrc;
  const queueKey = policy.version >= 2 ? `${scene0.id}\0${auth0.levelId ?? ""}` : `${scene0.id}\0`;

  return enqueueMutation(queueKey, async () => {
    if (Date.now() - receivedAt > WRITE_START_DEADLINE_MS) return { ok: false, code: "timeout" };
    if (game.users.activeGM !== game.user) return { ok: false, code: "noGM" };

    // Re-resolve live User, Scene, Level, authorization, and bundle identity inside the lock.
    const liveUser = game.users.get(callerId);
    const scene = game.scenes.get(sceneId);
    const auth = authorizeCaller(scene, reqLevelId, liveUser);
    if (!auth.ok) return { ok: false, code: auth.code };
    if (auth.bundleSrc !== expectedSrc || currentGeneration(scene.id, auth.levelId) !== expectedGen) {
      return { ok: false, code: "denied" };
    }

    const lKey = levelFlagKey(auth.levelId);
    if (policy.version >= 2 && !lKey) return { ok: false, code: "denied" };

    if (op === "feature") {
      if (!liveUser.isGM || policy.version < 2) return { ok: false, code: "denied" };
      const id = request.id;
      if (!isSafeId(id) || typeof request.active !== "boolean") return { ok: false, code: "denied" };
      const feat = policy.featureMap.get(id);
      if (!feat) return { ok: false, code: "denied" };
      const path = `flags.${MODULE_ID}.${FEATURES_FLAG}.${lKey}.${id}`;
      const value = request.active === feat.active
        ? new foundry.data.operators.ForcedDeletion()
        : request.active;
      await scene.update({ [path]: value });
      return { ok: true };
    }

    if (op === "resetFeature") {
      if (!liveUser.isGM || policy.version < 2) return { ok: false, code: "denied" };
      const id = request.id ?? "";
      if (id === "") {
        const path = `flags.${MODULE_ID}.${FEATURES_FLAG}.${lKey}`;
        await scene.update({ [path]: new foundry.data.operators.ForcedDeletion() });
        return { ok: true };
      }
      if (!isSafeId(id) || !policy.featureMap.has(id)) return { ok: false, code: "denied" };
      const path = `flags.${MODULE_ID}.${FEATURES_FLAG}.${lKey}.${id}`;
      await scene.update({ [path]: new foundry.data.operators.ForcedDeletion() });
      return { ok: true };
    }

    // op === "door"
    const id = request.id;
    const targetState = request.state;
    const expected = typeof request.expected === "string" ? request.expected : "";
    if (typeof id !== "string" || typeof targetState !== "string") return { ok: false, code: "denied" };
    const door = policy.doorMap.get(id);
    if (!door) return { ok: false, code: "denied" };

    if (policy.version >= 2) {
      const featureStates = effectiveFeatureStates(scene, auth.levelId, policy);
      if (!isGateActive(door, featureStates)) return { ok: false, code: "denied" };
    }

    const currentState = effectiveDoorState(scene, auth.levelId, policy, door);

    // Non-GM must never distinguish an unrevealed secret from an unknown door.
    if (!liveUser.isGM && currentState === "secret") return { ok: false, code: "denied" };

    // Validate expected current state against authoritative state to reject stale races.
    if (expected !== "" && expected !== currentState) {
      return { ok: false, code: liveUser.isGM ? "stale" : "denied" };
    }

    if (liveUser.isGM) {
      const allowedTargets = policy.version >= 2 ? V2_DOOR_STATES : V1_DOOR_STATES;
      if (!allowedTargets.has(targetState)) return { ok: false, code: "denied" };
      if (currentState === "secret" && targetState !== "closed") return { ok: false, code: "denied" };
      if (targetState === "secret" && (policy.version < 2 || door.initial !== "secret")) {
        return { ok: false, code: "denied" };
      }
    } else {
      if (currentState !== "open" && currentState !== "closed") return { ok: false, code: "denied" };
      const toggled = currentState === "open" ? "closed" : "open";
      if (targetState !== toggled) return { ok: false, code: "denied" };
      if (!playerHasSightOnLevel(scene, auth.level, liveUser)) return { ok: false, code: "denied" };
    }

    if (targetState === currentState) return { ok: true, state: currentState };

    if (policy.version >= 2) {
      const path = `flags.${MODULE_ID}.${DOOR_STATES_FLAG}.${lKey}.${id}`;
      const value = targetState === door.initial
        ? new foundry.data.operators.ForcedDeletion()
        : targetState;
      await scene.update({ [path]: value });
    } else if (isFlatLegacyDoorKey(id)) {
      await scene.update({ flags: { [MODULE_ID]: { [DOORS_FLAG]: { [id]: targetState } } } });
    } else {
      const storageKey = encodeLegacyDoorKey(id);
      if (!storageKey) return { ok: false, code: "denied" };
      await scene.update({ flags: { [MODULE_ID]: { [DOORS_ENCODED_FLAG]: { [storageKey]: targetState } } } });
    }
    return { ok: true, state: targetState };
  });
}

/**
 * Validates and applies one `foundry-isomap.template` mutation (`add`, `delete`, `clear`).
 * On v2 templates specifying a non-empty `surface` band, resolves and validates against GM policy
 * outside the write lock, then re-checks inside the per-`(scene, level)` queue.
 */
export async function handleTemplateAction(request, user) {
  const receivedAt = Date.now();
  if (game.users.activeGM !== game.user) return { ok: false, code: "noGM" };
  const callerId = user?.id;
  if (!(user instanceof foundry.documents.User) || !callerId) return { ok: false, code: "denied" };

  const op = request?.op;
  if (op !== "add" && op !== "delete" && op !== "clear") return { ok: false, code: "denied" };

  const sceneId = typeof request?.scene === "string" ? request.scene : "";
  const reqLevelId = request?.levelId ?? null;
  const scene0 = sceneId ? game.scenes.get(sceneId) : null;
  const auth0 = authorizeCaller(scene0, reqLevelId, user);
  if (!auth0.ok) return { ok: false, code: auth0.code };
  if (request?.bundleSrc !== undefined
      && (typeof request.bundleSrc !== "string" || request.bundleSrc !== auth0.bundleSrc)) {
    return { ok: false, code: "denied" };
  }

  // Pre-lock policy lookup only when adding a v2 band-scoped template.
  let requestedBand = "";
  let bandPolicy = null;
  let expectedGen = currentGeneration(scene0.id, auth0.levelId);
  const expectedSrc = auth0.bundleSrc;
  if (op === "add" && request.template?.surface !== undefined && request.template.surface !== "") {
    if (!isSafeId(request.template.surface)) return { ok: false, code: "denied" };
    requestedBand = request.template.surface;
    const polRes = await resolveMapPolicy(scene0, auth0, receivedAt);
    if (!polRes.ok) return { ok: false, code: polRes.code };
    bandPolicy = polRes.policy;
    expectedGen = polRes.generation;
  }

  const queueKey = `${scene0.id}\0${auth0.levelId ?? ""}`;
  return enqueueMutation(queueKey, async () => {
    if (Date.now() - receivedAt > WRITE_START_DEADLINE_MS) return { ok: false, code: "timeout" };
    if (game.users.activeGM !== game.user) return { ok: false, code: "noGM" };

    const liveUser = game.users.get(callerId);
    const scene = game.scenes.get(sceneId);
    const auth = authorizeCaller(scene, reqLevelId, liveUser);
    if (!auth.ok) return { ok: false, code: auth.code };
    // Recheck bundle source and policy generation for ALL template ops (add banded/unbanded, delete, clear).
    if (auth.bundleSrc !== expectedSrc || currentGeneration(scene.id, auth.levelId) !== expectedGen) {
      return { ok: false, code: "denied" };
    }
    if (requestedBand !== "") {
      if (!bandPolicy || bandPolicy.version < 2 || !bandPolicy.bandSet.has(requestedBand)) {
        return { ok: false, code: "denied" };
      }
    }

    const levelId = auth.levelId;
    const stored = scene.getFlag(MODULE_ID, TEMPLATES_FLAG);
    const entries = (stored && typeof stored === "object") ? Object.entries(stored) : [];
    const onLevel = entries.filter(([, v]) => v && typeof v === "object" && (v.levelId ?? null) === levelId);

    if (request?.op === "add") {
      if (onLevel.length >= MAX_TEMPLATES_PER_LEVEL) return { ok: false, code: "limit" };
      if (!liveUser.isGM) {
        const ownCount = onLevel.filter(([, v]) => v.author === liveUser.id).length;
        if (ownCount >= MAX_TEMPLATES_PER_PLAYER) return { ok: false, code: "limit" };
      }
      const raw = request.template;
      if (!raw || typeof raw !== "object" || !TEMPLATE_KINDS.has(raw.kind)) {
        return { ok: false, code: "denied" };
      }
      const gridSize = scene.grid?.size || 100;
      const cols = Math.max(1, Math.ceil((scene.width || gridSize) / gridSize));
      const rows = Math.max(1, Math.ceil((scene.height || gridSize) / gridSize));
      const x = Number(raw.x);
      const y = Number(raw.y);
      const distance = Number(raw.distance);
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < -1 || x > cols || y < -1 || y > rows) {
        return { ok: false, code: "denied" };
      }
      if (!Number.isFinite(distance) || distance < 0.5 || distance > 100) {
        return { ok: false, code: "denied" };
      }
      let angle = 0;
      if (raw.kind === "cone") {
        angle = Number(raw.angle);
        if (!Number.isFinite(angle) || angle < 5 || angle > 360) return { ok: false, code: "denied" };
      }
      let width = 0;
      if (raw.kind === "line") {
        width = Number(raw.width);
        if (!Number.isFinite(width) || width < 0.5 || width > 20) return { ok: false, code: "denied" };
      }
      const rawRot = raw.rotation === undefined ? 0 : Number(raw.rotation);
      if (!Number.isFinite(rawRot)) return { ok: false, code: "denied" };
      const rotation = ((rawRot % 360) + 360) % 360;
      const defaultColor = liveUser.color?.css || "#ff6b35";
      const color = normalizeHexColor(raw.color ?? defaultColor, defaultColor);
      const id = foundry.utils.randomID();
      const record = {
        levelId,
        kind: raw.kind,
        x: Math.round(x * 1000) / 1000,
        y: Math.round(y * 1000) / 1000,
        distance: Math.round(distance * 1000) / 1000,
        angle: Math.round(angle * 1000) / 1000,
        width: Math.round(width * 1000) / 1000,
        rotation: Math.round(rotation * 100) / 100,
        color,
        author: liveUser.id,
      };
      if (requestedBand !== "") record.surface = requestedBand;
      await scene.update({ [`flags.${MODULE_ID}.${TEMPLATES_FLAG}.${id}`]: record });
      return { ok: true, id };
    }

    if (request?.op === "delete") {
      const id = request.id;
      if (!isSafeId(id)) return { ok: false, code: "denied" };
      const existing = stored?.[id];
      if (!existing || typeof existing !== "object") return { ok: false, code: "missing" };
      if ((existing.levelId ?? null) !== levelId) return { ok: false, code: "denied" };
      if (!liveUser.isGM && existing.author !== liveUser.id) return { ok: false, code: "denied" };
      await scene.update({ [`flags.${MODULE_ID}.${TEMPLATES_FLAG}.${id}`]: new foundry.data.operators.ForcedDeletion() });
      return { ok: true };
    }

    if (request?.op === "clear") {
      const updates = {};
      for (const [id, t] of onLevel) {
        if (liveUser.isGM || t.author === liveUser.id) {
          updates[`flags.${MODULE_ID}.${TEMPLATES_FLAG}.${id}`] = new foundry.data.operators.ForcedDeletion();
        }
      }
      const removed = Object.keys(updates).length;
      if (removed > 0) await scene.update(updates);
      return { ok: true, removed };
    }

    return { ok: false, code: "denied" };
  });
}

// -------------------------------------------------------------------------------------------
// Registration & Client Dispatchers
// -------------------------------------------------------------------------------------------

/** Registers both authenticated Foundry V14 `CONFIG.queries` handlers and policy invalidation hooks. */
export function registerMapQueries() {
  CONFIG.queries[MAP_ACTION_QUERY] = async (request, context) => {
    if (game.users.activeGM !== game.user) return { ok: false, code: "noGM" };
    return handleMapAction(request, context?.user);
  };
  CONFIG.queries[TEMPLATE_QUERY] = async (request, context) => {
    if (game.users.activeGM !== game.user) return { ok: false, code: "noGM" };
    return handleTemplateAction(request, context?.user);
  };
}

/** Handles active-GM loss, handover, return, or authority role changes on `userConnected` / `updateUser` / `deleteUser`. */
function handleGmHandover({ user = null, roleChanged = false } = {}) {
  const prevActiveGmId = lastActiveGmId;
  const prevSelfIsGm = lastSelfIsGm;
  const prevSelfIsActiveGm = lastSelfIsActiveGm;
  const currentActiveGmId = game.users?.activeGM?.id ?? null;
  const selfIsGm = Boolean(game.user?.isGM);
  const selfIsActiveGm = Boolean(game.user) && game.users?.activeGM === game.user;
  lastActiveGmId = currentActiveGmId;
  lastSelfIsGm = selfIsGm;
  lastSelfIsActiveGm = selfIsActiveGm;

  const activeGmChanged = currentActiveGmId !== prevActiveGmId;
  const selfGmChanged = selfIsGm !== prevSelfIsGm;
  const lostActiveGm = prevSelfIsActiveGm && !selfIsActiveGm;
  const authorityRoleChanged = roleChanged
    && (user?.id === game.user?.id || user?.id === prevActiveGmId || user?.id === currentActiveGmId);

  if (activeGmChanged || selfGmChanged || lostActiveGm || authorityRoleChanged) {
    invalidatePolicies(null, {
      disposeService: true,
      keepLiveStage: selfIsGm,
    });
  } else if (!selfIsActiveGm
      && (policyService.instance || policyService.starting || policyService.activeJob || policyService.pendingJobs.length > 0)) {
    policyService.teardown("noGM", true);
  }
  if (!selfIsGm) closeMapFeaturesDialog();
}

/** Registers cache/service invalidation hooks (called once on `ready`). */
export function registerPolicyInvalidationHooks() {
  lastActiveGmId = game.users?.activeGM?.id ?? null;
  lastSelfIsGm = Boolean(game.user?.isGM);
  lastSelfIsActiveGm = Boolean(game.user) && game.users?.activeGM === game.user;
  Hooks.on("updateScene", (scene, changed) => {
    if (!scene?.id) return;
    // Ignore V14's non-enumerable `BaseScene.shimData` `background` getter on flag-only updates.
    if (hasOwnEnumerable(changed, "levels") || changedBackgroundSrc(changed)) {
      invalidatePolicies(scene.id);
      return;
    }
    for (const driftedLevel of driftedTargetsForScene(scene)) {
      invalidatePolicies(scene.id, { levelId: driftedLevel });
    }
  });
  Hooks.on("deleteScene", scene => {
    if (scene?.id) invalidatePolicies(scene.id);
  });
  Hooks.on("updateLevel", (level, changed) => {
    const scene = level?.parent;
    const sceneId = scene?.id ?? null;
    const levelId = level?.id ?? null;
    if (!sceneId) return;
    if (changedBackgroundSrc(changed) || driftedTargetsForScene(scene, levelId).length > 0) {
      invalidatePolicies(sceneId, { levelId });
    }
  });
  Hooks.on("deleteLevel", level => {
    const sceneId = level?.parent?.id ?? null;
    if (sceneId) invalidatePolicies(sceneId, { levelId: level?.id ?? null });
  });
  // Foundry V14 updates `user.active` and fires `userConnected` (not `updateUser`) on connect/disconnect.
  Hooks.on("userConnected", user => {
    handleGmHandover({ user });
  });
  Hooks.on("updateUser", (user, changed) => {
    handleGmHandover({ user, roleChanged: hasOwnEnumerable(changed, "role") });
  });
  Hooks.on("deleteUser", user => {
    handleGmHandover({ user });
  });
  if (typeof window !== "undefined" && !unloadBound) {
    unloadBound = true;
    window.addEventListener("beforeunload", () => policyService.teardown("unload", true));
  }
}

/** Rejects stale client UI intents whose mounted bundle source no longer matches the Level's current source. */
function guardClientBundleSource(scene, levelId, explicitSrc) {
  const liveSrc = currentBundleSrc(scene, levelId);
  if (explicitSrc !== undefined) {
    if (typeof explicitSrc !== "string" || !explicitSrc || explicitSrc !== liveSrc) {
      return { ok: false, bundleSrc: null };
    }
    return { ok: true, bundleSrc: explicitSrc };
  }
  if (mountedStage
      && mountedStage.sceneId === scene.id
      && (mountedStage.levelId ?? null) === (levelId ?? null)) {
    if (!liveSrc || liveSrc !== mountedStage.bundleSrc) {
      return { ok: false, bundleSrc: null };
    }
    return { ok: true, bundleSrc: mountedStage.bundleSrc };
  }
  return { ok: true, bundleSrc: liveSrc ?? undefined };
}

/** Dispatches a `foundry-isomap.mapAction` request (direct on active GM, `User#query` otherwise). */
async function dispatchMapAction(scene, levelId, payload, { silent = false } = {}) {
  if (!scene) return { ok: false, code: "denied" };
  if (pausedForUser(game.user)) {
    if (!silent) ui.notifications.warn(game.i18n.localize("GAME.PausedWarning"));
    return { ok: false, code: "paused" };
  }
  const guard = guardClientBundleSource(scene, levelId, payload?.bundleSrc);
  if (!guard.ok) {
    if (!silent) ui.notifications.warn(game.i18n.localize("ISOMAP.MapActionDenied"));
    return { ok: false, code: "denied" };
  }
  const req = { scene: scene.id, levelId: levelId ?? null, ...payload };
  if (guard.bundleSrc !== undefined) req.bundleSrc = guard.bundleSrc;
  let result;
  if (game.users.activeGM === game.user) {
    result = await handleMapAction(req, game.user);
  } else {
    const gm = game.users.activeGM;
    if (!gm) {
      if (!silent) ui.notifications.warn(game.i18n.localize("ISOMAP.DoorDenied"));
      return { ok: false, code: "noGM" };
    }
    if (!game.user.hasPermission("QUERY_USER")) {
      if (!silent) ui.notifications.warn(game.i18n.localize("ISOMAP.MapActionNoPermission"));
      return { ok: false, code: "noPermission" };
    }
    try {
      result = await gm.query(MAP_ACTION_QUERY, req, { timeout: QUERY_TIMEOUT_MS });
    } catch (error) {
      console.error(`${MODULE_ID} |`, error);
      if (!silent) ui.notifications.warn(game.i18n.localize("ISOMAP.DoorDenied"));
      return { ok: false, code: "error" };
    }
  }
  if (!silent && result && !result.ok) {
    if (result.code === "paused") ui.notifications.warn(game.i18n.localize("GAME.PausedWarning"));
    else if (result.code === "noGM") ui.notifications.warn(game.i18n.localize("ISOMAP.DoorDenied"));
    else if (result.code === "denied" || result.code === "timeout") {
      ui.notifications.warn(game.i18n.localize("ISOMAP.MapActionDenied"));
    }
  }
  return result;
}

/** Requests a door state change via the authenticated active-GM queue. */
export function requestDoor(scene, levelId, id, state, expected = "") {
  return dispatchMapAction(scene, levelId, { op: "door", id, state, expected });
}

/** Requests a GM-only v2 map feature toggle via the authenticated active-GM queue. */
export function requestFeature(scene, levelId, id, active) {
  if (!game.user?.isGM) {
    ui.notifications.warn(game.i18n.localize("ISOMAP.Features.GmOnly"));
    return Promise.resolve({ ok: false, code: "denied" });
  }
  return dispatchMapAction(scene, levelId, { op: "feature", id, active: Boolean(active) });
}

/** Requests resetting one v2 feature (`id`) or all features on the Level (`""`) to authored defaults. */
export function requestResetFeature(scene, levelId, id = "") {
  if (!game.user?.isGM) {
    ui.notifications.warn(game.i18n.localize("ISOMAP.Features.GmOnly"));
    return Promise.resolve({ ok: false, code: "denied" });
  }
  return dispatchMapAction(scene, levelId, { op: "resetFeature", id });
}

/** Dispatches a template operation through the active GM's serialized queue. */
export async function dispatchTemplateOp(scene, levelId, op, extra = {}) {
  if (!scene) return { ok: false, code: "denied" };
  if (pausedForUser(game.user)) {
    ui.notifications.warn(game.i18n.localize("GAME.PausedWarning"));
    return { ok: false, code: "paused" };
  }
  const guard = guardClientBundleSource(scene, levelId, extra?.bundleSrc);
  if (!guard.ok) {
    ui.notifications.warn(game.i18n.localize("ISOMAP.Templates.Denied"));
    return { ok: false, code: "denied" };
  }
  const payload = { op, scene: scene.id, levelId: levelId ?? null, ...extra };
  if (guard.bundleSrc !== undefined) payload.bundleSrc = guard.bundleSrc;
  let result;
  if (game.users.activeGM === game.user) {
    result = await handleTemplateAction(payload, game.user);
  } else {
    const gm = game.users.activeGM;
    if (!gm) {
      ui.notifications.warn(game.i18n.localize("ISOMAP.Templates.NoGM"));
      return { ok: false, code: "noGM" };
    }
    if (!game.user.hasPermission("QUERY_USER")) {
      ui.notifications.warn(game.i18n.localize("ISOMAP.Templates.NoPermission"));
      return { ok: false, code: "noPermission" };
    }
    try {
      result = await gm.query(TEMPLATE_QUERY, payload, { timeout: QUERY_TIMEOUT_MS });
    } catch (error) {
      console.error(`${MODULE_ID} |`, error);
      ui.notifications.warn(game.i18n.localize("ISOMAP.Templates.NoGM"));
      return { ok: false, code: "error" };
    }
  }
  if (result && !result.ok) {
    if (result.code === "paused") ui.notifications.warn(game.i18n.localize("GAME.PausedWarning"));
    else if (result.code === "limit") ui.notifications.warn(game.i18n.localize("ISOMAP.Templates.LimitReached"));
    else if (result.code === "denied" || result.code === "timeout") {
      ui.notifications.warn(game.i18n.localize("ISOMAP.Templates.Denied"));
    } else if (result.code === "noGM") {
      ui.notifications.warn(game.i18n.localize("ISOMAP.Templates.NoGM"));
    }
  }
  return result;
}

// -------------------------------------------------------------------------------------------
// Lightweight GM Map Features & Secret Doors Native Dialog
// -------------------------------------------------------------------------------------------

let featuresDialog = null;
let featuresDialogHook = null;
let featuresDialogTarget = null;

/** Builds safe DOM content (all labels via `textContent`, never HTML) for the GM Map Features dialog. */
function buildFeaturesDialogContent(scene, levelId, bundleSrc, policy, rerender) {
  const wrap = document.createElement("div");
  wrap.className = "isomap-features-dialog";
  const featureStates = effectiveFeatureStates(scene, levelId, policy);
  const overrides = featureOverridesV2(scene, levelId);

  if (policy.features.length > 0) {
    const section = document.createElement("section");
    section.className = "isomap-features-section";
    const heading = document.createElement("h3");
    heading.textContent = game.i18n.localize("ISOMAP.Features.SectionFeatures");
    section.append(heading);

    const list = document.createElement("div");
    list.className = "isomap-features-list";
    for (const feat of policy.features) {
      const row = document.createElement("label");
      row.className = "isomap-feature-row";
      row.dataset.featureId = feat.id;

      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = Boolean(featureStates[feat.id]);
      input.dataset.featureId = feat.id;
      input.addEventListener("change", async () => {
        input.disabled = true;
        await dispatchMapAction(scene, levelId, {
          op: "feature", id: feat.id, active: Boolean(input.checked), bundleSrc,
        });
        rerender();
      });

      const name = document.createElement("span");
      name.className = "isomap-feature-label";
      name.textContent = feat.label || feat.id;

      const badge = document.createElement("span");
      const isOverridden = Object.prototype.hasOwnProperty.call(overrides, feat.id);
      badge.className = `isomap-feature-badge${isOverridden ? " overridden" : ""}`;
      badge.textContent = game.i18n.localize(
        isOverridden ? "ISOMAP.Features.StateOverride" : "ISOMAP.Features.StateDefault",
      );

      row.append(input, name, badge);
      list.append(row);
    }
    section.append(list);

    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "isomap-feature-reset";
    resetBtn.dataset.action = "reset-features";
    resetBtn.disabled = Object.keys(overrides).length === 0;
    resetBtn.textContent = game.i18n.localize("ISOMAP.Features.ResetAll");
    resetBtn.addEventListener("click", async () => {
      resetBtn.disabled = true;
      await dispatchMapAction(scene, levelId, { op: "resetFeature", id: "", bundleSrc });
      rerender();
    });
    section.append(resetBtn);
    wrap.append(section);
  }

  const secretDoors = policy.doors.filter(d => d.initial === "secret");
  if (secretDoors.length > 0) {
    const section = document.createElement("section");
    section.className = "isomap-features-section";
    const heading = document.createElement("h3");
    heading.textContent = game.i18n.localize("ISOMAP.Features.SectionSecrets");
    section.append(heading);

    const list = document.createElement("div");
    list.className = "isomap-features-list";
    for (const door of secretDoors) {
      const active = isGateActive(door, featureStates);
      const current = effectiveDoorState(scene, levelId, policy, door);
      const row = document.createElement("div");
      row.className = "isomap-secret-row";
      row.dataset.doorId = door.id;

      const name = document.createElement("span");
      name.className = "isomap-feature-label";
      name.textContent = door.id;

      const stateTag = document.createElement("span");
      stateTag.className = "isomap-feature-badge";
      stateTag.textContent = active
        ? game.i18n.localize(`ISOMAP.Door.${current}`)
        : game.i18n.localize("ISOMAP.Features.Inactive");

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "isomap-secret-toggle";
      btn.dataset.secretDoorId = door.id;
      btn.disabled = !active;
      const isSecret = current === "secret";
      btn.textContent = game.i18n.localize(
        isSecret ? "ISOMAP.Features.Reveal" : "ISOMAP.Features.Conceal",
      );
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        await dispatchMapAction(scene, levelId, {
          op: "door", id: door.id, state: isSecret ? "closed" : "secret", expected: current, bundleSrc,
        });
        rerender();
      });

      row.append(name, stateTag, btn);
      list.append(row);
    }
    section.append(list);
    wrap.append(section);
  }

  return wrap;
}

/** Closes the GM Map Features dialog if open. */
export function closeMapFeaturesDialog() {
  if (featuresDialogHook !== null) {
    Hooks.off("updateScene", featuresDialogHook);
    featuresDialogHook = null;
  }
  featuresDialogTarget = null;
  const dlg = featuresDialog;
  featuresDialog = null;
  dlg?.close?.().catch?.(() => {});
}

/** Opens (or focuses/refreshes) the lightweight GM-only Map Features & Secret Doors native dialog. */
export function openMapFeaturesDialog(stage) {
  if (!game.user?.isGM) {
    ui.notifications.warn(game.i18n.localize("ISOMAP.Features.GmOnly"));
    return;
  }
  const policy = getLiveMapPolicy();
  if (!stage?.scene || !stage.bridge || stage.isSourceCurrent?.() === false
      || !policy || policy.version < 2
      || (!policy.features.length && !policy.doors.some(d => d.initial === "secret"))) {
    ui.notifications.info(game.i18n.localize("ISOMAP.Features.None"));
    return;
  }
  const scene = stage.scene;
  const levelId = stage.bridge.levelId;
  const bundleSrc = currentBundleSrc(scene, levelId);
  if (!bundleSrc) {
    ui.notifications.info(game.i18n.localize("ISOMAP.Features.None"));
    return;
  }
  const rerender = () => {
    const body = featuresDialog?.element?.querySelector?.(".dialog-content");
    const livePol = getLiveMapPolicy();
    if (!body || !livePol || currentBundleSrc(scene, levelId) !== bundleSrc) {
      closeMapFeaturesDialog();
      return;
    }
    body.replaceChildren(buildFeaturesDialogContent(scene, levelId, bundleSrc, livePol, rerender));
  };

  if (featuresDialog?.rendered
      && featuresDialogTarget?.sceneId === scene.id
      && featuresDialogTarget?.levelId === (levelId ?? null)
      && featuresDialogTarget?.bundleSrc === bundleSrc) {
    rerender();
    featuresDialog.bringToFront?.();
    return;
  }

  closeMapFeaturesDialog();
  const DialogCls = foundry.applications.api.DialogV2;
  const dialog = new DialogCls({
    id: "isomap-map-features",
    window: { title: game.i18n.localize("ISOMAP.Features.Title") },
    content: '<div class="isomap-features-mount"></div>',
    buttons: [{
      action: "close",
      label: game.i18n.localize("Close"),
      default: true,
    }],
  });
  featuresDialog = dialog;
  featuresDialogTarget = { sceneId: scene.id, levelId: levelId ?? null, bundleSrc };
  dialog.addEventListener("render", () => {
    if (featuresDialog !== dialog) return;
    const body = dialog.element?.querySelector?.(".dialog-content");
    const livePol = getLiveMapPolicy();
    if (!body || !livePol || currentBundleSrc(scene, levelId) !== bundleSrc) {
      closeMapFeaturesDialog();
      return;
    }
    body.replaceChildren(buildFeaturesDialogContent(scene, levelId, bundleSrc, livePol, rerender));
  });
  dialog.addEventListener("close", () => {
    if (featuresDialog !== dialog) return;
    if (featuresDialogHook !== null) {
      Hooks.off("updateScene", featuresDialogHook);
      featuresDialogHook = null;
    }
    featuresDialogTarget = null;
    featuresDialog = null;
  }, { once: true });
  featuresDialogHook = Hooks.on("updateScene", updated => {
    if (updated?.id === scene.id) rerender();
  });
  dialog.render({ force: true });
}
