// The JavaScript side of src/isomap/bridge.d.ts: what the renderer may read from Foundry and
// ask of it. Foundry stays the source of truth: every function here reads the viewed Scene's
// documents or goes through their own APIs (Token#control, TokenDocument#move, TokenDocument#update,
// sheets, BaseGrid#measurePath, FogExploration, CONFIG.queries), and each change reaches the
// renderer back as an event.
import { MODULE_ID, bundlePath } from "./scene.mjs";
import { semiGhostOf, spritesheetOf } from "./token-config.mjs";

const DOOR_STATES = new Set(["open", "closed", "locked"]);
const EXPLORED_FLAG = "explored";
/** A FogExploration needs an image; Foundry's own fog replaces this empty one when it saves. */
const NO_IMAGE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYGBgAAAABQABh6FO1AAAAABJRU5ErkJggg==";
const DOORS_FLAG = "doors";
const MOVED_FLAG = "moved";
const TEMPLATES_FLAG = "templates";
const SOCKET = `module.${MODULE_ID}`;
const TEMPLATE_QUERY = `${MODULE_ID}.template`;
const TEMPLATE_KINDS = new Set(["circle", "cone", "line"]);
const MAX_TEMPLATES_PER_LEVEL = 32;
const MAX_TEMPLATES_PER_PLAYER = 8;
const MAX_EFFECT_ICONS = 16;
const MAX_ICON_CACHE = 256;

/** Document hooks after which the snapshot differs (updateToken, deleteToken, moveToken wired separately). */
const CHANGE_HOOKS = [
  "controlToken", "createToken", "updateScene", "updateActor", "updateUser",
  "activateSceneControls", "renderSceneControls", "lightingRefresh",
  "createActiveEffect", "deleteActiveEffect", "updateActiveEffect",
  "createRegion", "updateRegion", "deleteRegion", "pauseGame",
];

/** Active-GM serialization queues for template writes, keyed by `sceneId\0levelId`. */
const templateQueues = new Map();

/** Cached rasterized status-effect RGBA icon promises, keyed by `size\0url`. */
const iconCache = new Map();

/** Parses a Foundry Color, hex string, or integer into a 24-bit RGB integer. */
function parseRgb24(value, fallback = 0xffffff) {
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
function packRGBA(value, fallbackRgb = 0xffffff, alpha = 255) {
  return (((parseRgb24(value, fallbackRgb) << 8) | (alpha & 0xff)) >>> 0);
}

/** Normalizes a color value to a strict `#rrggbb` string. */
function normalizeHexColor(value, fallback = "#ff6b35") {
  const rgb = parseRgb24(value, parseRgb24(fallback, 0xff6b35));
  return `#${rgb.toString(16).padStart(6, "0")}`;
}

/** Whether the Scene's global light applies at its darkness level. */
function globalLight(scene) {
  const light = scene.environment?.globalLight;
  if (!light?.enabled) return false;
  const darkness = scene.environment.darknessLevel ?? 0;
  const { min = 0, max = 1 } = light.darkness ?? {};
  return (darkness >= min) && (darkness <= max);
}

/** The states of the map's doors that the Scene has stored (door id -> state). */
export function doorStates(scene) {
  const stored = scene.getFlag(MODULE_ID, DOORS_FLAG);
  const doors = {};
  for (const [id, state] of Object.entries(stored ?? {})) {
    if (DOOR_STATES.has(state)) doors[id] = state;
  }
  return doors;
}

/** Whether the user may not change doors now: players cannot while the game is paused. */
function pausedForUser(user) {
  return game.paused && !user.isGM;
}

/**
 * Stores door `id` of `scene` as `state`. Players cannot write Scene flags, so they ask the
 * active GM's client, which applies what a player may do: open and close unlocked doors, while
 * the game runs.
 */
export function requestDoor(scene, id, state) {
  if (!DOOR_STATES.has(state)) return;
  if (pausedForUser(game.user)) {
    ui.notifications.warn(game.i18n.localize("GAME.PausedWarning"));
    return;
  }
  if (scene.canUserModify(game.user, "update")) {
    scene.setFlag(MODULE_ID, DOORS_FLAG, { [id]: state });
  } else if (game.users.activeGM) {
    game.socket.emit(SOCKET, { action: "door", scene: scene.id, id, state, user: game.user.id });
  } else {
    ui.notifications.warn(game.i18n.localize("ISOMAP.DoorDenied"));
  }
}

/** The GM side of `requestDoor` (registered once, at `ready`). */
export function registerDoorSocket() {
  game.socket.on(SOCKET, (request, userId) => {
    if (request?.action !== "door" || game.users.activeGM !== game.user) return;
    const user = game.users.get(userId ?? request.user);
    if (!user || pausedForUser(user)) return;
    const scene = game.scenes.get(request.scene);
    if (!scene || !DOOR_STATES.has(request.state) || request.state === "locked") return;
    if (doorStates(scene)[request.id] === "locked") return;
    scene.setFlag(MODULE_ID, DOORS_FLAG, { [request.id]: request.state });
  });
}

/** Serializes template validation + Scene write per `(sceneId, levelId)` on the active GM. */
function enqueueTemplateOp(sceneId, levelId, fn) {
  const key = `${sceneId}\0${levelId ?? ""}`;
  const prev = templateQueues.get(key) ?? Promise.resolve();
  const next = prev.then(fn);
  // Store a settled tail so rejected writes never raise unhandledrejection and later ops still run.
  const tail = next.then(() => {}, () => {}).finally(() => {
    if (templateQueues.get(key) === tail) templateQueues.delete(key);
  });
  templateQueues.set(key, tail);
  return next;
}

/**
 * Authorizes `user` to perform a template operation on `(scene, levelId)`.
 * Mirrors Foundry V14 `SceneNavigation` (`scene-navigation.mjs:86`),
 * `Scene#_getAvailableLevels` (`scene.mjs:459-471`), and `Canvas._determineInitialLevel`
 * (`board.mjs:1421-1435`), and always checks the requested Level's own bundle source.
 */
function authorizeTemplateCaller(scene, levelId, user) {
  if (!(user instanceof foundry.documents.User)) return { ok: false, code: "denied" };
  if (game.paused && !user.isGM) return { ok: false, code: "paused" };
  if (!scene) return { ok: false, code: "denied" };

  const canAccessScene = user.isGM
    || scene.active
    || (scene.navigation && scene.testUserPermission(user, CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED));
  if (!canAccessScene) return { ok: false, code: "denied" };

  const hasLevels = (scene.levels?.size ?? 0) > 0;
  if (hasLevels) {
    if (typeof levelId !== "string" || !scene.levels.has(levelId)) return { ok: false, code: "denied" };
    const level = scene.levels.get(levelId);
    if (bundlePath(level?.background?.src) === null) return { ok: false, code: "denied" };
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
    return { ok: true, levelId: level.id };
  }

  if (levelId !== null && levelId !== "") return { ok: false, code: "denied" };
  if (bundlePath(scene.background?.src) === null) return { ok: false, code: "denied" };
  return { ok: true, levelId: null };
}

/** Validates and applies one template mutation on `scene` for authenticated caller `user`. */
async function applyTemplateOp(scene, user, request) {
  if (game.users.activeGM !== game.user) return { ok: false, code: "noGM" };
  const auth = authorizeTemplateCaller(scene, request?.levelId ?? null, user);
  if (!auth.ok) return auth;
  const levelId = auth.levelId;
  const stored = scene.getFlag(MODULE_ID, TEMPLATES_FLAG);
  const entries = (stored && typeof stored === "object") ? Object.entries(stored) : [];
  const onLevel = entries.filter(([, v]) => v && typeof v === "object" && (v.levelId ?? null) === levelId);

  if (request?.op === "add") {
    if (onLevel.length >= MAX_TEMPLATES_PER_LEVEL) return { ok: false, code: "limit" };
    if (!user.isGM) {
      const ownCount = onLevel.filter(([, v]) => v.author === user.id).length;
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
    const defaultColor = user.color?.css || "#ff6b35";
    const color = normalizeHexColor(raw.color ?? defaultColor, defaultColor);
    const id = foundry.utils.randomID();
    const record = {
      levelId,
      kind: raw.kind,
      x: Math.round(x * 1000) / 1000,
      y: Math.round(y * 1000) / 1000,
      distance: Math.round(distance * 1000) / 1000,
      angle: Math.round(angle * 100) / 100,
      width: Math.round(width * 1000) / 1000,
      rotation: Math.round(rotation * 100) / 100,
      color,
      author: user.id,
    };
    await scene.update({ [`flags.${MODULE_ID}.${TEMPLATES_FLAG}.${id}`]: record });
    return { ok: true, id };
  }

  if (request?.op === "delete") {
    const id = request.id;
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) return { ok: false, code: "denied" };
    const existing = stored?.[id];
    if (!existing || typeof existing !== "object") return { ok: false, code: "missing" };
    if ((existing.levelId ?? null) !== levelId) return { ok: false, code: "denied" };
    if (!user.isGM && existing.author !== user.id) return { ok: false, code: "denied" };
    await scene.update({ [`flags.${MODULE_ID}.${TEMPLATES_FLAG}.${id}`]: new foundry.data.operators.ForcedDeletion() });
    return { ok: true };
  }

  if (request?.op === "clear") {
    const updates = {};
    for (const [id, t] of onLevel) {
      if (user.isGM || t.author === user.id) {
        updates[`flags.${MODULE_ID}.${TEMPLATES_FLAG}.${id}`] = new foundry.data.operators.ForcedDeletion();
      }
    }
    const removed = Object.keys(updates).length;
    if (removed > 0) await scene.update(updates);
    return { ok: true, removed };
  }

  return { ok: false, code: "denied" };
}

/** Registers the authenticated V14 `User#query` handler for spell templates (called once in `init`). */
export function registerTemplateQuery() {
  CONFIG.queries[TEMPLATE_QUERY] = async (request, context) => {
    if (game.users.activeGM !== game.user) return { ok: false, code: "noGM" };
    const user = context?.user;
    if (!(user instanceof foundry.documents.User)) return { ok: false, code: "denied" };
    const scene = typeof request?.scene === "string" ? game.scenes.get(request.scene) : null;
    const levelId = request?.levelId ?? null;
    return enqueueTemplateOp(scene?.id ?? "", levelId, () => applyTemplateOp(scene, user, request));
  };
}

/** Dispatches a template operation through the active GM's serialized queue (`User#query` for non-active-GM clients). */
async function dispatchTemplateOp(scene, levelId, op, extra = {}) {
  const payload = { op, scene: scene.id, levelId: levelId ?? null, ...extra };
  if (game.paused && !game.user.isGM) {
    ui.notifications.warn(game.i18n.localize("GAME.PausedWarning"));
    return { ok: false, code: "paused" };
  }
  let result;
  if (game.users.activeGM === game.user) {
    result = await enqueueTemplateOp(scene.id, payload.levelId, () => applyTemplateOp(scene, game.user, payload));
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
      result = await gm.query(TEMPLATE_QUERY, payload, { timeout: 10000 });
    } catch (error) {
      console.error(`${MODULE_ID} |`, error);
      ui.notifications.warn(game.i18n.localize("ISOMAP.Templates.NoGM"));
      return { ok: false, code: "error" };
    }
  }
  if (result && !result.ok) {
    if (result.code === "paused") ui.notifications.warn(game.i18n.localize("GAME.PausedWarning"));
    else if (result.code === "limit") ui.notifications.warn(game.i18n.localize("ISOMAP.Templates.LimitReached"));
    else if (result.code === "denied") ui.notifications.warn(game.i18n.localize("ISOMAP.Templates.Denied"));
    else if (result.code === "noGM") ui.notifications.warn(game.i18n.localize("ISOMAP.Templates.NoGM"));
  }
  return result;
}

/** Mirrors Foundry V14 `Region#isVisible` (`region.mjs:78-96`), omitting Region-layer-only visibilities. */
function regionVisible(region) {
  if (region.hidden && !game.user.isGM) return false;
  if (region.object?.isFilteredOut) return false;
  const V = CONST.REGION_VISIBILITY;
  switch (region.visibility) {
    case V.ALWAYS: return true;
    case V.OBSERVER: return region.testUserPermission(game.user, CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER);
    case V.GAMEMASTER: return game.user.isGM;
    default: return false;
  }
}

/**
 * Collects level-scoped spell templates from `flags.foundry-isomap.templates` plus read-only
 * visible V14 non-behavior `RegionDocument` circle/cone/line shapes on the viewed Level.
 */
function templatesOf(scene, level, levelId) {
  const out = [];
  const stored = scene.getFlag(MODULE_ID, TEMPLATES_FLAG);
  if (stored && typeof stored === "object") {
    for (const [id, t] of Object.entries(stored)) {
      if (!t || typeof t !== "object" || !TEMPLATE_KINDS.has(t.kind)) continue;
      if ((t.levelId ?? null) !== (levelId ?? null)) continue;
      const distance = Number(t.distance) || 0;
      if (distance <= 0) continue;
      out.push({
        id,
        kind: t.kind,
        x: Number(t.x) || 0,
        y: Number(t.y) || 0,
        distance,
        angle: Number(t.angle) || 0,
        width: Number(t.width) || 0,
        rotation: Number(t.rotation) || 0,
        color: packRGBA(t.color, 0xff6b35, 255),
        owner: game.user.isGM || (t.author === game.user.id),
      });
    }
  }

  // Read-only projection of visible V14 non-behavior Region template shapes on this Level.
  const dimensions = scene.dimensions;
  const gridSize = scene.grid?.size || 100;
  for (const region of scene.regions ?? []) {
    if (level && !region.levels?.has(level.id)) continue;
    if ((region.behaviors?.size ?? 0) > 0 || region.restriction?.enabled) continue;
    if (!regionVisible(region)) continue;
    const shapes = region.shapes ?? [];
    // Skip Regions with subtracted hole shapes that cannot be faithfully represented per-shape.
    if (shapes.some(s => s?.hole === true)) continue;
    const color = packRGBA(region.color, 0xff6b35, 255);
    for (let i = 0; i < shapes.length; i++) {
      const shape = shapes[i];
      if (!shape || shape.gridBased === true) continue;
      if (shape.type !== "circle" && shape.type !== "cone" && shape.type !== "line") continue;
      if (shape.type === "cone" && ((shape.curvature ?? "round") !== "round" || !(shape.angle > 0))) continue;
      const distance = (shape.type === "line" ? shape.length : shape.radius) / gridSize;
      if (!(distance > 0)) continue;
      const width = shape.type === "line" ? (shape.width / gridSize) : 0;
      if (shape.type === "line" && !(width > 0)) continue;
      const angle = shape.type === "cone" ? shape.angle : 0;
      // Foundry V14 shapes use 0° = +x clockwise (`shapes.mjs:392`); isomap uses 0° = +y clockwise.
      const rotation = ((((shape.rotation ?? 0) - 90) % 360) + 360) % 360;
      out.push({
        id: `region:${region.id}:${i}`,
        kind: shape.type,
        x: (shape.x - dimensions.sceneX) / gridSize - 0.5,
        y: (shape.y - dimensions.sceneY) / gridSize - 0.5,
        distance,
        angle,
        width,
        rotation,
        color,
        owner: false,
      });
    }
  }
  return out;
}

/** Rasterizes a single image URL (SVG/WebP/PNG) into a `size` x `size` straight RGBA Uint8Array. */
async function rasterizeImageUrl(url, size) {
  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = "anonymous";
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error(`failed to load icon: ${url}`));
    el.src = url;
  });
  const canvas = (typeof OffscreenCanvas !== "undefined")
    ? new OffscreenCanvas(size, size)
    : Object.assign(document.createElement("canvas"), { width: size, height: size });
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return new Uint8Array(0);
  ctx.clearRect(0, 0, size, size);
  const nw = img.naturalWidth || size;
  const nh = img.naturalHeight || size;
  const scale = Math.min(size / nw, size / nh);
  const dw = nw * scale;
  const dh = nh * scale;
  ctx.drawImage(img, (size - dw) * 0.5, (size - dh) * 0.5, dw, dh);
  const { data } = ctx.getImageData(0, 0, size, size);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

/** Cached async icon rasterizer with `icons/svg/hazard.svg` fallback. */
function loadIconCached(url, rawSize) {
  if (typeof url !== "string" || !url) return Promise.resolve(new Uint8Array(0));
  const size = Math.max(1, Math.min(128, Math.round(Number(rawSize) || 32)));
  const key = `${size}\0${url}`;
  if (iconCache.has(key)) return iconCache.get(key);
  const promise = (async () => {
    try {
      return await rasterizeImageUrl(url, size);
    } catch {
      const fallback = new URL(foundry.utils.getRoute("icons/svg/hazard.svg"), location.href).href;
      if (fallback === url) return new Uint8Array(0);
      try {
        return await rasterizeImageUrl(fallback, size);
      } catch {
        return new Uint8Array(0);
      }
    }
  })();
  if (iconCache.size >= MAX_ICON_CACHE) {
    const oldest = iconCache.keys().next().value;
    if (oldest !== undefined) iconCache.delete(oldest);
  }
  iconCache.set(key, promise);
  return promise;
}

/**
 * Whether the user may read the name of `token` while pointing at it, as Foundry's nameplate
 * (`Token#_canViewMode` with the pointer over it): never for a secret Token.
 */
function nameVisible(document) {
  if (document.isSecret) return false;
  const modes = CONST.TOKEN_DISPLAY_MODES;
  switch (document.displayName) {
    case modes.ALWAYS: case modes.HOVER: return true;
    case modes.OWNER: case modes.OWNER_HOVER: return document.isOwner;
    case modes.CONTROL: return document.object?.controlled === true;
    default: return false;
  }
}

/** The statuses that blind a vision source (`Token#_getVisionBlindedStates`). */
const BLINDING = ["BLIND", "BURROW"];

/**
 * Whether Token `document` is blinded: by a blinding status, or as its prepared vision source
 * has it (blinded, suppressed or disabled; also by a system's or module's own rules).
 */
function blinded(document) {
  if (BLINDING.some(key => CONFIG.specialStatusEffects[key] && document.hasStatusEffect(CONFIG.specialStatusEffects[key]))) {
    return true;
  }
  const source = document.object?.vision;
  return !!source && (source.isBlinded || source.suppressed || source.data?.disabled === true);
}

/** The sight a Token has: whether it sees at all, and Foundry's radius of it in grid cells. */
function sightOf(document, distance) {
  const sight = document.sight;
  const sees = sight.enabled && (sight.visionMode !== "blindness") && !blinded(document);
  const range = sight.range;
  // `Token#getLightRadius`: 0 is 0; otherwise the range plus half the Token's smaller side.
  let radius = -1;
  if (range === 0) radius = 0;
  else if (Number.isFinite(range)) radius = (range / distance) + (Math.min(document.width, document.height) / 2);
  return { sees, radius, angle: sight.angle, visionMode: sight.visionMode, attenuation: sight.attenuation };
}

/** Visible status-effect icons on `document`, mirroring Foundry V14 `Token#_drawEffects`. */
function effectsOf(document) {
  const SHOW_ICON = CONST.ACTIVE_EFFECT_SHOW_ICON;
  const applied = document.actor?.appliedEffects ?? [];
  const out = [];
  for (const effect of applied) {
    if (out.length >= MAX_EFFECT_ICONS) break;
    const show = (effect.showIcon === SHOW_ICON.ALWAYS)
      || ((effect.showIcon === SHOW_ICON.CONDITIONAL) && effect.isTemporary);
    if (!show || !effect.img) continue;
    out.push({
      img: new URL(foundry.utils.getRoute(effect.img), location.href).href,
      tint: packRGBA(effect.tint, 0xffffff, 255),
    });
  }
  return out;
}

/** Whether `document` carries Foundry's defeated/dead status condition. */
function isDead(document) {
  const defeated = CONFIG.specialStatusEffects?.DEFEATED;
  if (defeated && document.hasStatusEffect(defeated)) return true;
  return document.actor?.statuses?.has("dead") === true;
}

/** The bridge of one mounted renderer, for the viewed `scene`. */
export class Bridge {
  /**
   * @param {Scene} scene
   * @param {(topic: string, payload: object) => void} onPublish  Renderer state, as it changes.
   * @param {{openTokenHud?: (id: string) => void, onHudRefresh?: () => void}} [uiHooks]
   */
  constructor(scene, onPublish, uiHooks = {}) {
    this.scene = scene;
    this.onPublish = onPublish;
    this.onOpenTokenHud = uiHooks.openTokenHud ?? null;
    this.onHudRefresh = uiHooks.onHudRefresh ?? null;
    this.listener = null;
    this.disposed = false;
    this.selecting = false;
    this.lastOwnedTokenId = null;
    /** Committed Foundry movement correlation per Token id: `{ id, x, y, teleport }`. */
    this.lastMoves = new Map();
    // Pin Scene and Level at construction so async FogExploration flushes and template writes
    // always target the exact Level this bridge mounted for.
    this.sceneId = scene.id;
    this.levelId = (canvas.level?.parent === scene ? canvas.level.id : null) ?? scene._view ?? null;
    this.userId = game.user.id;
    this.generation = 0;

    this.hooks = CHANGE_HOOKS.map(name => [name, Hooks.on(name, () => this.changed(name))]);
    this.hooks.push(["updateToken", Hooks.on("updateToken", (document, changed, options) => {
      if (document.parent?.id !== this.sceneId) return;
      this.recordMove(document, options?._movement?.[document.id], options);
      this.changed("updateToken");
    })]);
    this.hooks.push(["moveToken", Hooks.on("moveToken", (document, movement, operation) => {
      if (document.parent?.id !== this.sceneId) return;
      if (this.recordMove(document, movement, operation)) this.changed("moveToken");
    })]);
    this.hooks.push(["deleteToken", Hooks.on("deleteToken", document => {
      if (document.parent?.id === this.sceneId) this.lastMoves.delete(document.id);
      this.changed("deleteToken");
    })]);
    // Foundry prepares vision sources after the document hooks: blindness it decides there
    // shows on its next sight refresh.
    this.blindKey = "";
    this.hooks.push(["sightRefresh", Hooks.on("sightRefresh", () => this.checkBlindness())]);
    // Clear movement tallies automatically on Combat turn/round change or combat end (active GM).
    this.hooks.push(["updateCombat", Hooks.on("updateCombat", (combat, changed) => {
      if (game.users.activeGM !== game.user || !combat.started) return;
      if (!("turn" in changed) && !("round" in changed)) return;
      if (combat.scene && combat.scene.id !== this.sceneId) return;
      this.clearSceneMovement();
    })]);
    this.hooks.push(["deleteCombat", Hooks.on("deleteCombat", combat => {
      if (game.users.activeGM !== game.user) return;
      if (combat.scene && combat.scene.id !== this.sceneId) return;
      this.clearSceneMovement();
    })]);
    /**
     * The user's FogExploration of the Scene (null: none yet); the record stored there when it
     * was loaded ("" after a reset), which the renderer merges, unchanged by later saves; and
     * whether it has been read. The renderer saves only after merging it.
     */
    this.fog = null;
    this.loadedRecord = "";
    this.fogLoaded = false;
    this.fogUnreadable = false;
    this.loadDelivery = null;
    this.loading = this.loadExplored();
    this.fogQueue = this.loading;
    this.onFogReset = ({ sceneId }) => {
      if (sceneId !== this.sceneId) return;
      // Saves asked for until now hold what is being forgotten.
      this.generation++;
      this.fogQueue = this.fogQueue.then(() => {
        this.fog = null;
        this.loadedRecord = "";
        this.send("fog", "reset");
      });
    };
    game.socket.on("resetFog", this.onFogReset);
    queueMicrotask(() => this.ensurePlayerSelection());
  }

  dispose() {
    this.disposed = true;
    for (const [name, id] of this.hooks) Hooks.off(name, id);
    this.hooks = [];
    game.socket.off("resetFog", this.onFogReset);
    this.lastMoves.clear();
    this.listener = null;
  }

  /** Records a committed Foundry movement operation for local/remote teleport correlation. */
  recordMove(document, movement, operation) {
    if (!movement?.id || !movement.passed?.waypoints?.length) return false;
    const prev = this.lastMoves.get(document.id);
    if (prev && prev.id === movement.id && prev.x === document.x && prev.y === document.y) return false;
    let isTeleport = false;
    if (operation?.isomapMove === "teleport") {
      isTeleport = true;
    } else if (operation?.isomapMove === "move") {
      isTeleport = false;
    } else if (operation?.animate !== false) {
      const lastAction = movement.passed.waypoints.at(-1)?.action;
      const cfg = lastAction ? CONFIG.Token.movement?.actions?.[lastAction] : null;
      isTeleport = Boolean(cfg?.teleport && cfg?.visualize !== false);
    }
    this.lastMoves.set(document.id, {
      id: movement.id,
      x: document.x,
      y: document.y,
      teleport: isTeleport,
    });
    return true;
  }

  /** Tells the renderer when a Token's prepared vision turned blinded or back. */
  checkBlindness() {
    const key = this.scene.tokens.filter(blinded).map(d => d.id).join(",");
    if (key === this.blindKey) return;
    this.blindKey = key;
    this.changed("sightRefresh");
  }

  /** Sends the renderer an event (see `watch` in bridge.d.ts); resolves once it handled it. */
  send(name, payload) {
    return this.listener?.call(name, payload).catch(() => {}) ?? Promise.resolve();
  }

  /** Tells the renderer the snapshot changed. */
  changed(reason) {
    if (reason === "controlToken" || reason === "createToken" || reason === "deleteToken") {
      queueMicrotask(() => this.ensurePlayerSelection());
    }
    if (reason === "updateToken" || reason === "deleteToken" || reason === "updateActor"
        || reason === "createActiveEffect" || reason === "updateActiveEffect" || reason === "deleteActiveEffect") {
      this.onHudRefresh?.();
    }
    this.send("change", reason);
  }

  /** Picks the best owned Token on the viewed Level for a non-GM player to keep selected. */
  preferredOwnedToken() {
    const level = this.level;
    const owned = [];
    for (const document of this.scene.tokens) {
      if (level && !document.includedInLevel(level)) continue;
      if (document.isOwner && document.object) owned.push(document);
    }
    if (!owned.length) return null;
    if (this.lastOwnedTokenId) {
      const prev = owned.find(d => d.id === this.lastOwnedTokenId);
      if (prev) return prev;
    }
    const charId = game.user.character?.id ?? null;
    const canSee = d => d.sight.enabled && (d.sight.visionMode !== "blindness") && !blinded(d);
    return owned.find(d => charId && d.actorId === charId && canSee(d))
      ?? owned.find(canSee)
      ?? owned.find(d => charId && d.actorId === charId)
      ?? owned[0];
  }

  /** Keeps at least one owned Token controlled for non-GM players so the map never blanks out. */
  ensurePlayerSelection() {
    if (this.disposed || game.user.isGM || this.selecting || canvas.scene?.id !== this.sceneId) return;
    const controlled = canvas.tokens.controlled;
    if (controlled.length > 0) {
      this.lastOwnedTokenId = controlled[0].id;
      return;
    }
    const token = this.preferredOwnedToken();
    if (!token?.object) return;
    this.selecting = true;
    try {
      token.object.control({ releaseOthers: true });
    } finally {
      this.selecting = false;
    }
  }

  /** A keyboard step of the controlled Tokens, in grid cells. */
  nudge(dx, dy) {
    this.send("nudge", `${dx},${dy}`);
  }

  /** Cycles controlled Token facings by `delta` 45-degree steps (-1 or +1). */
  rotate(delta) {
    this.send("rotate", String(delta < 0 ? -1 : 1));
  }

  /** Sends a clipboard teleport action ("cut" or "paste") to the renderer, blocked for paused players. */
  clipboard(action) {
    if (pausedForUser(game.user)) {
      ui.notifications.warn(game.i18n.localize("GAME.PausedWarning"));
      return;
    }
    this.send("clipboard", action);
  }

  /** Sends a priority Escape cancellation to the renderer (clears drag/ruler/template/cut buffer). */
  cancel(reason = "escape") {
    this.send("cancel", reason);
  }

  /** Sends updated spell template tool options (`{ coneAngle, lineWidth }`) to the renderer. */
  templateConfig(cfg) {
    this.send("templateConfig", JSON.stringify(cfg));
  }

  /**
   * Asks the renderer to store what is still unsaved, and waits until Foundry has it: after the
   * stored record has been read and merged (before, the renderer has nothing it may store).
   */
  async flush() {
    await this.loading;
    await this.deliverLoad();
    await this.send("fog", "flush");
    await this.fogQueue;
  }

  token(id) {
    return this.scene.tokens.get(id) ?? null;
  }

  /** Whether the Scene remembers what Tokens have explored. */
  get remembers() {
    return this.scene.tokenVision && (this.scene.fog.mode > CONST.FOG_EXPLORATION_MODES.DISABLED);
  }

  /** The Level being viewed (null before the canvas has one). */
  get level() {
    return (canvas.level?.parent === this.scene) ? canvas.level : null;
  }

  /**
   * The user's FogExploration of the Scene and Level that holds the explored record: Foundry's
   * own fog may have made a newer one beside it (its canvas computes vision too), so the one with
   * the record wins over the newest.
   */
  async findFog() {
    const cls = foundry.documents.FogExploration.implementation;
    // Foundry's lookup is for the Level the Scene shows now: only while that is this bridge's.
    const newest = ((this.scene._view ?? null) === this.levelId) ? await cls.load({ scene: this.scene }) : null;
    const flagged = game.collections.get("FogExploration").filter(d => ((d.user?.id ?? d.user) === this.userId)
      && ((d.scene?.id ?? d.scene) === this.sceneId) && (d.level === this.levelId) && d.getFlag(MODULE_ID, EXPLORED_FLAG));
    flagged.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
    return flagged[0] ?? newest;
  }

  /**
   * Reads the explored record stored in the user's FogExploration, then tells the renderer
   * (also when there is none). If it cannot be read, nothing is ever written over it.
   */
  async loadExplored() {
    try {
      this.fog = await this.findFog();
      this.loadedRecord = this.fog?.getFlag(MODULE_ID, EXPLORED_FLAG) ?? "";
    } catch (error) {
      this.fogUnreadable = true;
      console.error(`${MODULE_ID} |`, error);
    }
    this.fogLoaded = true;
    this.deliverLoad();
  }

  /** Tells the renderer, once, that the stored record is there to merge (when it listens). */
  deliverLoad() {
    if (!this.loadDelivery && this.fogLoaded && this.listener) this.loadDelivery = this.send("fog", "load");
    return this.loadDelivery ?? Promise.resolve();
  }

  explored() {
    return this.loadedRecord;
  }

  /**
   * Stores `record` (the renderer's revision `revision`, which holds the loaded record) in the
   * user's FogExploration of the Scene and Level, creating it if there is none; tells the renderer
   * whether Foundry stored it. A save asked for before a fog reset is dropped.
   */
  saveExplored(record, revision) {
    if (this.fogUnreadable) return;
    if (!this.fogLoaded) {
      this.send("fog", `failed ${revision}`);
      return;
    }
    const generation = this.generation;
    this.fogQueue = this.fogQueue.then(async () => {
      if (generation !== this.generation) return;
      const cls = foundry.documents.FogExploration.implementation;
      if (!this.fog?.id) this.fog = await this.findFog();
      if (this.fog?.id) {
        await this.fog.update({ [`flags.${MODULE_ID}.${EXPLORED_FLAG}`]: record }, { loadFog: false });
      } else {
        this.fog = await cls.create({ scene: this.sceneId, user: this.userId, level: this.levelId,
          explored: NO_IMAGE, flags: { [MODULE_ID]: { [EXPLORED_FLAG]: record } } });
      }
      this.send("fog", `saved ${revision}`);
    }).catch(error => {
      console.error(`${MODULE_ID} |`, error);
      this.send("fog", `failed ${revision}`);
    });
  }

  snapshot() {
    const scene = this.scene;
    const dimensions = scene.dimensions;
    const controls = ui.controls;
    const tokenTools = controls?.control?.name === "tokens";
    const level = this.level;
    const distance = scene.grid.distance || 1;
    const actions = CONFIG.Token.movement?.actions ?? {};
    const defaultAction = CONFIG.Token.movement?.defaultAction ?? "walk";
    const tokens = [];
    for (const document of scene.tokens) {
      // Only the Tokens of the viewed Level and those it sees from below or above.
      if (level && !document.includedInLevel(level)) continue;
      const sheet = spritesheetOf(document);
      const movementAction = document.movementAction ?? defaultAction;
      const lastMove = this.lastMoves.get(document.id) ?? null;
      tokens.push({
        id: document.id,
        name: nameVisible(document) ? document.name : "",
        x: document.x,
        y: document.y,
        width: document.width,
        height: document.height,
        elevation: document.elevation ?? 0,
        rotation: document.rotation,
        lockRotation: document.lockRotation,
        hidden: document.hidden,
        disposition: document.disposition,
        sheet: sheet ? new URL(foundry.utils.getRoute(sheet), location.href).href : "",
        semiGhost: semiGhostOf(document),
        movementAction,
        isTeleport: Boolean(actions[movementAction]?.teleport),
        moveId: lastMove?.id ?? "",
        moveX: lastMove?.x ?? document.x,
        moveY: lastMove?.y ?? document.y,
        moveTeleport: Boolean(lastMove?.teleport),
        effects: effectsOf(document),
        statuses: Array.from(document.actor?.statuses ?? []),
        dead: isDead(document),
        owner: document.isOwner,
        controlled: document.object?.controlled === true,
        located: !level || document.locatedInLevel(level),
        sight: sightOf(document, distance),
        moved: (document.isOwner || game.user.isGM) ? Math.max(0, Number(document.getFlag(MODULE_ID, MOVED_FLAG)) || 0) : 0,
      });
    }
    const diagonals = canvas.grid?.diagonals ?? game.settings.get("core", "gridDiagonals");
    return JSON.stringify({
      scene: scene.id,
      isGM: game.user.isGM,
      paused: Boolean(game.paused),
      tokenVision: scene.tokenVision,
      darkness: scene.environment?.darknessLevel ?? 0,
      globalLight: globalLight(scene),
      grid: { size: scene.grid.size, distance, units: scene.grid.units ?? "",
              diagonals: diagonals !== CONST.GRID_DIAGONALS.ILLEGAL, diagonalRule: diagonals },
      originX: dimensions.sceneX,
      originY: dimensions.sceneY,
      tool: tokenTools ? (controls.tool?.name ?? "select") : "select",
      fog: this.remembers,
      cutaway: game.settings.get(MODULE_ID, "cutaway"),
      flicker: game.settings.get(MODULE_ID, "flicker"),
      unconstrained: game.user.isGM && tokenTools && controls.control.tools.unconstrainedMovement?.active === true,
      userColor: packRGBA(game.user.color, 0xff6b35, 255),
      doors: doorStates(scene),
      templates: templatesOf(scene, level, this.levelId),
      tokens,
    });
  }

  /** Controls Token `id`; with `additive` (Shift) keeps the others, or releases it if controlled. */
  controlToken(id, additive) {
    const token = this.token(id)?.object;
    if (!token) return;
    if (!canvas.tokens.active) canvas.tokens.activate();
    if (additive && token.controlled) {
      if (!game.user.isGM && canvas.tokens.controlled.length <= 1) return;
      token.release();
    } else {
      token.control({ releaseOthers: !additive });
    }
  }

  releaseTokens() {
    if (!game.user.isGM) return;
    canvas.tokens.releaseAll();
  }

  moveToken(id, x, y, rotation, moved = 0, teleport = false) {
    const document = this.token(id);
    if (!document?.canUserModify(game.user, "update")) return;
    if (game.paused && !game.user.isGM) {
      ui.notifications.warn(game.i18n.localize("GAME.PausedWarning"));
      return;
    }
    let nx = document.x;
    let ny = document.y;
    if (x !== document.x || y !== document.y) {
      // Where Foundry would put the Token's corner on its grid.
      const snapped = document.getSnappedPosition({ x, y });
      nx = snapped.x;
      ny = snapped.y;
    }
    const posChanged = nx !== document.x || ny !== document.y;
    const extra = {};
    if (rotation >= 0) {
      const norm = ((rotation % 360) + 360) % 360;
      if (norm !== document.rotation) extra.rotation = norm;
    }
    if (posChanged && moved > 0) {
      const prev = Math.max(0, Number(document.getFlag(MODULE_ID, MOVED_FLAG)) || 0);
      extra[`flags.${MODULE_ID}.${MOVED_FLAG}`] = Math.round((prev + moved) * 100) / 100;
    }
    if (posChanged) {
      const actions = CONFIG.Token.movement?.actions ?? {};
      const defaultAction = CONFIG.Token.movement?.defaultAction ?? "walk";
      const docAction = document.movementAction ?? defaultAction;
      const action = teleport
        ? "blink"
        : (actions[docAction]?.teleport ? defaultAction : docAction);
      document.move(
        { x: nx, y: ny, action, snapped: true, ...extra },
        {
          animate: false,
          autoRotate: false,
          showRuler: false,
          constrainOptions: { ignoreWalls: true, ignoreCost: true },
          isomapMove: teleport ? "teleport" : "move",
        },
      ).catch(error => console.error(`${MODULE_ID} |`, error));
    } else if (Object.keys(extra).length) {
      document.update(extra).catch(error => console.error(`${MODULE_ID} |`, error));
    }
  }

  /** Clears the movement tally on Token `id`, controlled Tokens, or all Tokens (GM fallback). */
  resetMovement(id = "") {
    const hasMoved = d => Math.max(0, Number(d.getFlag(MODULE_ID, MOVED_FLAG)) || 0) > 0;
    let targets = [];
    if (id) {
      const document = this.token(id);
      if (document?.canUserModify(game.user, "update") && hasMoved(document)) targets = [document];
    } else {
      for (const document of this.scene.tokens) {
        if (document.object?.controlled && document.canUserModify(game.user, "update") && hasMoved(document)) {
          targets.push(document);
        }
      }
      if (!targets.length && game.user.isGM) {
        for (const document of this.scene.tokens) {
          if (hasMoved(document)) targets.push(document);
        }
      }
    }
    if (!targets.length) return;
    Promise.all(targets.map(d => d.unsetFlag(MODULE_ID, MOVED_FLAG)))
      .catch(error => console.error(`${MODULE_ID} |`, error));
  }

  /** Clears every Token's movement tally on the Scene (active GM, e.g. on combat turn change). */
  clearSceneMovement() {
    const updates = [];
    for (const document of this.scene.tokens) {
      if (Math.max(0, Number(document.getFlag(MODULE_ID, MOVED_FLAG)) || 0) > 0) {
        updates.push({ _id: document.id, [`flags.${MODULE_ID}.${MOVED_FLAG}`]: new foundry.data.operators.ForcedDeletion() });
      }
    }
    if (!updates.length) return;
    this.scene.updateEmbeddedDocuments("Token", updates).catch(error => console.error(`${MODULE_ID} |`, error));
  }

  openTokenHud(id) {
    this.onOpenTokenHud?.(id ?? "");
  }

  openActorSheet(id) {
    const actor = this.token(id)?.actor;
    if (actor?.testUserPermission(game.user, CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED)) actor.sheet?.render(true);
  }

  openTokenSheet(id) {
    const document = this.token(id);
    if (document?.isOwner) document.sheet?.render(true);
  }

  loadIcon(url, size) {
    return loadIconCached(url, size);
  }

  addTemplate(templateJson) {
    let parsed;
    try {
      parsed = JSON.parse(templateJson);
    } catch {
      return;
    }
    dispatchTemplateOp(this.scene, this.levelId, "add", { template: parsed })
      .catch(error => console.error(`${MODULE_ID} |`, error));
  }

  removeTemplate(id) {
    if (!id) return;
    dispatchTemplateOp(this.scene, this.levelId, "delete", { id })
      .catch(error => console.error(`${MODULE_ID} |`, error));
  }

  clearTemplates() {
    dispatchTemplateOp(this.scene, this.levelId, "clear")
      .catch(error => console.error(`${MODULE_ID} |`, error));
  }

  setDoor(id, state) {
    requestDoor(this.scene, id, state);
  }

  measurePath(waypoints) {
    const flat = JSON.parse(waypoints);
    const points = [];
    for (let i = 0; i + 1 < flat.length; i += 2) points.push({ x: flat[i], y: flat[i + 1] });
    if (points.length < 2) return 0;
    return canvas.grid.measurePath(points).distance;
  }

  notify(level, message) {
    const show = ui.notifications[level] ?? ui.notifications.info;
    show.call(ui.notifications, message);
  }

  localize(key, data) {
    return game.i18n.format(`ISOMAP.${key}`, JSON.parse(data || "{}"));
  }

  publish(topic, payload) {
    this.onPublish(topic, JSON.parse(payload));
  }

  /** The custom bindings src/isomap/bridge.d.ts declares. */
  bindings() {
    return {
      snapshot: () => this.snapshot(),
      watch: listener => {
        this.listener = listener;
        // The stored record may have been read before the renderer listened. (Told once the
        // renderer runs again: it is inside this call now.)
        setTimeout(() => this.deliverLoad(), 0);
      },
      controlToken: (id, additive) => this.controlToken(id, additive),
      releaseTokens: () => this.releaseTokens(),
      moveToken: (id, x, y, rotation, moved, teleport) => this.moveToken(id, x, y, rotation, moved, teleport),
      resetMovement: id => this.resetMovement(id),
      openTokenHud: id => this.openTokenHud(id),
      openActorSheet: id => this.openActorSheet(id),
      openTokenSheet: id => this.openTokenSheet(id),
      loadIcon: (url, size) => this.loadIcon(url, size),
      addTemplate: templateJson => this.addTemplate(templateJson),
      removeTemplate: id => this.removeTemplate(id),
      clearTemplates: () => this.clearTemplates(),
      setDoor: (id, state) => this.setDoor(id, state),
      measurePath: waypoints => this.measurePath(waypoints),
      notify: (level, message) => this.notify(level, message),
      localize: (key, data) => this.localize(key, data),
      explored: () => this.explored(),
      saveExplored: (record, revision) => this.saveExplored(record, revision),
      publish: (topic, payload) => this.publish(topic, payload),
    };
  }
}
