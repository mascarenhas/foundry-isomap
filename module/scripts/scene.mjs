// What makes a Scene isometric, and what that changes in Foundry's own interface: the Scene
// controls that stay, the documents that cannot be created, and the Scene configuration form.

export const MODULE_ID = "foundry-isomap";

/** Scene controls that work on an isometric Scene. The map bundle defines everything else. */
const KEPT_CONTROLS = new Set(["tokens"]);

/** Documents an isometric Scene does not take: its walls, lights and regions come from the bundle. */
const BLOCKED_DOCUMENTS = ["Wall", "AmbientLight", "Region"];

/**
 * The path of the map bundle a background source points to, or null.
 * A Level's background accepts texture files and "virtual" sources that start with "#"; a bundle
 * is written as "#path/to/map.zip".
 * @param {string|null|undefined} src
 * @returns {string|null}
 */
export function bundlePath(src) {
  if (typeof src !== "string") return null;
  const path = src.startsWith("#") ? src.slice(1) : src;
  return /\.zip(\?.*)?$/i.test(path) ? path : null;
}

/** The background source that names bundle `path`. */
export function bundleSource(path) {
  return path.startsWith("#") ? path : `#${path}`;
}

/**
 * The map bundle of `scene`: of the Level being viewed when it is the viewed Scene, else of its
 * first Level that has one.
 * @param {Scene|null|undefined} scene
 * @returns {string|null}
 */
export function sceneBundle(scene) {
  if (!scene) return null;
  if (scene.isView && canvas.level?.parent === scene) return bundlePath(canvas.level.background?.src);
  for (const level of scene.levels ?? []) {
    const path = bundlePath(level.background?.src);
    if (path) return path;
  }
  return null;
}

/** Whether `scene` is drawn isometrically. */
export function isIsometric(scene) {
  return sceneBundle(scene) !== null;
}

/** Leaves only the controls that work on an isometric Scene (`getSceneControlButtons`). */
export function filterControls(controls) {
  if (!isIsometric(canvas.scene)) return;
  for (const name of Object.keys(controls)) {
    if (!KEPT_CONTROLS.has(name)) delete controls[name];
  }
}

/** Refuses the documents the bundle defines (`preCreate<Document>` hooks). */
export function registerCreationGuards() {
  for (const name of BLOCKED_DOCUMENTS) {
    Hooks.on(`preCreate${name}`, document => {
      if (!isIsometric(document.parent)) return true;
      ui.notifications.warn(game.i18n.format("ISOMAP.Blocked", {
        type: game.i18n.localize(`DOCUMENT.${name}`), scene: document.parent.name }));
      return false;
    });
  }
}

/**
 * In the Scene and Level configuration forms, a background that names a .zip file becomes a
 * bundle source as soon as it is typed or picked, and the field says what a bundle does.
 */
export function enhanceBackgroundField(app, element) {
  const pickers = element.querySelectorAll('file-picker[name$="background.src"]');
  for (const picker of pickers) {
    const group = picker.closest(".form-group");
    if (!group || group.querySelector(".isomap-hint")) continue;
    const hint = document.createElement("p");
    hint.className = "hint isomap-hint";
    hint.textContent = game.i18n.localize("ISOMAP.BackgroundHint");
    group.append(hint);
    const browse = document.createElement("button");
    browse.type = "button";
    browse.className = "isomap-browse icon fa-solid fa-cubes";
    browse.dataset.tooltip = game.i18n.localize("ISOMAP.BrowseBundles");
    browse.setAttribute("aria-label", browse.dataset.tooltip);
    browse.addEventListener("click", () => {
      const current = bundlePath(picker.value) ?? "";
      new foundry.applications.apps.FilePicker.implementation({
        type: "any", current,
        callback: path => {
          if (!bundlePath(path)) return ui.notifications.warn(game.i18n.localize("ISOMAP.NotABundle"));
          picker.value = bundleSource(path);
          picker.dispatchEvent(new Event("change", { bubbles: true }));
        },
      }).browse();
    });
    picker.after(browse);
  }
  if (element.dataset.isomapBackground) return;
  element.dataset.isomapBackground = "true";
  element.addEventListener("change", event => {
    const picker = event.target.closest?.('file-picker[name$="background.src"]');
    if (!picker) return;
    const path = bundlePath(picker.value);
    if (path && !picker.value.startsWith("#")) picker.value = bundleSource(path);
  }, { capture: true });
}
