// Isometric Maps for Foundry VTT (V14): a Scene whose background is a map bundle (.isomap.webp,
// or a legacy .zip) is drawn isometrically, with WebGL2, by a WebAssembly renderer mounted over
// Foundry's canvas. Foundry's documents stay the source of truth (scene.mjs, bridge.mjs); the
// bundle supplies the map (doc/map-format.md). Gamemasters edit maps, and users who may upload
// edit spritesheets, in the embedded Studio editors (map-editor-overlay.mjs, token-editor-app.mjs).
import { provisionAssetFolder, registerAssetSettings } from "./asset-store.mjs";
import { canEditMaps, mapEditorOverlay, openMapEditor } from "./map-editor-overlay.mjs";
import {
  hasLiveMapControls, openMapFeaturesDialog, registerMapQueries, registerPolicyInvalidationHooks,
  requestDoor, requestFeature, setLivePolicyListener,
} from "./map-actions.mjs";
import {
  MODULE_ID, bundlePath, enhanceBackgroundField, filterControls, isIsometric, registerCreationGuards, sceneBundle,
} from "./scene.mjs";
import {
  accelerationNotice, currentStage, onCanvasReady, onCanvasTearDown, onMoveKey, probeWebGL2, releaseKeys,
} from "./stage.mjs";
import { addSpritesheetField, semiGhostOf, spritesheetOf } from "./token-config.mjs";
import { pullPlayersToView, registerPullView } from "./pull-view.mjs";
import { registerRemote } from "./remote.mjs";

/** The movement keybindings: the direction each steps, and its default keys (editable). */
const MOVE_KEYS = {
  moveUp: ["up", ["ArrowUp", "KeyW", "Numpad8"]],
  moveDown: ["down", ["ArrowDown", "KeyS", "Numpad2"]],
  moveLeft: ["left", ["ArrowLeft", "KeyA", "Numpad4"]],
  moveRight: ["right", ["ArrowRight", "KeyD", "Numpad6"]],
  moveUpLeft: ["up-left", ["Numpad7"]],
  moveUpRight: ["up-right", ["Numpad9"]],
  moveDownLeft: ["down-left", ["Numpad1"]],
  moveDownRight: ["down-right", ["Numpad3"]],
};

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, "graphicsQuality", {
    name: "ISOMAP.Settings.GraphicsQuality.Name",
    hint: "ISOMAP.Settings.GraphicsQuality.Hint",
    scope: "client",
    config: true,
    type: String,
    default: "medium",
    choices: {
      low: "ISOMAP.Settings.GraphicsQuality.Low",
      medium: "ISOMAP.Settings.GraphicsQuality.Medium",
      high: "ISOMAP.Settings.GraphicsQuality.High",
    },
    onChange: () => currentStage()?.bridge?.changed("setting"),
  });
  game.settings.register(MODULE_ID, "perfMetrics", {
    name: "ISOMAP.Settings.PerfMetrics.Name", hint: "ISOMAP.Settings.PerfMetrics.Hint",
    scope: "client", config: true, type: Boolean, default: false,
    onChange: () => {
      const stage = currentStage();
      stage?.syncPerfMetrics();
      stage?.bridge?.changed("setting");
    },
  });
  game.settings.register(MODULE_ID, "flicker", {
    name: "ISOMAP.Settings.Flicker.Name", hint: "ISOMAP.Settings.Flicker.Hint",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => currentStage()?.bridge?.changed("setting"),
  });
  game.settings.register(MODULE_ID, "cutaway", {
    name: "ISOMAP.Settings.Cutaway.Name", hint: "ISOMAP.Settings.Cutaway.Hint",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => currentStage()?.bridge?.changed("setting"),
  });
  registerAssetSettings();
  game.settings.register(MODULE_ID, "gmGlobalLight", {
    scope: "client", config: false, type: Boolean, default: false,
    onChange: () => {
      const stage = currentStage();
      stage?.hud?.syncGmLight();
      stage?.bridge?.changed("setting");
    },
  });

  // On an isometric Scene the movement keys step the controlled Tokens along the map's axes,
  // around its walls and doors; elsewhere they fall through to Foundry's own bindings.
  for (const [action, [direction, keys]] of Object.entries(MOVE_KEYS)) {
    game.keybindings.register(MODULE_ID, action, {
      name: `ISOMAP.Keys.${action}`,
      editable: keys.map(key => ({ key })),
      onDown: context => onMoveKey(direction, context),
      onUp: context => onMoveKey(direction, context),
      repeat: true,
      precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
    });
  }
  game.keybindings.register(MODULE_ID, "fitView", {
    name: "ISOMAP.Keys.fitView",
    editable: [{ key: "Digit0" }, { key: "Home" }],
    onDown: () => {
      const stage = currentStage();
      if (!stage) return false;
      stage.fitView();
      return true;
    },
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
  });
  game.keybindings.register(MODULE_ID, "resetMovement", {
    name: "ISOMAP.Keys.resetMovement",
    editable: [{ key: "KeyM" }],
    onDown: () => {
      const stage = currentStage();
      if (!stage?.bridge) return false;
      stage.bridge.resetMovement("");
      return true;
    },
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
  });
  const CONTROL = foundry.helpers.interaction.KeyboardManager.MODIFIER_KEYS.CONTROL;
  game.keybindings.register(MODULE_ID, "rotateLeft", {
    name: "ISOMAP.Keys.rotateLeft",
    editable: [{ key: "ArrowLeft", modifiers: [CONTROL] }],
    onDown: () => {
      const stage = currentStage();
      if (!stage?.bridge) return false;
      releaseKeys();
      stage.bridge.rotate(-1);
      return true;
    },
    repeat: true,
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
  });
  game.keybindings.register(MODULE_ID, "rotateRight", {
    name: "ISOMAP.Keys.rotateRight",
    editable: [{ key: "ArrowRight", modifiers: [CONTROL] }],
    onDown: () => {
      const stage = currentStage();
      if (!stage?.bridge) return false;
      releaseKeys();
      stage.bridge.rotate(1);
      return true;
    },
    repeat: true,
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
  });
  game.keybindings.register(MODULE_ID, "cutToken", {
    name: "ISOMAP.Keys.cutToken",
    editable: [{ key: "KeyX", modifiers: [CONTROL] }],
    onDown: () => {
      const stage = currentStage();
      if (!stage?.bridge) return false;
      if (window.getSelection?.().toString()) return false;
      stage.bridge.clipboard("cut");
      return true;
    },
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
  });
  game.keybindings.register(MODULE_ID, "copyToken", {
    name: "ISOMAP.Keys.copyToken",
    editable: [{ key: "KeyC", modifiers: [CONTROL] }],
    onDown: () => {
      const stage = currentStage();
      if (!stage?.bridge || window.getSelection?.().toString()) return false;
      return stage.bridge.copyTokens();
    },
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
  });
  game.keybindings.register(MODULE_ID, "pasteToken", {
    name: "ISOMAP.Keys.pasteToken",
    editable: [{ key: "KeyV", modifiers: [CONTROL] }],
    onDown: () => {
      const stage = currentStage();
      if (!stage?.bridge) return false;
      if (window.getSelection?.().toString()) return false;
      stage.bridge.clipboard("paste");
      return true;
    },
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
  });
  game.keybindings.register(MODULE_ID, "point", {
    name: "ISOMAP.Keys.point",
    editable: [{ key: "KeyX" }],
    onDown: context => currentStage()?.point(context) ?? false,
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
  });
  game.keybindings.register(MODULE_ID, "dismissHud", {
    name: "ISOMAP.Keys.dismissHud",
    editable: [{ key: "Escape" }],
    onDown: () => currentStage()?.dismiss() ?? false,
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
  });

  registerMapQueries();
  registerPullView(currentStage);
  setLivePolicyListener(() => {
    if (game.user?.isGM && ui.controls?.rendered) ui.controls.render({ reset: true });
  });

  registerCreationGuards();
  game.modules.get(MODULE_ID).api = {
    /** The mounted stage (its `state` is the renderer's last report), or null. */
    get stage() { return currentStage(); },
    /** The open Map Editor overlay (`finish()` closes it without asking), or null. */
    get mapEditor() { return mapEditorOverlay(); },
    isIsometric, sceneBundle, bundlePath, spritesheetOf, semiGhostOf, probeWebGL2,
    /** Toggles a v2 map feature on the currently mounted Stage's pinned Level (GM only). */
    setFeature(id, active) {
      const stage = currentStage();
      if (!stage?.scene || !stage.bridge) return Promise.resolve({ ok: false, code: "denied" });
      return requestFeature(stage.scene, stage.bridge.levelId, id, active);
    },
    /** Reveals an authored secret door (`secret -> closed`), or re-conceals when `conceal` is true (GM only). */
    revealDoor(id, conceal = false) {
      const stage = currentStage();
      if (!stage?.scene || !stage.bridge) return Promise.resolve({ ok: false, code: "denied" });
      return requestDoor(
        stage.scene,
        stage.bridge.levelId,
        id,
        conceal ? "secret" : "closed",
        conceal ? "" : "secret",
      );
    },
  };
});

Hooks.once("ready", () => {
  registerPolicyInvalidationHooks();
  registerRemote(currentStage);
  void provisionAssetFolder();
  // Without WebGL Foundry draws no canvas at all, so no canvas hook would say why the Scene is
  // missing.
  const scene = game.scenes.current;
  if (isIsometric(scene) && probeWebGL2() === "none") {
    ui.notifications.error(accelerationNotice("ISOMAP.Unsupported", scene), { permanent: true });
  }
});

Hooks.on("canvasReady", () => onCanvasReady(canvas.scene));
Hooks.on("canvasTearDown", () => onCanvasTearDown());

Hooks.on("getSceneControlButtons", controls => filterControls(controls, {
  fitView: () => currentStage()?.fitView(),
  pullView: () => pullPlayersToView(currentStage()),
  resetMovement: () => currentStage()?.bridge?.resetMovement(""),
  clearTemplates: () => currentStage()?.bridge?.clearTemplates(),
  mapFeatures: () => openMapFeaturesDialog(currentStage()),
  hasMapFeatures: () => hasLiveMapControls(),
  editMap: () => openMapEditor(canvas.level),
  canEditMap: canEditMaps,
}));

for (const name of ["renderSceneConfig", "renderLevelConfig"]) {
  Hooks.on(name, (app, element) => enhanceBackgroundField(app, element, {
    editMap: level => openMapEditor(level), canEditMap: canEditMaps,
  }));
}
for (const name of ["renderTokenConfig", "renderPrototypeTokenConfig"]) Hooks.on(name, addSpritesheetField);
