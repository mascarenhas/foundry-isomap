// The embedded Token Editor: a compact, resizable window opened from the spritesheet field of a
// TokenConfig or PrototypeTokenConfig. A save uploads a content-addressed spritesheet and puts its
// path in the parent's field (the user's submit stores it with every other unsaved field), or
// stores it directly when the parent closed meanwhile, unless that close stored another sheet.
import { TOKENS, assetName, uploadAsset } from "./asset-store.mjs";
import { EditorHost, OfflineSave, fetchPreload } from "./editor-host.mjs";
import { MODULE_ID } from "./scene.mjs";

const FLAG = `flags.${MODULE_ID}.spritesheet`;
const { ApplicationV2, DialogV2 } = foundry.applications.api;
const RENDER_STATES = ApplicationV2.RENDER_STATES;

/** The spritesheet field of a TokenConfig or PrototypeTokenConfig. */
function flagInput(app) {
  return app?.element?.querySelector(`file-picker[name="${FLAG}"]`) ?? null;
}

/**
 * Waits (up to `timeoutMs`) for application `id` to fire `hook` (`renderApplicationV2` or
 * `closeApplicationV2`); returns the application if it is still open, else null.
 */
function settled(id, hook, timeoutMs) {
  return new Promise(resolve => {
    const done = () => {
      Hooks.off(hook, listener);
      clearTimeout(timer);
      resolve(foundry.applications.instances.get(id) ?? null);
    };
    const listener = Hooks.on(hook, app => {
      if (app.id === id) done();
    });
    const timer = setTimeout(done, timeoutMs);
  });
}

/** Waits for application `id` to leave a rendering or closing transition; returns it if open, else null. */
async function settledParent(id) {
  let app = foundry.applications.instances.get(id) ?? null;
  if (app?.state === RENDER_STATES.RENDERING) app = await settled(id, "renderApplicationV2", 10000);
  if (app?.state === RENDER_STATES.CLOSING) app = await settled(id, "closeApplicationV2", 10000);
  return app;
}

export class TokenEditorApp extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    classes: ["isomap-token-editor"],
    window: { title: "ISOMAP.Editor.Edit", icon: "fa-solid fa-pen-ruler", resizable: true, minimizable: false },
    position: { width: 460, height: 780 },
  };

  #parentId;
  #target;
  #root = null;
  #host = null;
  #listeners = new AbortController();

  /** @param {{parent: foundry.applications.api.ApplicationV2}} options */
  constructor({ parent, ...options }) {
    super({ ...options, id: TokenEditorApp.idFor(parent) });
    this.#parentId = parent.id;
    this.#target = parent.isPrototype
      ? { prototype: true, uuid: parent.actor.uuid, name: parent.actor.name }
      : { prototype: false, uuid: parent.document.uuid, name: parent.document.name };
  }

  /** The id of the Token Editor of configuration window `parent`. */
  static idFor(parent) {
    return `isomap-token-editor-${parent.id}`.replace(/[^\w-]/g, "-");
  }

  get title() {
    return `${game.i18n.localize("ISOMAP.Editor.Edit")}: ${this.#target.name}`;
  }

  /** The running editor (null before it starts and after it stops). */
  get editor() {
    return this.#host;
  }

  async _renderHTML() {
    if (!this.#root) {
      this.#root = document.createElement("div");
      this.#root.className = "isomap-editor-root";
    }
    return this.#root;
  }

  _replaceHTML(result, content, options) {
    if (options.isFirstRender) content.replaceChildren(result);
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    const value = flagInput(foundry.applications.instances.get(this.#parentId))?.value ?? "";
    const preload = value ? fetchPreload(value) : null;
    preload?.catch(() => {});
    const host = this.#host = new EditorHost({
      kind: "token", root: this.#root, scope: this.element, preload,
      onStatus: (topic, data) => this.#onStatus(topic, data),
      onSave: save => this.#save(save),
    });
    const { signal } = this.#listeners;
    // titan#481: a clean editor goes at once; a dirty one asks, survives Stay, and goes at pagehide.
    window.addEventListener("beforeunload", event => {
      if (host.dirty || host.pending) {
        event.preventDefault();
        event.returnValue = true;
        return;
      }
      host.dispose();
      void this.close({ force: true, animate: false });
    }, { signal });
    window.addEventListener("pagehide", event => {
      if (!event.persisted) host.dispose();
    }, { signal });
    try {
      await host.start();
    } catch (error) {
      if (host.signal.aborted) return;
      console.error(`${MODULE_ID} |`, error);
      ui.notifications.error(String(error?.message ?? error));
      void this.close({ force: true });
    }
  }

  #onStatus(topic, data) {
    if (topic === "ready") {
      (this.#root.querySelector("textarea") ?? this.#root).focus({ preventScroll: true });
    } else if (topic === "saved") {
      // Outside the binding that published it.
      setTimeout(() => void this.close({ force: true }), 0);
    } else if (topic === "exit" && data.message) {
      ui.notifications.error(data.message);
      setTimeout(() => void this.close({ force: true }), 0);
    } else if (topic === "preload-failed" && data.message) {
      ui.notifications.error(data.message);
    }
  }

  /**
   * Stores a saved spritesheet; the path goes to the editor as `save:ok`. `save.fence()` follows
   * every await, so nothing is written once Foundry went offline (the host rescues the work).
   */
  async #save(save) {
    const { name, mime, bytes, facts } = save;
    if (facts?.kind !== "sheet") throw new Error("Unexpected export");
    try {
      save.fence();
      // The field and the stored flag as they were when the save began: a later change by the user wins.
      const expected = flagInput(foundry.applications.instances.get(this.#parentId))?.value ?? null;
      const committed = this.#stored();
      const file = new File([bytes], assetName("sheet", mime, name, facts.sha256), { type: mime });
      const path = await uploadAsset(TOKENS, file);
      save.fence();
      await this.#apply(save, path, expected, committed);
      return { action: "save:ok", text: path };
    } catch (error) {
      // An offline save was already reported with its rescue file.
      if (!(error instanceof OfflineSave)) {
        ui.notifications.error(game.i18n.format("ISOMAP.Editor.SaveFailed", { message: String(error?.message ?? error) }));
      }
      throw error;
    }
  }

  /** The edited TokenDocument, or the Actor of the edited prototype token (null once deleted). */
  #document() {
    return fromUuidSync(this.#target.uuid) ?? null;
  }

  /** The stored spritesheet flag of the edited token (null when unset, undefined when it is gone). */
  #stored() {
    const document = this.#document();
    if (!document) return undefined;
    const source = this.#target.prototype ? document._source.prototypeToken : document._source;
    return foundry.utils.getProperty(source, FLAG) ?? null;
  }

  /**
   * Puts `path` in the open parent's spritesheet field, or stores it when the parent is closed.
   * `expected` is the field and `committed` the stored flag when the save began; a value the user
   * chose or submitted meanwhile is never replaced. Throws when nothing was applied.
   */
  async #apply(save, path, expected, committed) {
    const parent = await settledParent(this.#parentId);
    save.fence();
    if (parent) {
      const input = parent.state === RENDER_STATES.RENDERED ? flagInput(parent) : null;
      if (!input) throw new Error(game.i18n.localize("ISOMAP.Editor.ParentBusy"));
      if (input.value !== expected) {
        ui.notifications.warn(game.i18n.format("ISOMAP.Editor.StaleInput", { path }));
        return;
      }
      input.value = path;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      ui.notifications.info(game.i18n.localize("ISOMAP.Editor.ApplyHint"));
      return;
    }
    // Closed: its submit may have stored the field as it was, or another sheet (which wins).
    const document = this.#document();
    const stored = this.#stored();
    if (!document) throw new Error(game.i18n.format("ISOMAP.Editor.SheetNotStored", { path }));
    if (stored !== committed && stored !== expected) throw new Error(game.i18n.format("ISOMAP.Editor.StaleInput", { path }));
    const change = this.#target.prototype ? { [`prototypeToken.${FLAG}`]: path } : { [FLAG]: path };
    // From here, only the server knows whether the flag was stored if Foundry goes offline.
    save.committing = true;
    const updated = await document.update(change, { render: false });
    save.fence();
    if (!updated) throw new Error(game.i18n.localize("ISOMAP.Editor.SheetVetoed"));
    if (this.#stored() !== path) throw new Error(game.i18n.format("ISOMAP.Editor.SheetNotStored", { path }));
    ui.notifications.info(game.i18n.format("ISOMAP.Editor.Uploaded", { path }));
  }

  /** A dirty editor asks before closing; a pending save refuses. `force` skips both. */
  async close(options = {}) {
    const host = this.#host;
    if (!options.force && host?.pending) {
      ui.notifications.warn(game.i18n.localize("ISOMAP.Editor.BusySaving"));
      return this;
    }
    if (!options.force && host?.dirty) {
      const discard = await DialogV2.confirm({
        window: { title: "ISOMAP.Editor.DiscardTitle" },
        content: `<p>${game.i18n.localize("ISOMAP.Editor.DiscardBody")}</p>`,
        rejectClose: false,
      });
      if (!discard) return this;
    }
    return super.close(options);
  }

  /** The editor stops while its window is still in the document (keys release inside it). */
  async _preClose(options) {
    await super._preClose(options);
    this.#listeners.abort();
    await this.#host?.dispose();
  }
}

/** Opens (or brings forward) the Token Editor of configuration window `parent`. */
export function openTokenEditor(parent) {
  const existing = foundry.applications.instances.get(TokenEditorApp.idFor(parent));
  if (existing) {
    existing.bringToFront();
    return existing;
  }
  const app = new TokenEditorApp({ parent });
  void app.render({ force: true });
  return app;
}
