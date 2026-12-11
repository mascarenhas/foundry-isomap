// The JavaScript side of src/isomap/bridge.d.ts: what the renderer may read from Foundry and
// ask of it. Foundry stays the source of truth: every function here reads the viewed Scene's
// documents or goes through their own APIs (Token#control, TokenDocument#update, sheets,
// BaseGrid#measurePath), and each change reaches the renderer back as an event.
import { MODULE_ID } from "./scene.mjs";
import { spritesheetOf } from "./token-config.mjs";

const DOOR_STATES = new Set(["open", "closed", "locked"]);
const EXPLORED_FLAG = "explored";
/** A FogExploration needs an image; Foundry's own fog replaces this empty one when it saves. */
const NO_IMAGE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYGBgAAAABQABh6FO1AAAAABJRU5ErkJggg==";
const DOORS_FLAG = "doors";
const MOVED_FLAG = "moved";
const SOCKET = `module.${MODULE_ID}`;

/** Document hooks after which the snapshot differs. */
const CHANGE_HOOKS = [
  "controlToken", "createToken", "updateToken", "deleteToken", "updateScene", "updateActor", "updateUser",
  "activateSceneControls", "renderSceneControls", "lightingRefresh", "createActiveEffect", "deleteActiveEffect",
  "updateActiveEffect", "pauseGame",
];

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

/** The bridge of one mounted renderer, for the viewed `scene`. */
export class Bridge {
  /**
   * @param {Scene} scene
   * @param {(topic: string, payload: object) => void} onPublish  Renderer state, as it changes.
   */
  constructor(scene, onPublish) {
    this.scene = scene;
    this.onPublish = onPublish;
    this.listener = null;
    this.disposed = false;
    this.selecting = false;
    this.lastOwnedTokenId = null;
    this.hooks = CHANGE_HOOKS.map(name => [name, Hooks.on(name, () => this.changed(name))]);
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
    // the canvas shows another Level), and how many fog resets it has seen.
    this.sceneId = scene.id;
    this.levelId = scene._view ?? null;
    this.userId = game.user.id;
    this.generation = 0;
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
    this.listener = null;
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
    const tokens = [];
    for (const document of scene.tokens) {
      // Only the Tokens of the viewed Level and those it sees from below or above.
      if (level && !document.includedInLevel(level)) continue;
      const sheet = spritesheetOf(document);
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
      doors: doorStates(scene),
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

  moveToken(id, x, y, rotation, moved = 0) {
    const document = this.token(id);
    if (!document?.canUserModify(game.user, "update")) return;
    if (game.paused && !game.user.isGM) {
      ui.notifications.warn(game.i18n.localize("GAME.PausedWarning"));
      return;
    }
    const update = {};
    if (x !== document.x || y !== document.y) {
      // Where Foundry would put the Token's corner on its grid.
      const snapped = document.getSnappedPosition({ x, y });
      if (snapped.x !== document.x) update.x = snapped.x;
      if (snapped.y !== document.y) update.y = snapped.y;
    }
    if (rotation >= 0 && rotation !== document.rotation) update.rotation = rotation;
    if ((update.x !== undefined || update.y !== undefined) && moved > 0) {
      const prev = Math.max(0, Number(document.getFlag(MODULE_ID, MOVED_FLAG)) || 0);
      update[`flags.${MODULE_ID}.${MOVED_FLAG}`] = Math.round((prev + moved) * 100) / 100;
    }
    if (Object.keys(update).length) document.update(update);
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

  openActorSheet(id) {
    const actor = this.token(id)?.actor;
    if (actor?.testUserPermission(game.user, CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED)) actor.sheet?.render(true);
  }

  openTokenSheet(id) {
    const document = this.token(id);
    if (document?.isOwner) document.sheet?.render(true);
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
      moveToken: (id, x, y, rotation, moved) => this.moveToken(id, x, y, rotation, moved),
      resetMovement: id => this.resetMovement(id),
      openActorSheet: id => this.openActorSheet(id),
      openTokenSheet: id => this.openTokenSheet(id),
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
