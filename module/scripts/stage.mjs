// The isometric stage: a canvas over Foundry's own, where the WebAssembly renderer draws the
// viewed Scene. Mounted when an isometric Scene is drawn, torn down when the canvas is.
import { Bridge } from "./bridge.mjs";
import { IsomapHud } from "./hud.mjs";
import {
  SURFACE_FLAG, closeMapFeaturesDialog, registerLiveAuthority, receiveLiveStagePolicy,
  registerLiveStagePolicy, registerMountedStage, releaseLiveStagePolicy, releaseMountedStage,
} from "./map-actions.mjs";
import { MODULE_ID, bundlePath, sceneBundle } from "./scene.mjs";
import { createWasmInstance, navigationPending, setNavigationRestore, suspendForNavigation } from "./wasm-runtime.mjs";

const decoder = new TextDecoder();
const DROP_EXPIRE_MS = 5000;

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
let sceneGeneration = 0;

/**
 * The first deliberate interaction after a navigation prompt brings the overlay back. Input aimed
 * at the board (Foundry's canvas, or a key with no control focused) is spent on that, so no click
 * or key reaches the board below; input for a window, editor or field still reaches it whole.
 * Native keys such as F5 keep working either way.
 */
function consumeRestoringInput(input) {
  const target = input.target;
  const board = !(target instanceof Element) || target.closest("#board") !== null
    || (input.type === "keydown" && target === document.body);
  if (!board) return;
  input.stopImmediatePropagation();
  if (input.type === "pointerdown") input.preventDefault();
}

// Capture only the pin, never a retired Stage, VM, or DOM tree.
function recoveryFor(generation, sceneId, levelId, source, bundle) {
  return input => {
    const scene = canvas.scene;
    if (sceneGeneration !== generation || current || !canvas.ready || scene?.id !== sceneId
        || (canvas.level?.id ?? null) !== levelId
        || (canvas.level ?? scene).background?.src !== source) return;
    consumeRestoringInput(input);
    showScene(scene, bundle);
  };
}

export function currentStage() {
  return current;
}

/**
 * Replaces the stage: unmounts the current one, then mounts `scene` (null: none). While an editor
 * holds the Stage (`holdStage`) nothing mounts.
 */
export function showScene(scene, bundle) {
  if (scene && held) return queue;
  const generation = ++sceneGeneration;
  queue = queue.then(async () => {
    if (current) {
      const stage = current;
      current = null;
      await stage.unmount();
    }
    if (scene && bundle && generation === sceneGeneration && !navigationPending()) {
      current = new Stage(scene, bundle);
      await current.mount();
    }
  }).catch(error => console.error(`${MODULE_ID} |`, error));
  return queue;
}

/** The single editor hold on the Stage, or null. */
let held = null;

/**
 * Takes the Stage for an editor, synchronously; throws if another editor holds it. Until
 * `releaseStage`, no Scene mounts, and Foundry's canvas cycles are counted on the returned gate.
 */
export function holdStage() {
  if (held) throw new Error("The isometric stage is held by another editor");
  held = { ready: 0, teardowns: 0, readyAtCommit: 0, teardownsAtCommit: 0, releasing: false };
  return held;
}

/** Whether an editor holds the Stage. */
export function stageHeld() {
  return held !== null;
}

/** Samples the canvas counters immediately before a write that may redraw the canvas. */
export function markStageCommit(gate) {
  gate.readyAtCommit = gate.ready;
  gate.teardownsAtCommit = gate.teardowns;
}

/** Foundry's `canvasReady`: mounts the viewed Scene, or only counts it while an editor holds the Stage. */
export function onCanvasReady(scene) {
  if (held) held.ready++;
  else showScene(scene, sceneBundle(scene));
}

/** Foundry's `canvasTearDown`. */
export function onCanvasTearDown() {
  if (held) held.teardowns++;
  showScene(null, null);
}

/** Resolves once the redraw that a commit started has finished (or failed), or after `timeoutMs`. */
function redrawn(gate, timeoutMs) {
  return new Promise(resolve => {
    let frame = 0;
    const timer = setTimeout(() => {
      cancelAnimationFrame(frame);
      console.warn(`${MODULE_ID} | the canvas did not redraw within ${timeoutMs} ms`);
      resolve(false);
    }, timeoutMs);
    const check = () => {
      // canvasReady may have fired before this wait began; a failed draw tears down without it.
      if (gate.ready > gate.readyAtCommit
          || (gate.teardowns > gate.teardownsAtCommit && !canvas.loading && !canvas.ready)) {
        clearTimeout(timer);
        resolve(true);
      } else {
        frame = requestAnimationFrame(check);
      }
    };
    check();
  });
}

/** Mounts the viewed Scene if the canvas is ready; as a navigation restore, spends board input on it. */
function remount(input) {
  if (!canvas.ready) return;
  if (input) consumeRestoringInput(input);
  showScene(canvas.scene, sceneBundle(canvas.scene));
}

/**
 * Returns the Stage that `gate` holds. With `expectRedraw`, the gate stays held until the canvas
 * redraw a commit started has finished; then, in one synchronous step, the gate is cleared and
 * the viewed Scene mounts if the canvas is ready (an unready canvas mounts on its own canvasReady).
 * After a navigation prompt the remount waits for the next intentional input instead.
 */
export async function releaseStage(gate, { expectRedraw = false, timeoutMs = 30000 } = {}) {
  if (held !== gate || gate.releasing) return;
  gate.releasing = true;
  if (expectRedraw) await redrawn(gate, timeoutMs);
  held = null;
  if (navigationPending()) setNavigationRestore(remount);
  else remount();
}

export class Stage {
  #livePolicyEntry = null;
  #perf = null;
  #input = new AbortController();
  #retirement;
  #draining;
  #leaving = false;
  #pointCode;
  #movingKeys = new Set();
  #blockedKeys = new Set();

  #onPageExit(event) {
    if (this.#leaving) return;
    this.#leaving = true;
    let restore;
    if (current === this) {
      current = null;
      if (this.mountedBundleSrc) {
        restore = recoveryFor(sceneGeneration, this.scene.id, this.bridge.levelId, this.mountedBundleSrc, this.bundle);
      }
    }
    suspendForNavigation(event, restore);
    // titan#481: pagehide is too late to schedule JSPI unwinding. Do not await fog, OPFS
    // or the scene queue before forcing the parked drive (including an in-flight disposal).
    this.listeners.abort();
    if (this.#draining) this.#draining.dispose({ force: true });
    else this.disposeInstance(this.instance);
    const retired = this.unmount();
    queue = Promise.all([queue, retired]).then(() => {}, error => console.error(`${MODULE_ID} |`, error));
  }

  #releaseAuthority() {
    releaseLiveStagePolicy(this.#livePolicyEntry);
    this.#livePolicyEntry = null;
    releaseMountedStage(this.mountedStageEntry);
    this.mountedStageEntry = null;
  }

  constructor(scene, bundle) {
    this.scene = scene;
    this.bundle = bundle;
    this.element = null;
    this.instance = null;
    this.disposing = null;
    this.bridge = null;
    this.hud = null;
    this.running = null;
    /** Whether the left mouse button is currently held down on the stage. */
    this.leftDown = false;
    /** Pending one-use v2 Actor drop requests keyed by sequence ID. */
    this.pendingDrops = new Map();
    this.nextDropSeq = 1;
    /** Monotonic drop epoch bumped on plane, view, geometry, source, or lifecycle changes. */
    this.dropGeneration = 0;
    /** Authoritative Level/Scene `background.src` pinned when this Stage started. */
    this.mountedBundleSrc = null;
    /** Registered mounted stage identity for stale UI intent rejection (GM or Player). */
    this.mountedStageEntry = null;
    /** Stage-owned Foundry hook registrations removed on unmount. */
    this.stageHooks = [];
    /** Last published plane name/index to detect plane switches for drop invalidation. */
    this.lastSurfaceSelected = "";
    /** Surfaces the View selector offers now, "" (Top) first; empty on a map with one. */
    this.surfaces = [];
    this.lastPlane = null;
    /** The renderer's last word on each topic: phase, map, view, stats. */
    this.state = { phase: { state: "mounting" } };
    this.listeners = new AbortController();
  }

  /** Current authoritative `background.src` of this Stage's pinned Scene/Level, or null. */
  currentSource() {
    const scene = game.scenes?.get?.(this.scene.id) ?? this.scene;
    if (!scene) return null;
    if ((scene.levels?.size ?? 0) > 0) {
      const level = typeof this.bridge?.levelId === "string"
        ? scene.levels.get(this.bridge.levelId)
        : null;
      return level?.background?.src ?? null;
    }
    return scene.background?.src ?? null;
  }

  /** Whether this Stage's pinned bundle source still matches the Scene/Level's current `background.src`. */
  isSourceCurrent() {
    return Boolean(this.mountedBundleSrc) && this.currentSource() === this.mountedBundleSrc;
  }

  /** Expires and invalidates all outstanding v2 Actor drop requests (including in-flight awaits). */
  clearPendingDrops() {
    this.dropGeneration++;
    for (const entry of this.pendingDrops.values()) {
      entry.invalidated = true;
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    this.pendingDrops.clear();
  }

  /** Removes and clears one drop entry and its timer. */
  deleteDropEntry(entry) {
    if (!entry) return;
    entry.invalidated = true;
    clearTimeout(entry.timer);
    entry.timer = null;
    if (this.pendingDrops.get(entry.id) === entry) {
      this.pendingDrops.delete(entry.id);
    }
  }

  /** Whether a pending/resolving v2 drop entry is still valid across async awaits. */
  isDropEntryValid(entry) {
    if (!entry || entry.invalidated) return false;
    if (this.pendingDrops.get(entry.id) !== entry) return false;
    if (entry.generation !== this.dropGeneration) return false;
    if (Date.now() > entry.deadlineAt) return false;
    if (!this.element || !this.bridge || this.bridge.disposed) return false;
    if (this.state.phase?.state === "failed") return false;
    if (canvas.scene?.id !== entry.sceneId) return false;
    if ((canvas.level?.id ?? null) !== (entry.levelId ?? null)) return false;
    if (!this.isSourceCurrent() || this.mountedBundleSrc !== entry.bundleSrc) return false;
    if (this.lastPlane !== entry.plane || this.lastSurfaceSelected !== entry.surfaceSelected) return false;
    return true;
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
    for (const [name, id] of this.stageHooks) Hooks.off(name, id);
    this.stageHooks = [];
    this.clearPendingDrops();
    this.#releaseAuthority();
    this.mountedBundleSrc = null;
    this.state.phase = { state: "failed", message };
    this.syncPerfMetrics();
    this.hud?.syncGmLight();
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

    const leave = event => this.#onPageExit(event);
    window.addEventListener("beforeunload", leave, { signal: this.listeners.signal });
    window.addEventListener("pagehide", leave, { signal: this.listeners.signal });
    const signal = this.#input.signal;
    element.addEventListener("contextmenu", event => event.preventDefault(), { signal });
    // The interface over the stage takes the pointer without the canvas hearing of it.
    element.addEventListener("pointerleave", () => this.bridge?.send("pointer", "leave"), { signal });
    element.addEventListener("pointerenter", () => this.bridge?.send("pointer", "enter"), { signal });
    element.addEventListener("dragover", event => event.preventDefault(), { signal });
    // Escape is a synchronous Foundry keybinding and may arrive before the next CUI frame.
    // CUI owns modifier ordering, including pointerup followed immediately by keyup.
    let pointer, alt = false;
    const setAlt = down => {
      if (alt !== down) this.bridge?.send("alt", down ? "down" : "up");
      alt = down;
    };
    window.addEventListener("keydown", event => setAlt(event.altKey), { signal, capture: true });
    const resetInput = () => {
      setAlt(false);
      releaseKeys(this);
      this.#movingKeys.clear();
      this.#blockedKeys.clear();
      this.#endPoint("reset");
      this.leftDown = false;
      pointer = undefined;
    };
    const canvasEl = element.querySelector("canvas");
    // Chromium reports a second button changing as pointermove, then only one
    // pointerup for whichever button was released last. Ignore synthetic PIXI moves.
    const buttons = event => {
      if (!event.isTrusted) return;
      if (event.type === "pointerdown" && event.target === canvasEl && event.button === 0) pointer = event.pointerId;
      if (event.pointerId !== pointer) return;
      this.leftDown = !!(event.buttons & 1);
      if (!event.buttons) pointer = undefined;
    };
    for (const name of ["pointerdown", "pointermove", "pointerup"]) {
      window.addEventListener(name, buttons, { signal, capture: true });
    }
    window.addEventListener("mousedown", event => {
      if (event.isTrusted && this.leftDown && event.button === 2 && (event.buttons & 1)) {
        event.preventDefault();
        this.bridge?.cancel("secondary");
      }
    }, { signal, capture: true });
    window.addEventListener("keyup", event => {
      setAlt(event.altKey);
      if (event.code === this.#pointCode) this.#endPoint("up");
      this.#movingKeys.delete(event.code);
      this.#blockedKeys.delete(event.code);
    }, { signal, capture: true });
    document.addEventListener("focusin", event => {
      if (event.target !== canvasEl && !element.contains(event.target)) this.#endPoint("reset");
    }, { signal });
    window.addEventListener("pointercancel", resetInput, { signal, capture: true });
    const suspend = () => {
      resetInput();
      this.bridge?.presence.suspend();
    };
    const resume = () => this.bridge?.presence.resume();
    window.addEventListener("blur", suspend, { signal });
    window.addEventListener("focus", resume, { signal });
    document.addEventListener("visibilitychange", () => document.hidden ? suspend() : resume(), { signal });
    element.addEventListener("drop", event => this.onDrop(event), { signal });

    try {
      await this.start();
    } catch (error) {
      if (this.#leaving && error === this.listeners.signal.reason) return;
      console.error(`${MODULE_ID} |`, error);
      if (this.#leaving) return;
      const missing = /Failed to fetch dynamically imported module|404/.test(String(error));
      this.fail(missing ? game.i18n.localize("ISOMAP.NotBuilt") : String(error?.message ?? error));
    }
  }

  /** Loads the renderer and runs it on the stage's canvas. */
  async start() {
    const roots = { canvas: this.element.querySelector("canvas"), textarea: this.element.querySelector("textarea") };
    this.hud = new IsomapHud(this, {
      onTemplateConfig: cfg => this.bridge?.templateConfig(cfg),
      onSurfaceSelect: band => {
        this.clearPendingDrops();
        this.bridge?.surface(band);
      },
      onTraverse: band => {
        this.clearPendingDrops();
        this.bridge?.traverse(band);
      },
      onHudVisibilityChange: () => {
        // Defer snapshot notification off the synchronous Wasm->JS openTokenHud call stack.
        queueMicrotask(() => {
          if (this.bridge?.disposed) return;
          if (this.hud?.tokenId) this.bridge?.send("hud", "refresh");
          else this.bridge?.changed("hud");
        });
      },
    });
    this.bridge = new Bridge(this.scene, (topic, payload) => this.onPublish(topic, payload), {
      openTokenHud: id => this.hud?.toggle(id),
      onHudRefresh: () => this.hud?.refresh(),
      getHudTokenId: () => this.hud?.authorizedTokenId() ?? "",
      onMapPolicy: json => receiveLiveStagePolicy(this.#livePolicyEntry, json),
      onResolveDrop: (request, x, y, band, ok) => this.resolveDrop(request, x, y, band, ok),
      onHudAnchor: (id, x, y, visible) => this.hud?.setAnchor(id, x, y, visible),
      onSurfaceChoices: json => this.onSurfaceChoices(json),
      onSceneGeometryChange: () => this.clearPendingDrops(),
      isCurrent: () => current === this && this.isSourceCurrent() && canvas.ready && canvas.scene === this.scene
        && (canvas.level?.id ?? null) === this.bridge?.levelId && game.user?.id === this.bridge?.userId,
    });
    const level = this.bridge.level;
    const bundleSrc = level ? level.background?.src : this.scene.background?.src;
    if (!bundleSrc || bundlePath(bundleSrc) !== bundlePath(this.bundle)) {
      this.mountedBundleSrc = null;
      this.hud?.dispose();
      this.hud = null;
      this.bridge?.dispose();
      this.bridge = null;
      return;
    }
    this.mountedBundleSrc = bundleSrc;
    this.mountedStageEntry = registerMountedStage(this.scene.id, this.bridge.levelId, bundleSrc);
    this.#livePolicyEntry = registerLiveStagePolicy(this.scene.id, this.bridge.levelId, bundleSrc);
    this.stageHooks.push(
      ["updateLevel", Hooks.on("updateLevel", updated => {
        if (updated?.parent?.id === this.scene.id) this.clearPendingDrops();
      })],
      ["deleteLevel", Hooks.on("deleteLevel", deleted => {
        if (deleted?.parent?.id === this.scene.id) this.clearPendingDrops();
      })],
      ["deleteScene", Hooks.on("deleteScene", deleted => {
        if (deleted?.id === this.scene.id) this.clearPendingDrops();
      })],
    );

    const initStart = performance.now();
    let instance;
    try {
      instance = await createWasmInstance(roots, {
        ...this.bridge.bindings(),
        registerAuthority: fn => registerLiveAuthority(this.#livePolicyEntry, fn),
      }, {
        onStdout: text => console.log(`${MODULE_ID} | ${text}`),
        onStderr: text => console.log(`${MODULE_ID} | ! ${text}`),
        atlasCache: true,
        signal: this.listeners.signal,
      });
    } finally {
      this.state.initMs = Math.round((performance.now() - initStart) * 10) / 10;
    }
    if (this.listeners.signal.aborted || !this.element || !this.isSourceCurrent()) {
      if (this.#leaving) return this.disposeInstance(instance);
      for (const [name, id] of this.stageHooks) Hooks.off(name, id);
      this.stageHooks = [];
      this.mountedBundleSrc = null;
      this.#releaseAuthority();
      this.hud?.dispose();
      this.hud = null;
      this.bridge?.dispose();
      this.bridge = null;
      await this.disposeInstance(instance);
      return;
    }
    this.instance = instance;
    const args = [`--map=${new URL(foundry.utils.getRoute(this.bundle), location.href).href}`];
    const view = lastViews.get(this.scene.id);
    if (view) args.push(`--view=${view.camX},${view.camY},${view.zoom}`);
    this.running = instance.run(args).then(async result => {
      if (this.instance !== instance) return;
      if (result.kind === "failed") {
        console.error(`${MODULE_ID} | ${decoder.decode(result.bytes ?? new Uint8Array())}\n`
          + decoder.decode(result.trace ?? new Uint8Array()));
        if (this.state.phase.state !== "failed") this.fail(decoder.decode(result.bytes ?? new Uint8Array()));
      } else if (this.state.phase.state === "failed") {
        this.fail(this.state.phase.message);
      }
      await this.disposeInstance(instance);
    }, async error => {
      // Disposing a running program (unmount) rejects its run; anything else is a failure.
      if (this.instance !== instance) return;
      console.error(`${MODULE_ID} |`, error);
      this.fail(String(error?.message ?? error));
      await this.disposeInstance(instance);
    });
  }

  /** Disposes this Stage's Wasm instance once and awaits completion (releasing OPFS lock promptly). */
  disposeInstance(instance) {
    if (!instance || this.disposing) return this.disposing;
    if (this.instance === instance) this.instance = null;
    this.#draining = instance;
    this.disposing = instance.dispose({ force: this.#leaving }).catch(error => {
      if (this.#leaving && error?.code === "TITAN_BROWSER_DISPOSED_DIRTY") return;
      console.error(`${MODULE_ID} |`, error);
    }).finally(() => { this.#draining = null; });
    this.#releaseAuthority();
    return this.disposing;
  }

  unmount() {
    return this.#retirement ??= this.#retire();
  }

  async #retire() {
    this.#input.abort();
    this.bridge?.retire();
    this.syncPerfMetrics();
    if (!this.#leaving) releaseKeys(this);
    for (const [name, id] of this.stageHooks) Hooks.off(name, id);
    this.stageHooks = [];
    this.clearPendingDrops();
    closeMapFeaturesDialog();
    this.#releaseAuthority();
    this.mountedBundleSrc = null;
    this.leftDown = false;
    if (this.state.view) lastViews.set(this.scene.id, this.state.view);
    // What the user's Tokens explored since the last store is stored before the renderer goes.
    try {
      if (!this.#leaving && this.state.phase.state === "ready") await this.bridge?.flush();
    } catch (error) {
      console.error(`${MODULE_ID} |`, error);
    }
    const instance = this.instance;
    this.instance = null;
    this.hud?.dispose();
    this.hud = null;
    this.bridge?.dispose();
    try {
      await this.disposeInstance(instance);
    } catch (error) {
      console.error(`${MODULE_ID} |`, error);
    }
    try {
      await this.running;
    } catch (error) {
      console.error(`${MODULE_ID} |`, error);
    }
    this.listeners.abort();
    // Freed now, not at some later garbage collection: past its limit of live WebGL contexts Chrome
    // drops the oldest one, which may be an open editor's.
    this.element?.querySelector("canvas").getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
    this.element?.remove();
    this.element = null;
    document.body.classList.remove("isomap-active");
  }

  onSurfaceChoices(json) {
    let data = null;
    if (typeof json === "string" && json) {
      try {
        data = JSON.parse(json);
      } catch {
        data = null;
      }
    }
    const selected = typeof data?.selected === "string" ? data.selected : "";
    if (selected !== this.lastSurfaceSelected) {
      this.lastSurfaceSelected = selected;
      this.clearPendingDrops();
    }
    this.surfaces = data?.choices?.map(c => c.id) ?? [];
    this.hud?.setSurfaceChoices(data);
  }

  /** Sample the browser independently of Titan: the renderer can sleep between input events. */
  syncPerfMetrics() {
    const ready = this.state.phase.state === "ready" && !this.#input.signal.aborted;
    const enabled = ready && game.settings.get(MODULE_ID, "perfMetrics");
    if (!enabled) {
      if (this.#perf) cancelAnimationFrame(this.#perf.frame);
      this.#perf = null;
      delete this.state.perf;
    } else if (!this.#perf) {
      const samples = new Float64Array(60);
      const tracker = this.#perf = {
        samples, sorted: new Float64Array(samples.length), count: 0, sum: 0,
        canvas: this.element.querySelector("canvas"),
      };
      let index = 0;
      let last;
      const tick = now => {
        if (last !== undefined) {
          const gap = now - last;
          tracker.sum += gap - samples[index];
          samples[index] = gap;
          index = (index + 1) % samples.length;
          if (tracker.count < samples.length) tracker.count++;
        }
        last = now;
        tracker.frame = requestAnimationFrame(tick);
      };
      tracker.frame = requestAnimationFrame(tick);
    }
    this.hud?.syncPerf(ready, enabled);
  }

  /** Sort a copy only on a throttled perf publication, never in the frame callback. */
  perfHostSnapshot() {
    const { samples, sorted, count, sum, canvas: picture } = this.#perf;
    sorted.set(samples);
    if (count < samples.length) sorted.fill(Infinity, count);
    sorted.sort();
    const ticker = canvas.app?.ticker;
    const tenth = n => Math.round(n * 10) / 10;
    return {
      canvasW: picture.width, canvasH: picture.height, dpr: window.devicePixelRatio,
      webgl: this.state.webgl, moduleVersion: game.modules.get(MODULE_ID).version,
      rafFps: sum > 0 ? tenth(1000 * count / sum) : 0,
      rafP95: count ? tenth(sorted[Math.ceil(count * 0.95) - 1]) : 0,
      rafMax: count ? tenth(sorted[count - 1]) : 0,
      boardTickerStarted: ticker?.started ?? false,
      boardFps: Number.isFinite(ticker?.FPS) ? tenth(ticker.FPS) : 0,
    };
  }

  onPublish(topic, payload) {
    if (topic === "perf") {
      // Ignore the final in-flight publication if the setting changed before snapshot refresh.
      if (!this.#perf) return;
      this.state.perf = payload;
      this.hud?.updatePerf(payload, this.perfHostSnapshot());
      return;
    }
    const prev = this.state[topic];
    this.state[topic] = payload;
    if (topic === "stats") {
      if (payload.plane !== undefined && payload.plane !== this.lastPlane) {
        this.lastPlane = payload.plane;
        this.clearPendingDrops();
      }
      this.updateCursor(payload);
      this.hud?.setTool(payload.tool);
    } else if (topic === "view") {
      if (prev && (prev.camX !== payload.camX || prev.camY !== payload.camY
          || prev.zoom !== payload.zoom || prev.width !== payload.width || prev.height !== payload.height)) {
        this.clearPendingDrops();
      }
    } else if (topic === "phase") {
      this.hud?.syncGmLight();
      this.syncPerfMetrics();
      if (payload.state === "ready") {
        this.bridge?.ready();
        this.message(null);
        if (this.hud) this.bridge?.templateConfig(this.hud.templateConfig);
      } else if (payload.state === "failed") {
        this.state.phase.message = String(payload.message ?? "").replace(/^isomap: /, "");
        this.clearPendingDrops();
        this.#releaseAuthority();
      }
    } else if (topic === "map") {
      this.bridge?.setMapVersion(payload.version ?? 1);
      this.clearPendingDrops();
      this.fitScene(payload);
    }
    Hooks.callAll("isomapState", this, topic, payload);
  }

  /** The Scene takes the size of its map: one grid space per cell. */
  fitScene(map) {
    if (!this.isSourceCurrent()) return;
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
    if (canvasElement && canvasElement.dataset.cursor !== stats.cursor) canvasElement.dataset.cursor = stats.cursor;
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

  point(context) {
    if (!this.bridge || this.state.phase.state !== "ready" || context.hasModifier || context.repeat
        || game.keyboard.hasFocus || ui.menu?.rendered || ui.context?.element || foundry.nue?.Tour?.tourInProgress
        || document.querySelector("dialog[open]") || !game.user.hasPermission("PING_CANVAS")) return false;
    // Foundry will not match the corresponding binding on keyup if modifiers
    // changed while this key was down. The Stage capture listener checks its code.
    this.#pointCode = context.event.code;
    this.bridge.send("pointKey", "down");
    return true;
  }

  #endPoint(reason) {
    if (!this.#pointCode) return;
    this.#pointCode = undefined;
    this.bridge?.send("pointKey", reason);
  }

  moveKey(direction, context) {
    const code = context.event.code;
    if (!context.up) {
      if (this.#blockedKeys.has(code)) return;
      this.#movingKeys.add(code);
    }
    this.bridge.send("moveKey", `${context.up ? "up" : "down"}:${direction}`);
  }

  /** Only held gestures precede a live self walk. Passive clears yield to Foundry windows. */
  dismiss() {
    if (!this.bridge || ui.menu?.rendered || ui.context?.element || foundry.nue?.Tour?.tourInProgress) return false;
    const stats = this.state.stats;
    const tool = this.activeTool();
    const isTemplateTool = tool === "templateCircle" || tool === "templateCone" || tool === "templateLine";
    if (this.leftDown || stats?.gesture) {
      this.bridge.cancel("escape");
      if (isTemplateTool) ui.controls.activate({ control: "tokens", tool: "select" });
      return true;
    }
    const { started, consumed } = this.bridge.movement.cancel();
    if (started) {
      for (const code of this.#movingKeys) this.#blockedKeys.add(code);
      releaseKeys(this);
      this.bridge.cancel("walk");
    }
    if (consumed) return true;
    if (this.hud?.tokenId) {
      this.hud.close();
      return true;
    }
    if (Object.keys(ui.windows ?? {}).length > 0 || [...foundry.applications.instances.values()].some(app =>
      app.rendered && app.hasFrame && !(app instanceof foundry.applications.apps.av.CameraPopout))) return false;
    if (!stats?.canCancel && !this.#pointCode && !isTemplateTool) return this.bridge.movement.tickets.inGrace(performance.now());
    this.#endPoint("reset");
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
    if (!this.isSourceCurrent()) return;
    // V1 maps preserve existing synchronous native drop behavior unchanged.
    if ((this.bridge?.mapVersion ?? 1) < 2) {
      const cell = this.clientToCell(event.clientX, event.clientY);
      if (!cell) return;
      const point = this.cellToScene(Math.round(cell.x), Math.round(cell.y));
      canvas.tokens._onDropActorData(event, { ...data, x: point.x, y: point.y });
      return;
    }
    // V2 maps: synchronously extract plain drag data, modifiers, canvas point, and pinned
    // Scene/Level/source/plane/generation before any async yield; never retain the DOM event.
    if (!this.bridge?.listener || !this.element) return;
    const canvasEl = this.element.querySelector("canvas");
    const rect = (canvasEl ?? this.element).getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const reqId = this.nextDropSeq++;
    const entry = {
      id: reqId,
      data: { ...data },
      shiftKey: Boolean(event.shiftKey),
      altKey: Boolean(event.altKey),
      sceneId: this.scene.id,
      levelId: this.bridge.levelId,
      bundleSrc: this.mountedBundleSrc,
      plane: this.lastPlane,
      surfaceSelected: this.lastSurfaceSelected,
      generation: this.dropGeneration,
      deadlineAt: Date.now() + DROP_EXPIRE_MS,
      resolving: false,
      invalidated: false,
      timer: null,
    };
    entry.timer = setTimeout(() => this.deleteDropEntry(entry), DROP_EXPIRE_MS);
    this.pendingDrops.set(reqId, entry);
    this.bridge.listener.call("drop", JSON.stringify({ request: reqId, x, y, shift: entry.shiftKey })).catch(() => {
      const pending = this.pendingDrops.get(reqId);
      if (pending) this.deleteDropEntry(pending);
    });
  }

  /** Handles Titan's `resolveDrop` reply while retaining the drop entry/deadline across Actor/Token awaits. */
  resolveDrop(request, sceneX, sceneY, band, ok) {
    const entry = this.pendingDrops.get(request);
    if (!entry || entry.resolving) return;
    if (!this.isDropEntryValid(entry) || !ok || !Number.isFinite(sceneX) || !Number.isFinite(sceneY)) {
      this.deleteDropEntry(entry);
      return;
    }
    entry.resolving = true;
    this.finishV2Drop(entry, { x: sceneX, y: sceneY }, band)
      .catch(error => console.error(`${MODULE_ID} |`, error))
      .finally(() => this.deleteDropEntry(entry));
  }

  /**
   * Mirrors Foundry V14 `TokenLayer#_onDropActorData` (`tokens.mjs:972-1006`) for v2 drops,
   * revalidating plane, geometry, source, and deadline after every await before native creation.
   */
  async finishV2Drop(entry, point, band) {
    if (!this.isDropEntryValid(entry)) return;
    if (!game.user.can("TOKEN_CREATE")) {
      ui.notifications.warn("You do not have permission to create new Tokens!");
      return;
    }
    if (!canvas.dimensions.rect.contains(point.x, point.y)) return;

    let actor = await Actor.implementation.fromDropData({ ...entry.data, x: point.x, y: point.y });
    if (!this.isDropEntryValid(entry) || !actor) return;
    if (!actor.isOwner) {
      ui.notifications.warn(`You do not have permission to create a new Token for the ${actor.name} Actor.`);
      return;
    }
    if (actor.inCompendium) {
      const actorData = game.actors.fromCompendium(actor);
      actor = await Actor.implementation.create(actorData, { fromCompendium: true });
      if (!this.isDropEntryValid(entry) || !actor) return;
    }

    const token = await actor.getTokenDocument({
      hidden: game.user.isGM && entry.altKey,
      sort: Math.max(canvas.tokens.getMaxSort() + 1, 0),
    }, { parent: canvas.scene });
    if (!this.isDropEntryValid(entry) || !token) return;

    const position = CONFIG.Token.objectClass._getDropActorPosition(
      token,
      { x: point.x, y: point.y, elevation: entry.data.elevation },
      { snap: !entry.shiftKey },
    );
    token.updateSource(position);
    token.updateSource({ [`flags.${MODULE_ID}.${SURFACE_FLAG}`]: { levelId: entry.levelId, band } });
    if (!this.isDropEntryValid(entry)) return;
    this.deleteDropEntry(entry);
    canvas.tokens.activate();
    await token.constructor.create(token, { parent: canvas.scene });
  }
}

/** Forget held directions on focus loss, rotation, or teardown (current is already null then). */
export function releaseKeys(stage = current) {
  stage?.bridge?.send("moveKey", "reset");
}

/** Foundry consumes the event synchronously. Titan owns taps, chords and repeats. */
export function onMoveKey(direction, context) {
  if (!current?.bridge) return false;
  current.moveKey(direction, context);
  return true;
}
