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
  "activateSceneControls", "renderSceneControls", "lightingRefresh",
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

/**
 * Stores door `id` of `scene` as `state`. Players cannot write Scene flags, so they ask the
 * active GM's client, which applies what a player may do: open and close unlocked doors.
 */
export function requestDoor(scene, id, state) {
  if (!DOOR_STATES.has(state)) return;
  if (scene.canUserModify(game.user, "update")) {
    scene.setFlag(MODULE_ID, DOORS_FLAG, { [id]: state });
  } else if (game.users.activeGM) {
    game.socket.emit(SOCKET, { action: "door", scene: scene.id, id, state });
  } else {
    ui.notifications.warn(game.i18n.localize("ISOMAP.DoorDenied"));
  }
}

/** The GM side of `requestDoor` (registered once, at `ready`). */
export function registerDoorSocket() {
  game.socket.on(SOCKET, request => {
    if (request?.action !== "door" || game.users.activeGM !== game.user) return;
    const scene = game.scenes.get(request.scene);
    if (!scene || !DOOR_STATES.has(request.state) || request.state === "locked") return;
    if (doorStates(scene)[request.id] === "locked") return;
    scene.setFlag(MODULE_ID, DOORS_FLAG, { [request.id]: request.state });
  });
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

  /** Sends the renderer an event (see `watch` in bridge.d.ts). */
  send(name, payload) {
    this.listener?.call(name, payload).catch(() => {});
  }

  /** Tells the renderer the snapshot changed. */
  changed(reason) {
    this.send("change", reason);
  }

  /** A keyboard step of the controlled Tokens, in grid cells. */
  nudge(dx, dy) {
    this.send("nudge", `${dx},${dy}`);
  }

  token(id) {
    return this.scene.tokens.get(id) ?? null;
  }

  /** Whether the Scene remembers what Tokens have explored. */
  get remembers() {
    return this.scene.tokenVision && (this.scene.fog.mode > CONST.FOG_EXPLORATION_MODES.DISABLED);
  }

  /** Loads the user's FogExploration of the Scene, where the explored record is kept. */
  async loadExplored() {
    try {
      this.fog = await foundry.documents.FogExploration.implementation.load({ scene: this.scene });
      this.exploredRecord = this.fog?.getFlag(MODULE_ID, EXPLORED_FLAG) ?? "";
      if (this.exploredRecord) this.send("fog", "load");
    } catch (error) {
      console.error(`${MODULE_ID} |`, error);
    }
  }

  explored() {
    return this.exploredRecord;
  }

  /** Stores `record` in the user's FogExploration of the Scene, creating it if there is none. */
  saveExplored(record) {
    if (record === this.exploredRecord) return;
    this.exploredRecord = record;
    this.fogQueue = this.fogQueue.then(async () => {
      if (record !== this.exploredRecord) return;   // A newer record, or a reset, came meanwhile.
      const cls = foundry.documents.FogExploration.implementation;
      if (!this.fog?.id) this.fog = await cls.load({ scene: this.scene });
      if (this.fog?.id) {
        await this.fog.update({ [`flags.${MODULE_ID}.${EXPLORED_FLAG}`]: record }, { loadFog: false });
      } else {
        this.fog = await cls.create({ scene: this.scene.id, user: game.user.id, level: this.scene._view ?? null,
          explored: NO_IMAGE, flags: { [MODULE_ID]: { [EXPLORED_FLAG]: record } } });
      }
    }).catch(error => console.error(`${MODULE_ID} |`, error));
  }

  snapshot() {
    const scene = this.scene;
    const dimensions = scene.dimensions;
    const controls = ui.controls;
    const tokenTools = controls?.control?.name === "tokens";
    const tokens = [];
    for (const document of scene.tokens) {
      const sheet = spritesheetOf(document);
      tokens.push({
        id: document.id,
        name: document.name,
        x: document.x,
        y: document.y,
        width: document.width,
        height: document.height,
        rotation: document.rotation,
        lockRotation: document.lockRotation,
        hidden: document.hidden,
        disposition: document.disposition,
        sheet: sheet ? new URL(foundry.utils.getRoute(sheet), location.href).href : "",
        owner: document.isOwner,
        controlled: document.object?.controlled === true,
        actor: !!document.actor,
        sight: {
          enabled: document.sight.enabled,
          range: document.sight.range ?? -1,
          angle: document.sight.angle,
          visionMode: document.sight.visionMode,
          attenuation: document.sight.attenuation,
        },
      });
    }
    return JSON.stringify({
      scene: scene.id,
      isGM: game.user.isGM,
      tokenVision: scene.tokenVision,
      darkness: scene.environment?.darknessLevel ?? 0,
      globalLight: globalLight(scene),
      grid: { size: scene.grid.size, distance: scene.grid.distance, units: scene.grid.units },
      originX: dimensions.sceneX,
      originY: dimensions.sceneY,
      tool: tokenTools ? (controls.tool?.name ?? "select") : "select",
      fog: this.remembers,
      cutaway: game.settings.get(MODULE_ID, "cutaway"),
      unconstrained: game.user.isGM && tokenTools && controls.control.tools.unconstrainedMovement?.active === true,
      doors: doorStates(scene),
      tokens,
    });
  }

  controlToken(id, additive) {
    const token = this.token(id)?.object;
    if (!token) return;
    if (!canvas.tokens.active) canvas.tokens.activate();
    token.control({ releaseOthers: !additive });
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
    if (x !== document.x) update.x = x;
    if (y !== document.y) update.y = y;
    if (rotation >= 0 && rotation !== document.rotation) update.rotation = rotation;
    if (Object.keys(update).length) document.update(update);
  }

  openActorSheet(id) {
    this.token(id)?.actor?.sheet?.render(true);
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

  publish(topic, payload) {
    this.onPublish(topic, JSON.parse(payload));
  }

  /** The custom bindings src/isomap/bridge.d.ts declares. */
  bindings() {
    return {
      snapshot: () => this.snapshot(),
      watch: listener => { this.listener = listener; },
      controlToken: (id, additive) => this.controlToken(id, additive),
      releaseTokens: () => this.releaseTokens(),
      moveToken: (id, x, y, rotation) => this.moveToken(id, x, y, rotation),
      openActorSheet: id => this.openActorSheet(id),
      openTokenSheet: id => this.openTokenSheet(id),
      setDoor: (id, state) => this.setDoor(id, state),
      measurePath: waypoints => this.measurePath(waypoints),
      notify: (level, message) => this.notify(level, message),
      explored: () => this.explored(),
      saveExplored: record => this.saveExplored(record),
      publish: (topic, payload) => this.publish(topic, payload),
    };
  }
}
