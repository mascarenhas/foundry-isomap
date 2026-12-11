// End-to-end tests: a real Foundry VTT V14 server, headless Chromium with WebGL2, the real
// module, the compiled renderer, the sample map bundle and the sample spritesheet. Every
// requirement of the module is checked against Foundry's document state and the pixels on screen.
//
//   source .wip-providers/env.sh && make test          (or: node tests/run.mjs [filter])
//
// Screenshots go to shots/. ISOMAP_TEST_WEBGL=software runs the main suite on the CPU rasterizer.
import assert from "node:assert/strict";
import { join, launch, withoutWebGL2 } from "./lib/browser.mjs";
import {
  cellPoint, click, controlled, drag, moveTo, notifications, settle, shot, stageState, summary, test, tokenData,
  viewScene, waitStage, waitStats, waitTokenCell,
} from "./lib/harness.mjs";
import { count, decode as decodeShot, difference, luma, mean } from "./lib/png.mjs";
import { diamond, mapBundle, publish } from "./lib/bundle.mjs";
import { dataPath } from "./lib/foundry-data.mjs";
import { ensureServer } from "./lib/server.mjs";
import { BUNDLE, MODULE_ID, SPRITESHEET, buildWorld, enableModule } from "./lib/world.mjs";

const filter = process.argv[2] ?? "";
const run = (name, body) => (name.includes(filter) ? test(name, body) : Promise.resolve());
const FLAG = `flags.${MODULE_ID}.spritesheet`;

const stopServer = await ensureServer();
const browser = await launch();
let failures = 1;
try {
  // The Gamemaster builds the world.
  let gm = await join(browser, "Gamemaster");
  if (await enableModule(gm.page)) {
    await gm.page.reload();
    await gm.page.waitForFunction(() => globalThis.game?.ready === true);
  }
  const ids = await buildWorld(gm.page);
  const page = gm.page;
  const T = ids.tokens;

  /** Puts the Scene, its Tokens and the interface back to the world's initial state. */
  async function reset({ darkness = 0.85, globalLight = false, select = null, fog = false } = {}) {
    await page.evaluate(async ({ ids, darkness, globalLight, fog, MODULE_ID }) => {
      for (const app of foundry.applications.instances.values()) {
        if (app.hasFrame && app.options.window?.frame !== false && app.id !== "sidebar") await app.close({ animate: false });
      }
      const scene = game.scenes.get(ids.iso);
      if (canvas.scene?.id !== ids.iso) await scene.view();
      canvas.tokens.releaseAll();
      await ui.controls.activate({ control: "tokens", tool: "select" });
      await scene.update({
        "environment.darknessLevel": darkness, "environment.globalLight.enabled": globalLight, tokenVision: true,
        "grid.distance": 5, "grid.units": "ft", [`flags.${MODULE_ID}.doors`]: new foundry.data.operators.ForcedDeletion(),
        "fog.mode": fog ? CONST.FOG_EXPLORATION_MODES.INDIVIDUAL : CONST.FOG_EXPLORATION_MODES.DISABLED,
      });
      const cell = (x, y) => ({ x: x * 100, y: y * 100 });
      await scene.updateEmbeddedDocuments("Token", [
        { _id: ids.tokens.Hero, ...cell(5, 5), rotation: 0, hidden: false, "sight.enabled": true, "sight.range": 30,
          "sight.angle": 360, "sight.visionMode": "basic", [`flags.${MODULE_ID}.spritesheet`]: ids.sheet,
          [`flags.${MODULE_ID}.moved`]: new foundry.data.operators.ForcedDeletion() },
        { _id: ids.tokens.Goblin, ...cell(3, 6), rotation: 270, hidden: false, "sight.enabled": true,
          "sight.range": 15, "sight.angle": 120, [`flags.${MODULE_ID}.spritesheet`]: "",
          [`flags.${MODULE_ID}.moved`]: new foundry.data.operators.ForcedDeletion() },
        { _id: ids.tokens.Scout, ...cell(14, 4), rotation: 0, hidden: false, [`flags.${MODULE_ID}.spritesheet`]: "",
          [`flags.${MODULE_ID}.moved`]: new foundry.data.operators.ForcedDeletion() },
      ], { animate: false });
      ui.notifications.clear();
    }, { ids: { ...ids, sheet: SPRITESHEET }, darkness, globalLight, fog, MODULE_ID });
    await page.waitForTimeout(250);
    await waitStage(page, ids.iso);
    await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
    await page.waitForTimeout(100);
    if (select) await select_(select);
    await page.mouse.move(720, 860);
    await settle(page);
  }

  /** Controls Token `name` through Foundry (not through the map). */
  async function select_(name) {
    await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), T[name]);
    await waitStats(page, "s => s.mode === 'sight' || s.viewers === 0");
    await settle(page);
  }

  /** Zooms in `notches` wheel steps on map cell (x, y), then parks the pointer off the map. */
  async function zoomAt(x, y, notches) {
    const cursor = await cellPoint(page, x, y);
    await page.mouse.move(cursor.x, cursor.y);
    for (let i = 0; i < notches; i++) {
      await page.mouse.wheel(0, -120);
      await page.waitForTimeout(40);
    }
    await page.mouse.move(720, 860);
    await page.waitForTimeout(250);
    await settle(page);
  }

  /** The mean color of the screenshot at map cell (x, y). */
  async function colorAt(image, x, y, lift = 0, radius = 3) {
    const p = await cellPoint(page, x, y, lift);
    return mean(image, p.x, p.y, radius);
  }

  await viewScene(page, ids.iso);
  await waitStage(page, ids.iso);

  await run("1. mounts the WebGL2 renderer on an isometric Scene and tears it down on a normal one", async () => {
    await reset();
    const state = await stageState(page);
    assert.equal(state.phase.state, "ready");
    assert.equal(state.webgl, process.env.ISOMAP_TEST_WEBGL ?? "hardware");
    const dom = await page.evaluate(() => ({
      stage: !!document.querySelector("#isomap-stage > canvas"),
      webgl2: document.querySelector("#isomap-stage > canvas").getContext("webgl2") !== null,
      active: document.body.classList.contains("isomap-active"),
      board: getComputedStyle(document.getElementById("board")).visibility,
    }));
    assert.deepEqual(dom, { stage: true, webgl2: true, active: true, board: "hidden" });
    const image = await shot(page, "01-gm-full-map");
    const lit = count(image, 200, 150, 1300, 760, c => luma(c) > 40);
    assert.ok(lit > 60000, `the map covers the stage (${lit} lit pixels)`);

    // A normal Scene: the stage goes away and Foundry's own canvas is back.
    await viewScene(page, ids.plain);
    await page.waitForFunction(id => canvas.ready && canvas.scene?.id === id
      && !document.getElementById("isomap-stage"), ids.plain, { timeout: 30000 });
    const plain = await page.evaluate(() => ({
      stage: game.modules.get("foundry-isomap").api.stage,
      active: document.body.classList.contains("isomap-active"),
      board: getComputedStyle(document.getElementById("board")).visibility,
      controls: Object.keys(ui.controls.controls).sort(),
      canvases: document.querySelectorAll("canvas").length,
    }));
    assert.equal(plain.stage, null);
    assert.equal(plain.active, false);
    assert.equal(plain.board, "visible");
    assert.ok(plain.controls.includes("walls") && plain.controls.includes("lighting") && plain.controls.includes("regions"));
    assert.equal(plain.canvases, 1, "only Foundry's canvas remains");
    await page.waitForTimeout(500);
    await shot(page, "01-normal-scene");

    // And back: a fresh renderer, where the user left the map.
    await viewScene(page, ids.iso);
    await waitStage(page, ids.iso);
    assert.equal((await stageState(page)).phase.state, "ready");
  });

  await run("2. reads the map from the Scene background's .zip bundle", async () => {
    await reset();
    const state = await stageState(page);
    assert.equal(state.map.name, "The Arcane Library");
    assert.deepEqual([state.map.cols, state.map.rows, state.map.tiles], [24, 24, 63]);
    assert.deepEqual(state.stats.doors, { hall: "open", library: "closed", passage: "closed", vault: "locked" });
    const scene = await page.evaluate(() => ({
      src: canvas.scene.firstLevel.background.src, iso: game.modules.get("foundry-isomap").api.isIsometric(canvas.scene),
      bundle: game.modules.get("foundry-isomap").api.sceneBundle(canvas.scene),
      width: canvas.scene.width, height: canvas.scene.height,
    }));
    assert.deepEqual(scene, { src: `#${BUNDLE}`, iso: true, bundle: BUNDLE, width: 2400, height: 2400 });
    // Tiles and lights: a floor cell beside a flame is bright and warm; outside the map is dark.
    const image = await shot(page, "02-bundle-map");
    const floor = await colorAt(image, 3, 3);
    const outside = await colorAt(image, 0, 12);
    assert.ok(luma(floor) > 90 && floor[0] > floor[2] * 1.3, `lit warm floor ${floor.map(Math.round)}`);
    assert.ok(luma(outside) < 12, `nothing outside the map ${outside.map(Math.round)}`);

    // A Scene whose bundle is missing says so instead of drawing.
    const broken = await page.evaluate(async () => (await Scene.create({ name: "Broken", padding: 0,
      levels: [{ name: "Ground", background: { src: "#modules/foundry-isomap/maps/missing.zip" } }] })).id);
    await page.evaluate(id => game.scenes.get(id).view(), broken);
    await page.waitForFunction(() => game.modules.get("foundry-isomap").api.stage?.state.phase.state === "failed",
      null, { timeout: 30000 });
    // On one card, whose text can be selected and copied; no notification repeats it.
    const card = await page.evaluate(() => {
      const box = document.querySelector("#isomap-stage .isomap-message");
      const style = getComputedStyle(box);
      return { text: box.textContent, error: box.classList.contains("error"), select: style.userSelect,
        pointer: style.pointerEvents };
    });
    assert.match(card.text, /could not be shown.*404/);
    assert.deepEqual([card.error, card.select, card.pointer], [true, "text", "auto"]);
    assert.ok(!(await notifications(page)).some(n => /could not be shown/.test(n)), "no notification repeats the card");
    await shot(page, "02-missing-bundle");
    await page.evaluate(async ([iso, broken]) => {
      await game.scenes.get(iso).view();
      await game.scenes.get(broken).delete();
    }, [ids.iso, broken]);
    await waitStage(page, ids.iso);
  });

  await run("3. token spritesheet field on TokenConfig and PrototypeToken; placeholder without one", async () => {
    await reset({ globalLight: true });
    // The Hero has the sample spritesheet; the Goblin and the Scout are placeholders.
    assert.equal((await tokenData(page, T.Hero)).sheet, SPRITESHEET);
    await zoomAt(4, 5.5, 6);
    const before = await shot(page, "03-placeholder-and-sprite");
    const goblin = await cellPoint(page, 3, 6, 10);
    const hero = await cellPoint(page, 5, 5, 10);
    const box = p => [p.x - 45, p.y - 50, p.x + 45, p.y + 40];
    // The placeholder carries its disposition's color: hostile red, neutral yellow.
    const red = count(before, ...box(goblin), c => c[0] > 110 && c[0] > c[1] * 1.8 && c[0] > c[2] * 1.8);
    assert.ok(red > 150, `the hostile placeholder is red (${red} pixels)`);
    const heroRed = count(before, ...box(hero), c => c[0] > 110 && c[0] > c[1] * 1.8 && c[0] > c[2] * 1.8);
    assert.ok(heroRed < 20, `the Hero is not a red pawn (${heroRed} pixels)`);

    // The placeholder shows the Token's facing.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ rotation: 90 }), T.Goblin);
    await settle(page);
    const turned = await shot(page, "03-placeholder-turned");
    assert.ok(difference(before, turned, ...box(goblin)) > 2, "turning the Token changes its picture");

    // TokenConfig: the field is in the Appearance tab and saves the flag on the TokenDocument.
    await page.evaluate(id => canvas.scene.tokens.get(id).sheet.render(true), T.Goblin);
    const field = `file-picker[name="${FLAG}"]`;
    await page.waitForSelector(`.token-config ${field}`, { state: "attached" });
    await page.click('.token-config nav.sheet-tabs [data-tab="appearance"]');
    await page.waitForSelector(`.token-config ${field} input[type="text"]`, { state: "visible" });
    await shot(page, "03-token-config-field");
    assert.ok(await page.isVisible(`.token-config ${field} button`), "the field has a FilePicker button");
    await page.fill(`.token-config ${field} input[type="text"]`, SPRITESHEET);
    await page.click('.token-config button[type="submit"]');
    await page.waitForFunction(([id, sheet]) =>
      canvas.scene.tokens.get(id).flags["foundry-isomap"]?.spritesheet === sheet, [T.Goblin, SPRITESHEET]);
    await page.waitForFunction(() => !document.querySelector(".token-config"));
    await page.mouse.move(720, 860);
    await page.waitForTimeout(600);
    await settle(page);
    const sprited = await shot(page, "03-goblin-with-spritesheet");
    const stillRed = count(sprited, ...box(goblin), c => c[0] > 110 && c[0] > c[1] * 1.8 && c[0] > c[2] * 1.8);
    assert.ok(stillRed < 20, `the Goblin is drawn from its spritesheet now (${stillRed} red pixels)`);

    // PrototypeToken: the same field, saved in the Actor's prototype token.
    await page.evaluate(id => new CONFIG.Token.prototypeSheetClass({ prototype: game.actors.get(id).prototypeToken })
      .render({ force: true }), ids.scout);
    const sheet = ".prototype-token-config";
    await page.waitForSelector(`${sheet} ${field}`, { state: "attached" });
    await page.click(`${sheet} nav.sheet-tabs [data-tab="appearance"]`);
    await page.fill(`${sheet} ${field} input[type="text"]`, SPRITESHEET);
    await shot(page, "03-prototype-token-field");
    await page.click(`${sheet} button[type="submit"]`);
    await page.waitForFunction(([id, sheet]) =>
      game.actors.get(id).prototypeToken.flags["foundry-isomap"]?.spritesheet === sheet, [ids.scout, SPRITESHEET]);
    await page.evaluate(id => game.actors.get(id).update({ "prototypeToken.flags.foundry-isomap.spritesheet": "" }), ids.scout);
  });

  await run("4a. sightlines come from TokenDocument.sight, rotation and position", async () => {
    await reset({ select: "Goblin" });
    // The Goblin at (3, 6) faces +x with a 120-degree cone and sees 15 ft (3 cells) in the dark.
    let state = await stageState(page);
    assert.equal(state.stats.mode, "sight");
    assert.equal(state.stats.viewers, 1);
    const narrow = await shot(page, "04-goblin-cone-15ft");
    const ahead = luma(await colorAt(narrow, 5, 6));
    const behind = luma(await colorAt(narrow, 2, 7));
    const far = luma(await colorAt(narrow, 7, 6));
    assert.ok(ahead > 60, `the floor ahead is seen (${ahead.toFixed(0)})`);
    assert.ok(behind < ahead * 0.35, `the floor behind is outside the cone (${behind.toFixed(0)})`);
    assert.ok(far < ahead * 0.5, `beyond its range the dark stays dark (${far.toFixed(0)})`);

    // A longer range lights the far floor; a full circle shows what is behind.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ "sight.range": 30, "sight.angle": 360 }), T.Goblin);
    await settle(page);
    const wide = await shot(page, "04-goblin-circle-30ft");
    assert.ok(luma(await colorAt(wide, 7, 6)) > far + 40, "sight.range reaches farther");
    assert.ok(luma(await colorAt(wide, 2, 7)) > behind + 40, "sight.angle 360 sees behind");

    // Rotation turns the cone.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ "sight.range": 15, "sight.angle": 120, rotation: 90 }), T.Goblin);
    await settle(page);
    const turned = await shot(page, "04-goblin-cone-turned");
    assert.ok(luma(await colorAt(turned, 5, 6)) < ahead * 0.5, "the cone left the floor it lit");

    // Sight disabled: the Token sees nothing, so nothing is shown through it.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ "sight.enabled": false }), T.Goblin);
    await waitStats(page, "s => s.viewers === 0");
    state = await stageState(page);
    assert.equal(state.stats.mode, "full", "the GM falls back to the whole map");
  });

  await run("4b. tile size and unit come from scene.grid", async () => {
    await reset({ select: "Goblin" });
    const five = await shot(page, "04-grid-5ft");
    const ahead = luma(await colorAt(five, 5, 6));
    // The same 15 ft of sight on a 10 ft grid is 1.5 cells instead of 3.
    await page.evaluate(() => canvas.scene.update({ "grid.distance": 10 }));
    await page.waitForTimeout(300);
    await waitStage(page, ids.iso);
    await select_("Goblin");
    const ten = await shot(page, "04-grid-10ft");
    assert.ok(luma(await colorAt(ten, 5, 6)) < ahead * 0.5, "15 ft covers fewer cells of a 10 ft grid");
  });

  await run("4c. global illumination lights the whole Scene; sightlines still apply to a selected token", async () => {
    await reset();
    const dark = await shot(page, "04-global-light-off");
    const corridorDark = luma(await colorAt(dark, 6, 12));
    assert.ok(corridorDark < 45, `the unlit corridor is dark (${corridorDark.toFixed(0)})`);
    await page.evaluate(() => canvas.scene.update({ "environment.globalLight.enabled": true }));
    await page.waitForTimeout(300);
    await waitStage(page, ids.iso);
    await settle(page);
    const lit = await shot(page, "04-global-light-on");
    const corridorLit = luma(await colorAt(lit, 6, 12));
    assert.ok(corridorLit > corridorDark + 60, `global light reaches it (${corridorLit.toFixed(0)})`);
    assert.equal((await stageState(page)).stats.mode, "full");

    // With the Hero selected its sightlines apply: its room is lit, the library it cannot see is not.
    await select_("Hero");
    const sight = await shot(page, "04-global-light-hero-selected");
    const state = await stageState(page);
    assert.equal(state.stats.mode, "sight");
    assert.ok(luma(await colorAt(sight, 6, 6)) > 90, "the Hero's room is lit");
    const library = luma(await colorAt(sight, 16, 10));
    assert.ok(library < luma(await colorAt(lit, 16, 10)) * 0.3, `the library is out of sight (${library.toFixed(0)})`);
    assert.ok(!state.stats.shown.includes(T.Scout), "the Scout in the library is not shown");
    assert.ok(state.stats.shown.includes(T.Goblin), "the Goblin in the Hero's room is");
  });

  await run("5. wall, light and region tools are blocked; the measure tool works in grid units", async () => {
    await reset();
    const controls = await page.evaluate(() => ({
      names: Object.keys(ui.controls.controls), tools: Object.keys(ui.controls.controls.tokens.tools),
      buttons: [...document.querySelectorAll("#scene-controls button.layer")].map(b => b.dataset.control),
    }));
    assert.deepEqual(controls.names, ["tokens"]);
    assert.deepEqual(controls.buttons, ["tokens"]);
    assert.ok(controls.tools.includes("select") && controls.tools.includes("ruler"));
    // Creating the documents the bundle defines is refused, also from a macro or another module.
    const created = await page.evaluate(async () => {
      const scene = canvas.scene;
      const walls = await scene.createEmbeddedDocuments("Wall", [{ c: [100, 100, 300, 100] }]);
      const lights = await scene.createEmbeddedDocuments("AmbientLight", [{ x: 200, y: 200, config: { dim: 20 } }]);
      const regions = await scene.createEmbeddedDocuments("Region", [{ name: "R", shapes: [] }]);
      return { walls: walls.length, lights: lights.length, regions: regions.length,
        stored: scene.walls.size + scene.lights.size + scene.regions.size };
    });
    assert.deepEqual(created, { walls: 0, lights: 0, regions: 0, stored: 0 });
    const notes = await notifications(page);
    assert.ok(notes.some(n => /Wall.*cannot be created/.test(n)), notes.join(" | "));
    await page.evaluate(() => ui.notifications.clear());

    // The measure tool: three cells along x are 15 ft; three diagonal cells also 15 ft (5-5-5 grid).
    await page.click('#scene-controls button.tool[data-tool="ruler"]');
    await waitStats(page, "s => s.tool === 'ruler'");
    const from = await cellPoint(page, 4, 6);
    let label = "";
    await drag(page, from, await cellPoint(page, 7, 6), { hold: async () => {
      await waitStats(page, "s => s.path !== ''");
      label = (await stageState(page)).stats.path;
      await shot(page, "05-measure-15ft");
    } });
    assert.equal(label, "15 ft");
    const expected = await page.evaluate(() => canvas.grid.measurePath([{ x: 450, y: 650 }, { x: 750, y: 650 }]).distance);
    assert.equal(expected, 15, "the same as Foundry's own grid measurement");
    // Measuring moves no Token and changes no selection.
    assert.deepEqual(await controlled(page), []);
    // The Scene's own unit: 2 m cells.
    await page.evaluate(() => canvas.scene.update({ "grid.distance": 2, "grid.units": "m" }));
    await page.waitForTimeout(300);
    await waitStage(page, ids.iso);
    await page.evaluate(() => ui.controls.activate({ control: "tokens", tool: "ruler" }));
    await waitStats(page, "s => s.tool === 'ruler'");
    await drag(page, await cellPoint(page, 4, 6), await cellPoint(page, 4, 2), { hold: async () => {
      await waitStats(page, "s => s.path !== ''");
      label = (await stageState(page)).stats.path;
    } });
    assert.equal(label, "8 m");
  });

  await run("6a. mouse moves a token through Foundry, around walls and closed doors", async () => {
    await reset();
    // Drag the Hero two cells: Foundry's TokenDocument moves, and the renderer follows it.
    await drag(page, await cellPoint(page, 5, 5, 16), await cellPoint(page, 6, 6), { hold: async () => {
      await waitStats(page, "s => s.pathPoints >= 2 && s.pathOk");
      await shot(page, "06-drag-path");
    } });
    await waitTokenCell(page, T.Hero, 6, 6);
    assert.deepEqual(await controlled(page), ["Hero"], "dragging a Token selects it");
    await settle(page);

    // Right-click on the floor: the selected Token walks there around the pillar.
    await click(page, await cellPoint(page, 7, 3), { button: "right" });
    await waitTokenCell(page, T.Hero, 7, 3);
    await settle(page);
    await shot(page, "06-click-to-move");

    // The library door is closed: a drag from the corridor into the library is refused.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 900, y: 1000 }, { animate: false }), T.Hero);
    await settle(page);
    let blocked = null;
    await drag(page, await cellPoint(page, 9, 10, 16), await cellPoint(page, 12, 10), { hold: async () => {
      blocked = (await stageState(page)).stats;
      await shot(page, "06-blocked-by-closed-door");
    } });
    assert.equal(blocked.pathOk, false);
    await page.waitForTimeout(400);
    assert.deepEqual([(await tokenData(page, T.Hero)).x, (await tokenData(page, T.Hero)).y], [900, 1000]);

    // Opening the door (a click on it) stores its state on the Scene and opens the way.
    await click(page, await cellPoint(page, 10.5, 10, 30));
    await page.waitForFunction(() => canvas.scene.flags["foundry-isomap"]?.doors?.library === "open");
    await waitStats(page, "s => s.doors.library === 'open'");
    await settle(page);
    await drag(page, await cellPoint(page, 9, 10, 16), await cellPoint(page, 12, 10));
    await waitTokenCell(page, T.Hero, 12, 10);
    await settle(page);
    await shot(page, "06-through-open-door");

    // A wall between two rooms stops a straight walk: the vault is locked, there is no way in.
    await click(page, await cellPoint(page, 17, 18), { button: "right" });
    await page.waitForTimeout(500);
    assert.deepEqual([(await tokenData(page, T.Hero)).x, (await tokenData(page, T.Hero)).y], [1200, 1000]);
    assert.ok((await notifications(page)).some(n => /no way there/.test(n)));
  });

  await run("6b. arrow keys step the selected token along the isometric axes", async () => {
    await reset({ select: "Hero" });
    const steps = [["ArrowRight", 6, 5], ["ArrowDown", 6, 6], ["ArrowLeft", 5, 6], ["ArrowUp", 5, 5]];
    for (const [key, x, y] of steps) {
      await page.keyboard.press(key, { delay: 40 });
      await waitTokenCell(page, T.Hero, x, y);
      await settle(page);
    }
    // On screen: Right is down-right (+x), Down is down-left (+y).
    const origin = await cellPoint(page, 5, 5);
    const right = await cellPoint(page, 6, 5);
    const down = await cellPoint(page, 5, 6);
    assert.ok(right.x > origin.x && right.y > origin.y && down.x < origin.x && down.y > origin.y);
    // The Token faces where it stepped (Foundry's rotation: 0 is +y, clockwise).
    assert.equal((await tokenData(page, T.Hero)).rotation, 180);

    // Against a wall the Token turns but stays: (5, 2) is the top row of the room.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 600, y: 200 }, { animate: false }), T.Hero);
    await settle(page);
    await page.keyboard.press("ArrowUp", { delay: 40 });
    await page.waitForTimeout(500);
    const data = await tokenData(page, T.Hero);
    assert.deepEqual([data.x, data.y], [600, 200]);
    await shot(page, "06-arrow-keys");
  });

  await run("7. selection is Foundry's; double-click opens the actor sheet, right-click the token sheet", async () => {
    await reset();
    await click(page, await cellPoint(page, 5, 5, 16));
    await page.waitForFunction(() => canvas.tokens.controlled.length === 1);
    assert.deepEqual(await controlled(page), ["Hero"]);
    assert.equal((await tokenData(page, T.Hero)).controlled, true);
    await settle(page);
    await shot(page, "07-hero-selected");
    // Another Token replaces the selection; Shift adds to it.
    await page.waitForTimeout(500);
    await click(page, await cellPoint(page, 3, 6, 16));
    await page.waitForFunction(() => canvas.tokens.controlled[0]?.document.name === "Goblin");
    assert.deepEqual(await controlled(page), ["Goblin"]);
    await page.waitForTimeout(500);
    await page.keyboard.down("Shift");
    await click(page, await cellPoint(page, 5, 5, 16));
    await page.keyboard.up("Shift");
    await page.waitForFunction(() => canvas.tokens.controlled.length === 2);
    assert.deepEqual(await controlled(page), ["Goblin", "Hero"]);
    // A click on the empty floor releases.
    await click(page, await cellPoint(page, 6, 3));
    await page.waitForFunction(() => canvas.tokens.controlled.length === 0);
    assert.equal((await stageState(page)).stats.mode, "full");

    // Double-click: the Actor's sheet.
    await page.waitForTimeout(500);
    const hero = await cellPoint(page, 5, 5, 16);
    await page.mouse.move(hero.x, hero.y);
    await page.mouse.down(); await page.waitForTimeout(50); await page.mouse.up();
    await page.waitForTimeout(140);
    await page.mouse.down(); await page.waitForTimeout(50); await page.mouse.up();
    await page.waitForSelector(".isomap-test-actor .actor-name");
    assert.equal(await page.textContent(".isomap-test-actor .actor-name"), "Hero");
    await page.waitForTimeout(300);
    await shot(page, "07-double-click-actor-sheet");
    await page.evaluate(() => { for (const a of foundry.applications.instances.values()) if (a.document?.documentName === "Actor") a.close({ animate: false }); });

    // Right-click: the Token's configuration sheet.
    await click(page, await cellPoint(page, 3, 6, 16), { button: "right" });
    await page.waitForSelector(".token-config");
    const config = await page.evaluate(() => [...foundry.applications.instances.values()]
      .filter(a => a.document?.documentName === "Token").map(a => a.document.name));
    assert.deepEqual(config, ["Goblin"]);
    await page.waitForTimeout(300);
    await shot(page, "07-right-click-token-sheet");
  });

  await run("8. cursor-anchored wheel zoom and drag pan", async () => {
    await reset();
    const before = (await stageState(page)).view;
    const cursor = await cellPoint(page, 5, 5);
    await page.mouse.move(cursor.x, cursor.y);
    for (let i = 0; i < 5; i++) {
      await page.mouse.wheel(0, -120);
      await page.waitForTimeout(40);
    }
    await page.waitForTimeout(250);
    await settle(page);
    const zoomed = (await stageState(page)).view;
    assert.ok(zoomed.zoom > before.zoom * 1.8, `zoomed in (${before.zoom} -> ${zoomed.zoom})`);
    const anchored = await cellPoint(page, 5, 5);
    assert.ok(Math.hypot(anchored.x - cursor.x, anchored.y - cursor.y) < 2,
      `the cell under the cursor stayed there (${JSON.stringify(anchored)} vs ${JSON.stringify(cursor)})`);
    await shot(page, "08-zoomed-at-cursor");

    // Drag with the right button pans: the map follows the pointer.
    const grab = await cellPoint(page, 6, 4);
    await drag(page, grab, { x: grab.x + 180, y: grab.y + 90 }, { button: "right" });
    await settle(page);
    const moved = await cellPoint(page, 6, 4);
    assert.ok(Math.abs(moved.x - grab.x - 180) < 40 && Math.abs(moved.y - grab.y - 90) < 30,
      `the grabbed cell followed the pointer (${JSON.stringify(moved)})`);
    // So does a left drag on the empty floor; neither opened a sheet nor moved a Token.
    await drag(page, moved, { x: moved.x - 120, y: moved.y - 60 });
    await settle(page);
    const back = await cellPoint(page, 6, 4);
    assert.ok(back.x < moved.x - 80, "a left drag on the floor pans too");
    assert.equal(await page.evaluate(() => !!document.querySelector(".token-config")), false);
    await shot(page, "08-panned");
    // Zoom out past the limit stops at the whole map.
    await page.mouse.move(720, 450);
    for (let i = 0; i < 20; i++) await page.mouse.wheel(0, 240);
    await page.waitForTimeout(300);
    await settle(page);
    assert.ok(Math.abs((await stageState(page)).view.zoom - before.zoom) < 0.01);
  });

  await run("9a. the GM sees the whole map with nothing selected, and a token's sightlines when it is", async () => {
    await reset();
    let state = await stageState(page);
    assert.equal(state.stats.mode, "full");
    assert.deepEqual(state.stats.shown.sort(), Object.values(T).sort(), "every Token is shown");
    const full = await shot(page, "09-gm-nothing-selected");
    assert.ok(luma(await colorAt(full, 20, 4)) > 60, "the library is lit by its own lights");
    await click(page, await cellPoint(page, 5, 5, 16));
    await waitStats(page, "s => s.mode === 'sight'");
    await settle(page);
    state = await stageState(page);
    const sight = await shot(page, "09-gm-hero-selected");
    assert.ok(!state.stats.shown.includes(T.Scout));
    // The GM keeps a faint view of what the Token cannot see.
    const unseen = luma(await colorAt(sight, 20, 4));
    assert.ok(unseen < luma(await colorAt(full, 20, 4)) * 0.3 && unseen > 2, `what the Hero cannot see is dimmed (${unseen.toFixed(1)})`);
    assert.ok(luma(await colorAt(sight, 6, 6)) > 60, "what it sees is shown");
  });

  await run("9b. a player keeps an owned token selected and sees only its sightlines", async () => {
    await reset();
    const player = await join(browser, "Player One");
    const p = player.page;
    try {
      await waitStage(p, ids.iso);
      await waitStats(p, "s => s.controlled === 1 && s.mode === 'sight'");
      await p.evaluate(async () => {
        for (const app of foundry.applications.instances.values()) if (app.hasFrame) await app.close({ animate: false });
      });
      await p.mouse.move(720, 860);
      await settle(p);
      let state = await stageState(p);
      assert.ok(await p.evaluate(() => !game.user.isGM));
      assert.equal(state.stats.mode, "sight");
      assert.deepEqual(await p.evaluate(() => canvas.tokens.controlled.map(t => t.document.name)), ["Hero"]);
      assert.ok(state.stats.shown.includes(T.Hero) && state.stats.shown.includes(T.Goblin));
      assert.ok(!state.stats.shown.includes(T.Scout), "the Scout is out of sight");
      const seeing = await shot(p, "09-player-hero-selected");
      const room = await p.evaluate(() => game.modules.get("foundry-isomap").api.stage.cellToClient(6, 6));
      const library = await p.evaluate(() => game.modules.get("foundry-isomap").api.stage.cellToClient(16, 10));
      assert.ok(luma(mean(seeing, room.x, room.y)) > 60, "their Token's room is shown");
      // What their Token cannot see leaves no trace, not even an outline: the library, the vault
      // and the hall are exactly the background.
      const shows = c => c[0] + c[1] + c[2] > 0;
      const traces = count(seeing, 900, 300, 1300, 740, shows) + count(seeing, 200, 440, 480, 740, shows);
      assert.equal(traces, 0, `${traces} pixels of the unseen rooms show to a player`);
      assert.deepEqual(mean(seeing, library.x, library.y), [0, 0, 0]);

      // Clicking empty floor or Shift-clicking their only token does not deselect it (map stays visible).
      const floor = await p.evaluate(() => game.modules.get("foundry-isomap").api.stage.cellToClient(6, 3));
      await click(p, floor);
      await settle(p);
      assert.deepEqual(await p.evaluate(() => canvas.tokens.controlled.map(t => t.document.name)), ["Hero"]);
      assert.equal((await stageState(p)).stats.mode, "sight");
      const hero = await p.evaluate(() => game.modules.get("foundry-isomap").api.stage.cellToClient(5, 5, 16));
      await p.keyboard.down("Shift");
      await click(p, hero);
      await p.keyboard.up("Shift");
      await settle(p);
      assert.deepEqual(await p.evaluate(() => canvas.tokens.controlled.map(t => t.document.name)), ["Hero"]);
      assert.equal((await stageState(p)).stats.mode, "sight");

      // Even an external releaseAll re-selects their owned token immediately.
      await p.evaluate(() => canvas.tokens.releaseAll());
      await p.waitForFunction(() => canvas.tokens.controlled.length === 1);
      await waitStats(p, "s => s.mode === 'sight'");
      await settle(p);
      await shot(p, "09-player-released");

      // The Goblin is not theirs: Foundry refuses control of it and Hero stays selected.
      const control = await p.evaluate(id => canvas.scene.tokens.get(id).object.control(), T.Goblin);
      assert.equal(control, false);
      assert.equal((await stageState(p)).stats.mode, "sight");

      // A player may open an unlocked door (the GM's client stores it) but not a locked one.
      await p.evaluate(id => canvas.scene.tokens.get(id).update({ x: 900, y: 1000 }, { animate: false }), T.Hero);
      await settle(p);
      const door = await p.evaluate(() => game.modules.get("foundry-isomap").api.stage.cellToClient(10.5, 10, 30));
      await click(p, door);
      await p.waitForFunction(() => canvas.scene.flags["foundry-isomap"]?.doors?.library === "open");
      await waitStats(p, "s => s.doors.library === 'open'");
    } finally {
      await player.context.close();
    }
  });

  await run("10. walls in front of what a selected token sees are cut away", async () => {
    await reset();
    // The Hero stands against the room's front wall, which covers it on screen.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 500, y: 700 }, { animate: false }), T.Hero);
    await settle(page);
    await zoomAt(5, 7, 6);
    const solid = await shot(page, "10-wall-solid");
    await select_("Hero");
    const cut = await shot(page, "10-wall-cut-away");
    const state = await stageState(page);
    assert.ok(state.stats.faded > 0, `pieces covering the selected Token fade (${state.stats.faded})`);
    // The wall face in front of the Hero's room shows the floor behind it now.
    const wall = await cellPoint(page, 4, 7.5, 40);
    const change = difference(solid, cut, wall.x - 30, wall.y - 30, wall.x + 30, wall.y + 30);
    assert.ok(change > 6, `the wall in front changed (${change.toFixed(1)})`);
    // The Hero itself is visible through it: its sprite's pixels are on screen.
    const hero = await cellPoint(page, 5, 7, 40);
    const heroChange = difference(solid, cut, hero.x - 20, hero.y - 40, hero.x + 20, hero.y + 40);
    assert.ok(heroChange > 6, `the covered Token shows through (${heroChange.toFixed(1)})`);
  });

  await run("10b. cutaway falls off with distance from the selected token", async () => {
    await reset();
    // The Hero in the hall's far corner: pillars two to four cells away, the front wall six.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 400, y: 1600 }, { animate: false }), T.Hero);
    await settle(page);
    await zoomAt(6.0, 18.0, 5);
    await select_("Hero");
    const cut = await shot(page, "10-cutaway-falloff");
    await page.evaluate(() => game.settings.set("foundry-isomap", "cutaway", false));
    await page.waitForTimeout(300);
    await settle(page);
    const solid = await shot(page, "10-cutaway-off");
    await page.evaluate(() => game.settings.set("foundry-isomap", "cutaway", true));
    const around = async (x, y, lift, w, h) => {
      const p = await cellPoint(page, x, y, lift);
      return difference(solid, cut, p.x - w, p.y - h, p.x + w, p.y + h);
    };
    const near = await around(5, 17, 45, 14, 30);
    const middle = await around(7, 19, 45, 14, 30);
    const far = await around(6.5, 21.5, 40, 60, 20);
    assert.ok(near > 12, `the pillar next to the Token is cut away (${near.toFixed(1)})`);
    assert.ok(middle < near * 0.6, `the pillar farther off less so (${middle.toFixed(1)} vs ${near.toFixed(1)})`);
    assert.ok(far < near * 0.15, `the wall six cells away stays solid (${far.toFixed(2)} vs ${near.toFixed(1)})`);
  });

  await run("11. a token hidden behind tiles is outlined", async () => {
    await reset();
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 400, y: 700 }, { animate: false }), T.Goblin);
    await settle(page);
    await zoomAt(4, 7, 6);
    // GM, nothing selected: the Goblin behind the front wall would be invisible; its silhouette is not.
    let state = await stageState(page);
    assert.ok(state.stats.occluded >= 1, `occluded Tokens are marked (${state.stats.occluded})`);
    const image = await shot(page, "11-occluded-token-gm");
    const at = await cellPoint(page, 4, 7, 40);
    const red = count(image, at.x - 40, at.y - 70, at.x + 40, at.y + 50, c => c[0] > 120 && c[0] > c[1] * 1.6 && c[0] > c[2] * 1.6);
    assert.ok(red > 40, `a silhouette in the Token's disposition color (${red} pixels)`);

    // Seen from a selected Token, too: the Hero sees the Goblin, the wall still covers it on screen.
    await select_("Hero");
    state = await stageState(page);
    assert.ok(state.stats.shown.includes(T.Goblin));
    await shot(page, "11-occluded-token-from-hero");
    // In the open, no silhouette.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 300, y: 300 }, { animate: false }), T.Goblin);
    await page.evaluate(() => canvas.tokens.releaseAll());
    await waitStats(page, "s => s.occluded === 0 && s.mode === 'full'");
  });

  await run("12. shadows have a penumbra instead of a hard edge", async () => {
    // The flame at (3, 15) and the pillar at (5, 17): across the pillar's shadow, a cell and a half behind it.
    await reset({ globalLight: true });
    await zoomAt(6.0, 18.0, 7);
    const albedo = await shot(page, "12-soft-shadow-albedo");
    await page.evaluate(() => canvas.scene.update({ "environment.globalLight.enabled": false }));
    await page.waitForTimeout(400);
    await waitStage(page, ids.iso);
    await page.mouse.move(720, 860);
    await settle(page);
    const lit = await shot(page, "12-soft-shadow");
    // The light factor (lit / unlit color) along a line across the shadow, every 0.03 cells.
    const factors = [];
    for (let t = -0.7; t <= 0.7; t += 0.02) {
      const p = await cellPoint(page, 6.0 + t * 0.707, 18.0 - t * 0.707);
      factors.push(luma(mean(lit, p.x, p.y, 2)) / Math.max(1, luma(mean(albedo, p.x, p.y, 2))));
    }
    const low = Math.min(...factors), high = Math.max(...factors);
    assert.ok(low < high * 0.6, `the pillar casts a shadow (${low.toFixed(2)} .. ${high.toFixed(2)})`);
    const between = factors.filter(f => f > low + (high - low) * 0.25 && f < low + (high - low) * 0.75).length;
    assert.ok(between >= 8, `its edge is a gradient (${between} of ${factors.length} samples are half lit)`);
    // The same for sightlines: the edge of what a Token sees past the pillar.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 400, y: 1600 }, { animate: false }), T.Hero);
    await settle(page);
    await select_("Hero");
    await shot(page, "12-soft-sightline");
  });

  await run("13. Scene configuration takes a bundle; the Scene fits its map; actors drop onto cells", async () => {
    await reset();
    // A new Scene with Foundry's default size, given the bundle through the configuration form.
    const fresh = await page.evaluate(async () => (await Scene.create({ name: "Fresh", padding: 0,
      grid: { type: CONST.GRID_TYPES.SQUARE, size: 100 } })).id);
    await page.evaluate(id => game.scenes.get(id).sheet.render(true), fresh);
    const picker = '.scene-config file-picker[name$="background.src"]';
    await page.waitForSelector(picker, { state: "attached" });
    const form = await page.evaluate(sel => {
      const group = document.querySelector(sel).closest(".form-group");
      return { hint: group.querySelector(".isomap-hint")?.textContent ?? "", browse: !!group.querySelector(".isomap-browse") };
    }, picker);
    assert.match(form.hint, /map bundle \(\.zip\)/);
    assert.equal(form.browse, true);
    // A typed .zip path becomes a bundle source.
    await page.evaluate(([sel, path]) => {
      const el = document.querySelector(sel);
      el.value = path;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }, [picker, BUNDLE]);
    assert.equal(await page.evaluate(sel => document.querySelector(sel).value, picker), `#${BUNDLE}`);
    await shot(page, "13-scene-config-bundle");
    await page.click('.scene-config button[type="submit"]');
    await page.waitForFunction(([id, src]) => game.scenes.get(id).firstLevel?.background?.src === src, [fresh, `#${BUNDLE}`]);
    // Viewed, it takes the size of its map.
    await page.evaluate(id => game.scenes.get(id).view(), fresh);
    await page.waitForFunction(id => game.scenes.get(id).width === 2400 && game.scenes.get(id).height === 2400, fresh,
      { timeout: 30000 });
    await waitStage(page, fresh);
    assert.ok((await notifications(page)).some(n => /now measures 24 × 24 grid spaces/.test(n)));

    // An Actor dragged from the sidebar onto the map becomes a Token on the cell under the pointer.
    const target = await cellPoint(page, 4, 4);
    await page.evaluate(([actor, x, y]) => {
      const data = new DataTransfer();
      data.setData("text/plain", JSON.stringify({ type: "Actor", uuid: `Actor.${actor}` }));
      const stage = document.getElementById("isomap-stage");
      stage.dispatchEvent(new DragEvent("drop", { clientX: x, clientY: y, dataTransfer: data, bubbles: true, cancelable: true }));
    }, [ids.goblin, target.x, target.y]);
    await page.waitForFunction(() => canvas.scene.tokens.size === 1, null, { timeout: 10000 });
    const dropped = await page.evaluate(() => { const t = canvas.scene.tokens.contents[0]; return [t.name, t.x, t.y]; });
    assert.deepEqual(dropped, ["Goblin", 400, 400]);
    await waitStats(page, "s => s.shown.length === 1");
    await settle(page);
    await shot(page, "13-dropped-actor");
    await page.evaluate(async ([iso, fresh]) => {
      await game.scenes.get(iso).view();
      await game.scenes.get(fresh).delete();
    }, [ids.iso, fresh]);
    await waitStage(page, ids.iso);
  });

  await run("14. explored ground stays dimly visible once out of sight; tokens on it do not", async () => {
    await reset({ fog: true });
    await page.evaluate(() => canvas.fog.reset());
    await waitStats(page, "s => s.explored === 0");
    // The Hero looks around the shrine.
    await select_("Hero");
    await waitStats(page, "s => s.explored > 0");
    const seeing = await shot(page, "14-exploring");
    const seen = luma(await colorAt(seeing, 4, 3));
    let state = await stageState(page);
    assert.ok(state.stats.shown.includes(T.Goblin), "the Goblin in the shrine is seen");
    // Then it is in the hall: the shrine is out of sight, and remembered.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 400, y: 1600 }, { animate: false }), T.Hero);
    await waitStats(page, "s => s.exploredSaved");
    await settle(page);
    const after = await shot(page, "14-explored-remembered");
    const remembered = luma(await colorAt(after, 4, 3));
    const never = luma(await colorAt(after, 16, 10));
    assert.ok(remembered > never * 2 + 4, `explored ground shows (${remembered.toFixed(1)} against ${never.toFixed(1)} unexplored)`);
    assert.ok(remembered < seen * 0.6, `dimmer than when it is seen (${remembered.toFixed(1)} against ${seen.toFixed(1)})`);
    state = await stageState(page);
    assert.ok(!state.stats.shown.includes(T.Goblin), "the Goblin there is not");
    const explored = state.stats.explored;

    // It is stored in the user's FogExploration of the Scene, and is there after a reload.
    await page.waitForFunction(() => game.collections.get("FogExploration").some(d =>
      (d.scene?.id ?? d.scene) === canvas.scene.id && d.flags["foundry-isomap"]?.explored?.startsWith("isomap-explored 1 ")),
      null, { timeout: 10000 });
    await page.reload();
    await page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60000 });
    await waitStage(page, ids.iso);
    await select_("Hero");
    await waitStats(page, `s => s.explored >= ${explored}`);
    await page.mouse.move(720, 860);
    await settle(page);
    const reloaded = await shot(page, "14-explored-after-reload");
    const again = luma(await colorAt(reloaded, 4, 3));
    assert.ok(Math.abs(again - remembered) < 4, `the same after a reload (${again.toFixed(1)} against ${remembered.toFixed(1)})`);

    // Foundry's "Reset Fog" toolbar button forgets it after confirmation.
    await page.click('#scene-controls button.tool[data-tool="resetFog"]');
    await page.waitForSelector('dialog.application button[data-action="yes"]', { timeout: 5000 });
    await page.click('dialog.application button[data-action="yes"]');
    await waitStats(page, `s => s.explored < ${explored}`);
    await settle(page);
    const forgotten = await shot(page, "14-explored-reset");
    const gone = luma(await colorAt(forgotten, 4, 3));
    assert.ok(gone < remembered * 0.5, `forgotten after a fog reset (${gone.toFixed(1)} against ${remembered.toFixed(1)})`);
  });


  await run("15. a right-button drag pans without touching the selection, even from a token", async () => {
    await reset({ select: "Hero" });
    await zoomAt(5, 5, 4);
    const before = (await stageState(page)).view;
    // From the selected Token itself, past the click slop.
    const from = await cellPoint(page, 5, 5, 16);
    await drag(page, from, { x: from.x + 160, y: from.y + 60 }, { button: "right", hold: async () => {
      await waitStats(page, "s => s.gesture === 2");
    } });
    await settle(page);
    const after = (await stageState(page)).view;
    assert.ok(Math.hypot(after.camX - before.camX, after.camY - before.camY) > 100, "the map moved");
    assert.deepEqual(await controlled(page), ["Hero"], "the Token stays selected");
    assert.equal(await page.evaluate(() => !!document.querySelector(".token-config")), false, "no sheet opened");
    assert.deepEqual([(await tokenData(page, T.Hero)).x, (await tokenData(page, T.Hero)).y], [500, 500]);
    // From the empty floor too; and the middle button pans the same way.
    const floor = await cellPoint(page, 7, 3);
    await drag(page, floor, { x: floor.x - 120, y: floor.y - 40 }, { button: "middle" });
    await settle(page);
    assert.ok((await stageState(page)).view.camX > after.camX + 60);
    assert.deepEqual(await controlled(page), ["Hero"]);
    await shot(page, "15-right-drag-pan-keeps-selection");
  });

  await run("16. Shift-click toggles a token in the selection; a right click moves every selected token", async () => {
    await reset({ select: "Hero" });
    await page.keyboard.down("Shift");
    await click(page, await cellPoint(page, 3, 6, 16));
    await page.waitForFunction(() => canvas.tokens.controlled.length === 2);
    assert.deepEqual(await controlled(page), ["Goblin", "Hero"]);
    // Shift-click on a selected Token releases it (and two Shift-clicks open no sheet).
    await page.waitForTimeout(500);
    await click(page, await cellPoint(page, 3, 6, 16));
    await page.keyboard.up("Shift");
    await page.waitForFunction(() => canvas.tokens.controlled.length === 1);
    assert.deepEqual(await controlled(page), ["Hero"]);
    assert.equal(await page.evaluate(() => !!document.querySelector(".isomap-test-actor")), false);
    // Both selected: one right click sends both.
    await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: false }), T.Goblin);
    await waitStats(page, "s => s.controlled === 2");
    const chatBefore = await page.evaluate(() => game.messages.size);
    await click(page, await cellPoint(page, 6, 3), { button: "right" });
    await waitTokenCell(page, T.Hero, 6, 3);
    await waitTokenCell(page, T.Goblin, 6, 3);
    await page.waitForFunction(({ h, g }) =>
      (canvas.scene.tokens.get(h)?.flags["foundry-isomap"]?.moved ?? 0) > 0
      && (canvas.scene.tokens.get(g)?.flags["foundry-isomap"]?.moved ?? 0) > 0, { h: T.Hero, g: T.Goblin });
    await settle(page);
    // No chat spam; both tokens carry their floating movement tallies.
    assert.equal(await page.evaluate(() => game.messages.size), chatBefore, "right-click move posts no chat message");
    const movedAfterRight = await page.evaluate(({ h, g }) => [
      canvas.scene.tokens.get(h)?.flags["foundry-isomap"]?.moved ?? 0,
      canvas.scene.tokens.get(g)?.flags["foundry-isomap"]?.moved ?? 0,
    ], { h: T.Hero, g: T.Goblin });
    assert.ok(movedAfterRight[0] > 0 && movedAfterRight[1] > 0, `expected tallies: ${movedAfterRight}`);
    await shot(page, "16-right-click-moves-both");
    assert.deepEqual(await controlled(page), ["Goblin", "Hero"]);

    // Separate Hero and Goblin so we can test pill click reset on Hero and toolbar reset on Goblin.
    await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), T.Hero);
    await waitStats(page, "s => s.controlled === 1");
    await page.keyboard.press("ArrowRight", { delay: 40 });
    await waitTokenCell(page, T.Hero, 7, 3);
    await page.waitForFunction(({ h, prev }) =>
      (canvas.scene.tokens.get(h)?.flags["foundry-isomap"]?.moved ?? 0) > prev, { h: T.Hero, prev: movedAfterRight[0] });
    await settle(page);
    // Click directly on Hero's floating tally pill to reset Hero while keeping Goblin's tally.
    const top = await cellPoint(page, 7, 3, 72);
    const pill = { x: top.x, y: top.y - 14 };
    await page.mouse.move(pill.x, pill.y);
    await waitStats(page, `s => s.hoverTally === '${T.Hero}'`);
    await click(page, pill);
    await page.waitForFunction(h => (canvas.scene.tokens.get(h)?.flags["foundry-isomap"]?.moved ?? 0) === 0, T.Hero);
    assert.equal(await page.evaluate(g => canvas.scene.tokens.get(g)?.flags["foundry-isomap"]?.moved ?? 0, T.Goblin), movedAfterRight[1]);
    // Toolbar Reset Movement clears remaining tallies when GM has none with a tally selected.
    await page.click('#scene-controls button.tool[data-tool="resetMovement"]');
    await page.waitForFunction(g => (canvas.scene.tokens.get(g)?.flags["foundry-isomap"]?.moved ?? 0) === 0, T.Goblin);
  });

  await run("17. selected tokens stand on a ring; a wall that is not cut away shows them as a silhouette", async () => {
    await reset();
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 400, y: 700 }, { animate: false }), T.Goblin);
    await settle(page);
    await zoomAt(4, 7, 6);
    const ring = async image => {
      const p = await cellPoint(page, 4, 7);
      return count(image, p.x - 70, p.y - 30, p.x + 70, p.y + 30, c => c[0] > 180 && c[1] > 140 && c[2] < c[1] * 0.75);
    };
    const plain = await shot(page, "17-goblin-not-selected");
    await select_("Goblin");
    const selected = await shot(page, "17-goblin-selected-ring");
    assert.ok(await ring(selected) > (await ring(plain)) + 30, "a ring under the selected Token");
    // Cutaway off: the wall in front stays solid, and the selected Goblin behind it is outlined.
    await page.evaluate(() => game.settings.set("foundry-isomap", "cutaway", false));
    await waitStats(page, "s => s.faded === 0");
    await settle(page);
    const state = await stageState(page);
    assert.ok(state.stats.occluded >= 1, `the selected Token behind the wall is marked (${state.stats.occluded})`);
    const image = await shot(page, "17-selected-silhouette-cutaway-off");
    const at = await cellPoint(page, 4, 7, 40);
    const red = count(image, at.x - 40, at.y - 70, at.x + 40, at.y + 50, c => c[0] > 120 && c[0] > c[1] * 1.6 && c[0] > c[2] * 1.6);
    assert.ok(red > 40, `a silhouette in the Token's disposition color (${red} pixels)`);
    // Only where the wall hides it: none of the silhouette's color above the wall's top.
    const above = count(image, at.x - 40, at.y - 160, at.x + 40, at.y - 90, c => c[0] > 120 && c[0] > c[1] * 1.6 && c[0] > c[2] * 1.6);
    assert.equal(above, 0, "no silhouette outside the wall");
    await page.evaluate(() => game.settings.set("foundry-isomap", "cutaway", true));
  });

  await run("18. the Ruler measures in grid units, a right click clears it, switching tools clears it", async () => {
    await reset({ select: "Hero" });
    await page.evaluate(() => ui.controls.activate({ control: "tokens", tool: "ruler" }));
    await waitStats(page, "s => s.tool === 'ruler'");
    // Measuring from a Token measures; it does not move or select the Token. The measurement stays.
    await drag(page, await cellPoint(page, 5, 5), await cellPoint(page, 5, 8));
    await waitStats(page, "s => s.path === '15 ft'");
    await page.waitForTimeout(300);
    assert.equal((await stageState(page)).stats.path, "15 ft");
    await shot(page, "18-ruler-from-token");
    // A right click clears it (and opens no sheet).
    await click(page, await cellPoint(page, 5, 5, 16), { button: "right" });
    await waitStats(page, "s => s.path === '' && s.pathPoints === 0");
    assert.equal(await page.evaluate(() => !!document.querySelector(".token-config")), false);
    assert.deepEqual([(await tokenData(page, T.Hero)).x, (await tokenData(page, T.Hero)).y], [500, 500]);
    // A measurement left on the map goes away with the tool.
    await drag(page, await cellPoint(page, 4, 6), await cellPoint(page, 7, 6));
    await waitStats(page, "s => s.path === '15 ft'");
    await page.evaluate(() => ui.controls.activate({ control: "tokens", tool: "select" }));
    await waitStats(page, "s => s.tool === 'select' && s.path === ''");
    // The tools that work, and the one that shows the whole map; no Target tool.
    const tools = await page.evaluate(() => Object.keys(ui.controls.controls.tokens.tools));
    assert.ok(!tools.includes("target") && tools.includes("isomapFit") && tools.includes("resetMovement") && tools.includes("resetFog"), tools.join(", "));
    await zoomAt(5, 5, 6);
    const zoomed = (await stageState(page)).view.zoom;
    await page.click('#scene-controls button.tool[data-tool="isomapFit"]');
    await waitStats(page, `(s, v) => v.zoom < ${zoomed} * 0.5`);
  });

  await run("19. players cannot open doors or move tokens while the game is paused", async () => {
    await reset();
    const player = await join(browser, "Player One");
    const p = player.page;
    try {
      await waitStage(p, ids.iso);
      await p.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), T.Hero);
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 900, y: 1000 }, { animate: false }), T.Hero);
      await waitStats(p, "s => s.mode === 'sight'");
      await settle(p);
      await page.evaluate(() => game.togglePause(true, { broadcast: true }));
      await p.waitForFunction(() => game.paused);
      await p.evaluate(() => ui.notifications.clear());
      await click(p, await p.evaluate(() => game.modules.get("foundry-isomap").api.stage.cellToClient(10.5, 10, 30)));
      await p.waitForFunction(() => [...document.querySelectorAll("#notifications .notification")]
        .some(n => /paused/i.test(n.textContent)));
      // A request sent anyway (from an older client, say) is refused by the Gamemaster's client.
      await p.evaluate(sceneId => game.socket.emit("module.foundry-isomap",
        { action: "door", scene: sceneId, id: "library", state: "open", user: game.user.id }), ids.iso);
      await p.keyboard.press("ArrowRight", { delay: 40 });
      await p.waitForTimeout(800);
      assert.equal(await page.evaluate(() => canvas.scene.flags["foundry-isomap"]?.doors?.library ?? "closed"), "closed");
      assert.deepEqual([(await tokenData(page, T.Hero)).x, (await tokenData(page, T.Hero)).y], [900, 1000]);
      await shot(p, "19-paused-door-refused");
      // Running again, the same click opens it.
      await page.evaluate(() => game.togglePause(false, { broadcast: true }));
      await p.waitForFunction(() => !game.paused);
      await click(p, await p.evaluate(() => game.modules.get("foundry-isomap").api.stage.cellToClient(10.5, 10, 30)));
      await page.waitForFunction(() => canvas.scene.flags["foundry-isomap"]?.doors?.library === "open");
    } finally {
      await player.context.close();
      await page.evaluate(() => game.paused && game.togglePause(false, { broadcast: true }));
    }
  });

  await run("20. numpad diagonals step along the map's axes; the movement keys can be rebound", async () => {
    await reset({ select: "Hero" });
    await page.keyboard.press("Numpad3", { delay: 40 });
    await waitTokenCell(page, T.Hero, 6, 6);
    await settle(page);
    await page.keyboard.press("Numpad7", { delay: 40 });
    await waitTokenCell(page, T.Hero, 5, 5);
    const bindings = await page.evaluate(() => ["moveUp", "moveUpLeft", "moveDownRight", "fitView"].map(name => {
      const action = game.keybindings.actions.get(`foundry-isomap.${name}`);
      return [name, action.editable.map(b => b.key).join(","), action.uneditable.length];
    }));
    assert.deepEqual(bindings, [["moveUp", "ArrowUp,KeyW,Numpad8", 0], ["moveUpLeft", "Numpad7", 0],
      ["moveDownRight", "Numpad3", 0], ["fitView", "Digit0,Home", 0]]);
    // Through a diagonal gap between two walls' ends there is no step: (10, 9) -> (11, 10) crosses
    // the library's wall beside its door.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 1000, y: 900 }, { animate: false }), T.Hero);
    await settle(page);
    await page.keyboard.press("Numpad3", { delay: 40 });
    await page.waitForTimeout(600);
    assert.deepEqual([(await tokenData(page, T.Hero)).x, (await tokenData(page, T.Hero)).y], [1000, 900]);
  });

  await run("21. sprites are lit in linear light, and partial coverage counts once", async () => {
    // A bundle of two tiles: red at half coverage, and opaque sRGB gray 128.
    publish(dataPath, "isomap-tests/linear.zip", mapBundle({
      name: "Linear light", cols: 3, rows: 1,
      tiles: { red: diamond([255, 0, 0, 128]), gray: diamond([128, 128, 128, 255]) },
      floor: [{ tile: "red", x: 0, y: 0 }, { tile: "gray", x: 2, y: 0 }],
    }));
    const scene = await page.evaluate(async () => (await Scene.create({ name: "Linear", padding: 0, tokenVision: true,
      grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: 5, units: "ft" },
      environment: { darknessLevel: 0, globalLight: { enabled: true } },
      levels: [{ name: "Ground", background: { src: "#isomap-tests/linear.zip" } }] })).id);
    try {
      await viewScene(page, scene);
      await waitStage(page, scene);
      await page.mouse.move(720, 860);
      await settle(page);
      // Global light (1.0): the half-covered red over the black ground is 128, not 64.
      let image = await shot(page, "21-linear-light-white");
      const red = await colorAt(image, 0, 0, 0, 2);
      assert.ok(Math.abs(red[0] - 128) <= 2 && red[1] < 3, `half-covered red under white light (${red.map(Math.round)})`);
      // Light 0.5 (linear): darkness d with 1 - 0.9 d = 0.5^(1/2.2) leaves the red channel 0.5. Gray
      // 128 (linear 0.216) lit by 0.5 is linear 0.108: 92 or 93 encoded (not 64).
      const darkness = (1 - Math.pow(0.5, 1 / 2.2)) / 0.9;
      await page.evaluate(d => canvas.scene.update({ "environment.globalLight.enabled": false,
        "environment.darknessLevel": d }), darkness);
      await waitStats(page, "s => s.settled");
      await page.waitForTimeout(300);
      await settle(page);
      image = await shot(page, "21-linear-light-half");
      const gray = await colorAt(image, 2, 0, 0, 2);
      assert.ok(gray[0] >= 91 && gray[0] <= 94, `gray 128 under linear light 0.5 (${gray.map(Math.round)})`);
    } finally {
      await viewScene(page, ids.iso);
      await page.evaluate(id => game.scenes.get(id).delete(), scene);
      await waitStage(page, ids.iso);
    }
  });

  await run("22. a 200 x 200 map draws every one of its 40,000 floor tiles", async () => {
    const floor = [];
    for (let y = 0; y < 200; y++) for (let x = 0; x < 200; x++) floor.push({ tile: (x + y) % 2 ? "a" : "b", x, y });
    publish(dataPath, "isomap-tests/huge.zip", mapBundle({
      name: "Huge", cols: 200, rows: 200, floor,
      tiles: { a: diamond([150, 120, 90, 255]), b: diamond([110, 100, 95, 255]) },
    }));
    const scene = await page.evaluate(async () => (await Scene.create({ name: "Huge", padding: 0, tokenVision: true,
      width: 20000, height: 20000, grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: 5, units: "ft" },
      environment: { darknessLevel: 0, globalLight: { enabled: true } },
      levels: [{ name: "Ground", background: { src: "#isomap-tests/huge.zip" } }] })).id);
    try {
      await viewScene(page, scene);
      await waitStage(page, scene);
      await page.mouse.move(720, 860);
      await settle(page);
      const state = await stageState(page);
      assert.deepEqual([state.map.cols, state.map.rows], [200, 200]);
      assert.ok(state.stats.quads >= 40000, `every tile is drawn (${state.stats.quads} quads)`);
      const image = await shot(page, "22-huge-map");
      // Both far corners of the diamond are drawn.
      const left = await colorAt(image, 0, 199, 0, 1);
      const right = await colorAt(image, 199, 0, 0, 1);
      assert.ok(luma(left) > 30 && luma(right) > 30, `the far corners show (${left.map(Math.round)} / ${right.map(Math.round)})`);
    } finally {
      await viewScene(page, ids.iso);
      await page.evaluate(id => game.scenes.get(id).delete(), scene);
      await waitStage(page, ids.iso);
    }
  });

  /** The explored record stored in the Gamemaster's FogExploration of the isometric Scene ("" for none). */
  const storedRecord = () => page.evaluate(({ sceneId, MODULE_ID }) => {
    const docs = game.collections.get("FogExploration").filter(d => ((d.user?.id ?? d.user) === game.user.id)
      && ((d.scene?.id ?? d.scene) === sceneId) && d.flags[MODULE_ID]?.explored);
    docs.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
    return docs[0]?.flags[MODULE_ID].explored ?? "";
  }, { sceneId: ids.iso, MODULE_ID });

  /** The explored cells of a record, as a set of texel indices. */
  const explored = record => {
    const parts = record.split(" ").slice(4).map(Number);
    const cells = new Set();
    let at = 0;
    parts.forEach((run, k) => {
      if (k % 2) for (let i = 0; i < run; i++) cells.add(at + i);
      at += run;
    });
    return cells;
  };

  await run("23. a slow read of the stored exploration loses nothing explored meanwhile", async () => {
    await reset({ fog: true });
    await page.evaluate(() => canvas.fog.reset());
    await waitStats(page, "s => s.explored === 0");
    // The Hero explores the shrine, and it is stored.
    await select_("Hero");
    await waitStats(page, "s => s.explored > 0 && s.exploredSaved");
    const shrine = explored(await storedRecord());
    assert.equal(shrine.size, (await stageState(page)).stats.explored);

    // Back on the map, Foundry is slow to give the module the stored record; the Hero is in the
    // hall meanwhile, and explores it.
    await viewScene(page, ids.plain);
    await page.evaluate(({ iso, hero }) => game.scenes.get(iso).tokens.get(hero).update({ x: 400, y: 1600 },
      { animate: false }), { iso: ids.iso, hero: T.Hero });
    await page.evaluate(() => {
      const cls = foundry.documents.FogExploration.implementation;
      const load = cls.load;
      const held = new Promise(resolve => { globalThis.isomapReleaseFog = resolve; });
      // Only the module's read (Foundry's own canvas asks without a Scene).
      cls.load = async function (query, ...rest) {
        if (query?.scene) await held;
        return load.call(this, query, ...rest);
      };
      globalThis.isomapRestoreFog = () => { cls.load = load; };
    });
    try {
      await viewScene(page, ids.iso);
      await waitStage(page, ids.iso);
      await select_("Hero");
      await waitStats(page, "s => s.explored > 0");
      const hall = (await stageState(page)).stats.explored;
      // Nothing is stored before the stored record is in: it would replace it.
      await page.waitForTimeout(2600);
      assert.equal((await stageState(page)).stats.exploredSaved, false);
      assert.equal(explored(await storedRecord()).size, shrine.size, "the stored record is untouched");
      await page.evaluate(() => globalThis.isomapReleaseFog());
      await waitStats(page, `s => s.explored > ${Math.max(hall, shrine.size)} && s.exploredSaved`);
    } finally {
      await page.evaluate(() => { globalThis.isomapReleaseFog?.(); globalThis.isomapRestoreFog?.(); });
    }
    // Both rooms, in memory and in Foundry.
    const union = (await stageState(page)).stats.explored;
    const stored = explored(await storedRecord());
    assert.equal(stored.size, union);
    assert.ok([...shrine].every(c => stored.has(c)), "the shrine is still stored");
    await page.evaluate(() => canvas.tokens.releaseAll());
    await page.evaluate(() => canvas.fog.reset());
    await waitStats(page, "s => s.explored === 0");
  });

  await run("24. a WebGL2 context lost while the renderer builds its pipelines comes back", async () => {
    await reset();
    await viewScene(page, ids.plain);
    // The first shader the map's renderer makes loses the context; it is restored 50 ms later.
    await page.evaluate(() => {
      const create = WebGL2RenderingContext.prototype.createShader;
      globalThis.isomapLoss = { armed: true, lost: false, restored: false };
      WebGL2RenderingContext.prototype.createShader = function (...args) {
        const loss = globalThis.isomapLoss;
        const stage = game.modules.get("foundry-isomap").api.stage;
        if (loss.armed && this.canvas.closest?.("#isomap-stage") && stage?.state.phase.state === "ready") {
          loss.armed = false;
          const extension = this.getExtension("WEBGL_lose_context");
          this.canvas.addEventListener("webglcontextrestored", () => { loss.restored = true; }, { once: true });
          extension.loseContext();
          loss.lost = this.isContextLost();
          setTimeout(() => extension.restoreContext(), 50);
        }
        return create.apply(this, args);
      };
      globalThis.isomapRestoreShader = () => { WebGL2RenderingContext.prototype.createShader = create; };
    });
    try {
      await viewScene(page, ids.iso);
      await page.waitForFunction(() => globalThis.isomapLoss.restored, null, { timeout: 20000 });
      await waitStage(page, ids.iso);
    } finally {
      await page.evaluate(() => globalThis.isomapRestoreShader());
    }
    const state = await stageState(page);
    assert.deepEqual(await page.evaluate(() => globalThis.isomapLoss), { armed: false, lost: true, restored: true });
    assert.equal(state.phase.state, "ready");
    await page.mouse.move(720, 860);
    await settle(page);
    const image = await page.screenshot().then(decodeShot);
    const lit = count(image, 200, 150, 1300, 760, c => luma(c) > 40);
    assert.ok(lit > 60000, `the map is drawn again (${lit} lit pixels)`);
  });

  await run("25. a burrowed token sees nothing, as Foundry blinds it", async () => {
    await reset({ fog: true });
    // Burrowed before the player comes (Foundry selects their only Token as it draws the Scene).
    let effect = await page.evaluate(async id => (await game.actors.get(id).createEmbeddedDocuments("ActiveEffect",
      [{ name: "Burrowed", img: "icons/svg/mole.svg", statuses: [CONFIG.specialStatusEffects.BURROW] }]))[0].id, ids.hero);
    await page.evaluate(() => canvas.fog.reset());
    let player = null;
    try {
      player = await join(browser, "Player One");
      const p = player.page;
      await waitStage(p, ids.iso);
      await p.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), T.Hero);
      await waitStats(p, "s => s.controlled === 1 && s.viewers === 0 && s.mode === 'blank'");
      // What Foundry has: a blinded vision source. Nothing shows, nothing is explored.
      assert.equal(await p.evaluate(id => canvas.scene.tokens.get(id).object.vision?.isBlinded ?? true, T.Hero), true);
      await p.waitForTimeout(600);
      assert.equal((await stageState(p)).stats.explored, 0);
      // Out of the ground again: its sightlines.
      await page.evaluate(([actor, id]) => game.actors.get(actor).deleteEmbeddedDocuments("ActiveEffect", [id]),
        [ids.hero, effect]);
      effect = null;
      await waitStats(p, "s => s.viewers === 1 && s.mode === 'sight' && s.explored > 0");
    } finally {
      if (effect) await page.evaluate(([actor, id]) => game.actors.get(actor).deleteEmbeddedDocuments("ActiveEffect", [id]),
        [ids.hero, effect]);
      await player?.context.close();
      await page.evaluate(() => canvas.fog.reset());
    }
  });

  await run("26. a map that needs more than 16 vertex buffers draws all its pieces and its tokens", async () => {
    // Two floor layers and three layers of corner pieces (two quads each) on 200 x 200 cells: 320,000 quads.
    const ground = [], upright = [];
    for (let y = 0; y < 200; y++) {
      for (let x = 0; x < 200; x++) {
        ground.push({ tile: "a", x, y });
        upright.push({ tile: "c", x, y, kind: "corner-s" });
      }
    }
    publish(dataPath, "isomap-tests/dense.zip", mapBundle({
      name: "Dense", cols: 200, rows: 200, floor: ground,
      tiles: { a: diamond([150, 120, 90, 255]), c: diamond([120, 110, 100, 30]) },
      layers: [{ name: "rugs", kind: "ground", elevation: 0, tiles: ground },
        ...[1, 2, 3].map(n => ({ name: `corners ${n}`, kind: "upright", elevation: 0, tiles: upright }))],
    }));
    const scene = await page.evaluate(async goblin => {
      const s = await Scene.create({ name: "Dense", padding: 0, tokenVision: true, width: 20000, height: 20000,
        grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: 5, units: "ft" },
        environment: { darknessLevel: 0, globalLight: { enabled: true } },
        levels: [{ name: "Ground", background: { src: "#isomap-tests/dense.zip" } }] });
      // A big hostile Token at the far corner: drawn after every floor and nearly every piece.
      const level = s.levels.contents[0].id;
      const actor = game.actors.get(goblin);
      await s.createEmbeddedDocuments("Token", [{ ...(await actor.getTokenDocument({ x: 18600, y: 18600 })).toObject(),
        x: 18600, y: 18600, width: 12, height: 12, level, sight: { enabled: false } }]);
      return s.id;
    }, ids.goblin);
    try {
      await viewScene(page, scene);
      await waitStage(page, scene);
      await page.mouse.move(720, 860);
      await settle(page);
      const state = await stageState(page);
      assert.ok(state.stats.quads >= 320000, `every quad is drawn (${state.stats.quads})`);
      assert.equal(state.stats.shown.length, 1);
      const image = await page.screenshot().then(decodeShot);
      const at = await cellPoint(page, 192, 192, 40);
      const red = count(image, at.x - 60, at.y - 80, at.x + 60, at.y + 40,
        c => c[0] > 120 && c[0] > c[1] * 1.6 && c[0] > c[2] * 1.6);
      assert.ok(red > 30, `the Token at the far corner is drawn (${red} pixels)`);
    } finally {
      await viewScene(page, ids.iso);
      await page.evaluate(id => game.scenes.get(id).delete(), scene);
      await waitStage(page, ids.iso);
    }
  });

  await reset();
  await gm.context.close();

  await run("1b. says how to turn on acceleration when WebGL2 is missing or software", async () => {
    // Graphics acceleration off: Chrome falls back to its CPU rasterizer. The map still draws, with a warning.
    const software = await launch({ webgl: "software" });
    try {
      const { page: sp } = await join(software, "Gamemaster");
      await waitStage(sp, ids.iso);
      assert.equal((await stageState(sp)).webgl, "software");
      const notes = await notifications(sp);
      const warning = notes.find(n => /Isometric Maps is drawing/.test(n));
      assert.ok(warning, notes.join(" | "));
      assert.match(warning, /chrome:\/\/settings\/system/);
      assert.match(warning, /Use graphics acceleration when available/);
      await shot(sp, "01-software-webgl-warning");
    } finally {
      await software.close();
    }
    // No WebGL2 for the map (Foundry's own pages do not load at all without it, so it goes
    // away after joining): nothing can be drawn, and the notice says why and what to do.
    const { page: np, context } = await join(browser, "Gamemaster");
    try {
      await waitStage(np, ids.iso);
      await np.evaluate(withoutWebGL2);
      await np.evaluate(() => canvas.draw());
      await np.waitForFunction(() => /Isometric Maps cannot show/.test(
        document.querySelector("#isomap-stage .isomap-message.error")?.textContent ?? ""), null, { timeout: 30000 });
      const error = await np.evaluate(() => document.querySelector("#isomap-stage .isomap-message").textContent);
      assert.ok(!(await notifications(np)).some(n => /Isometric Maps cannot show/.test(n)), "said once, on the card");
      assert.match(error, /Arcane Library/);
      assert.match(error, /chrome:\/\/settings\/system/);
      assert.match(error, /Relaunch/);
      const state = await stageState(np);
      assert.equal(state.phase.state, "unsupported");
      assert.equal(state.webgl, "none");
      await np.waitForTimeout(500);
      await shot(np, "01-no-webgl2-notice");
    } finally {
      await context.close();
    }
  });

  failures = summary();
} finally {
  await browser.close();
  stopServer();
}
process.exit(failures ? 1 : 0);
