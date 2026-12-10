// Isometric Maps for Foundry VTT (V14): a Scene whose background is a map bundle (.zip) is
// drawn isometrically, with WebGL2, by a WebAssembly renderer mounted over Foundry's canvas.
// Foundry's documents stay the source of truth (scene.mjs, bridge.mjs); the bundle supplies the
// map (doc/map-format.md).
import { registerDoorSocket } from "./bridge.mjs";
import {
  MODULE_ID, bundlePath, enhanceBackgroundField, filterControls, isIsometric, registerCreationGuards, sceneBundle,
} from "./scene.mjs";
import { accelerationNotice, currentStage, onMoveKey, probeWebGL2, showScene } from "./stage.mjs";
import { addSpritesheetField, spritesheetOf } from "./token-config.mjs";

const MOVE_KEYS = {
  moveUp: ["up", ["ArrowUp", "KeyW", "Numpad8"]],
  moveDown: ["down", ["ArrowDown", "KeyS", "Numpad2"]],
  moveLeft: ["left", ["ArrowLeft", "KeyA", "Numpad4"]],
  moveRight: ["right", ["ArrowRight", "KeyD", "Numpad6"]],
};

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, "flicker", {
    name: "ISOMAP.Settings.Flicker.Name", hint: "ISOMAP.Settings.Flicker.Hint",
    scope: "client", config: true, type: Boolean, default: true,
  });
  game.settings.register(MODULE_ID, "cutaway", {
    name: "ISOMAP.Settings.Cutaway.Name", hint: "ISOMAP.Settings.Cutaway.Hint",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => currentStage()?.bridge?.changed("setting"),
  });
  // On an isometric Scene the movement keys step the controlled Tokens along the map's axes,
  // around its walls and doors; elsewhere they fall through to Foundry's own bindings.
  for (const [action, [direction, keys]] of Object.entries(MOVE_KEYS)) {
    game.keybindings.register(MODULE_ID, action, {
      name: `ISOMAP.Keys.${action}`,
      uneditable: keys.map(key => ({ key })),
      onDown: context => onMoveKey(direction, context),
      onUp: context => onMoveKey(direction, context),
      repeat: true,
      precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
    });
  }
  registerCreationGuards();
  game.modules.get(MODULE_ID).api = {
    /** The mounted stage (its `state` is the renderer's last report), or null. */
    get stage() { return currentStage(); },
    isIsometric, sceneBundle, bundlePath, spritesheetOf, probeWebGL2,
  };
});

Hooks.once("ready", () => {
  registerDoorSocket();
  // Without WebGL Foundry draws no canvas at all, so no canvas hook would say why the Scene is
  // missing.
  const scene = game.scenes.current;
  if (isIsometric(scene) && probeWebGL2() === "none") {
    ui.notifications.error(accelerationNotice("ISOMAP.Unsupported", scene), { permanent: true });
  }
});

Hooks.on("canvasReady", () => {
  const scene = canvas.scene;
  showScene(scene, sceneBundle(scene));
});
Hooks.on("canvasTearDown", () => showScene(null, null));

Hooks.on("getSceneControlButtons", filterControls);

for (const name of ["renderSceneConfig", "renderLevelConfig"]) Hooks.on(name, enhanceBackgroundField);
for (const name of ["renderTokenConfig", "renderPrototypeTokenConfig"]) Hooks.on(name, addSpritesheetField);
