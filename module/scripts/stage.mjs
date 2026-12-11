// The isometric stage: a canvas over Foundry's own, where the WebAssembly renderer draws the
// viewed Scene. Mounted when an isometric Scene is drawn, torn down when the canvas is.
import { Bridge } from "./bridge.mjs";
import { IsomapHud } from "./hud.mjs";
import { MODULE_ID } from "./scene.mjs";

const WASM = new URL("../wasm/", import.meta.url);
const decoder = new TextDecoder();

/** GL renderers that draw on the CPU. */
const SOFTWARE_RENDERERS = /swiftshader|llvmpipe|softpipe|software|basic render/i;

/**
 * What WebGL2 this browser gives: "hardware", "software" (no 3D acceleration: a CPU
 * rasterizer), or "none".
 */
export function probeWebGL2() {
  if (!globalThis.WebGL2RenderingContext) return "none";
  const attempt = options => {
    const probe = document.createElement("canvas");
    probe.className = "isomap-probe";
    const gl = probe.getContext("webgl2", options);
    if (!gl) return null;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return renderer;
  };
  const accelerated = attempt({ failIfMajorPerformanceCaveat: true });
  if (accelerated !== null) return SOFTWARE_RENDERERS.test(accelerated) ? "software" : "hardware";
  return attempt({}) === null ? "none" : "software";
}

/** Whether this browser runs the renderer: WebAssembly with JavaScript Promise Integration. */
export function hasJSPI() {
  return typeof globalThis.WebAssembly?.Suspending === "function" && typeof WebAssembly.promising === "function";
}

/** The notice that 3D acceleration is missing (`key`), with how to turn it on in Chrome. */
export function accelerationNotice(key, scene) {
  return game.i18n.format(key, { scene: scene.name, how: game.i18n.localize("ISOMAP.EnableAcceleration") });
}

/** Where the user left each Scene (its id -> the renderer's "view"), for the next time it is drawn. */
const lastViews = new Map();
/** The software-rendering warning is shown once per page. */
let warnedSoftware = false;

/** The stage of the Scene being viewed, or null. */
let current = null;
/** Mounts and unmounts run one after the other. */
let queue = Promise.resolve();

export function currentStage() {
  return current;
}

/** Replaces the stage: unmounts the current one, then mounts `scene` (null: none). */
export function showScene(scene, bundle) {
  queue = queue.then(async () => {
    if (current) {
      const stage = current;
      current = null;
      await stage.unmount();
    }
    if (scene && bundle) {
      current = new Stage(scene, bundle);
      await current.mount();
    }
  }).catch(error => console.error(`${MODULE_ID} |`, error));
  return queue;
}

export class Stage {
  constructor(scene, bundle) {
    this.scene = scene;
    this.bundle = bundle;
    this.element = null;
    this.instance = null;
    this.bridge = null;
    this.hud = null;
    this.running = null;
    /** Live Ctrl/Meta (1) | Shift (2) bitmask mirrored to Wasm even when canvas lacks focus. */
    this.mods = 0;
    /** Whether the left mouse button is currently held down on the stage. */
    this.leftDown = false;
    /** The renderer's last word on each topic: phase, map, view, stats. */
    this.state = { phase: { state: "mounting" } };
    this.listeners = new AbortController();
  }

  /** Publishes modifier state changes (bit 0: Ctrl/Meta, bit 1: Shift) to the renderer. */
  syncMods(mask) {
    if (mask === this.mods) return;
    this.mods = mask;
    this.bridge?.send("mods", String(mask));
  }

  /**
   * Shows `text` over the stage (null: nothing). An error stays, on one card the user can select
   * and copy text from (and no notification repeats it).
   */
  message(text, error = false) {
    const box = this.element?.querySelector(".isomap-message");
    if (!box) return;
    box.hidden = text === null;
    box.textContent = text ?? "";
    box.classList.toggle("error", error);
  }

  fail(message) {
    this.state.phase = { state: "failed", message };
    this.message(game.i18n.format("ISOMAP.Failed", { scene: this.scene.name, message }), true);
  }

  async mount() {
    const element = document.createElement("div");
    element.id = "isomap-stage";
    element.innerHTML = '<canvas tabindex="-1"></canvas><textarea data-keyboard-focus="false" aria-hidden="true"></textarea>'
      + '<div class="isomap-message" role="status"></div>';
    this.element = element;
    document.getElementById("board").after(element);
    document.body.classList.add("isomap-active");
    this.message(game.i18n.localize("ISOMAP.Loading"));

    if (!hasJSPI()) {
      this.state.phase = { state: "unsupported" };
      this.message(game.i18n.format("ISOMAP.NeedsChrome", { scene: this.scene.name }), true);
      return;
    }
    const webgl = probeWebGL2();
    this.state.webgl = webgl;
    if (webgl === "none") {
      this.state.phase = { state: "unsupported" };
      this.message(accelerationNotice("ISOMAP.Unsupported", this.scene), true);
      return;
    }
    if (webgl === "software" && !warnedSoftware) {
      warnedSoftware = true;
      ui.notifications.warn(accelerationNotice("ISOMAP.Software", this.scene), { permanent: true });
    }
    if (this.scene.grid.type !== CONST.GRID_TYPES.SQUARE) {
      ui.notifications.warn(game.i18n.format("ISOMAP.SquareGrid", { scene: this.scene.name }));
    }

    const signal = this.listeners.signal;
    element.addEventListener("contextmenu", event => event.preventDefault(), { signal });
    // The interface over the stage takes the pointer without the canvas hearing of it.
    element.addEventListener("pointerleave", () => this.bridge?.send("pointer", "leave"), { signal });
    element.addEventListener("pointerenter", () => this.bridge?.send("pointer", "enter"), { signal });
    element.addEventListener("dragover", event => event.preventDefault(), { signal });
    // Mirror live Ctrl/Meta and Shift modifiers even when the CUI canvas is not focused.
    const modsOf = event => ((event.ctrlKey || event.metaKey) ? 1 : 0) | (event.shiftKey ? 2 : 0);
    const onMods = event => this.syncMods(modsOf(event));
    const onPointerDown = event => {
      if (event.button === 0) this.leftDown = true;
      onMods(event);
    };
    const onPointerUp = event => {
      if (event.button !== 0) return;
      this.leftDown = false;
      this.bridge?.send("mods", `up:${modsOf(event)}`);
    };
    const resetInput = () => {
      releaseKeys();
      this.leftDown = false;
      this.syncMods(0);
    };
    window.addEventListener("keydown", onMods, { signal, capture: true });
    window.addEventListener("keyup", onMods, { signal, capture: true });
    window.addEventListener("pointerup", onPointerUp, { signal, capture: true });
    window.addEventListener("pointercancel", () => { this.leftDown = false; }, { signal, capture: true });
    element.addEventListener("pointerdown", onPointerDown, { signal, capture: true });
    element.addEventListener("pointermove", onMods, { signal, capture: true });
    element.addEventListener("wheel", onMods, { signal, capture: true });
    // A key released while the page had no focus never says so: forget held keys and modifiers.
    window.addEventListener("blur", resetInput, { signal });
    document.addEventListener("visibilitychange", resetInput, { signal });
    element.addEventListener("drop", event => this.onDrop(event), { signal });

    try {
      await this.start();
    } catch (error) {
      console.error(`${MODULE_ID} |`, error);
      const missing = /Failed to fetch dynamically imported module|404/.test(String(error));
      this.fail(missing ? game.i18n.localize("ISOMAP.NotBuilt") : String(error?.message ?? error));
    }
  }

  /** Loads the renderer and runs it on the stage's canvas. */
  async start() {
    const roots = { canvas: this.element.querySelector("canvas"), textarea: this.element.querySelector("textarea") };
    const load = name => import(new URL(name, WASM).href);
    const [cui, panel, webgl, gpu, bridge, image] = await Promise.all([
      load("cui/cui.bindings.mjs"), load("cui/cui-panel.bindings.mjs"), load("cui/cui-webgl.bindings.mjs"),
      load("gpu/webgl.bindings.mjs"), load("isomap/bridge.bindings.mjs"), load("isomap.mjs"),
    ]);
    const generated = [cui, panel, webgl, gpu, bridge]
      .map(m => m.createGenerated(roots, { allowAmbient: m.requestedGlobalAnchors }));
    this.hud = new IsomapHud(this, cfg => this.bridge?.templateConfig(cfg));
    this.bridge = new Bridge(this.scene, (topic, payload) => this.onPublish(topic, payload), {
      openTokenHud: id => this.hud?.toggle(id),
      onHudRefresh: () => this.hud?.refresh(),
    });
    const composed = cui.composeBindings(generated, this.bridge.bindings());
    const log = prefix => chunk => {
      const text = (typeof chunk === "string" ? chunk : decoder.decode(chunk)).replace(/\n$/, "");
      if (text) console.log(`${MODULE_ID} | ${prefix}${text}`);
    };
    const instance = image.default({ ...composed, stdout: log(""), stderr: log("! ") });
    this.instance = instance;
    await instance.initialize();
    const args = [`--map=${new URL(foundry.utils.getRoute(this.bundle), location.href).href}`];
    const view = lastViews.get(this.scene.id);
    if (view) args.push(`--view=${view.camX},${view.camY},${view.zoom}`);
    this.running = instance.run(args).then(result => {
      if (this.instance !== instance) return;
      if (result.kind === "failed") {
        console.error(`${MODULE_ID} | ${decoder.decode(result.bytes ?? new Uint8Array())}\n`
          + decoder.decode(result.trace ?? new Uint8Array()));
        if (this.state.phase.state !== "failed") this.fail(decoder.decode(result.bytes ?? new Uint8Array()));
      } else if (this.state.phase.state === "failed") {
        this.fail(this.state.phase.message);
      }
    }, error => {
      // Disposing a running program (unmount) rejects its run; anything else is a failure.
      if (this.instance !== instance) return;
      console.error(`${MODULE_ID} |`, error);
      this.fail(String(error?.message ?? error));
    });
  }

  async unmount() {
    this.listeners.abort();
    releaseKeys();
    this.mods = 0;
    this.leftDown = false;
    if (this.state.view) lastViews.set(this.scene.id, this.state.view);
    // What the user's Tokens explored since the last store is stored before the renderer goes.
    try {
      if (this.state.phase.state === "ready") await this.bridge?.flush();
    } catch (error) {
      console.error(`${MODULE_ID} |`, error);
    }
    const instance = this.instance;
    this.instance = null;
    this.hud?.dispose();
    this.hud = null;
    this.bridge?.dispose();
    try {
      await instance?.dispose();
      await this.running;
    } catch (error) {
      console.error(`${MODULE_ID} |`, error);
    }
    this.element?.remove();
    this.element = null;
    document.body.classList.remove("isomap-active");
  }

  onPublish(topic, payload) {
    this.state[topic] = payload;
    if (topic === "stats") {
      this.updateCursor(payload);
      this.hud?.setTool(payload.tool);
    } else if (topic === "view") {
      this.hud?.position();
    } else if (topic === "phase") {
      if (payload.state === "ready") {
        this.message(null);
        if (this.hud) this.bridge?.templateConfig(this.hud.templateConfig);
        if (this.mods) this.bridge?.send("mods", String(this.mods));
      } else if (payload.state === "failed") {
        this.state.phase.message = String(payload.message ?? "").replace(/^isomap: /, "");
      }
    } else if (topic === "map") {
      this.fitScene(payload);
    }
    Hooks.callAll("isomapState", this, topic, payload);
  }

  /** The Scene takes the size of its map: one grid space per cell. */
  fitScene(map) {
    const scene = this.scene;
    const size = scene.grid.size;
    const update = {};
    if (scene.width !== map.cols * size) update.width = map.cols * size;
    if (scene.height !== map.rows * size) update.height = map.rows * size;
    if (!Object.keys(update).length || !scene.canUserModify(game.user, "update")) return;
    if (game.users.activeGM !== game.user) return;
    ui.notifications.info(game.i18n.format("ISOMAP.Fitted", { scene: scene.name, cols: map.cols, rows: map.rows }));
    scene.update(update);
  }

  /** The pointer's shape for what is under it and what the pointer is doing. */
  updateCursor(stats) {
    const canvasElement = this.element?.querySelector("canvas");
    if (!canvasElement) return;
    let cursor = "";
    const isTemplateTool = stats.tool === "templateCircle"
      || stats.tool === "templateCone"
      || stats.tool === "templateLine";
    if (stats.gesture === GESTURE_PANNING || stats.gesture === GESTURE_DRAGGING) cursor = "grabbing";
    else if (stats.tool === "ruler" || isTemplateTool || stats.gesture === GESTURE_MEASURING || stats.gesture === GESTURE_TEMPLATE) cursor = "crosshair";
    else if (stats.hoverToken || stats.hoverDoor || stats.hoverTally || stats.hoverTemplate) cursor = "pointer";
    canvasElement.dataset.cursor = cursor;
  }

  /** Shows the whole map again. */
  fitView() {
    this.bridge?.send("view", "fit");
  }

  /** Active tool in Foundry's token controls ("select" when another layer is active). */
  activeTool() {
    const controls = ui.controls;
    return controls?.control?.name === "tokens" ? (controls.tool?.name ?? "select") : "select";
  }

  /**
   * Handles Escape on an isometric Scene: closes Token HUD or cancels an active drag,
   * measurement, template tool, or cut buffer without letting Foundry's `core.dismiss` open the
   * Main Menu or release tokens. Returns false when Foundry's native modals/dismiss should run.
   */
  dismiss() {
    if (!this.bridge) return false;
    if (ui.menu?.rendered || ui.context?.element || foundry.nue?.Tour?.tourInProgress) return false;
    if (this.hud?.tokenId) {
      this.hud.close();
      return true;
    }
    const hasOpenWindow = Object.keys(ui.windows ?? {}).length > 0
      || [...foundry.applications.instances.values()].some(app =>
        app.rendered && app.hasFrame && !(app instanceof foundry.applications.apps.av.CameraPopout));
    if (hasOpenWindow) return false;
    const stats = this.state.stats;
    const tool = this.activeTool();
    const isTemplateTool = tool === "templateCircle" || tool === "templateCone" || tool === "templateLine";
    const inGesture = Boolean(stats) && (
      stats.gesture === GESTURE_DRAGGING
      || stats.gesture === GESTURE_MEASURING
      || stats.gesture === GESTURE_TEMPLATE
      || (this.leftDown && (stats.gesture === GESTURE_PRESSED || isTemplateTool || tool === "ruler"))
    );
    const hasPath = (stats?.pathPoints ?? 0) > 0;
    const hasCut = (stats?.cutCount ?? 0) > 0;
    if (!inGesture && !hasPath && !hasCut && !isTemplateTool) return false;
    this.bridge.cancel("escape");
    if (isTemplateTool) ui.controls.activate({ control: "tokens", tool: "select" });
    return true;
  }

  /** The cell coordinates (fractional; cell centers are integers) under client point (x, y). */
  clientToCell(x, y) {
    const view = this.state.view;
    if (!view || !this.element) return null;
    const rect = this.element.getBoundingClientRect();
    const px = view.camX + (x - rect.left - view.width / 2) / view.zoom;
    const py = view.camY + (y - rect.top - view.height / 2) / view.zoom;
    const a = px / view.halfW;
    const b = py / view.halfH;
    return { x: (a + b) / 2, y: (b - a) / 2 };
  }

  /** The client point of cell coordinates (x, y), `lift` map pixels above the ground. */
  cellToClient(x, y, lift = 0) {
    const view = this.state.view;
    if (!view || !this.element) return null;
    const rect = this.element.getBoundingClientRect();
    const px = (x - y) * view.halfW;
    const py = (x + y) * view.halfH - lift;
    return { x: rect.left + view.width / 2 + (px - view.camX) * view.zoom,
             y: rect.top + view.height / 2 + (py - view.camY) * view.zoom };
  }

  /** The Scene pixel coordinates of cell coordinates (x, y). */
  cellToScene(x, y) {
    const d = this.scene.dimensions;
    return { x: d.sceneX + (x + 0.5) * d.size, y: d.sceneY + (y + 0.5) * d.size };
  }

  /** An Actor dropped on the map becomes a Token on the cell under the pointer. */
  onDrop(event) {
    event.preventDefault();
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    if (data?.type !== "Actor") return;
    const cell = this.clientToCell(event.clientX, event.clientY);
    if (!cell) return;
    const point = this.cellToScene(Math.round(cell.x), Math.round(cell.y));
    canvas.tokens._onDropActorData(event, { ...data, x: point.x, y: point.y });
  }
}

// The renderer's gestures (src/main/main.titan).
const GESTURE_PRESSED = 1;
const GESTURE_PANNING = 2;
const GESTURE_DRAGGING = 3;
const GESTURE_MEASURING = 4;
const GESTURE_TEMPLATE = 5;

// Keyboard steps: the keys Foundry moves Tokens and pans with step along the map's axes.
const held = new Set();
/** Directions pressed since the last step: a quick tap steps once even if the key is up by then. */
const tapped = new Set();
let stepTimer = null;
let lastStep = 0;
/** While a key is held, one step per cell walked (tokens walk 5.5 cells a second). */
const HELD_STEP_MS = 190;

/** The step (dx, dy) of a set of directions ("up", "left", or both, "up-left", ...). */
function stepOf(keys) {
  let dx = 0;
  let dy = 0;
  for (const key of keys) {
    for (const part of key.split("-")) {
      if (part === "right") dx += 1;
      else if (part === "left") dx -= 1;
      else if (part === "down") dy += 1;
      else if (part === "up") dy -= 1;
    }
  }
  return [Math.sign(dx), Math.sign(dy)];
}

function step() {
  stepTimer = null;
  const stage = current;
  const keys = new Set([...held, ...tapped]);
  tapped.clear();
  if (!stage?.bridge || !keys.size) return;
  const [dx, dy] = stepOf(keys);
  if (dx || dy) {
    lastStep = Date.now();
    stage.bridge.nudge(dx, dy);
  }
  // Held keys keep stepping, at walking pace.
  if (held.size) stepTimer = setTimeout(step, HELD_STEP_MS);
}

/** Forgets the movement keys held (the page lost focus, or the stage went away). */
export function releaseKeys() {
  held.clear();
  tapped.clear();
  if (stepTimer !== null) clearTimeout(stepTimer);
  stepTimer = null;
}

/**
 * A movement key went down or up (the module's keybindings). Returns whether the stage took it:
 * false leaves the key to Foundry's own bindings.
 */
export function onMoveKey(direction, context) {
  if (!current?.bridge) {
    releaseKeys();
    return false;
  }
  if (context.up) {
    held.delete(direction);
    return true;
  }
  // Key repeats: the held key already steps at walking pace.
  if (context.repeat && held.has(direction)) return true;
  held.add(direction);
  tapped.add(direction);
  // A diagonal chord (two orthogonal keys or a numpad diagonal) fires promptly; a single cardinal
  // press waits 100 ms so a staggered second key forms a clean diagonal step.
  const [dx, dy] = stepOf(new Set([...held, ...tapped]));
  if (dx !== 0 && dy !== 0) {
    clearTimeout(stepTimer);
    stepTimer = setTimeout(step, Math.max(0, 60 - (Date.now() - lastStep)));
  } else if (stepTimer === null) {
    stepTimer = setTimeout(step, Math.max(100, 125 - (Date.now() - lastStep)));
  }
  return true;
}
