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

/** The sight a Token has: whether it sees at all, and Foundry's radius of it in grid cells. */
function sightOf(document, distance) {
  const sight = document.sight;
  const blind = document.hasStatusEffect(CONFIG.specialStatusEffects.BLIND);
  const sees = sight.enabled && !blind && (sight.visionMode !== "blindness");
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
    this.hooks = CHANGE_HOOKS.map(name => [name, Hooks.on(name, () => this.changed(name))]);
    /** The user's FogExploration of the Scene (null: none yet) and the record stored in it. */
    this.fog = null;
    this.exploredRecord = "";
    this.fogQueue = this.loadExplored();
    this.onFogReset = ({ sceneId }) => {
      if (sceneId !== this.scene.id) return;
      this.fogQueue = this.fogQueue.then(() => {
        this.fog = null;
        this.exploredRecord = "";
        this.send("fog", "reset");
      });
    };
    game.socket.on("resetFog", this.onFogReset);
  }

  dispose() {
    for (const [name, id] of this.hooks) Hooks.off(name, id);
    this.hooks = [];
    game.socket.off("resetFog", this.onFogReset);
    this.listener = null;
  }

  /** Sends the renderer an event (see `watch` in bridge.d.ts); resolves once it handled it. */
  send(name, payload) {
    return this.listener?.call(name, payload).catch(() => {}) ?? Promise.resolve();
  }

  /** Tells the renderer the snapshot changed. */
  changed(reason) {
    this.send("change", reason);
  }

  /** A keyboard step of the controlled Tokens, in grid cells. */
  nudge(dx, dy) {
    this.send("nudge", `${dx},${dy}`);
  }

  /** Asks the renderer to store what is still unsaved, and waits until Foundry has it. */
  async flush() {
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
   * The user's FogExploration of the Scene that holds the explored record: Foundry's own fog may
   * have made a newer one beside it (its canvas computes vision too), so the one with the record
   * wins over the newest.
   */
  async findFog() {
    const newest = await foundry.documents.FogExploration.implementation.load({ scene: this.scene });
    const level = this.scene._view ?? null;
    const flagged = game.collections.get("FogExploration").filter(d => ((d.user?.id ?? d.user) === game.user.id)
      && ((d.scene?.id ?? d.scene) === this.scene.id) && (d.level === level) && d.getFlag(MODULE_ID, EXPLORED_FLAG));
    flagged.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
    return flagged[0] ?? newest;
  }

  /** Loads the user's FogExploration of the Scene, where the explored record is kept. */
  async loadExplored() {
    try {
      this.fog = await this.findFog();
      this.exploredRecord = this.fog?.getFlag(MODULE_ID, EXPLORED_FLAG) ?? "";
      if (this.exploredRecord) this.send("fog", "load");
    } catch (error) {
      console.error(`${MODULE_ID} |`, error);
    }
  }

  explored() {
    return this.exploredRecord;
  }

  /**
   * Stores `record` (the renderer's revision `revision`) in the user's FogExploration of the
   * Scene, creating it if there is none; tells the renderer whether Foundry stored it.
   */
  saveExplored(record, revision) {
    this.fogQueue = this.fogQueue.then(async () => {
      const cls = foundry.documents.FogExploration.implementation;
      if (!this.fog?.id) this.fog = await this.findFog();
      if (this.fog?.id) {
        await this.fog.update({ [`flags.${MODULE_ID}.${EXPLORED_FLAG}`]: record }, { loadFog: false });
      } else {
        this.fog = await cls.create({ scene: this.scene.id, user: game.user.id, level: this.scene._view ?? null,
          explored: NO_IMAGE, flags: { [MODULE_ID]: { [EXPLORED_FLAG]: record } } });
      }
      this.exploredRecord = record;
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
              diagonals: diagonals !== CONST.GRID_DIAGONALS.ILLEGAL },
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
    if (additive && token.controlled) token.release();
    else token.control({ releaseOthers: !additive });
  }

  releaseTokens() {
    canvas.tokens.releaseAll();
  }

  moveToken(id, x, y, rotation) {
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
    if (Object.keys(update).length) document.update(update);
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
        // The stored exploration may have arrived before the renderer listened. (Told once the
        // renderer runs again: it is inside this call now.)
        setTimeout(() => {
          if (this.exploredRecord) this.send("fog", "load");
        }, 0);
      },
      controlToken: (id, additive) => this.controlToken(id, additive),
      releaseTokens: () => this.releaseTokens(),
      moveToken: (id, x, y, rotation) => this.moveToken(id, x, y, rotation),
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
