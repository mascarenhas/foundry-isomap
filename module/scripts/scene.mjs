// What makes a Scene isometric, and what that changes in Foundry's own interface: the Scene
// controls that stay, the documents that cannot be created, and the Scene configuration form.

export const MODULE_ID = "foundry-isomap";

/** Scene controls that work on an isometric Scene. The map bundle defines everything else. */
const KEPT_CONTROLS = new Set(["tokens"]);
/** The tools of the token controls that work on an isometric Scene. */
const KEPT_TOOLS = new Set(["select", "ruler", "unconstrainedMovement"]);

/** Documents an isometric Scene does not take: its walls, lights and regions come from the bundle. */
const BLOCKED_DOCUMENTS = ["Wall", "AmbientLight", "Region"];

/**
 * The path of the map bundle a background source points to, or null.
 * A Level's background accepts texture files and "virtual" sources that start with "#"; a bundle
 * is written as "#path/to/map.isomap.webp" (legacy bundles: "#path/to/map.zip").
 * @param {string|null|undefined} src
 * @returns {string|null}
 */
export function bundlePath(src) {
  if (typeof src !== "string") return null;
  const path = src.startsWith("#") ? src.slice(1) : src;
  return /\.(?:isomap\.webp|zip)(?:\?.*)?$/i.test(path) ? path : null;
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

/**
 * Leaves only the controls and tools that work on an isometric Scene, and adds tools for spell
 * area templates, GM v2 map features/secrets, editing the viewed Level's map, showing the whole
 * map, resetting movement tallies, and (for GMs) resetting Fog of War.
 */
export function filterControls(controls, {
  fitView, pullView, resetMovement, clearTemplates, mapFeatures, hasMapFeatures, editMap, canEditMap,
}) {
  if (!isIsometric(canvas.scene)) return;
  const resetFog = controls.lighting?.tools?.reset;
  for (const name of Object.keys(controls)) {
    if (!KEPT_CONTROLS.has(name)) delete controls[name];
  }
  const tools = controls.tokens?.tools;
  if (!tools) return;
  for (const name of Object.keys(tools)) {
    if (!KEPT_TOOLS.has(name)) delete tools[name];
  }
  // `control: true` keeps the user's selected tokens (and sightlines) active while placing templates.
  tools.templateCircle = {
    name: "templateCircle", order: 50, title: "ISOMAP.Templates.Circle", icon: "fa-solid fa-circle", control: true,
  };
  tools.templateCone = {
    name: "templateCone", order: 51, title: "ISOMAP.Templates.Cone", icon: "fa-solid fa-location-arrow", control: true,
  };
  tools.templateLine = {
    name: "templateLine", order: 52, title: "ISOMAP.Templates.Line", icon: "fa-solid fa-minus", control: true,
  };
  tools.clearTemplates = {
    name: "clearTemplates", order: 53, title: "ISOMAP.Templates.Clear", icon: "fa-solid fa-eraser", button: true,
    onChange: () => clearTemplates?.(),
  };
  if (game.user?.isGM) {
    const scene = canvas.scene;
    const level = canvas.level;
    tools.isomapPull = {
      name: "isomapPull", order: 98, title: "ISOMAP.PullView", icon: "fa-solid fa-crosshairs", button: true,
      onChange: () => {
        if (game.user.isGM && canvas.scene === scene && canvas.level === level) return pullView();
        return false;
      },
    };
  }
  if (canEditMap?.() && canvas.level) {
    tools.editMap = {
      name: "editMap", order: 97, title: "ISOMAP.Editor.EditMap", icon: "fa-solid fa-pen-ruler", button: true,
      onChange: () => editMap?.(),
    };
  }
  if (game.user?.isGM && hasMapFeatures?.()) {
    tools.mapFeatures = {
      name: "mapFeatures", order: 99, title: "ISOMAP.Features.ToolTitle", icon: "fa-solid fa-sliders", button: true,
      onChange: () => mapFeatures?.(),
    };
  }
  tools.isomapFit = {
    name: "isomapFit", order: 100, title: "ISOMAP.FitView", icon: "fa-solid fa-magnifying-glass-minus", button: true,
    onChange: () => fitView(),
  };
  tools.resetMovement = {
    name: "resetMovement", order: 101, title: "ISOMAP.ResetMovement", icon: "fa-solid fa-shoe-prints", button: true,
    onChange: () => resetMovement(),
  };
  if (resetFog && game.user?.isGM) {
    tools.resetFog = { ...resetFog, name: "resetFog", order: 102, visible: true };
  }
}


/** Refuses the documents the bundle defines (`preCreate<Document>` hooks). */
export function registerCreationGuards() {
  // One warning for a burst of refused documents (a paste of many walls, say).
  let warned = "";
  let warnedAt = 0;
  for (const name of BLOCKED_DOCUMENTS) {
    Hooks.on(`preCreate${name}`, document => {
      if (!isIsometric(document.parent)) return true;
      const key = `${name}.${document.parent.id}`;
      if (key !== warned || Date.now() - warnedAt > 2000) {
        ui.notifications.warn(game.i18n.format("ISOMAP.Blocked", {
          type: game.i18n.localize(`DOCUMENT.${name}`), scene: document.parent.name }));
      }
      warned = key;
      warnedAt = Date.now();
      return false;
    });
  }
}

/**
 * In the Scene and Level configuration forms, a background that names a map bundle
 * (.isomap.webp or legacy .zip) becomes a bundle source as soon as it is typed or picked, and the
 * field says what a bundle does. Map editors (`canEditMap`) also get a button that opens the Map
 * Editor (`editMap(level)`) on the Level the field stores to: the SceneConfig's `defaultLevel`
 * or the LevelConfig's Level.
 */
export function enhanceBackgroundField(app, element, { editMap, canEditMap } = {}) {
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
      const FP = foundry.applications.apps.FilePicker.implementation;
      const bundlePicker = new FP({
        type: "any", current,
        callback: path => {
          if (!bundlePath(path)) return ui.notifications.warn(game.i18n.localize("ISOMAP.NotABundle"));
          picker.value = bundleSource(path);
          picker.dispatchEvent(new Event("change", { bubbles: true }));
        },
      });
      bundlePicker.extensions = [".webp", ".zip"];
      bundlePicker.render();
    });
    picker.after(browse);
    if (editMap && canEditMap?.()) {
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "isomap-edit-map icon fa-solid fa-pen-ruler";
      edit.dataset.tooltip = game.i18n.localize(bundlePath(picker.value) ? "ISOMAP.Editor.EditMap" : "ISOMAP.Editor.CreateMap");
      edit.setAttribute("aria-label", edit.dataset.tooltip);
      edit.addEventListener("click", () => {
        const level = app.document?.documentName === "Level" ? app.document : app.defaultLevel;
        if (level) editMap(level);
      });
      browse.after(edit);
    }
  }
  if (element.dataset.isomapBackground) return;
  element.dataset.isomapBackground = "true";
  const normalize = picker => {
    const path = bundlePath(picker.value);
    if (path && !picker.value.startsWith("#")) picker.value = bundleSource(path);
  };
  element.addEventListener("change", event => {
    const picker = event.target.closest?.('file-picker[name$="background.src"]');
    if (picker) normalize(picker);
  }, { capture: true });
  // A path typed and submitted without a change event (Enter in the field) is normalized too.
  const form = element.matches("form") ? element : element.querySelector("form");
  form?.addEventListener("submit", () => {
    for (const picker of form.querySelectorAll('file-picker[name$="background.src"]')) normalize(picker);
  }, { capture: true });
}
