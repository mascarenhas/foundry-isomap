import assert from "node:assert/strict";
import { join } from "./browser.mjs";
import { diamond, v2Bundle } from "./bundle.mjs";
import { sceneHarness } from "./v2-tests.mjs";
import { cellPoint, drag, settle, stageState, tokenData, waitStage, waitStats, waitTokenCell } from "./harness.mjs";

async function change(page, id, patch) {
  await page.evaluate(([id, data]) => canvas.scene.tokens.get(id).update(data, { animate: false }).then(() => true),
    [id, patch]);
}

async function waitPose(page, token, angle) {
  await page.waitForFunction(([id, a]) => Math.abs(canvas.scene.tokens.get(id)._source.rotation - a) < 0.001,
    [token, angle], { timeout: 4000 });
}

// A lit target on the other Level and an opponent beneath the deck stay in the
// encounter, but neither may contribute to the facing. No map lamps bypass darkness.
async function stackedPose(page, ids) {
  const floor = Array.from({ length: 120 }, (_, i) => ({ tile: "tile", x: i % 12, y: Math.floor(i / 12) }));
  const relPath = "isomap-tests/pose-bands.zip";
  const bundle = v2Bundle({
    name: "Facing in darkness", cols: 12, rows: 10,
    tiles: { tile: { png: diamond([128, 128, 128, 255]), anchor: [64, 32] } },
    cells: Array(10).fill("#".repeat(12)),
    layers: [
      { kind: "ground", tiles: floor },
      { kind: "ground", elevation: 1, passUnder: true, surface: "deck",
        tiles: floor.filter(t => t.x >= 4 && t.x <= 7 && t.y >= 4 && t.y <= 7).map(t => ({...t, terrain: "#"})) },
    ],
  });
  await sceneHarness(page, ids)({
    name: "Facing in darkness", cols: 12, rows: 10, bundle, relPath, globalLight: false,
    extraLevels: [{ name: "Upstairs", relPath, bottom: 40, top: 75 }],
    tokens: [
      { key: "hero", actorId: ids.hero, x: 5, y: 4, surface: "deck", sightRange: 0, sheet: "" },
      { key: "under", actorId: ids.goblin, x: 5, y: 6, surface: "base" },
      { key: "dark", actorId: ids.goblin, x: 2, y: 5, surface: "base" },
      { key: "away", actorId: ids.goblin, x: 4, y: 3, levelIndex: 1, elevation: 40 },
    ],
  }, async ({ tokens: t }) => {
    await page.evaluate(async t => {
      const combat = await foundry.documents.Combat.implementation.create({ active: true, scene: canvas.scene.id });
      await foundry.documents.TokenDocument.implementation.createCombatants(
        Object.values(t).map(id => canvas.scene.tokens.get(id)), { combat });
      await combat.startCombat();
      canvas.scene.tokens.get(t.hero).object.control({ releaseOthers: true });
    }, t);
    await waitStats(page, "s => s.mode === 'sight' && s.shown.length === 1");
    await page.keyboard.press("ArrowDown");
    await waitTokenCell(page, t.hero, 5, 5);
    await settle(page);
    await waitPose(page, t.hero, 270);
    await page.evaluate(() => canvas.scene.update({ "environment.globalLight.enabled": true }).then(() => true));
    await waitStats(page, `s => s.shown.includes('${t.dark}') && !s.shown.includes('${t.under}') && !s.shown.includes('${t.away}')`);
    await change(page, t.hero, { x: 500, y: 400, rotation: 180 });
    await settle(page);
    await page.keyboard.press("ArrowDown");
    await waitTokenCell(page, t.hero, 5, 5);
    await settle(page);
    await waitPose(page, t.hero, 90);
    // Combat#_onDelete schedules per-token history clears on exit. Drain these
    // while this temporary Scene and its Tokens are still registered.
    await page.evaluate(async () => {
      const combat = game.combats.active;
      await combat.clearMovementHistories();
      ui.combat.viewed = null;
      await combat.delete();
    });
  });
}

export async function runPoseTests({ run, browser, page, ids, reset }) {
  await run("68. walk arrival faces front or an independently visible opponent centroid, never a hidden ambusher", async () => {
    const { Hero, Scout, Goblin } = ids.tokens;
    await reset({ select: "Hero", globalLight: true });
    const second = await join(browser, "Player One");
    const p = second.page;
    try {
      await waitStage(p, ids.iso);
      await waitStats(p, "s => s.controlled === 1 && s.mode === 'sight'");
      await page.evaluate(id => {
        globalThis.poseWrites = [];
        globalThis.poseHook = Hooks.on("updateToken", (doc, data, opts, uid) => {
          if (doc.id === id && (data.rotation !== undefined || data.x !== undefined || data.y !== undefined)) {
            poseWrites.push({ uid, rotation: doc._source.rotation, rest: !!opts.isomapRestOf });
          }
        });
      }, Hero);
      // Re-enter (5,5) from (5,4) along +y (travel = 0 degrees), ending at 270 outside combat.
      const enter = async (expected, patch = {}, client = p) => {
        await change(page, Hero, { x: 500, y: 400, rotation: 180, lockRotation: true,
          "sight.angle": 360, "light.angle": 360, ...patch });
        await waitTokenCell(p, Hero, 5, 4);
        await Promise.all([settle(p), settle(page)]);
        await page.evaluate(() => { poseWrites.length = 0; });
        await client.keyboard.press("ArrowDown");
        await waitTokenCell(page, Hero, 5, 5);
        await Promise.all([settle(page), settle(p)]);
        await Promise.all([waitPose(page, Hero, expected), waitPose(p, Hero, expected)]);
        assert.equal((await tokenData(page, Hero)).lockRotation, true);
        const writes = await page.evaluate(() => poseWrites);
        const owner = await client.evaluate(() => game.user.id);
        assert.ok(writes.every(w => w.uid === owner), "only the initiator writes rotation");
        return writes;
      };
      const front = await enter(270);
      assert.deepEqual(front, [{ uid: ids.player, rotation: 270, rest: false }], "no second write on an ordinary step");
      await enter(0, { "sight.angle": 90 });
      await enter(0, { "light.angle": 120 }); // the light is disabled but its cone still matters
      await change(page, Scout, { x: 500, y: 600, disposition: -1 });
      await page.evaluate(async ids => {
        const tokens = Object.values(ids).map(id => canvas.scene.tokens.get(id));
        await foundry.documents.TokenDocument.implementation.createCombatants(tokens);
      }, ids.tokens);
      await enter(270); // not started
      await page.evaluate(() => game.combats.active.startCombat().then(() => true));
      await p.waitForFunction(() => game.combats.active?.started);
      // From (5,5), hostile vectors (-2,+1) and (0,+1) sum to (-2,+2).
      const combat = await enter(45);
      assert.deepEqual(combat.map(x => x.rest), [false, true]);
      await enter(0, { "sight.angle": 120 });
      await enter(0, { "light.angle": 90 });
      await enter(45, { disposition: 0 }); // neutral also sees both
      await enter(270, { disposition: -1 }); // no opposing disposition
      await change(page, Goblin, { disposition: 1 });
      await change(page, Scout, { disposition: 1 });
      await enter(45, { disposition: -1 });
      await change(page, Hero, { disposition: 1 });
      await change(page, Goblin, { disposition: -1 });
      await change(page, Scout, { disposition: -1 });
      const member = async (id, patch) => page.evaluate(([id, patch]) => game.combats.active.combatants
        .find(c => c.tokenId === id).update(patch).then(() => true), [id, patch]);
      await member(Goblin, { hidden: true });
      // Inspect an encounter other than the one that is currently active.
      await page.evaluate(async () => {
        const other = await Combat.create({ scene: canvas.scene.id, active: false });
        await ui.combat.render({ combat: other });
      });
      await enter(0); // only Scout, directly south
      const facts = await p.evaluate(id => JSON.parse(game.modules.get("foundry-isomap").api.stage.bridge.snapshot())
        .tokens.find(t => t.id === id), Goblin);
      assert.equal(facts.inStartedCombat, false);
      assert.notEqual(facts.combatHidden, true);
      await member(Goblin, { hidden: false, defeated: true });
      await enter(0);
      await change(page, Scout, { hidden: true });
      await enter(270);
      await change(page, Scout, { hidden: false, x: 1400, y: 400 });
      await enter(270); // same encounter, but across the wall
      await member(Goblin, { defeated: false });
      await change(page, Goblin, { x: 1500, y: 600 });
      await page.evaluate(() => canvas.tokens.releaseAll());
      await waitStats(page, "s => s.mode === 'full'");
      await enter(270); // the initiator cannot use a GM observer's omniscient view
      await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), Hero);
      await enter(270, {}, page);
      await change(page, Goblin, { x: 300, y: 600, width: 2, height: 2 });
      await enter(45); // midpoint (3.5,6.5), not the top-left cell
      await change(page, Goblin, { width: 1, height: 1 });
      await member(Hero, { defeated: true });
      await change(page, Goblin, { x: 300, y: 600 });
      await enter(270);
      await member(Hero, { defeated: false });

      // A user turn made in flight wins even after the opposing centroid changes.
      await change(page, Hero, { x: 600, y: 500, rotation: 0 });
      await waitTokenCell(p, Hero, 6, 5);
      await settle(p);
      await drag(p, await cellPoint(p, 6, 5, 28), await cellPoint(p, 6, 13));
      await waitStats(p, "s => s.moving");
      await p.keyboard.press("Control+ArrowRight");
      await waitPose(page, Hero, 45);
      await settle(p);
      await change(page, Scout, { x: 700, y: 1300 });
      await settle(p);
      assert.equal((await tokenData(p, Hero)).rotation, 45);
      await p.mouse.move(710, 445);
      await p.keyboard.down("Shift");
      try { await p.mouse.wheel(0, -120); } finally { await p.keyboard.up("Shift"); }
      await waitPose(page, Hero, 0);
      await settle(p);
      assert.equal((await tokenData(p, Hero)).rotation, 0);
      assert.equal((await stageState(p)).stats.moving, false);
    } finally {
      await second.context.close();
      await page.evaluate(() => {
        if (globalThis.poseHook) Hooks.off("updateToken", poseHook);
        delete globalThis.poseHook;
        delete globalThis.poseWrites;
      });
      await page.evaluate(async ({ Hero, Goblin, Scout }) => {
        await canvas.scene.updateEmbeddedDocuments("Token", [
          { _id: Hero, disposition: 1 }, { _id: Goblin, disposition: -1 }, { _id: Scout, disposition: 0 },
        ]);
      }, ids.tokens);
      await reset();
    }
    try {
      await stackedPose(page, ids);
    } finally {
      await reset();
    }
  });
}
