// The embedded Token Editor: a compact, resizable window opened from the spritesheet field of a
// TokenConfig or PrototypeTokenConfig. A save uploads a content-addressed spritesheet and puts its
// path in the parent's field (the user's submit stores it with every other unsaved field), or
// stores it directly when the parent closed meanwhile.
import { TOKENS, assetName, uploadAsset } from "./asset-store.mjs";
import { EditorHost, fetchPreload } from "./editor-host.mjs";
import { MODULE_ID } from "./scene.mjs";

const FLAG = `flags.${MODULE_ID}.spritesheet`;
const { ApplicationV2, DialogV2 } = foundry.applications.api;
const RENDER_STATES = ApplicationV2.RENDER_STATES;

/** The spritesheet field of a TokenConfig or PrototypeTokenConfig. */
function flagInput(app) {
  return app?.element?.querySelector(`file-picker[name="${FLAG}"]`) ?? null;
}

/** Waits (up to `timeoutMs`) for application `id` to finish rendering; returns it or null. */
function rendered(id, timeoutMs) {
  return new Promise(resolve => {
    const done = () => {
      Hooks.off("renderApplicationV2", hook);
      clearTimeout(timer);
      resolve(foundry.applications.instances.get(id) ?? null);
    };
    const hook = Hooks.on("renderApplicationV2", app => {
      if (app.id === id) done();
    });
    const timer = setTimeout(done, timeoutMs);
  });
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

  /** Stores a saved spritesheet; the path goes to the editor as `save:ok`. */
  async #save({ name, mime, bytes, facts }) {
    if (facts?.kind !== "sheet") throw new Error("Unexpected export");
    try {
      // The field as it was when the save began: a later change by the user wins.
      const expected = flagInput(foundry.applications.instances.get(this.#parentId))?.value ?? null;
      const file = new File([bytes], assetName("sheet", mime, name, facts.sha256), { type: mime });
      const path = await uploadAsset(TOKENS, file);
      await this.#apply(path, expected);
      return { action: "save:ok", text: path };
    } catch (error) {
      ui.notifications.error(game.i18n.format("ISOMAP.Editor.SaveFailed", { message: String(error?.message ?? error) }));
      throw error;
    }
  }

  /** Puts `path` in the parent's spritesheet field, or stores it when the parent is closed. */
  async #apply(path, expected) {
    let parent = foundry.applications.instances.get(this.#parentId) ?? null;
    if (parent?.state === RENDER_STATES.RENDERING) parent = await rendered(this.#parentId, 10000);
    const input = parent?.state === RENDER_STATES.RENDERED ? flagInput(parent) : null;
    if (input) {
      if (input.value !== expected) {
        ui.notifications.warn(game.i18n.format("ISOMAP.Editor.StaleInput", { path }));
        return;
      }
      input.value = path;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      ui.notifications.info(game.i18n.localize("ISOMAP.Editor.ApplyHint"));
      return;
    }
    const document = fromUuidSync(this.#target.uuid);
    if (!document) throw new Error(this.#target.uuid);
    if (this.#target.prototype) await document.update({ [`prototypeToken.${FLAG}`]: path }, { render: false });
    else await document.update({ [FLAG]: path }, { render: false });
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
    void this.#host?.dispose();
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
