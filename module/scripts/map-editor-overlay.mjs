// The Gamemaster's fullscreen Map Editor over Foundry: it takes the isometric Stage while open,
// edits one Level's map bundle (or a new one), and saves by uploading a content-addressed
// `.isomap.webp` and pointing the Level at it. The Level and its Tokens change in one checked
// batch: Tokens the new map no longer holds move inside it, Tokens on removed surface bands lose
// that support, and a partial write is undone.
import { MAPS, assetName, downloadName, uploadAsset } from "./asset-store.mjs";
import { EditorHost, OfflineSave, fetchPreload } from "./editor-host.mjs";
import { SURFACE_FLAG } from "./map-actions.mjs";
import { MODULE_ID, bundlePath, bundleSource } from "./scene.mjs";
import { holdStage, markStageCommit, releaseStage, showScene } from "./stage.mjs";
import { suspendForNavigation } from "./wasm-runtime.mjs";
import { compensation, missingChanges, planClamp, samePlan } from "./token-clamp.mjs";

const SURFACE = `flags.${MODULE_ID}.${SURFACE_FLAG}`;
/** How many times a save re-plans when Tokens move between its pre-flight and its commit. */
const ATTEMPTS = 3;

/** The open Map Editor, or null. */
let current = null;

/** Whether this user may edit maps: a Gamemaster who may upload files. */
export function canEditMaps() {
  return Boolean(game.user?.isGM && game.user.can("FILES_UPLOAD"));
}

/** The open Map Editor overlay, or null. */
export function mapEditorOverlay() {
  return current;
}

/**
 * Opens the Map Editor on `level` (a Level document): its bundle, or a blank map. Refuses while
 * another editor holds the Stage.
 */
export async function openMapEditor(level) {
  if (!canEditMaps() || !level?.parent) return null;
  if (current) return current;
  let gate;
  try {
    gate = holdStage();
  } catch {
    ui.notifications.warn(game.i18n.localize("ISOMAP.Editor.BusySaving"));
    return null;
  }
  current = new MapEditorOverlay(level, gate);
  await current.start();
  return current;
}

const errorText = error => String(error?.message ?? error);
const localize = key => game.i18n.localize(key);

class MapEditorOverlay {
  #listeners = new AbortController();
  #finished = null;
  #expectRedraw = false;

  constructor(level, gate) {
    this.sceneId = level.parent.id;
    this.levelId = level.id;
    /** The committed `background.src` the editor opened, pinned until a save replaces it. */
    this.source = level._source.background?.src ?? null;
    this.gate = gate;
    this.host = null;
    this.element = document.createElement("div");
    this.element.id = "isomap-map-editor";
    this.element.className = "isomap-editor-overlay";
    const bar = document.createElement("header");
    bar.className = "isomap-editor-bar";
    const title = document.createElement("span");
    title.className = "isomap-editor-title";
    title.textContent = `${localize("ISOMAP.Editor.EditMap")}: ${level.parent.name} / ${level.name}`;
    const close = document.createElement("button");
    close.type = "button";
    close.className = "isomap-editor-close";
    close.dataset.tooltip = localize("Close");
    close.setAttribute("aria-label", close.dataset.tooltip);
    close.innerHTML = '<i class="fa-solid fa-xmark" inert></i>';
    close.addEventListener("click", () => void this.requestClose());
    bar.append(title, close);
    this.root = document.createElement("div");
    this.root.className = "isomap-editor-root";
    this.element.append(bar, this.root);
  }

  async start() {
    const { signal } = this.#listeners;
    try {
      await showScene(null, null);
      document.body.append(this.element);
      // Keys typed while focus strayed outside the editor go back to it, unless they are meant
      // for another window; nothing stops their propagation, so the editor still hears them.
      const refocus = () => {
        const active = document.activeElement;
        if (this.element.contains(active) || active?.closest?.(".application")) return;
        this.focus();
      };
      window.addEventListener("keydown", refocus, { capture: true, signal });
      window.addEventListener("keyup", refocus, { capture: true, signal });
      // titan#481: a clean editor goes at once and the Stage returns on the next intentional
      // input if the user stays; a dirty one asks, survives Stay, and goes at pagehide.
      window.addEventListener("beforeunload", event => {
        if (this.host?.dirty || this.host?.pending) {
          event.preventDefault();
          event.returnValue = true;
          return;
        }
        suspendForNavigation(event);
        void this.finish();
      }, { signal });
      window.addEventListener("pagehide", event => {
        if (!event.persisted) void this.finish();
      }, { signal });

      const path = bundlePath(this.source);
      const preload = path ? fetchPreload(path) : null;
      preload?.catch(() => {});
      this.host = new EditorHost({
        kind: "map", root: this.root, scope: this.element, preload,
        onStatus: (topic, data) => this.#onStatus(topic, data),
        onSave: save => this.#save(save),
      });
      this.root.focus({ preventScroll: true });
      await this.host.start();
    } catch (error) {
      if (this.#finished) return;
      console.error(`${MODULE_ID} |`, error);
      ui.notifications.error(errorText(error));
      await this.finish();
    }
  }

  /** Gives the editor the keyboard. */
  focus() {
    (this.root.querySelector("textarea") ?? this.root).focus({ preventScroll: true });
  }

  #onStatus(topic, data) {
    switch (topic) {
      case "ready":
        this.focus();
        break;
      case "saved":
        // Outside the binding that published it.
        setTimeout(() => void this.finish({ expectRedraw: this.#expectRedraw }), 0);
        break;
      case "preload-failed":
        if (data.code === "v1_unsupported") {
          ui.notifications.error(localize("ISOMAP.Editor.V1Unsupported"));
          setTimeout(() => void this.finish(), 0);
        } else if (data.message) {
          ui.notifications.error(data.message);
        }
        break;
      case "exit":
        if (data.message) ui.notifications.error(data.message);
        setTimeout(() => void this.finish(), 0);
        break;
    }
  }

  /** Close: a dirty editor asks first; a pending save refuses. */
  async requestClose() {
    if (this.host?.pending) {
      ui.notifications.warn(localize("ISOMAP.Editor.BusySaving"));
      return false;
    }
    if (this.host?.dirty) {
      const discard = await foundry.applications.api.DialogV2.confirm({
        window: { title: "ISOMAP.Editor.DiscardTitle" },
        content: `<p>${localize("ISOMAP.Editor.DiscardBody")}</p>`,
        rejectClose: false,
      });
      if (!discard || this.host?.pending) return false;
    }
    await this.finish();
    return true;
  }

  /**
   * Disposes the editor and removes the overlay, then returns the Stage (exactly once). After a
   * save that redraws the canvas, the Stage waits for that redraw.
   */
  finish({ expectRedraw = false } = {}) {
    return this.#finished ??= (async () => {
      this.#listeners.abort();
      try {
        await this.host?.dispose();
      } catch (error) {
        console.error(`${MODULE_ID} |`, error);
      }
      this.element.remove();
      if (current === this) current = null;
      await releaseStage(this.gate, { expectRedraw });
    })();
  }

  async #save(save) {
    const { name, mime, bytes, facts } = save;
    if (facts?.kind === "tileset") {
      // A reusable tileset is a local download, as on the site: no document changes.
      const file = downloadName(name, mime);
      this.host.download(file, mime, bytes);
      ui.notifications.info(localize("ISOMAP.Editor.TilesetDownloaded"));
      return { action: "save:ok", text: file };
    }
    try {
      if (facts?.kind !== "map") throw new Error("Unexpected export");
      // Offline (a leave prompt closed Foundry's transport): the host rescues the work instead.
      save.fence();
      return { action: "save:ok", text: await this.#commit(save) };
    } catch (error) {
      // An offline save was already reported with its rescue file.
      if (!(error instanceof OfflineSave)) {
        ui.notifications.error(game.i18n.format("ISOMAP.Editor.SaveFailed", { message: errorText(error) }));
      }
      throw error;
    }
  }

  /** The pinned Scene and Level; throws if either is gone or the Level's source changed. */
  #target() {
    const scene = game.scenes.get(this.sceneId);
    const level = scene?.levels.get(this.levelId);
    if (!level) throw new Error(localize("ISOMAP.Editor.TargetGone"));
    if ((level._source.background?.src ?? null) !== this.source) throw new Error(localize("ISOMAP.Editor.TargetChanged"));
    return { scene, level };
  }

  /** The Token changes a save of a map with `facts` makes on the pinned Level now. */
  #plan(scene, facts) {
    const d = scene.dimensions;
    const tokens = scene.tokens.map(token => {
      const s = token._source;
      return { id: s._id, x: s.x, y: s.y, width: s.width, height: s.height, level: s.level ?? null,
        surface: s.flags?.[MODULE_ID]?.[SURFACE_FLAG] ?? null };
    });
    return planClamp(tokens, { levelId: this.levelId, sceneX: d.sceneX, sceneY: d.sceneY, size: d.size,
      cols: facts.cols, rows: facts.rows, bands: facts.bands });
  }

  /** Fresh batch operations (a dry run filters `updates` in place) for `src` (null: Level unchanged). */
  #ops(scene, src, plan, extra = {}) {
    const ops = [];
    if (src !== null) {
      ops.push({ action: "update", documentName: "Level", parent: scene, render: false, ...extra,
        updates: [{ _id: this.levelId, "background.src": src }] });
    }
    if (plan.length) {
      const updates = [];
      const movement = {};
      for (const p of plan) {
        const update = { _id: p.id };
        if (p.moved) {
          Object.assign(update, { x: p.toX, y: p.toY });
          movement[p.id] = displace(p.toX, p.toY);
        }
        if (p.dropSurface) update[SURFACE] = new foundry.data.operators.ForcedDeletion();
        updates.push(update);
      }
      ops.push({ action: "update", documentName: "Token", parent: scene, render: false, animate: false, ...extra,
        updates, movement });
    }
    return ops;
  }

  /** The committed state of the planned Tokens. */
  #readback(scene, plan) {
    return new Map(plan.map(p => {
      const s = scene.tokens.get(p.id)?._source;
      return [p.id, s && { x: s.x, y: s.y, surface: s.flags?.[MODULE_ID]?.[SURFACE_FLAG] ?? null }];
    }));
  }

  /**
   * Uploads the map, then updates the Level and its Tokens: a dry-run pre-flight (any veto writes
   * nothing), a re-check immediately before one real batch, a verified readback, and a verified
   * compensation of whatever a partial commit applied. Returns the stored path. `save.fence()`
   * follows every await, so nothing is written once Foundry went offline.
   */
  async #commit(save) {
    const { name, mime, bytes, facts } = save;
    if (facts.version !== 2 || !Number.isInteger(facts.cols) || !Number.isInteger(facts.rows)
        || facts.cols < 1 || facts.rows < 1 || !Array.isArray(facts.bands)
        || !facts.bands.every(b => typeof b === "string")) throw new Error("Invalid map facts");
    this.#target();
    const file = new File([bytes], assetName("map", mime, name, facts.sha256), { type: mime });
    const path = await uploadAsset(MAPS, file);
    save.fence();
    const src = bundleSource(path);
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      // The same path holds the same bytes: the Level stays as it is.
      const levelSrc = src === this.source ? null : src;
      const { scene } = this.#target();
      const plan = this.#plan(scene, facts);
      const intended = this.#ops(scene, levelSrc, plan);
      if (!intended.length) return path;
      const dry = this.#ops(scene, levelSrc, plan, { dryRun: true });
      await foundry.documents.modifyBatch(dry);
      save.fence();
      if (dry.some((op, i) => op.updates.length !== intended[i].updates.length)) {
        throw new Error(localize("ISOMAP.Editor.Vetoed"));
      }
      // From this re-check to the batch, nothing is awaited.
      const { level } = this.#target();
      if (!samePlan(plan, this.#plan(scene, facts))) continue;
      const expectRedraw = levelSrc !== null && scene.isView && level.isVisible;
      save.fence();
      // From here, only the server knows whether the batch applied if Foundry goes offline.
      save.committing = true;
      markStageCommit(this.gate);
      let failure = null;
      try {
        await foundry.documents.modifyBatch(this.#ops(scene, levelSrc, plan));
      } catch (error) {
        failure = error;
      }
      save.fence();
      const change = levelSrc === null ? null
        : { from: this.source, to: levelSrc, now: scene.levels.get(this.levelId)?._source.background?.src ?? null };
      const after = this.#readback(scene, plan);
      if (!missingChanges(plan, after, change).length) {
        if (failure) console.error(`${MODULE_ID} |`, failure);
        const previous = this.source;
        this.source = src;
        this.#expectRedraw = expectRedraw;
        if (levelSrc !== null) this.#syncForms(previous, src);
        return path;
      }
      if (failure) console.error(`${MODULE_ID} |`, failure);
      return this.#rollback(save, scene, plan, after, change, failure);
    }
    throw new Error(localize("ISOMAP.Editor.TargetChanged"));
  }

  /** Undoes what a partial commit applied (never what changed since), verifies it, and throws. */
  async #rollback(save, scene, plan, after, change, failure) {
    const undo = compensation(plan, after, change);
    // Nothing of this save remains: the commit threw before writing, or hooks refused all of it.
    if (undo.level === undefined && !undo.tokens.length && !undo.conflicts.length) {
      throw new Error(failure ? String(failure.message ?? failure) : localize("ISOMAP.Editor.Vetoed"));
    }
    const ops = [];
    if (undo.level !== undefined) {
      ops.push({ action: "update", documentName: "Level", parent: scene, render: false,
        updates: [{ _id: this.levelId, "background.src": undo.level }] });
    }
    if (undo.tokens.length) {
      const movement = {};
      const updates = undo.tokens.map(t => {
        const update = { _id: t.id };
        if ("x" in t) {
          Object.assign(update, { x: t.x, y: t.y });
          movement[t.id] = displace(t.x, t.y);
        }
        if ("surface" in t) update[SURFACE] = t.surface;
        return update;
      });
      ops.push({ action: "update", documentName: "Token", parent: scene, render: false, animate: false, updates, movement });
    }
    save.fence();
    try {
      if (ops.length) await foundry.documents.modifyBatch(ops);
    } catch (error) {
      console.error(`${MODULE_ID} |`, error);
    }
    save.fence();
    const differ = [...undo.conflicts];
    if (undo.level !== undefined && (scene.levels.get(this.levelId)?._source.background?.src ?? null) !== undo.level) {
      differ.push("Level");
    }
    const now = this.#readback(scene, plan);
    for (const t of undo.tokens) {
      const s = now.get(t.id);
      if (!s || ("x" in t && (s.x !== t.x || s.y !== t.y))
          || ("surface" in t && JSON.stringify(s.surface) !== JSON.stringify(t.surface))) differ.push(`Token ${t.id}`);
    }
    if (!differ.length) throw new Error(localize("ISOMAP.Editor.RolledBack"));
    console.error(`${MODULE_ID} | map save rollback incomplete`, {
      scene: this.sceneId, level: this.levelId, source: change?.from, tokens: plan });
    throw new Error(`${localize("ISOMAP.Editor.RollbackFailed")} (${[...new Set(differ)].join(", ")})`);
  }

  /**
   * Open Scene or Level configuration forms of the pinned Level that still show `from` now show
   * `to`; the user's submit keeps their other unsaved fields.
   */
  #syncForms(from, to) {
    const { SceneConfig, LevelConfig } = foundry.applications.sheets;
    for (const app of foundry.applications.instances.values()) {
      let level = null;
      if (app instanceof SceneConfig && app.document?.id === this.sceneId) level = app.defaultLevel;
      else if (app instanceof LevelConfig && app.document?.parent?.id === this.sceneId) level = app.document;
      if (level?.id !== this.levelId) continue;
      const picker = app.element?.querySelector('file-picker[name$="background.src"]');
      if (!picker) continue;
      if ((picker.value || null) === (from || null)) {
        picker.value = to;
        picker.dispatchEvent(new Event("change", { bubbles: true }));
      } else {
        ui.notifications.warn(game.i18n.format("ISOMAP.Editor.Uploaded", { path: to }));
      }
    }
  }
}

/** A Token movement that places it without a path (no walls, cost, rotation or ruler). */
function displace(x, y) {
  return {
    waypoints: [{ x, y, action: "displace", snapped: false, explicit: true, checkpoint: true }],
    method: "api", constrainOptions: { ignoreWalls: true, ignoreCost: true }, autoRotate: false, showRuler: false,
  };
}
