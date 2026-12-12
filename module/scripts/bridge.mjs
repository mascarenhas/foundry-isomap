// The JavaScript side of src/isomap/bridge.d.ts: what the renderer may read from Foundry and
// ask of it. Foundry stays the source of truth: every function here reads the viewed Scene's
// documents or goes through their own APIs (Token#control, TokenDocument#move, TokenDocument#update,
// sheets, BaseGrid#measurePath, FogExploration, CONFIG.queries), and each change reaches the
// renderer back as an event.
import {
  SURFACE_FLAG, TEMPLATES_FLAG, dispatchTemplateOp, doorStates, doorStatesV2, featureOverridesV2,
  isSafeId, packRGBA, pausedForUser, requestDoor, surfaceOf,
} from "./map-actions.mjs";
import { MODULE_ID } from "./scene.mjs";
import { semiGhostOf, spritesheetOf } from "./token-config.mjs";

export { doorStates };

const EXPLORED_FLAG = "explored";
/** A FogExploration needs an image; Foundry's own fog replaces this empty one when it saves. */
const NO_IMAGE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYGBgAAAABQABh6FO1AAAAABJRU5ErkJggg==";
const MOVED_FLAG = "moved";
const TEMPLATE_KINDS = new Set(["circle", "cone", "line"]);
const MAX_EFFECT_ICONS = 16;
const MAX_ICON_CACHE = 256;
const QUALITY_LEVELS = { low: 0, medium: 1, high: 2 };

/** Maps the client `graphicsQuality` setting to 0 (low), 1 (medium, default), or 2 (high). */
function graphicsQualityOf() {
  const raw = game.settings.get(MODULE_ID, "graphicsQuality");
  return Object.prototype.hasOwnProperty.call(QUALITY_LEVELS, raw) ? QUALITY_LEVELS[raw] : 1;
}

/** Document hooks after which the snapshot differs (updateToken, deleteToken, moveToken wired separately). */
const CHANGE_HOOKS = [
  "controlToken", "createToken", "updateScene", "updateActor", "updateUser",
  "activateSceneControls", "renderSceneControls",
  "createActiveEffect", "deleteActiveEffect", "updateActiveEffect",
  "createRegion", "updateRegion", "deleteRegion", "pauseGame",
];

/** Cached rasterized status-effect RGBA icon promises, keyed by `size\0url`. */
const iconCache = new Map();

/** Whether the Scene's global light applies at its darkness level. */
function globalLight(scene) {
  const light = scene.environment?.globalLight;
  if (!light?.enabled) return false;
  const darkness = scene.environment.darknessLevel ?? 0;
  const { min = 0, max = 1 } = light.darkness ?? {};
  return (darkness >= min) && (darkness <= max);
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
function templatesOf(scene, level, levelId, mapVersion) {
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
        surface: mapVersion >= 2 && isSafeId(t.surface) ? t.surface : "",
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
        surface: "",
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
  else if (Number.isFinite(range)) radius = (range / distance) + (Math.min(document._source.width, document._source.height) / 2);
  return { sees, radius, angle: sight.angle, visionMode: sight.visionMode, attenuation: sight.attenuation };
}

/**
 * Positive light emitted by `document` at the Scene's current darkness level, in grid cells,
 * mirroring Foundry V14 `Token#emitsLight` and `Token#getLightRadius`. Returns null when inactive.
 */
function lightOf(document, scene, distance) {
  const light = document.light;
  if (!light || document.hidden || light.negative || !(light.bright > 0 || light.dim > 0)) return null;
  if (CONFIG.specialStatusEffects?.BURROW && document.hasStatusEffect(CONFIG.specialStatusEffects.BURROW)) {
    return null;
  }
  const source = document.object?.light;
  if (source?.data?.disabled === true || source?.active === false) return null;
  const darkness = scene.environment?.darknessLevel ?? 0;
  const { min = 0, max = 1 } = light.darkness ?? {};
  if (darkness < min || darkness > max) return null;
  const half = Math.min(document._source.width, document._source.height) / 2;
  const bright = light.bright > 0 ? (light.bright / distance) + half : 0;
  const dim = light.dim > 0 ? (light.dim / distance) + half : 0;
  const radius = Math.max(bright, dim);
  const { angle, attenuation, alpha, luminosity } = light;
  const hasColor = light.color != null;
  const color = packRGBA(light.color, 0xffffff, 255);
  const animType = light.animation?.type;
  const flicker = animType === "torch" || animType === "flame" || animType === "pulse";
  return { bright, dim, radius, angle, attenuation, alpha, luminosity, color, tinted: hasColor, flicker };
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
   * @param {{
   *   openTokenHud?: (id: string) => void,
   *   onHudRefresh?: () => void,
   *   getHudTokenId?: () => string,
   *   onMapPolicy?: (json: string) => void,
   *   onResolveDrop?: (request: number, gx: number, gy: number, band: string, ok: boolean) => void,
   *   onHudAnchor?: (id: string, gx: number, gy: number, lift: number, visible: boolean) => void,
   *   onSurfaceChoices?: (json: string) => void,
   *   onSceneGeometryChange?: () => void,
   * }} [uiHooks]
   */
  constructor(scene, onPublish, uiHooks = {}) {
    this.scene = scene;
    this.onPublish = onPublish;
    this.onOpenTokenHud = uiHooks.openTokenHud ?? null;
    this.onHudRefresh = uiHooks.onHudRefresh ?? null;
    this.getHudTokenId = uiHooks.getHudTokenId ?? null;
    this.onMapPolicy = uiHooks.onMapPolicy ?? null;
    this.onResolveDrop = uiHooks.onResolveDrop ?? null;
    this.onHudAnchor = uiHooks.onHudAnchor ?? null;
    this.onSurfaceChoices = uiHooks.onSurfaceChoices ?? null;
    this.onSceneGeometryChange = uiHooks.onSceneGeometryChange ?? null;
    this.listener = null;
    this.disposed = false;
    this.selecting = false;
    this.selectionQueued = false;
    this.lastOwnedTokenId = null;
    /** Loaded bundle schema version (1 or 2), set from `publish("map", ...)` before first snapshot. */
    this.mapVersion = 1;
    /** Committed Foundry movement correlation per Token id: `{ id, x, y, teleport }`. */
    this.lastMoves = new Map();
    this.turns = new Map();
    // Pin Scene and Level at construction so async FogExploration flushes and map/template writes
    // always target the exact Level this bridge mounted for.
    this.sceneId = scene.id;
    this.levelId = (canvas.level?.parent === scene ? canvas.level.id : null) ?? scene._view ?? null;
    this.userId = game.user.id;
    this.generation = 0;

    this.hooks = CHANGE_HOOKS.map(name => [name, Hooks.on(name, doc => {
      if (name === "updateScene" && doc?.id === this.sceneId) this.onSceneGeometryChange?.();
      this.changed(name);
    })]);
    this.hooks.push(["updateToken", Hooks.on("updateToken", (document, changed, options) => {
      if (document.parent?.id !== this.sceneId) return;
      const movement = options?._movement?.[document.id];
      if (movement) {
        this.recordMove(document, movement, options);
      } else if (options?.isomapMove === "transfer"
          || changed?.flags?.[MODULE_ID]?.[SURFACE_FLAG] !== undefined) {
        // Same-XY vertical support transfers invalidate any stale prior teleport correlation.
        this.lastMoves.delete(document.id);
      }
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
    // Foundry prepares vision and lighting sources after document hooks: blindness or disabled
    // token lights decided there show on the next refresh.
    this.blindKey = "";
    this.lightingKey = null;
    this.hooks.push(["sightRefresh", Hooks.on("sightRefresh", () => this.checkBlindness())]);
    this.hooks.push(["lightingRefresh", Hooks.on("lightingRefresh", () => this.checkTokenLights())]);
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

  /** Sets the loaded map bundle version (`1` or `2`), called from `publish("map", ...)`. */
  setMapVersion(version) {
    this.mapVersion = Number(version) >= 2 ? 2 : 1;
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
    if (operation?.isomapMove === "transfer") {
      this.lastMoves.delete(document.id);
      return false;
    }
    if (!movement?.id || !movement.passed?.waypoints?.length) return false;
    const prev = this.lastMoves.get(document.id);
    const { x, y } = document._source;
    if (prev && prev.id === movement.id && prev.x === x && prev.y === y) return false;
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
    this.lastMoves.set(document.id, { id: movement.id, x, y, teleport: isTeleport });
    return true;
  }

  /** Tells the renderer when a Token's prepared vision turned blinded or back. */
  checkBlindness() {
    const key = this.scene.tokens.filter(blinded).map(d => d.id).join(",");
    if (key === this.blindKey) return;
    this.blindKey = key;
    this.changed("sightRefresh");
  }

  /** Darkness previews and prepared light changes need not fire any document hooks. */
  checkTokenLights() {
    let key = String(this.scene.environment.darknessLevel);
    for (const token of this.scene.tokens) {
      const source = token.object?.light;
      if (source) key += `|${token.id}:${source.data.disabled ? "disabled" : source.active ? "active" : "inactive"}`;
    }
    if (key === this.lightingKey) return;
    this.lightingKey = key;
    this.changed("lightingRefresh");
  }

  /** Sends the renderer an event (see `watch` in bridge.d.ts); resolves once it handled it. */
  send(name, payload) {
    return this.listener?.call(name, payload).catch(() => {}) ?? Promise.resolve();
  }

  /** Tells the renderer the snapshot changed. */
  changed(reason) {
    if (reason === "controlToken") {
      // Foundry fires this synchronously inside the Wasm control/release bindings. Notify
      // once after the batch, outside the binding, so the renderer can take a fresh snapshot.
      if (!this.selectionQueued) {
        this.selectionQueued = true;
        queueMicrotask(() => {
          this.ensurePlayerSelection();
          this.selectionQueued = false;
          this.send("change", reason);
        });
      }
      return;
    }
    if (reason === "createToken" || reason === "deleteToken") queueMicrotask(() => this.ensurePlayerSelection());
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

  /** Cycles controlled Tokens by one authored pose (-1 or +1). */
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

  /** Switches the client-local View surface plane (`""` = Top, `"base"`, or named deck). */
  surface(bandName) {
    this.send("surface", bandName ?? "");
  }

  /** Triggers an explicit same-cell vertical link transfer toward `bandName`. */
  traverse(bandName) {
    if (!bandName) return;
    this.send("traverse", bandName);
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

  /** The pinned Level this bridge mounted for (null when a Scene has no Levels). */
  get level() {
    if (canvas.level?.parent === this.scene && (!this.levelId || canvas.level.id === this.levelId)) {
      return canvas.level;
    }
    return this.levelId ? (this.scene.levels?.get(this.levelId) ?? null) : null;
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
    const isV2 = this.mapVersion >= 2;
    const tokens = [];
    for (const document of scene.tokens) {
      // Only the Tokens of the viewed Level and those it sees from below or above.
      if (level && !document.includedInLevel(level)) continue;
      const sheet = spritesheetOf(document);
      const movementAction = document.movementAction ?? defaultAction;
      const lastMove = this.lastMoves.get(document.id) ?? null;
      // Foundry tweens the public fields in place after updateToken. Use the committed
      // footprint and angle for sight, light and picking; Titan animates the drawing.
      const { x, y, width, height, elevation, rotation } = document._source;
      tokens.push({
        id: document.id,
        name: nameVisible(document) ? document.name : "",
        x, y, width, height, elevation, rotation,
        surface: isV2 ? surfaceOf(document, this.levelId) : "",
        pose: this.turns.get(document.id),
        lockRotation: document.lockRotation,
        hidden: document.hidden,
        disposition: document.disposition,
        sheet: sheet ? new URL(foundry.utils.getRoute(sheet), location.href).href : "",
        semiGhost: semiGhostOf(document),
        movementAction,
        isTeleport: Boolean(actions[movementAction]?.teleport),
        moveId: lastMove?.id ?? "",
        moveX: lastMove?.x ?? x,
        moveY: lastMove?.y ?? y,
        moveTeleport: Boolean(lastMove?.teleport),
        effects: effectsOf(document),
        statuses: Array.from(document.actor?.statuses ?? []),
        dead: isDead(document),
        owner: document.isOwner,
        controlled: document.object?.controlled === true,
        located: !level || document.locatedInLevel(level),
        sight: sightOf(document, distance),
        light: lightOf(document, scene, distance),
        moved: (document.isOwner || game.user.isGM) ? Math.max(0, Number(document.getFlag(MODULE_ID, MOVED_FLAG)) || 0) : 0,
      });
    }
    const diagonals = canvas.grid?.diagonals ?? game.settings.get("core", "gridDiagonals");
    return JSON.stringify({
      scene: scene.id,
      levelId: this.levelId ?? "",
      levelBase: level?.elevation?.base ?? 0,
      isGM: game.user.isGM,
      paused: Boolean(game.paused),
      hudTokenId: this.getHudTokenId?.() ?? "",
      tokenVision: scene.tokenVision,
      darkness: scene.environment?.darknessLevel ?? 0,
      globalLight: globalLight(scene),
      gmGlobalLight: game.user.isGM && Boolean(game.settings.get(MODULE_ID, "gmGlobalLight")),
      grid: { size: scene.grid.size, distance, units: scene.grid.units ?? "",
              diagonals: diagonals !== CONST.GRID_DIAGONALS.ILLEGAL, diagonalRule: diagonals },
      originX: dimensions.sceneX,
      originY: dimensions.sceneY,
      tool: tokenTools ? (controls.tool?.name ?? "select") : "select",
      fog: this.remembers,
      cutaway: game.settings.get(MODULE_ID, "cutaway"),
      flicker: game.settings.get(MODULE_ID, "flicker"),
      quality: graphicsQualityOf(),
      unconstrained: game.user.isGM && tokenTools && controls.control.tools.unconstrainedMovement?.active === true,
      userColor: packRGBA(game.user.color, 0xff6b35, 255),
      doors: isV2 ? doorStatesV2(scene, this.levelId) : doorStates(scene),
      features: isV2 ? featureOverridesV2(scene, this.levelId) : {},
      templates: templatesOf(scene, level, this.levelId, this.mapVersion),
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

  /** Controls a marquee batch of Tokens from JSON array `idsJson` without toggling already-controlled ones off. */
  controlTokens(idsJson, additive) {
    const targets = new Set();
    for (const id of JSON.parse(idsJson)) {
      const doc = this.token(id);
      if (doc?.object && (doc.isOwner || game.user.isGM)) targets.add(doc.object);
    }
    if (!targets.size && (additive || !game.user.isGM)) return;
    if (!canvas.tokens.active) canvas.tokens.activate();
    if (!additive) {
      for (const token of canvas.tokens.controlled) if (!targets.has(token)) token.release();
    }
    for (const token of targets) if (!token.controlled) token.control({ releaseOthers: false });
  }

  releaseTokens() {
    if (!game.user.isGM) return;
    canvas.tokens.releaseAll();
  }

  /** Keep the latest pose while Foundry commits. A rapid full turn can end back at the
   * current document angle before the first write lands, so compare only after it settles. */
  async turn(document, rotation) {
    const id = document.id;
    const busy = this.turns.has(id);
    this.turns.set(id, rotation);
    if (busy) return;
    try {
      do {
        rotation = this.turns.get(id);
        if (rotation !== document._source.rotation) await document.update({ rotation }, { animate: false });
      } while (!this.disposed && this.turns.get(id) !== rotation);
    } catch (error) {
      console.error(`${MODULE_ID} |`, error);
    } finally {
      this.turns.delete(id);
      this.changed("rotation");
    }
  }

  moveToken(id, x, y, rotation, moved = 0, teleport = false, surface = "") {
    const document = this.token(id);
    if (!document?.canUserModify(game.user, "update")) return;
    if (pausedForUser(game.user)) {
      ui.notifications.warn(game.i18n.localize("GAME.PausedWarning"));
      return;
    }
    // Match the snapshot, not Foundry's in-flight canvas tween. A turn must never
    // resubmit a committed movement destination as a new snapped move.
    const { x: currentX, y: currentY } = document._source;
    let nx = x;
    let ny = y;
    if (x !== currentX || y !== currentY) {
      // Where Foundry would put the Token's corner on its grid.
      const snapped = document.getSnappedPosition({ x, y });
      nx = snapped.x;
      ny = snapped.y;
    }
    const posChanged = nx !== currentX || ny !== currentY;
    const targetSurface = (this.mapVersion >= 2 && typeof surface === "string" && surface !== "" && isSafeId(surface))
      ? surface : "";
    const prevSurface = this.mapVersion >= 2 ? surfaceOf(document, this.levelId) : "";
    const supportChanged = targetSurface !== "" && targetSurface !== prevSurface;

    const extra = {};
    if (rotation >= 0) {
      rotation = ((rotation % 360) + 360) % 360;
      if (rotation !== document._source.rotation) extra.rotation = rotation;
    }
    if (supportChanged) {
      extra[`flags.${MODULE_ID}.${SURFACE_FLAG}`] = { levelId: this.levelId, band: targetSurface };
    }
    if ((posChanged || supportChanged) && moved > 0) {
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
    } else if (supportChanged) {
      // Same-XY vertical support transfer: authorized atomic update, no fake XY nudge or teleport.
      document.update(extra, { isomapMove: "transfer" })
        .catch(error => console.error(`${MODULE_ID} |`, error));
    } else if (rotation >= 0) {
      this.turn(document, rotation);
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

  setDoor(id, state, expected = "") {
    requestDoor(this.scene, this.levelId, id, state, expected)
      .catch(error => console.error(`${MODULE_ID} |`, error));
  }

  measurePath(waypoints) {
    const flat = JSON.parse(waypoints);
    const points = [];
    for (let i = 0; i + 1 < flat.length; i += 2) points.push({ x: flat[i], y: flat[i + 1] });
    if (points.length < 2) return 0;
    return canvas.grid.measurePath(points).distance;
  }

  /** Measures a v2 3D route `[x0, y0, elev0, x1, y1, elev1, ...]` with elevation on every point including 0. */
  measureRoute(pointsJson) {
    let flat;
    try {
      flat = JSON.parse(pointsJson);
    } catch {
      return 0;
    }
    if (!Array.isArray(flat) || flat.length < 6) return 0;
    const points = [];
    for (let i = 0; i + 2 < flat.length; i += 3) {
      const x = Number(flat[i]);
      const y = Number(flat[i + 1]);
      const elevation = Number(flat[i + 2]);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(elevation)) return 0;
      points.push({ x, y, elevation });
    }
    if (points.length < 2) return 0;
    return canvas.grid.measurePath(points).distance;
  }

  setMapPolicy(json) {
    this.onMapPolicy?.(json);
  }

  nextPolicyRequest() {
    return Promise.resolve("");
  }

  resolveDrop(request, gx, gy, band, ok) {
    this.onResolveDrop?.(request, gx, gy, band, ok);
  }

  setHudAnchor(id, gx, gy, lift, visible) {
    this.onHudAnchor?.(id, gx, gy, lift, visible);
  }

  setSurfaceChoices(json) {
    this.onSurfaceChoices?.(json);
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
      controlTokens: (idsJson, additive) => this.controlTokens(idsJson, additive),
      releaseTokens: () => this.releaseTokens(),
      moveToken: (id, x, y, rotation, moved, teleport, surface) =>
        this.moveToken(id, x, y, rotation, moved, teleport, surface),
      resetMovement: id => this.resetMovement(id),
      openTokenHud: id => this.openTokenHud(id),
      openActorSheet: id => this.openActorSheet(id),
      openTokenSheet: id => this.openTokenSheet(id),
      loadIcon: (url, size) => this.loadIcon(url, size),
      addTemplate: templateJson => this.addTemplate(templateJson),
      removeTemplate: id => this.removeTemplate(id),
      clearTemplates: () => this.clearTemplates(),
      setDoor: (id, state, expected) => this.setDoor(id, state, expected),
      measurePath: waypoints => this.measurePath(waypoints),
      measureRoute: pointsJson => this.measureRoute(pointsJson),
      setMapPolicy: json => this.setMapPolicy(json),
      nextPolicyRequest: () => this.nextPolicyRequest(),
      resolveDrop: (request, gx, gy, band, ok) => this.resolveDrop(request, gx, gy, band, ok),
      setHudAnchor: (id, gx, gy, lift, visible) => this.setHudAnchor(id, gx, gy, lift, visible),
      setSurfaceChoices: json => this.setSurfaceChoices(json),
      notify: (level, message) => this.notify(level, message),
      localize: (key, data) => this.localize(key, data),
      explored: () => this.explored(),
      saveExplored: (record, revision) => this.saveExplored(record, revision),
      publish: (topic, payload) => this.publish(topic, payload),
    };
  }
}
