// The JavaScript side of src/isomap/bridge.d.ts: what the renderer may read from Foundry and
// ask of it. Foundry stays the source of truth: every function here reads the viewed Scene's
// documents or goes through their own APIs (Token#control, TokenDocument#move, TokenDocument#update,
// sheets, BaseGrid#measurePath, FogExploration, CONFIG.queries), and each change reaches the
// renderer back as an event.
import { SURFACE_FLAG, dispatchTemplateOp, mapFlags, requestDoor, requestSwitch, pausedForUser } from "./map-actions.mjs";
import { Movement, participant, surfaceOf } from "./movement.mjs";
import { Presence, capabilities } from "./presence.mjs";
import { watchTracker } from "./tracker.mjs";
import { MODULE_ID } from "./scene.mjs";
import { semiGhostOf, spritesheetOf } from "./token-config.mjs";

const EXPLORED_FLAG = "explored";
/** A FogExploration needs an image; Foundry's own fog replaces this empty one when it saves. */
const NO_IMAGE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYGBgAAAABQABh6FO1AAAAABJRU5ErkJggg==";
const MOVED_FLAG = "moved";
const MAX_EFFECT_ICONS = 16;
const MAX_ICON_CACHE = 256;

/** Document hooks after which the snapshot differs (updateToken, deleteToken, moveToken wired separately). */
const CHANGE_HOOKS = [
  "controlToken", "createToken", "updateScene", "updateUser",
  "activateSceneControls", "renderSceneControls",
  "createRegion", "updateRegion", "deleteRegion", "pauseGame",
];

/** Cached rasterized status-effect RGBA icon promises, keyed by `size\0url`. */
const iconCache = new Map();

/** The Color wrapper is local to Foundry; Titan receives RGB24 or null. */
function rgb(color) {
  return color == null || color.valid === false ? null : Number(color);
}

// Foundry prepares synthetic Actor data and dependent Tokens after some document hooks.
const ACTOR_HOOKS = [
  "updateActor", "createActiveEffect", "updateActiveEffect", "deleteActiveEffect",
  "createActorDelta", "updateActorDelta", "deleteActorDelta", "createItem", "updateItem", "deleteItem",
];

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

/** Read-only Region shapes. Filter with Foundry permissions before passing any data to Titan. */
function regionsOf(scene, level) {
  const out = [];
  for (const region of scene.regions) {
    if (level && !region.levels?.has(level.id)) continue;
    if (region.behaviors.size || region.restriction?.enabled || !regionVisible(region)) continue;
    // Projecting only positive shapes would expose the subtracted area.
    if (region.shapes.some(shape => shape.hole)) continue;
    const shapes = region.shapes.map((shape, index) => {
      const { type, x, y, radius, length, width, angle, rotation, curvature, gridBased } = shape;
      return { index, type, x, y, radius, length, width, angle, rotation, curvature, gridBased };
    });
    out.push({ id: region.id, color: rgb(region.color), shapes });
  }
  return out;
}

function snapshotFlags(scene, levelId, v2) {
  const flags = mapFlags(scene, levelId, v2);
  const templates = Object.create(null);
  const stored = scene.flags[MODULE_ID]?.templates;
  if (stored) {
    for (const [id, t] of Object.entries(stored)) {
      if (t && (t.levelId ?? null) === levelId) templates[id] = t;
    }
  }
  flags.templates = templates;
  // JSON objects become unordered Titan maps. Preserve Foundry stacking and topmost picking.
  flags.templateOrder = Object.keys(templates);
  return flags;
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

/** Foundry determines blindness and source eligibility. Distances are in Scene units. */
function sightOf(document) {
  const { enabled, range, angle, visionMode, attenuation } = document.sight;
  return { sees: enabled && visionMode !== "blindness" && !blinded(document), range, angle, visionMode, attenuation };
}

function lightOf(document) {
  const light = document.light;
  if (!light || document.hidden || light.negative || !(light.bright > 0 || light.dim > 0)) return null;
  const burrow = CONFIG.specialStatusEffects?.BURROW;
  if (burrow && document.hasStatusEffect(burrow)) return null;
  const source = document.object?.light;
  if (source?.data?.disabled === true || source?.active === false) return null;
  const { bright, dim, angle, attenuation, alpha, luminosity } = light;
  const { min = 0, max = 1 } = light.darkness ?? {};
  return { bright, dim, angle, attenuation, alpha, luminosity, min, max,
    color: rgb(light.color), animation: light.animation?.type ?? "" };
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
      tint: rgb(effect.tint),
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
   *   onResolveDrop?: (request: number, sceneX: number, sceneY: number, band: string, ok: boolean) => void,
   *   onHudAnchor?: (id: string, canvasX: number, canvasY: number, visible: boolean) => void,
   *   onSurfaceChoices?: (json: string) => void,
   *   onSceneGeometryChange?: () => void,
   *   isCurrent: () => boolean,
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
    /** Foundry's Token clipboard as the renderer is asked to place it, until it answers. */
    this.pasting = null;
    /** Resolvers of `nextFrame`. */
    this.frames = [];
    /** Loaded bundle schema version (1 or 2), set from `publish("map", ...)` before first snapshot. */
    this.mapVersion = 1;
    this.isCurrent = uiHooks.isCurrent;
    this.movement = new Movement(this);
    this.presence = new Presence(this);
    // Pin Scene and Level at construction so async FogExploration flushes and map/template writes
    // always target the exact Level this bridge mounted for.
    this.sceneId = scene.id;
    this.levelId = (canvas.level?.parent === scene ? canvas.level.id : null) ?? scene._view ?? null;
    this.userId = game.user.id;
    this.generation = 0;

    this.hooks = CHANGE_HOOKS.map(name => [name, Hooks.on(name, doc => {
      if (name === "updateScene" && doc?.id === this.sceneId) this.onSceneGeometryChange?.();
      if (name === "updateUser") this.presence.changed(doc);
      this.changed(name);
    })]);
    let actorDirty = false;
    for (const name of ACTOR_HOOKS) this.hooks.push([name, Hooks.on(name, () => {
      if (actorDirty) return;
      actorDirty = true;
      queueMicrotask(() => {
        actorDirty = false;
        if (!this.disposed) this.changed("updateActor");
      });
    })]);
    this.hooks.push(["userConnected", Hooks.on("userConnected", (user, connected) => {
      if (!connected) this.presence.drop(user.id);
    })]);
    this.hooks.push(["updateSetting", Hooks.on("updateSetting", setting => {
      if (setting.key !== "core.permissions") return;
      this.presence.changed();
      this.changed("permissions");
    })]);
    this.hooks.push(["updateToken", Hooks.on("updateToken", (document, changed, options, userId) => {
      if (document.parent?.id !== this.sceneId) return;
      this.movement.observe(document, options?._movement?.[document.id], options, userId, changed);
      this.changed("updateToken");
    })]);
    this.hooks.push(["moveToken", Hooks.on("moveToken", (document, movement, operation, user) => {
      if (document.parent?.id !== this.sceneId) return;
      if (this.movement.observe(document, movement, operation, user.id)) this.changed("moveToken");
    })]);
    this.hooks.push(["deleteToken", Hooks.on("deleteToken", document => {
      if (document.parent?.id === this.sceneId) this.movement.remove(document.id);
      this.changed("deleteToken");
    })]);
    // Foundry prepares vision and lighting sources after document hooks: blindness or disabled
    // token lights decided there show on the next refresh.
    this.blindKey = "";
    this.lightingKey = null;
    this.hooks.push(["sightRefresh", Hooks.on("sightRefresh", () => this.checkBlindness())]);
    this.hooks.push(["lightingRefresh", Hooks.on("lightingRefresh", () => this.checkTokenLights())]);
    // Viewing a different tracker affects the HUD; active encounter membership also affects facing.
    for (const name of ["createCombatant", "updateCombatant", "deleteCombatant",
      "createCombat", "updateCombat", "deleteCombat", "renderCombatTracker"]) {
      this.hooks.push([name, Hooks.on(name, () => {
        this.onHudRefresh?.();
        if (name !== "renderCombatTracker") this.changed(name);
      })]);
    }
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

  ready() {
    this.presence.start();
    this.stopTracker ??= watchTracker(this);
  }

  retire() {
    this.stopTracker?.();
    this.stopTracker = null;
    this.presence.dispose();
    this.movement.reset();
  }

  dispose() {
    this.retire();
    this.disposed = true;
    for (const [name, id] of this.hooks) Hooks.off(name, id);
    this.hooks = [];
    game.socket.off("resetFog", this.onFogReset);
    this.listener?.release();
    this.listener = null;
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

  /** Resolves to `watch`'s acceptance boolean, or undefined if the listener has gone away. */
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
    if (reason === "updateToken" || reason === "deleteToken" || reason === "updateActor") {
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

  /** Cycles controlled Tokens by one authored pose (-1 or +1). */
  rotate(delta) {
    this.send("rotate", String(delta < 0 ? -1 : 1));
  }

  /** Says so and returns true when a lock keeps this user from using one of `documents`. */
  #lockedOut(documents) {
    if (game.user.isGM || !documents.some(d => d.locked)) return false;
    ui.notifications.warn(game.i18n.localize("ISOMAP.TokenLocked"));
    return true;
  }

  /** Foundry's copied Tokens as the renderer reads them: centers and sizes in cells of their own Scene. */
  #copiedFormation() {
    return JSON.stringify(canvas.tokens.clipboard.objects.map(({ document }) => {
      const { x, y, width, height } = document._source;
      const { size, sceneX, sceneY } = document.parent.dimensions;
      return { x: (x - sceneX) / size + width / 2 - 0.5, y: (y - sceneY) / size + height / 2 - 0.5, width, height,
        surface: document.getFlag(MODULE_ID, SURFACE_FLAG)?.band ?? "" };
    }));
  }

  /** Copies the controlled Tokens to Foundry's own clipboard. Returns false when none is controlled. */
  copyTokens() {
    const documents = canvas.tokens.controlled.map(t => t.document);
    if (!documents.length) return false;
    if (!game.user.can("TOKEN_CREATE")) ui.notifications.warn(game.i18n.localize("ISOMAP.Teleport.CopyDenied"));
    else if (!this.#lockedOut(documents) && canvas.tokens.copyObjects().length) {
      this.send("clipboard", `copy:${this.#copiedFormation()}`);
    }
    return true;
  }

  /**
   * Cuts the controlled Tokens, or pastes what was cut or copied last. The renderer holds cut
   * Tokens and Foundry's clipboard copied ones; each empties the other.
   */
  clipboard(action) {
    if (pausedForUser(game.user)) {
      ui.notifications.warn(game.i18n.localize("GAME.PausedWarning"));
      return;
    }
    const layer = canvas.tokens;
    if (action === "cut") {
      if (this.#lockedOut(layer.controlled.map(t => t.document))) return;
      layer.clipboard = { objects: [], cut: false };
    } else if (layer.clipboard.objects.length) {
      if (this.#lockedOut(layer.clipboard.objects.map(t => t.document))) return;
      this.pasting = layer.clipboard;
      this.send("clipboard", `paste:${this.#copiedFormation()}`);
      return;
    }
    this.send("clipboard", action);
  }

  /** Has Foundry paste its copied Tokens, each at the place the renderer found for it. */
  pasteTokens(places) {
    const layer = canvas.tokens, { pasting } = this;
    this.pasting = null;
    if (!pasting || layer.clipboard !== pasting || pasting.objects.length !== places.length || !this.isCurrent()) return;
    const v2 = this.mapVersion >= 2;
    // Foundry calls this while `pasteObjects` runs, before it creates anything.
    const hook = Hooks.on("pasteToken", (objects, data) => {
      data.forEach((token, i) => {
        const { x, y, surface } = places[i];
        token.x = Math.round(x);
        token.y = Math.round(y);
        const flags = { ...token.flags?.[MODULE_ID] };
        delete flags[MOVED_FLAG];
        delete flags[SURFACE_FLAG];
        if (v2 && surface) flags[SURFACE_FLAG] = { levelId: this.levelId, band: surface };
        token.flags = { ...token.flags, [MODULE_ID]: flags };
      });
    });
    layer.pasteObjects(places[0], { snap: false }).catch(error => {
      console.error(`${MODULE_ID} |`, error);
      ui.notifications.error(error.message);
    });
    Hooks.off("pasteToken", hook);
  }

  /**
   * Resolves while a newly drawn frame is on the canvas: read it right after the await, because
   * WebGL clears it when the browser shows it. A hidden tab draws nothing, and never resolves.
   */
  nextFrame() {
    return new Promise(resolve => {
      this.frames.push(resolve);
      this.send("frame", "");
    });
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
    const combat = game.combats.active;
    const tokens = [];
    for (const document of scene.tokens) {
      // Only the Tokens of the viewed Level and those it sees from below or above.
      if (level && !document.includedInLevel(level)) continue;
      const sheet = spritesheetOf(document);
      const movementAction = document.movementAction ?? defaultAction;
      const member = participant(combat, document);
      // Foundry tweens the public fields in place after updateToken. Use the committed
      // footprint and angle for sight, light and picking; Titan animates the drawing.
      const { x, y, width, height, elevation, rotation } = document._source;
      tokens.push({
        id: document.id,
        name: nameVisible(document) ? document.name : "",
        x, y, width, height, elevation, rotation,
        surface: isV2 ? surfaceOf(document, this.levelId) : "",
        pose: this.movement.turns.get(document.id),
        lockRotation: document.lockRotation,
        hidden: document.hidden,
        disposition: document.disposition,
        sheet: sheet ? new URL(foundry.utils.getRoute(sheet), location.href).href : "",
        semiGhost: semiGhostOf(document),
        movementAction,
        isTeleport: Boolean(actions[movementAction]?.teleport),
        ...this.movement.snapshot(document),
        inStartedCombat: !!member,
        combatHidden: !!member?.hidden,
        combatDefeated: !!member?.isDefeated,
        lightAngle: document.light?.angle ?? 360,
        effects: effectsOf(document),
        statuses: Array.from(document.actor?.statuses ?? []),
        dead: isDead(document),
        owner: document.isOwner,
        locked: document.locked,
        controlled: document.object?.controlled === true,
        located: !level || document.locatedInLevel(level),
        sight: sightOf(document),
        light: lightOf(document),
        moved: (document.isOwner || game.user.isGM) ? Math.max(0, Number(document.getFlag(MODULE_ID, MOVED_FLAG)) || 0) : 0,
      });
    }
    const diagonalRule = canvas.grid?.diagonals ?? game.settings.get("core", "gridDiagonals");
    const global = scene.environment.globalLight;
    const { min = 0, max = 1 } = global?.darkness ?? {};
    return JSON.stringify({
      scene: scene.id,
      userId: this.userId,
      mapVersion: this.mapVersion,
      defaultAction,
      combatId: combat?.started ? combat.id : "",
      ...capabilities(game.user),
      reduceMotion: game.settings.get("core", "photosensitiveMode") || window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      levelId: this.levelId ?? "",
      levelBase: level?.elevation?.base ?? 0,
      isGM: game.user.isGM,
      paused: Boolean(game.paused),
      hudTokenId: this.getHudTokenId?.() ?? "",
      tokenVision: scene.tokenVision,
      darkness: scene.environment?.darknessLevel ?? 0,
      globalLight: { enabled: Boolean(global?.enabled), min, max },
      gmGlobalLight: game.user.isGM && Boolean(game.settings.get(MODULE_ID, "gmGlobalLight")),
      grid: { size: scene.grid.size, distance, units: scene.grid.units ?? "", diagonalRule },
      originX: dimensions.sceneX,
      originY: dimensions.sceneY,
      tool: tokenTools ? (controls.tool?.name ?? "select") : "select",
      fog: this.remembers,
      cutaway: game.settings.get(MODULE_ID, "cutaway"),
      flicker: game.settings.get(MODULE_ID, "flicker"),
      quality: game.settings.get(MODULE_ID, "graphicsQuality"),
      perfMetrics: Boolean(game.settings.get(MODULE_ID, "perfMetrics")),
      unconstrained: game.user.isGM && tokenTools && controls.control.tools.unconstrainedMovement?.active === true,
      userColor: rgb(game.user.color),
      flags: snapshotFlags(scene, this.levelId, isV2),
      regions: regionsOf(scene, level),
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

  measurePath(pointsJson) {
    return canvas.grid.measurePath(JSON.parse(pointsJson)).distance;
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
    if (topic === "walkLive") return this.movement.report(JSON.parse(payload));
    this.onPublish(topic, JSON.parse(payload));
  }

  /** The custom bindings src/isomap/bridge.d.ts declares. */
  bindings() {
    return {
      snapshot: () => this.snapshot(),
      watch: listener => {
        if (this.listener) {
          this.listener.release();
          this.movement.reset();
        }
        this.listener = listener;
        // The stored record may have been read before the renderer listened. (Told once the
        // renderer runs again: it is inside this call now.)
        setTimeout(() => this.deliverLoad(), 0);
      },
      controlToken: (id, additive) => this.controlToken(id, additive),
      controlTokens: (idsJson, additive) => this.controlTokens(idsJson, additive),
      releaseTokens: () => this.releaseTokens(),
      moveToken: (id, x, y, rotation, moved, teleport, surface, action) =>
        this.movement.move(id, x, y, rotation, moved, teleport, surface, action),
      moveTokens: movesJson => this.movement.moveTokens(JSON.parse(movesJson)),
      pasteTokens: placesJson => this.pasteTokens(JSON.parse(placesJson)),
      finishWalk: (id, moveId, rest, combatId) => this.movement.finish(id, moveId, rest, combatId),
      sendPresence: (frameJson, immediate) => this.presence.send(frameJson, immediate),
      useSwitch: (id, expected) => {
        if (!game.user.isGM || !this.isCurrent()) return;
        const value = JSON.parse(expected);
        if (typeof value !== "boolean" && typeof value !== "string") return;
        requestSwitch(this.scene, this.levelId, id, value).catch(error => console.error(`${MODULE_ID} |`, error));
      },
      resetMovement: id => this.resetMovement(id),
      frameDrawn: () => { for (const resolve of this.frames.splice(0)) resolve(); },
      openTokenHud: id => this.openTokenHud(id),
      openActorSheet: id => this.openActorSheet(id),
      openTokenSheet: id => this.openTokenSheet(id),
      loadIcon: (url, size) => this.loadIcon(url, size),
      addTemplate: templateJson => this.addTemplate(templateJson),
      removeTemplate: id => this.removeTemplate(id),
      clearTemplates: () => this.clearTemplates(),
      setDoor: (id, state, expected) => this.setDoor(id, state, expected),
      measurePath: pointsJson => this.measurePath(pointsJson),
      setMapPolicy: json => this.onMapPolicy(json),
      resolveDrop: (request, sceneX, sceneY, band, ok) => this.onResolveDrop(request, sceneX, sceneY, band, ok),
      setHudAnchor: (id, canvasX, canvasY, visible) => this.onHudAnchor(id, canvasX, canvasY, visible),
      setSurfaceChoices: json => this.setSurfaceChoices(json),
      notify: (level, message) => this.notify(level, message),
      localize: (key, data) => this.localize(key, data),
      explored: () => this.explored(),
      saveExplored: (record, revision) => this.saveExplored(record, revision),
      publish: (topic, payload) => this.publish(topic, payload),
    };
  }
}
