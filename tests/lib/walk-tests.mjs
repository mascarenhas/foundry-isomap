import assert from "node:assert/strict";
import { join } from "./browser.mjs";
import { publish } from "./bundle.mjs";
import { dataPath } from "./foundry-data.mjs";
import { cellPoint, controlled, drag, moveTo, settle, stageState, tokenData, viewScene,
  waitStage, waitStats, waitTokenCell } from "./harness.mjs";
import { stackedDungeonFixture } from "./v2-fixtures.mjs";

async function committed(page, id) {
  return page.evaluate(id => {
    const t = canvas.scene.tokens.get(id)._source;
    return { x: t.x, y: t.y, rotation: t.rotation, surface: t.flags["foundry-isomap"]?.surface,
      moved: t.flags["foundry-isomap"]?.moved, history: t._movementHistory.map(p => [p.movementId, p.x, p.y]) };
  }, id);
}

async function startDrag(page, at, to) {
  await moveTo(page, at);
  await page.mouse.down();
  await waitStats(page, "s => s.gesture === 1");
  await moveTo(page, to, 5);
  await waitStats(page, "s => s.gesture === 3 && s.pathOk && s.pathPoints > 1");
}

async function startWalk(page, at, to) {
  await startDrag(page, at, to);
  await page.mouse.up();
  await waitStats(page, "s => s.moving && !s.teleporting");
}

async function stackedCancel(page, ids) {
  const path = "isomap-tests/walk-cancel.zip";
  publish(dataPath, path, stackedDungeonFixture());
  const { sid, id } = await page.evaluate(async ({ path, hero }) => {
    const scene = await Scene.create({ name: "Cancel on stairs", width: 1600, height: 1400, padding: 0,
      tokenVision: false, grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: 2, units: "m" },
      levels: [{ name: "Mine", elevation: { bottom: 0, top: 20 }, background: { src: `#${path}` } }] });
    const doc = await game.actors.get(hero).getTokenDocument({ x: 400, y: 500, level: scene.levels.contents[0].id });
    const [t] = await scene.createEmbeddedDocuments("Token", [doc.toObject()]);
    return { sid: scene.id, id: t.id };
  }, { path, hero: ids.hero });
  try {
    await viewScene(page, sid);
    await waitStage(page, sid);
    await page.evaluate(id => canvas.scene.tokens.get(id).object.control(), id);
    await waitStats(page, "s => s.controlled === 1");
    const base = await committed(page, id);
    const claw = await cellPoint(page, 7, 5, 96);
    await startWalk(page, await cellPoint(page, 4, 5, 30), claw);
    await waitTokenCell(page, id, 7, 5);
    assert.equal((await committed(page, id)).surface.band, "catwalk");
    await page.keyboard.press("Escape");
    await waitTokenCell(page, id, 4, 5);
    await settle(page);
    assert.deepEqual(await committed(page, id), base, "cross-band undo deletes previously absent flags");
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 700, y: 500,
      "flags.foundry-isomap.surface": { levelId: canvas.level.id, band: "base" }, "flags.foundry-isomap.moved": 3 },
    { animate: false }).then(() => true), id);
    await settle(page);
    const below = await committed(page, id);
    await page.click('.isomap-surface-traverse[data-traverse="catwalk"]');
    await waitStats(page, "s => s.moving");
    await page.keyboard.press("Escape");
    await settle(page);
    assert.deepEqual(await committed(page, id), below, "cancelled ladder transfer restores lower band and old tally");
  } finally {
    await viewScene(page, ids.iso);
    await waitStage(page, ids.iso);
    await page.evaluate(sid => game.scenes.get(sid).delete().then(() => true), sid);
  }
}

export async function runWalkTests({ run, browser, page, ids, reset }) {
  const { Hero, Goblin } = ids.tokens;
  await run("61. Escape compensates only an active own walk, preserving history, sight, chained steps and support", async () => {
    await reset({ fog: true });
    // The long, open north-south corridor puts the Scout only within destination sight.
    await page.evaluate(async ({ Hero, Scout }) => {
      const t = canvas.scene.tokens.get(Hero);
      await t.update({ x: 600, y: 500, rotation: 90, lockRotation: true, "sight.range": 5,
        "light.bright": 5, "light.angle": 360 }, { animate: false });
      await canvas.scene.tokens.get(Scout).update({ x: 600, y: 1400 }, { animate: false });
      await t.toggleCombatant();
      await game.combats.active.startCombat();
    }, ids.tokens);
    await settle(page);
    const player = await join(browser, "Player One");
    const p = player.page;
    try {
      await waitStage(p, ids.iso);
      await waitStats(p, "s => s.mode === 'sight' && s.controlled === 1");
      await settle(p);
      const walk = async (y, end) => startWalk(p, await cellPoint(p, 6, y, 32), await cellPoint(p, 6, end));
      const before = await committed(p, Hero);
      const knowledge = (await stageState(p)).stats.explored;
      await walk(5, 13);
      await waitTokenCell(page, Hero, 6, 13);
      assert.ok((await committed(p, Hero)).history.length > before.history.length);
      const transit = (await stageState(p)).stats;
      assert.equal(transit.moving, true);
      assert.ok(!transit.shown.includes(ids.tokens.Scout), "no destination-only vision while cancellable");
      assert.equal(transit.explored, knowledge);
      // Hold the real undo past the acceptance grace, then past the second
      // keypress's grace. The next Escape must also be consumed after commit.
      await p.evaluate(id => {
        const t = canvas.scene.tokens.get(id), gate = Promise.withResolvers();
        const update = t.update;
        const probe = globalThis.undoProbe = { release: gate.resolve, calls: 0, writes: 0, deselections: 0 };
        t.update = async function (data, opts) {
          if (opts?.isomapMove === "cancel") {
            probe.calls++;
            await gate.promise;
          }
          return update.call(this, data, opts);
        };
        const changed = Hooks.on("updateToken", (doc, data, opts) => {
          if (doc === t && opts.isomapMove === "cancel") probe.writes++;
        });
        const control = Hooks.on("controlToken", (token, active) => {
          if (token.document === t && !active) probe.deselections++;
        });
        probe.close = () => {
          delete t.update;
          Hooks.off("updateToken", changed);
          Hooks.off("controlToken", control);
          delete globalThis.undoProbe;
        };
      }, Hero);
      const stillSelected = async () => {
        assert.deepEqual(await controlled(p), ["Hero"]);
        assert.equal(await p.evaluate(() => !!ui.menu?.rendered), false);
      };
      await p.keyboard.press("Escape");
      await p.waitForFunction(() => undoProbe.calls > 0);
      await p.waitForTimeout(350);
      await p.keyboard.press("Escape");
      await stillSelected();
      await p.waitForTimeout(350);
      await p.evaluate(() => undoProbe.release());
      await p.waitForFunction(() => undoProbe.writes > 0);
      await p.keyboard.press("Escape");
      await waitTokenCell(page, Hero, 6, 5);
      await Promise.all([settle(page), settle(p)]);
      await stillSelected();
      assert.deepEqual(await p.evaluate(() => {
        const { calls, writes, deselections } = undoProbe;
        undoProbe.close();
        return { calls, writes, deselections };
      }), { calls: 1, writes: 1, deselections: 0 }, "Escape never duplicates an undo or falls through to core");
      for (const client of [page, p]) assert.deepEqual(await committed(client, Hero), before);
      assert.equal((await stageState(p)).stats.explored, knowledge);
      assert.deepEqual(await controlled(p), ["Hero"]);
      assert.equal(await p.evaluate(() => !!ui.menu?.rendered), false);

      // Undo the latest leg, not an earlier step or the entire turn's history.
      await p.keyboard.press("ArrowDown");
      await waitTokenCell(p, Hero, 6, 6);
      await settle(p);
      const prior = await committed(p, Hero);
      assert.equal(prior.moved, 5);
      await walk(6, 13);
      await p.keyboard.press("Escape");
      await waitTokenCell(p, Hero, 6, 6);
      await settle(p);
      assert.deepEqual(await committed(p, Hero), prior);

      // A second drag starts on the moving Hero while the first destination is still ahead.
      await walk(6, 13);
      const first = await committed(p, Hero);
      const moving = await cellPoint(p, 6, 6.5, 28);
      await p.mouse.move(moving.x, moving.y);
      await waitStats(p, `s => s.hoverToken === '${Hero}' && s.moving`);
      await p.mouse.down();
      await waitStats(p, "s => s.gesture === 1");
      await moveTo(p, await cellPoint(p, 6, 17));
      await waitStats(p, "s => s.gesture === 3 && s.pathOk");
      await p.mouse.up();
      await waitTokenCell(p, Hero, 6, 17);
      await p.keyboard.press("Escape");
      await waitTokenCell(p, Hero, 6, 13);
      assert.equal((await stageState(p)).stats.moving, true, "no forward snap to the unfinished prior target");
      await settle(p);
      assert.deepEqual(await committed(p, Hero), first);
      assert.ok((await stageState(p)).stats.shown.includes(ids.tokens.Scout));

      // Hold while cancelling, including auto-repeat before keyup, then re-arm.
      await p.keyboard.down("ArrowUp");
      await waitTokenCell(p, Hero, 6, 11);
      await p.keyboard.press("Escape");
      await p.keyboard.down("ArrowUp");
      await waitTokenCell(p, Hero, 6, 12);
      await settle(p);
      await p.keyboard.up("ArrowUp");
      assert.equal((await committed(p, Hero)).moved, first.moved + 5);
      await p.keyboard.press("ArrowUp");
      await waitTokenCell(p, Hero, 6, 11);
      await p.keyboard.press("ArrowUp");
      await waitTokenCell(p, Hero, 6, 10);
      await p.keyboard.press("Escape");
      await waitTokenCell(p, Hero, 6, 11);
      await settle(p);
      assert.equal((await committed(p, Hero)).moved, first.moved + 10);

      // Delay the actual Foundry request until after the key press to cover the precommit window.
      await p.evaluate(id => {
        const t = canvas.scene.tokens.get(id), gate = Promise.withResolvers();
        globalThis.releaseMove = gate.resolve;
        const hook = Hooks.on("updateToken", (doc, data, opts) => {
          if (doc === t && opts.isomapMove === "cancel") {
            Hooks.off("updateToken", hook);
            globalThis.moveReverted = true;
          }
        });
        t.move = async (...args) => {
          delete t.move;
          globalThis.moveHeld = true;
          await gate.promise;
          return t.move(...args);
        };
      }, Hero);
      const delayed = await committed(p, Hero);
      await p.keyboard.press("ArrowUp");
      await p.waitForFunction(() => globalThis.moveHeld);
      await p.keyboard.press("Escape");
      await p.evaluate(() => globalThis.releaseMove());
      await p.waitForFunction(() => globalThis.moveReverted === true);
      await settle(p);
      assert.deepEqual(await committed(p, Hero), delayed);
      // A tally reset after commit takes priority over the old charge. A nonmodal
      // HUD cannot swallow the sole opportunity to cancel the walking Token.
      await walk(11, 5);
      await p.evaluate(async id => {
        await canvas.scene.tokens.get(id).unsetFlag("foundry-isomap", "moved");
        game.modules.get("foundry-isomap").api.stage.bridge.bindings().openTokenHud(id);
      }, Hero);
      await p.waitForSelector(".isomap-token-hud:not([hidden])");
      await p.keyboard.press("Escape");
      await waitTokenCell(p, Hero, 6, 11);
      await settle(p);
      assert.equal((await committed(p, Hero)).moved, undefined);
      await p.evaluate(() => game.modules.get("foundry-isomap").api.stage.hud.close());
      // The server/document layer can veto an undo. No fake rollback and no retry.
      await p.evaluate(() => {
        globalThis.vetoes = 0;
        globalThis.vetoHook = Hooks.on("preUpdateToken", (t, data, opts) => {
          if (opts.isomapMove === "cancel") { ++globalThis.vetoes; return false; }
        });
      });
      await walk(11, 5);
      await p.keyboard.press("Escape");
      await p.waitForFunction(() => globalThis.vetoes > 0);
      await settle(p);
      assert.equal((await committed(p, Hero)).y, 500);
      assert.equal(await p.evaluate(() => {
        Hooks.off("preUpdateToken", globalThis.vetoHook);
        return globalThis.vetoes;
      }), 1);
      await walk(5, 11);
      await settle(p);
      await p.keyboard.press("Escape");
      assert.equal((await committed(p, Hero)).y, 1100);
      assert.equal(await p.evaluate(() => !!ui.menu?.rendered), false);
      // An external update invalidates the ticket, even if our earlier move is still drawing.
      await walk(11, 5);
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 700, y: 1000 }, { animate: false }).then(() => true), Hero);
      await waitTokenCell(p, Hero, 7, 10);
      await p.keyboard.press("Escape");
      await settle(p);
      assert.equal((await committed(p, Hero)).x, 700);
    } finally {
      await player.context.close();
      await reset();
    }

    await page.evaluate(({ Hero, Goblin }) => {
      for (const id of [Hero, Goblin]) canvas.scene.tokens.get(id).object.control({ releaseOthers: false });
    }, ids.tokens);
    await waitStats(page, "s => s.controlled === 2");
    await page.keyboard.press("ArrowRight");
    await Promise.all([waitTokenCell(page, Hero, 6, 5), waitTokenCell(page, Goblin, 4, 6)]);
    await page.keyboard.press("Escape");
    await Promise.all([waitTokenCell(page, Hero, 5, 5), waitTokenCell(page, Goblin, 3, 6)]);
    await settle(page);
    for (const id of [Hero, Goblin]) assert.equal((await committed(page, id)).moved, undefined);
    await stackedCancel(page, ids);
  });

  await run("62. a secondary press cancels a held movement preview without a pan, HUD, or stuck buttons", async () => {
    for (const order of ["right", "left", "tap"]) {
      await reset({ select: "Hero" });
      const initial = await committed(page, Hero);
      const view = (await stageState(page)).view;
      const from = await cellPoint(page, 5, 5, 30), to = await cellPoint(page, 7, 3);
      await startDrag(page, from, to);
      await page.mouse.down({ button: "right" });
      if (order !== "tap") await waitStats(page, "s => !s.gesture && !s.pathPoints");
      if (order === "left") await page.mouse.up();
      await page.mouse.up({ button: "right" });
      if (order !== "left") await page.mouse.up();
      await waitStats(page, "s => !s.gesture && !s.pathPoints && !s.hoverDoor");
      await settle(page);
      assert.deepEqual(await committed(page, Hero), initial);
      assert.deepEqual((await stageState(page)).view, view);
      assert.equal(await page.locator(".isomap-token-hud:not([hidden])").count(), 0);
      assert.equal(await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.leftDown), false);
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !canvas.tokens.controlled.length || ui.menu?.rendered);
      await page.evaluate(async () => { if (ui.menu?.rendered) await ui.menu.toggle(); });
      await drag(page, from, to);
      await waitTokenCell(page, Hero, 7, 3);
      await settle(page);
      await drag(page, from, { x: from.x + 110, y: from.y + 50 }, { button: "right" });
      await settle(page);
      assert.notEqual((await stageState(page)).view.camX, view.camX);
      assert.equal((await tokenData(page, Hero)).moved > 0, true);
    }
  });
}
