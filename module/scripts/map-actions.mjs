// Foundry owns caller identity, document access, source lifetimes and serialized writes. Titan
// owns the bundle schema, effective states, transitions, template rules and flag encoding.
import { MODULE_ID, bundlePath } from "./scene.mjs";
import { createWasmInstance, navigationPending, suspendForNavigation } from "./wasm-runtime.mjs";

export const SURFACE_FLAG = "surface";
const MAP_QUERY = `${MODULE_ID}.mapAction`;
const TEMPLATE_QUERY = `${MODULE_ID}.template`;
const QUERY_TIMEOUT_MS = 10000;
const READ_BUDGET_MS = 6000;
const WRITE_START_MS = 8000;
const MAX_POLICIES = 8;
const MAX_READS = 16;
const SERVICE_IDLE_MS = 60000;
const DENIED = Object.freeze({ ok: false, code: "denied" });
const NO_GM = Object.freeze({ ok: false, code: "noGM" });
const TIMEOUT = Object.freeze({ ok: false, code: "timeout" });
const PAUSED = Object.freeze({ ok: false, code: "paused" });

export function pausedForUser(user) {
  return Boolean(game.paused) && !user?.isGM;
}

/** Raw leaves only. The same representation feeds the snapshot, planner and GM dialog. */
export function mapFlags(scene, levelId, v2) {
  const raw = scene.flags[MODULE_ID];
  if (!v2) return { doors: raw?.doors ?? {}, doorsEncoded: raw?.doorsEncoded ?? {} };
  const key = levelId || "_";
  return { doorStates: raw?.doorStates?.[key] ?? {}, features: raw?.features?.[key] ?? {} };
}

function currentBundleSrc(scene, levelId) {
  if (!scene) return null;
  if (scene.levels.size) return scene.levels.get(levelId)?.background?.src ?? null;
  return scene.background?.src ?? null;
}

/** Mirror V14 navigation and available Levels for the asking user, not the GM's canvas. */
function authorizeCaller(scene, levelId, user) {
  if (!(user instanceof foundry.documents.User)) return DENIED;
  if (pausedForUser(user)) return PAUSED;
  if (!scene?.canUserModify(game.user, "update")) return DENIED;
  if (!user.isGM && !scene.active && !(scene.navigation
      && scene.testUserPermission(user, CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED))) return DENIED;
  const level = scene.levels.get(levelId);
  if (scene.levels.size ? !level : !!levelId) return DENIED;
  const bundleSrc = currentBundleSrc(scene, levelId);
  const path = bundlePath(bundleSrc);
  if (path === null) return DENIED;
  if (level && !user.isGM && scene.tokenVision) {
    const available = new Set();
    for (const token of scene.tokens) {
      if (!token.testUserPermission(user, CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER)) continue;
      const tokenLevel = scene.levels.get(token._source.level);
      if (tokenLevel) available.add(tokenLevel.id);
    }
    // Foundry falls back to the initial Level only if the player has no observed tokens.
    if (!available.size) available.add(scene.initialLevel?.id ?? scene.firstLevel?.id);
    if (!available.has(level.id)) return DENIED;
  }
  return { ok: true, level, levelId: level?.id ?? null, bundleSrc, path };
}

/** A remote player's vision source must be located on this Level, not just included in it. */
function playerHasSightOnLevel(scene, level, user) {
  if (user.isGM || !scene.tokenVision) return true;
  const { BLIND, BURROW } = CONFIG.specialStatusEffects;
  for (const token of scene.tokens) {
    if (!token.testUserPermission(user, CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER)) continue;
    if (level && !token.locatedInLevel(level)) continue;
    const states = token.actor?.statuses;
    if (token.sight?.enabled && token.sight.visionMode !== "blindness"
        && !states?.has(BLIND) && !states?.has(BURROW)) return true;
  }
  return false;
}

// Authority lifetime. Scene and Level epochs also detect a source switched away and back to
// the same URL. A GM handover retires pending reads/writes but need not discard a GM's live UI.
let epoch = 0;
const revisions = new Map();
const policies = new Map();
const reads = new Map();
const mutations = new Map();
let mountedStage;
let live;
let onPolicyChanged;
const levelKey = (sceneId, levelId) => `${sceneId}\0${levelId ?? ""}`;
const revision = (sceneId, levelId) => `${revisions.get(sceneId) ?? 0}:${revisions.get(levelKey(sceneId, levelId)) ?? 0}`;
const cacheKey = target => `${levelKey(target.sceneId, target.levelId)}\0${target.bundleSrc}\0${target.revision}`;

function matches(entry, sceneId, levelId) {
  return entry && entry.sceneId === sceneId && (levelId == null || levelId === entry.levelId);
}

function current(target) {
  return revision(target.sceneId, target.levelId) === target.revision
    && currentBundleSrc(game.scenes.get(target.sceneId), target.levelId) === target.bundleSrc;
}

function remember(target, policy) {
  const key = cacheKey(target);
  policies.delete(key);
  // Don't retain a callable, owner, scene or pending job in the LRU.
  const { sceneId, levelId, bundleSrc } = target;
  policies.set(key, { sceneId, levelId, bundleSrc, policy });
  if (policies.size > MAX_POLICIES) policies.delete(policies.keys().next().value);
  return policy;
}

export function registerMountedStage(sceneId, levelId, bundleSrc) {
  mountedStage = { sceneId, levelId, bundleSrc };
  return mountedStage;
}

export function releaseMountedStage(entry) {
  if (mountedStage === entry) mountedStage = null;
}

export function setLivePolicyListener(fn) {
  onPolicyChanged = fn;
}

/** Register before loading so queries wait for the actual mounted revision, not an older DTO. */
export function registerLiveStagePolicy(sceneId, levelId, bundleSrc) {
  if (!game.user.isGM) return null;
  if (live) releaseLiveStagePolicy(live);
  const { promise, resolve } = Promise.withResolvers();
  live = { sceneId, levelId, bundleSrc, revision: revision(sceneId, levelId), promise, resolve };
  // Navigation is not an authority/source change. Supersede this Level's old reader without
  // cancelling its callers: they will wait for this mount, keeping their original deadlines.
  for (const [key, entry] of policies) {
    if (entry.sceneId === sceneId && entry.levelId === levelId) policies.delete(key);
  }
  for (const [key, entry] of reads) {
    if (entry.sceneId !== sceneId || entry.levelId !== levelId) continue;
    reads.delete(key);
    entry.resolve(null);
    entry.controller.abort();
  }
  return live;
}

export function registerLiveAuthority(entry, fn) {
  if (!entry || live !== entry || !game.user.isGM || !current(entry)) {
    fn.release();
    return;
  }
  entry.dispatch = fn;
}

export function receiveLiveStagePolicy(entry, json) {
  if (!entry || live !== entry || !game.user.isGM) return;
  const reply = JSON.parse(json);
  if (!current(entry) || !reply.ok || !entry.dispatch) return releaseLiveStagePolicy(entry);
  entry.policy = reply.policy;
  if (game.users.activeGM === game.user) remember(entry, entry.policy);
  entry.resolve(entry.policy);
  onPolicyChanged?.();
}

export function releaseLiveStagePolicy(entry) {
  if (!entry || live !== entry) return;
  live = null;
  entry.resolve(null);
  entry.dispatch?.release();
  entry.dispatch = null;
  closeMapFeaturesDialog();
  onPolicyChanged?.();
}

export function hasLiveMapControls() {
  if (!game.user?.isGM || !live?.policy || !current(live)) return false;
  const { version, features, doors } = live.policy;
  return version === 2 && (features.length > 0 || doors.some(d => d.initial === "secret"));
}

// The private headless owner grants only registerAuthority. A normal return leaves the held
// callable usable; one owner serves all off-scene tasks until idle, loss of authority or error.
let service;
let readTail = Promise.resolve();

async function startService(owner) {
  const instance = await createWasmInstance({}, {
    registerAuthority(fn) {
      if (service === owner) owner.dispatch = fn;
      else fn.release();
    },
  }, { profile: "policy", signal: owner.controller.signal });
  if (service !== owner) {
    await instance.dispose();
    throw NO_GM;
  }
  owner.instance = instance;
  const result = await instance.run(["--policy"]);
  if (service !== owner || result.kind !== "returned" || result.status !== 0 || !owner.dispatch) throw DENIED;
  return owner.dispatch;
}

function stopService(owner) {
  if (!owner || service !== owner) return;
  service = null;
  clearTimeout(owner.timer);
  owner.controller.abort();
  owner.dispatch?.release();
  owner.instance?.dispose({ force: navigationPending() }).catch(error => console.error(`${MODULE_ID} |`, error));
}

async function withService(fn, target, deadline) {
  if (navigationPending() || game.users.activeGM !== game.user) throw NO_GM;
  if (!service) {
    const owner = service = { users: 0, controller: new AbortController() };
    owner.ready = startService(owner).catch(error => {
      stopService(owner);
      throw error;
    });
  }
  const owner = service;
  clearTimeout(owner.timer);
  owner.users++;
  try {
    const dispatch = target ? await bounded(target, owner.ready, deadline) : await owner.ready;
    if (owner !== service || game.users.activeGM !== game.user) throw NO_GM;
    return await fn(dispatch);
  } finally {
    if (--owner.users === 0 && service === owner) {
      owner.timer = setTimeout(() => stopService(owner), SERVICE_IDLE_MS);
    }
  }
}

/** Never enter a live Wasm instance from its own synchronous setDoor or UI binding. */
async function invoke(dispatch, json, signal) {
  await Promise.resolve();
  const reply = signal ? await dispatch.callTask([json], { signal }) : await dispatch.call(json);
  return JSON.parse(reply);
}

// Read deadlines are per request, including time spent queued or starting a VM. Invalidation
// wakes live-policy waiters too, without waiting for the VM or network to make progress.
const waiters = new Set();
async function bounded(target, promise, deadline) {
  const { promise: interrupt, reject } = Promise.withResolvers();
  const waiter = { sceneId: target.sceneId, levelId: target.levelId, reject };
  waiters.add(waiter);
  const timer = setTimeout(() => reject(TIMEOUT), Math.max(0, deadline - Date.now()));
  try {
    const result = await Promise.race([promise, interrupt]);
    if (Date.now() >= deadline) throw TIMEOUT;
    return result;
  } finally {
    clearTimeout(timer);
    waiters.delete(waiter);
  }
}

function scheduleRead(key, target, path) {
  if (reads.size >= MAX_READS) throw DENIED;
  const controller = new AbortController();
  const { signal } = controller;
  const { promise, resolve, reject } = Promise.withResolvers();
  const entry = { ...target, controller, users: 0, promise, resolve };
  reads.set(key, entry);
  // Serialize the actual callTasks (including cancellation), not the results handed to callers.
  readTail = readTail.then(async () => {
    signal.throwIfAborted();
    const url = new URL(foundry.utils.getRoute(path), location.href).href;
    const reply = await withService(dispatch => {
      signal.throwIfAborted();
      return invoke(dispatch, JSON.stringify({ op: "load", url }), signal);
    });
    if (!reply.ok || signal.aborted || !current(target) || target.epoch !== epoch) throw DENIED;
    return remember(target, reply.policy);
  }).finally(() => {
    if (reads.get(key) === entry) reads.delete(key);
  }).then(resolve, reject);
  return entry;
}

async function readPolicy(target, path, deadline) {
  const key = cacheKey(target);
  // Only a reader handoff resolves null. Source or GM changes still abort every waiter.
  while (target.epoch === epoch && current(target)) {
    if (Date.now() >= deadline) throw TIMEOUT;
    if (live && cacheKey(live) === key) {
      const policy = live.policy ?? await bounded(target, live.promise, deadline);
      if (policy) return policy;
      continue;
    }
    const cached = policies.get(key);
    if (cached) return remember(target, cached.policy);
    const entry = reads.get(key) ?? scheduleRead(key, target, path);
    entry.users++;
    try {
      const policy = await bounded(target, entry.promise, deadline);
      if (policy) return policy;
    } finally {
      if (--entry.users === 0 && reads.get(key) === entry) {
        reads.delete(key);
        entry.controller.abort();
      }
    }
  }
  throw DENIED;
}

function invalidate(sceneId, levelId = null) {
  const key = levelId == null ? sceneId : levelKey(sceneId, levelId);
  revisions.set(key, (revisions.get(key) ?? 0) + 1);
  for (const [k, entry] of policies) if (matches(entry, sceneId, levelId)) policies.delete(k);
  for (const [k, entry] of reads) {
    if (!matches(entry, sceneId, levelId)) continue;
    reads.delete(k);
    entry.controller.abort();
  }
  for (const waiter of waiters) if (matches(waiter, sceneId, levelId)) waiter.reject(DENIED);
  if (matches(live, sceneId, levelId)) releaseLiveStagePolicy(live);
}

function retireAuthority() {
  epoch++;
  policies.clear();
  for (const waiter of waiters) waiter.reject(NO_GM);
  for (const entry of reads.values()) entry.controller.abort();
  reads.clear();
  stopService(service);
  if (!game.user?.isGM) releaseLiveStagePolicy(live);
}

/** Ignore V14's non-enumerable BaseScene.shimData background getter on flags-only updates. */
function backgroundChanged(diff) {
  if (!Object.prototype.propertyIsEnumerable.call(diff, "background")) return false;
  const bg = diff.background;
  return !bg || typeof bg !== "object" || !Object.keys(bg).length
    || Object.prototype.propertyIsEnumerable.call(bg, "src");
}

function checkSources(scene, levelId = null) {
  const check = entry => {
    if (matches(entry, scene.id, levelId) && currentBundleSrc(scene, entry.levelId) !== entry.bundleSrc) {
      invalidate(scene.id, entry.levelId);
    }
  };
  check(live);
  for (const entry of policies.values()) check(entry);
  for (const entry of reads.values()) check(entry);
}

export function registerPolicyInvalidationHooks() {
  Hooks.on("updateScene", (scene, changed) => {
    if (Object.prototype.propertyIsEnumerable.call(changed, "levels") || backgroundChanged(changed)) invalidate(scene.id);
    else checkSources(scene);
  });
  Hooks.on("deleteScene", scene => invalidate(scene.id));
  Hooks.on("updateLevel", (level, changed) => {
    if (backgroundChanged(changed)) invalidate(level.parent.id, level.id);
    else checkSources(level.parent, level.id);
  });
  Hooks.on("deleteLevel", level => invalidate(level.parent.id, level.id));
  let activeId = game.users.activeGM?.id;
  let isGM = game.user.isGM;
  const checkGM = (user, roleChanged = false) => {
    const next = game.users.activeGM?.id;
    if (next !== activeId || game.user.isGM !== isGM
        || (roleChanged && (user.id === game.user.id || user.id === activeId))) retireAuthority();
    activeId = next;
    isGM = game.user.isGM;
  };
  Hooks.on("userConnected", user => checkGM(user));
  Hooks.on("updateUser", (user, diff) => checkGM(user, Object.hasOwn(diff, "role")));
  Hooks.on("deleteUser", user => checkGM(user));
  // The headless reader can be parked even on a plain Scene. A cancelled navigation
  // does not re-run Foundry's ready hook, so these page-lifetime listeners must survive.
  const leave = event => {
    suspendForNavigation(event);
    retireAuthority();
  };
  window.addEventListener("beforeunload", leave);
  window.addEventListener("pagehide", leave);
}

// Mutation host. Reject mismatched buckets and depths before translating data into V14
// operations. Always use literal keys (including legacy v1 IDs), never a caller's update path.
function updatesFor(changes, channel, intent, version, levelId) {
  const flags = {};
  for (const { bucket, keys, value, delete: remove } of changes) {
    const depth = keys.length;
    if (channel === "template") {
      if (bucket !== "templates" || depth !== 1) throw DENIED;
    } else if (version === 1) {
      if (intent.op !== "door" || (bucket !== "doors" && bucket !== "doorsEncoded") || depth !== 1) throw DENIED;
    } else {
      const resetAll = intent.op === "resetFeature" && !intent.id;
      if (bucket !== (intent.op === "door" ? "doorStates" : "features")
          || depth !== (resetAll ? 1 : 2) || keys[0] !== (levelId || "_")) throw DENIED;
    }
    const root = flags[bucket] ??= {};
    const parent = depth === 2 ? (root[keys[0]] ??= {}) : root;
    Object.defineProperty(parent, keys.at(-1), {
      value: remove ? new foundry.data.operators.ForcedDeletion() : value,
      enumerable: true, writable: true, configurable: true,
    });
  }
  return { flags: { [MODULE_ID]: flags } };
}

function enqueueMutation(key, fn) {
  const next = (mutations.get(key) ?? Promise.resolve()).then(fn);
  const tail = next.then(() => {}, () => {}).finally(() => {
    if (mutations.get(key) === tail) mutations.delete(key);
  });
  mutations.set(key, tail);
  return next;
}

function planInputs(target, scene, callerId, channel, intent, policy, issuedId) {
  if (game.users.activeGM !== game.user || epoch !== target.epoch) throw NO_GM;
  if (game.scenes.get(target.sceneId) !== scene || !current(target)) throw DENIED;
  const user = game.users.get(callerId);
  const auth = authorizeCaller(scene, target.levelId, user);
  if (!auth.ok) throw auth;
  const facts = { gm: user.isGM, callerId, levelId: target.levelId };
  let flags;
  if (channel === "template") {
    flags = { templates: scene.flags[MODULE_ID]?.templates ?? {} };
    if (issuedId) Object.assign(facts, { issuedId, color: user.color?.css, gridSize: scene.grid.size,
      width: scene.width, height: scene.height });
  } else {
    facts.hasSight = playerHasSightOnLevel(scene, auth.level, user);
    flags = mapFlags(scene, target.levelId, policy.version === 2);
  }
  return JSON.stringify({ op: "plan", channel, intent, policy, facts, flags });
}

async function handle(channel, request, user) {
  const start = Date.now();
  if (navigationPending() || game.users.activeGM !== game.user) return NO_GM;
  if (!(user instanceof foundry.documents.User) || typeof request?.scene !== "string") return DENIED;
  const { op, id, levelId = null, bundleSrc } = request;
  if (levelId !== null && typeof levelId !== "string") return DENIED;
  const scene = game.scenes.get(request.scene);
  const auth = authorizeCaller(scene, levelId, user);
  if (!auth.ok) return auth;
  if (bundleSrc !== undefined && bundleSrc !== auth.bundleSrc) return DENIED;
  let intent;
  if (channel === "map") {
    if (op === "door") intent = { op, id, state: request.state, expected: request.expected };
    else if (user.isGM && (op === "feature" || op === "resetFeature")) intent = { op, id, active: request.active };
    else return DENIED;
  } else if (op === "add") {
    if (!request.template) return DENIED;
    const { kind, x, y, distance, angle, width, rotation, color, surface } = request.template;
    intent = { op, template: { kind, x, y, distance, angle, width, rotation, color, surface } };
  } else if (op === "delete" || op === "clear") intent = { op, id };
  else return DENIED;

  const target = { sceneId: scene.id, levelId: auth.levelId, bundleSrc: auth.bundleSrc,
    epoch, revision: revision(scene.id, auth.levelId) };
  const callerId = user.id;
  const deadline = start + READ_BUDGET_MS;
  try {
    const policy = channel === "map" || intent.template?.surface
      ? await readPolicy(target, auth.path, deadline) : undefined;
    if (!current(target) || epoch !== target.epoch) return DENIED;
    const queueKey = levelKey(scene.id, channel === "map" && policy.version === 1 ? null : auth.levelId);
    const issuedId = op === "add" ? foundry.utils.randomID() : undefined;
    // Acquire/initialize the VM outside the queue. Pin a headless owner through the write.
    const submit = dispatch => enqueueMutation(queueKey, async () => {
      const inputs = () => planInputs(target, scene, callerId, channel, intent, policy, issuedId);
      const before = inputs();
      const stop = start + WRITE_START_MS;
      if (Date.now() >= stop) return TIMEOUT;
      const reply = await bounded(target, invoke(dispatch, before), stop);
      if (!reply.ok) return { ok: false, code: reply.code };
      // No await between rechecking every authenticated fact plus touched flags and submission.
      if (inputs() !== before) return DENIED;
      if (reply.changes.length) {
        const updates = updatesFor(reply.changes, channel, intent, policy?.version, auth.levelId);
        if (Date.now() >= stop) return TIMEOUT;
        await scene.update(updates);
      }
      const result = { ok: true };
      for (const key of ["state", "id", "removed"]) if (Object.hasOwn(reply, key)) result[key] = reply[key];
      return result;
    });
    if (live?.dispatch && current(live)) return await submit(live.dispatch);
    return await withService(submit, target, deadline);
  } catch (error) {
    if (error === TIMEOUT || error === NO_GM || error === PAUSED || error === DENIED) return error;
    // A rejected load, disposed owner or invalid bundle must not disclose GM-local details.
    return DENIED;
  }
}

export function registerMapQueries() {
  CONFIG.queries[MAP_QUERY] = (request, context) => handle("map", request, context?.user);
  CONFIG.queries[TEMPLATE_QUERY] = (request, context) => handle("template", request, context?.user);
}

/** Pin client UI intents to the exact background the Stage mounted, even during source changes. */
async function dispatch(scene, levelId, channel, intent, explicitSrc) {
  const template = channel === "template";
  const source = currentBundleSrc(scene, levelId);
  const pinned = explicitSrc ?? (matches(mountedStage, scene.id, levelId) ? mountedStage.bundleSrc : source);
  const gm = game.users.activeGM;
  let result;
  if (pausedForUser(game.user)) result = PAUSED;
  else if (!source || pinned !== source) result = DENIED;
  else if (!gm) result = NO_GM;
  else {
    const payload = { ...intent, scene: scene.id, levelId, bundleSrc: source };
    if (gm === game.user) result = await handle(channel, payload, game.user);
    else if (!game.user.hasPermission("QUERY_USER")) result = { ok: false, code: "noPermission" };
    else {
      try {
        result = await gm.query(template ? TEMPLATE_QUERY : MAP_QUERY, payload, { timeout: QUERY_TIMEOUT_MS });
      } catch {
        result = { ok: false, code: "error" };
      }
    }
  }
  if (!result.ok) {
    let key = template ? "ISOMAP.Templates.Denied" : "ISOMAP.MapActionDenied";
    if (result.code === "paused") key = "GAME.PausedWarning";
    else if (result.code === "limit") key = "ISOMAP.Templates.LimitReached";
    else if (result.code === "noPermission") key = template ? "ISOMAP.Templates.NoPermission" : "ISOMAP.MapActionNoPermission";
    else if (result.code === "noGM" || result.code === "error") key = template ? "ISOMAP.Templates.NoGM" : "ISOMAP.DoorDenied";
    ui.notifications.warn(game.i18n.localize(key));
  }
  return result;
}

export function requestDoor(scene, levelId, id, state, expected = "") {
  return dispatch(scene, levelId, "map", { op: "door", id, state, expected });
}

export function requestFeature(scene, levelId, id, active) {
  if (!game.user.isGM) {
    ui.notifications.warn(game.i18n.localize("ISOMAP.Features.GmOnly"));
    return Promise.resolve(DENIED);
  }
  return dispatch(scene, levelId, "map", { op: "feature", id, active });
}

export function dispatchTemplateOp(scene, levelId, op, extra = {}) {
  return dispatch(scene, levelId, "template", { op, ...extra });
}

// DialogV2 owns the frame. Each refresh replaces only its contents with the latest Titan rows.
let dialog;
let dialogHook;
let dialogRevision = 0;

function section(wrap, key, className) {
  const group = document.createElement("section");
  group.className = "isomap-features-section";
  const heading = document.createElement("h3");
  heading.textContent = game.i18n.localize(`ISOMAP.Features.${key}`);
  const list = document.createElement("div");
  list.className = className;
  group.append(heading, list);
  wrap.append(group);
  return list;
}

function label(text, className) {
  const el = document.createElement("span");
  el.className = className;
  el.textContent = text;
  return el;
}

function dialogContent(view, send) {
  const wrap = document.createElement("div");
  wrap.className = "isomap-features-dialog";
  if (view.features.length) {
    const list = section(wrap, "SectionFeatures", "isomap-features-list");
    for (const feature of view.features) {
      const row = document.createElement("label");
      row.className = "isomap-feature-row";
      row.dataset.featureId = feature.id;
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = feature.active;
      input.dataset.featureId = feature.id;
      input.addEventListener("change", () => send(input, { op: "feature", id: feature.id, active: input.checked }));
      const badge = feature.overridden ? "StateOverride" : "StateDefault";
      row.append(input, label(feature.label || feature.id, "isomap-feature-label"),
        label(game.i18n.localize(`ISOMAP.Features.${badge}`), `isomap-feature-badge${feature.overridden ? " overridden" : ""}`));
      list.append(row);
    }
    const reset = document.createElement("button");
    reset.type = "button";
    reset.className = "isomap-feature-reset";
    reset.dataset.action = "reset-features";
    reset.disabled = !view.canReset;
    reset.textContent = game.i18n.localize("ISOMAP.Features.ResetAll");
    reset.addEventListener("click", () => send(reset, { op: "resetFeature", id: "" }));
    list.after(reset);
  }
  if (view.secrets.length) {
    const list = section(wrap, "SectionSecrets", "isomap-secrets-list");
    for (const door of view.secrets) {
      const row = document.createElement("div");
      row.className = "isomap-secret-row";
      row.dataset.doorId = door.id;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "isomap-secret-toggle";
      button.dataset.secretDoorId = door.id;
      button.disabled = !door.enabled;
      const secret = door.state === "secret";
      button.textContent = game.i18n.localize(`ISOMAP.Features.${secret ? "Reveal" : "Conceal"}`);
      button.addEventListener("click", () => send(button, { op: "door", id: door.id,
        state: secret ? "closed" : "secret", expected: door.state }));
      const state = door.enabled ? `ISOMAP.Door.${door.state}` : "ISOMAP.Features.Inactive";
      row.append(label(door.id, "isomap-feature-label"), label(game.i18n.localize(state), "isomap-feature-badge"), button);
      list.append(row);
    }
  }
  return wrap;
}

export function closeMapFeaturesDialog() {
  if (!dialog) return;
  const old = dialog;
  dialog = null;
  dialogRevision++;
  Hooks.off("updateScene", dialogHook);
  old.close().catch(error => console.error(`${MODULE_ID} |`, error));
}

export function openMapFeaturesDialog(stage) {
  if (!stage?.bridge || !stage.isSourceCurrent() || !hasLiveMapControls()) {
    ui.notifications.info(game.i18n.localize("ISOMAP.Features.None"));
    return;
  }
  if (dialog) return dialog.bringToFront();
  const target = live;
  const scene = stage.scene;
  const { levelId, bundleSrc, policy } = target;
  const dlg = dialog = new foundry.applications.api.DialogV2({
    id: "isomap-map-features",
    window: { title: game.i18n.localize("ISOMAP.Features.Title") },
    content: '<div class="isomap-features-mount"></div>',
    buttons: [{ action: "close", label: game.i18n.localize("Close"), default: true }],
  });
  const valid = () => dialog === dlg && target === live && game.user.isGM && current(target);
  const send = async (button, intent) => {
    if (!valid()) return;
    button.disabled = true;
    const version = dialogRevision;
    await dispatch(scene, levelId, "map", intent, bundleSrc);
    if (valid() && version === dialogRevision) refresh();
  };
  const refresh = async () => {
    if (!valid()) return;
    const version = ++dialogRevision;
    const body = dlg.element?.querySelector(".dialog-content");
    if (!body) return;
    try {
      const rows = await invoke(target.dispatch, JSON.stringify({ op: "dialog", facts: { gm: true, levelId },
        policy, flags: mapFlags(scene, levelId, true) }));
      if (!valid() || version !== dialogRevision) return;
      if (!rows.ok) return closeMapFeaturesDialog();
      // Capture after the asynchronous read so a scroll during the request also survives.
      const scroll = [null, ".isomap-features-list", ".isomap-secrets-list"].map(selector => {
        const el = selector ? body.querySelector(selector) : body;
        return el && { selector, top: el.scrollTop, left: el.scrollLeft };
      });
      body.replaceChildren(dialogContent(rows, send));
      for (const pos of scroll) {
        if (!pos) continue;
        const el = pos.selector ? body.querySelector(pos.selector) : body;
        // Native scrolling clamps to the new range if the list became shorter.
        el?.scrollTo({ top: pos.top, left: pos.left, behavior: "instant" });
      }
    } catch (error) {
      if (!valid() || version !== dialogRevision) return;
      console.error(`${MODULE_ID} |`, error);
      closeMapFeaturesDialog();
    }
  };
  dlg.addEventListener("render", refresh);
  dlg.addEventListener("close", () => {
    if (dialog !== dlg) return;
    dialog = null;
    dialogRevision++;
    Hooks.off("updateScene", dialogHook);
  }, { once: true });
  dialogHook = Hooks.on("updateScene", updated => { if (updated.id === scene.id) refresh(); });
  dlg.render({ force: true });
}
