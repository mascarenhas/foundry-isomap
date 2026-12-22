import assert from "node:assert/strict";
import { join } from "./browser.mjs";
import {
  cellPoint, click, drag, moveTo, notifications, settle, stageState, tokenData, viewScene, waitStage, waitStats, waitTokenCell,
} from "./harness.mjs";
import { count, decode } from "./png.mjs";
import { stackedDungeonFixture } from "./v2-fixtures.mjs";
import { sceneHarness } from "./v2-tests.mjs";
import { MODULE_ID } from "./world.mjs";

/** The preview's outline colors in draw.titan. */
const COLORS = { copy: [0x8f, 0xe3, 0xa2], cut: [0xb4, 0x8c, 0xff], blocked: [0xff, 0x6b, 0x5e] };

/** Screen pixels of a preview color around map cell (x, y). */
async function outline(page, color, x, y, radius = 45) {
  const image = decode(await page.screenshot());
  const p = await cellPoint(page, x, y);
  return count(image, p.x - radius, p.y - radius, p.x + radius, p.y + radius,
    c => COLORS[color].every((v, i) => Math.abs(c[i] - v) < 14));
}

const select = (page, tokens) => page.evaluate(tokens => {
  canvas.tokens.releaseAll();
  for (const id of tokens) canvas.scene.tokens.get(id).object.control({ releaseOthers: false });
}, tokens);

const tokenIds = page => page.evaluate(() => canvas.scene.tokens.map(t => t.id));

/** Presses Ctrl+V over cell (x, y) and returns the Tokens it created, by name. */
async function pasteAt(page, x, y, expected) {
  const before = await tokenIds(page);
  await moveTo(page, await cellPoint(page, x, y));
  await page.keyboard.press("Control+KeyV");
  await page.waitForFunction(n => canvas.scene.tokens.size === n, before.length + expected, { timeout: 8000 });
  await settle(page);
  return page.evaluate(({ before, module }) => Object.fromEntries(canvas.scene.tokens.filter(t => !before.includes(t.id))
    .map(t => [t.name, {
      id: t.id, x: t.x, y: t.y, level: t.level, hidden: t.hidden, rotation: t.rotation, linked: t.actorLink,
      actorId: t.actorId, actorName: t.actor.name, moved: t.flags[module]?.moved ?? null,
      surface: t.flags[module]?.surface ?? null, history: t._source._movementHistory.length,
    }])), { before, module: MODULE_ID });
}

async function warned(page, key) {
  await page.waitForFunction(key => {
    const text = game.i18n.localize(key).split("{")[0];
    return [...document.querySelectorAll("#notifications .notification")].some(n => n.textContent.includes(text));
  }, key, { timeout: 5000 });
  await page.evaluate(() => ui.notifications.clear());
}

export async function runClipboardTests({ run, browser, page, ids, reset }) {
  const T = ids.tokens;
  const withV2Scene = sceneHarness(page, ids);

  await run("73a. Ctrl+C/V duplicates tokens in formation through Foundry's clipboard, repeatedly and across Scenes", async () => {
    await reset({ globalLight: true });
    const original = await tokenIds(page);
    const cleanup = () => page.evaluate(async ids => {
      const extra = canvas.scene.tokens.filter(t => !ids.includes(t.id)).map(t => t.id);
      if (extra.length) await canvas.scene.deleteEmbeddedDocuments("Token", extra);
      canvas.tokens.clipboard = { objects: [], cut: false };
    }, original);
    try {
      // An unlinked Token with its own Actor data and movement tally beside a linked one.
      await page.evaluate(async ({ hero, goblin, module }) => {
        await canvas.scene.updateEmbeddedDocuments("Token", [
          { _id: hero, x: 500, y: 500 },
          { _id: goblin, x: 300, y: 600, hidden: true, rotation: 90, [`flags.${module}.moved`]: 25 },
        ], { animate: false });
        await canvas.scene.tokens.get(goblin).actor.update({ name: "Wounded" });
      }, { hero: T.Hero, goblin: T.Goblin, module: MODULE_ID });
      await select(page, [T.Hero, T.Goblin]);
      await waitStats(page, "s => s.controlled === 2");
      await settle(page);
      await page.keyboard.press("Control+KeyC");
      await waitStats(page, "s => s.copyPreview && s.cutCount === 0");

      const level = await page.evaluate(() => canvas.level.id);
      const first = await pasteAt(page, 15, 6, 2);
      assert.deepEqual(Object.keys(first).sort(), ["Goblin", "Hero"]);
      const { Goblin: goblin, Hero: hero } = first;
      assert.deepEqual([hero.x - goblin.x, hero.y - goblin.y], [200, -100], "the copies keep the formation");
      assert.deepEqual([goblin.hidden, goblin.rotation, goblin.linked, goblin.actorName], [true, 90, false, "Wounded"],
        "an unlinked copy keeps its own state and Actor data");
      assert.deepEqual([goblin.moved, goblin.history, hero.moved], [null, 0, null], "a copy has not moved yet");
      assert.deepEqual([hero.linked, hero.actorId], [true, ids.hero], "a linked copy shares the Actor");
      for (const t of [goblin, hero]) assert.deepEqual([t.level, t.surface], [level, { levelId: level, band: "base" }]);
      assert.deepEqual([(await tokenData(page, T.Hero)).x, (await tokenData(page, T.Goblin)).moved], [500, 25],
        "the originals stay as they were");

      const second = await pasteAt(page, 15, 10, 2);
      assert.deepEqual([second.Hero.x - hero.x, second.Hero.y - hero.y], [0, 400], "Ctrl+V pastes again elsewhere");

      // The preview is where the paste lands, and says when it cannot.
      await page.evaluate(() => ui.notifications.clear()); // They cover the top of the map.
      await moveTo(page, await cellPoint(page, 0, 0));
      await settle(page);
      const total = (await tokenIds(page)).length;
      assert.ok(await outline(page, "blocked", 0, 0, 90) > 20, "an invalid landing is outlined as blocked");
      await page.keyboard.press("Control+KeyV");
      await warned(page, "ISOMAP.Teleport.InvalidCopy");
      assert.equal((await tokenIds(page)).length, total, "nothing is pasted onto void");
      await moveTo(page, await cellPoint(page, 15, 6));
      await settle(page);
      for (const t of [hero, goblin]) {
        assert.ok(await outline(page, "copy", t.x / 100, t.y / 100, 30) > 20, "each copy is outlined where it landed before");
      }

      // Escape hides the preview, not Foundry's menu; the copies stay on the clipboard.
      await page.keyboard.press("Escape");
      await waitStats(page, "s => !s.copyPreview");
      assert.equal(await page.evaluate(() => Boolean(ui.menu?.rendered)), false);
      await pasteAt(page, 15, 6, 2);
      assert.equal((await stageState(page)).stats.copyPreview, false);

      // Another Scene: same clipboard, that Scene's Level and decks.
      await withV2Scene({
        name: "Clipboard Target", bundle: stackedDungeonFixture(), relPath: "isomap-tests/clipboard-stacked.zip",
        cols: 16, rows: 14, gridDistance: 2, gridUnits: "m", levelBase: 10, levelTop: 30, globalLight: true, tokens: [],
      }, async ({ sceneId, levelId }) => {
        assert.equal((await stageState(page)).stats.copyPreview, false, "a new Scene starts without a preview");
        const there = await pasteAt(page, 4, 9, 2);
        assert.equal(await page.evaluate(() => canvas.scene.id), sceneId);
        assert.deepEqual([there.Hero.x - there.Goblin.x, there.Hero.y - there.Goblin.y], [200, -100]);
        for (const t of Object.values(there)) assert.deepEqual([t.level, t.surface], [levelId, { levelId, band: "base" }]);
      });
    } finally {
      await cleanup();
    }
  });

  await run("73b. what was cut or copied last wins; browser text keeps its own Ctrl+C", async () => {
    await reset({ globalLight: true });
    const total = (await tokenIds(page)).length;
    const copied = () => page.evaluate(() => canvas.tokens.clipboard.objects.length);
    await select(page, [T.Hero]);
    await waitStats(page, "s => s.controlled === 1");
    await settle(page);

    await page.keyboard.press("Control+KeyC");
    await waitStats(page, "s => s.copyPreview");
    await page.keyboard.press("Control+KeyX");
    await waitStats(page, "s => s.cutCount === 1 && !s.copyPreview");
    assert.equal(await copied(), 0, "a cut replaces the copies");
    await moveTo(page, await cellPoint(page, 6, 9));
    await settle(page);
    assert.ok(await outline(page, "cut", 6, 9) > 20, "a cut previews its landing too");

    // Selected text belongs to the browser: neither buffer changes.
    await page.evaluate(() => {
      const note = Object.assign(document.createElement("p"), { id: "isomap-test-text", textContent: "selected text" });
      note.style.userSelect = "text";
      document.body.append(note);
      getSelection().selectAllChildren(note);
    });
    await page.keyboard.press("Control+KeyC");
    await page.waitForTimeout(150);
    assert.deepEqual([(await stageState(page)).stats.cutCount, await copied()], [1, 0]);
    await page.evaluate(() => { getSelection().removeAllRanges(); document.getElementById("isomap-test-text").remove(); });

    await page.keyboard.press("Control+KeyV");
    await waitTokenCell(page, T.Hero, 6, 9);
    await settle(page);
    await moveTo(page, await cellPoint(page, 8, 9));
    await page.keyboard.press("Control+KeyV");
    await page.waitForTimeout(350);
    assert.deepEqual([(await tokenIds(page)).length, (await tokenData(page, T.Hero)).x], [total, 600],
      "a cut is pasted once, and nothing older comes back");

    await page.keyboard.press("Control+KeyX");
    await waitStats(page, "s => s.cutCount === 1");
    await page.keyboard.press("Control+KeyC");
    await waitStats(page, "s => s.cutCount === 0 && s.copyPreview");
    // Turning to something else on the map puts the preview away.
    await click(page, await cellPoint(page, 3, 9));
    await waitStats(page, "s => !s.copyPreview");
    await page.evaluate(() => { canvas.tokens.clipboard = { objects: [], cut: false }; });
  });

  await run("73c. a cut group moves in one operation, waits for a pending step, and reports a member left behind", async () => {
    await reset({ globalLight: true });
    await page.evaluate(async ({ hero, goblin }) => {
      await canvas.scene.updateEmbeddedDocuments("Token", [{ _id: hero, x: 500, y: 600 }, { _id: goblin, x: 700, y: 600 }], { animate: false });
      const proto = CONFIG.Scene.documentClass.prototype, real = proto.moveTokens;
      globalThis.isomapTest = { calls: [], delay: 0, restore: () => { proto.moveTokens = real; } };
      proto.moveTokens = async function (instructions, options) {
        const { calls, delay } = globalThis.isomapTest;
        calls.push(Object.keys(instructions).length);
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        return real.call(this, instructions, options);
      };
    }, { hero: T.Hero, goblin: T.Goblin });
    let veto;
    try {
      // The Goblin's step takes a while to reach the server.
      await select(page, [T.Goblin]);
      await waitStats(page, "s => s.controlled === 1");
      await settle(page);
      await page.evaluate(() => { isomapTest.delay = 2500; });
      await page.keyboard.press("ArrowDown");
      await page.waitForFunction(() => isomapTest.calls.length === 1);
      await page.evaluate(() => { isomapTest.delay = 0; });
      await select(page, [T.Hero, T.Goblin]);
      await waitStats(page, "s => s.controlled === 2");
      await page.keyboard.press("Control+KeyX");
      await waitStats(page, "s => s.cutCount === 2");
      await moveTo(page, await cellPoint(page, 15, 6));
      await page.keyboard.press("Control+KeyV");
      await warned(page, "ISOMAP.Teleport.Busy");
      assert.equal((await stageState(page)).stats.cutCount, 2, "the group stays cut");
      assert.deepEqual([(await tokenData(page, T.Hero)).x, (await tokenData(page, T.Goblin)).x], [500, 700], "nobody moves alone");
      await page.waitForFunction(id => {
        const t = canvas.scene.tokens.get(id);
        return t.x !== 700 || t.y !== 600;
      }, T.Goblin);
      await settle(page);
      await page.evaluate(() => { isomapTest.calls.length = 0; });
      await page.keyboard.press("Control+KeyV");
      await waitStats(page, "s => s.cutCount === 0");
      await waitTokenCell(page, T.Hero, 14, 6);
      await waitTokenCell(page, T.Goblin, 16, 6);
      assert.deepEqual(await page.evaluate(() => isomapTest.calls), [2], "one operation moves both");
      assert.equal((await tokenData(page, T.Hero)).moved, 0, "a teleported group adds nothing to its tallies");
      await settle(page);

      // Another module keeps the Goblin where it is.
      veto = await page.evaluate(id => Hooks.on("preUpdateToken", doc => doc.id !== id), T.Goblin);
      await page.evaluate(() => ui.notifications.clear());
      await page.keyboard.press("Control+KeyX");
      await waitStats(page, "s => s.cutCount === 2");
      await moveTo(page, await cellPoint(page, 15, 10));
      await page.keyboard.press("Control+KeyV");
      await waitTokenCell(page, T.Hero, 14, 10);
      await page.waitForFunction(() => [...document.querySelectorAll("#notifications .notification")]
        .some(n => n.textContent.includes(game.i18n.format("ISOMAP.Teleport.Partial", { count: 1, total: 2 }))), null, { timeout: 5000 });
      assert.equal((await tokenData(page, T.Goblin)).y, 600);
    } finally {
      await page.evaluate(veto => {
        isomapTest.restore();
        delete globalThis.isomapTest;
        if (veto) Hooks.off("preUpdateToken", veto);
      }, veto);
    }
  });

  await run("73d. a locked token: players can select it and open its HUD, not move, turn, cut or copy it; GMs do as they like", async () => {
    await reset({ globalLight: true });
    const setLock = async locked => {
      await page.evaluate(({ id, locked }) => canvas.scene.tokens.get(id).update({ locked }), { id: T.Hero, locked });
      await p.waitForFunction(({ id, locked }) => canvas.scene.tokens.get(id).locked === locked, { id: T.Hero, locked });
      await settle(p);
    };
    const place = async () => {
      const { x, y, rotation } = await tokenData(page, T.Hero);
      return [x, y, rotation];
    };
    const player = await join(browser, "Player One");
    const p = player.page;
    const total = (await tokenIds(page)).length;
    try {
      await waitStage(p, ids.iso);
      await select(p, [T.Hero]);
      await waitStats(p, "s => s.controlled === 1 && s.mode === 'sight'");
      await setLock(true);
      const start = await place();

      await p.keyboard.press("ArrowDown");
      await warned(p, "ISOMAP.TokenLocked");
      await p.keyboard.press("Control+ArrowRight");
      await moveTo(p, await cellPoint(p, 5, 5, 16));
      await p.keyboard.down("Shift");
      await p.mouse.wheel(0, -120);
      await p.keyboard.up("Shift");
      await drag(p, await cellPoint(p, 5, 5, 16), await cellPoint(p, 7, 6), { hold: async () => {
        assert.equal((await stageState(p)).stats.pathPoints, 0, "no path is offered");
      } });
      await p.keyboard.down("Control");
      try {
        await drag(p, await cellPoint(p, 5, 5, 16), await cellPoint(p, 7, 6));
      } finally {
        await p.keyboard.up("Control");
      }
      await p.keyboard.press("Control+KeyX");
      await warned(p, "ISOMAP.TokenLocked");
      assert.equal((await stageState(p)).stats.cutCount, 0);
      // The renderer is not the only guard: the page refuses the same requests.
      const refused = await p.evaluate(({ id, module }) => {
        const { movement } = game.modules.get(module).api.stage.bridge;
        movement.move(id, 600, 500, 90, 0, false, "", "walk");
        movement.move(id, 600, 500, -1, 0, true, "", "blink");
        movement.move(id, 500, 500, 90, 0, false, "", "");
        return movement.moveTokens([{ id, x: 600, y: 500, surface: "" }]);
      }, { id: T.Hero, module: MODULE_ID });
      assert.equal(refused, false);
      await p.waitForTimeout(500);
      assert.deepEqual(await place(), start, "a player's locked token neither moves nor turns");

      // Selecting it and its HUD still work.
      await select(p, []);
      await click(p, await cellPoint(p, 5, 5, 16));
      await p.waitForFunction(id => canvas.scene.tokens.get(id).object.controlled, T.Hero);
      await click(p, await cellPoint(p, 5, 5, 16), { button: "right" });
      await p.waitForFunction(({ id, module }) => game.modules.get(module).api.stage.hud.tokenId === id,
        { id: T.Hero, module: MODULE_ID }, { timeout: 5000 });
      await p.evaluate(module => game.modules.get(module).api.stage.hud.close(), MODULE_ID);

      // Copying needs Foundry's permission to create Tokens, and an unlocked Token.
      await p.evaluate(() => ui.notifications.clear());
      await p.keyboard.press("Control+KeyC");
      await warned(p, "ISOMAP.Teleport.CopyDenied");
      await page.evaluate(id => game.users.get(id).update({ "permissions.TOKEN_CREATE": true }), ids.player);
      await p.waitForFunction(() => game.user.can("TOKEN_CREATE"));
      await p.keyboard.press("Control+KeyC");
      await warned(p, "ISOMAP.TokenLocked");
      assert.equal(await p.evaluate(() => canvas.tokens.clipboard.objects.length), 0);
      await setLock(false);
      await p.keyboard.press("Control+KeyC");
      await waitStats(p, "s => s.copyPreview");
      await setLock(true);
      await moveTo(p, await cellPoint(p, 6, 6));
      await p.evaluate(() => ui.notifications.clear());
      await p.keyboard.press("Control+KeyV");
      await warned(p, "ISOMAP.TokenLocked");
      assert.equal((await tokenIds(page)).length, total);

      // Every one of these works for the Gamemaster while the lock is on.
      await select(page, [T.Hero]);
      await waitStats(page, "s => s.controlled === 1");
      await settle(page);
      await page.keyboard.press("Control+ArrowRight");
      await page.waitForFunction(({ id, r }) => canvas.scene.tokens.get(id).rotation !== r, { id: T.Hero, r: start[2] });
      await drag(page, await cellPoint(page, 5, 5, 16), await cellPoint(page, 6, 5));
      await waitTokenCell(page, T.Hero, 6, 5);
      await settle(page);
      await page.keyboard.press("Control+KeyX");
      await waitStats(page, "s => s.cutCount === 1");
      await moveTo(page, await cellPoint(page, 6, 9));
      await page.keyboard.press("Control+KeyV");
      await waitTokenCell(page, T.Hero, 6, 9);
      await settle(page);
      await page.keyboard.press("Control+KeyC");
      await waitStats(page, "s => s.copyPreview");
      const { Hero: copy } = await pasteAt(page, 8, 9, 1);
      assert.deepEqual([copy.x, copy.y], [800, 900]);
      await page.evaluate(id => canvas.scene.tokens.get(id).delete(), copy.id);
    } finally {
      await page.evaluate(() => { canvas.tokens.clipboard = { objects: [], cut: false }; });
      await player.context.close();
    }

    // Changing decks at a ladder is a move too.
    await reset({ globalLight: true });
    await withV2Scene({
      name: "Locked Ladder", bundle: stackedDungeonFixture(), relPath: "isomap-tests/clipboard-stacked.zip",
      cols: 16, rows: 14, gridDistance: 2, gridUnits: "m", levelBase: 10, levelTop: 30, globalLight: true,
      tokens: [{ key: "Hero", actorId: ids.hero, x: 7, y: 5, elevation: 10, sheet: "", surface: "base" }],
    }, async ({ sceneId, levelId, tokens }) => {
      const LADDER = ".isomap-surface-bar .isomap-surface-traverse[data-traverse='catwalk']";
      const { context, page: q } = await join(browser, "Player One");
      try {
        await viewScene(q, sceneId);
        await waitStage(q, sceneId);
        await select(q, [tokens.Hero]);
        await q.waitForSelector(LADDER);
        await page.evaluate(id => canvas.scene.tokens.get(id).update({ locked: true }), tokens.Hero);
        await q.waitForSelector(LADDER, { state: "detached" });
        await q.evaluate(({ id, module }) => {
          const { bridge } = game.modules.get(module).api.stage;
          bridge.traverse("catwalk");
          bridge.movement.move(id, 700, 500, -1, 6, false, "catwalk", "");
        }, { id: tokens.Hero, module: MODULE_ID });
        await q.waitForTimeout(500);
        assert.deepEqual((await tokenData(page, tokens.Hero)).surface, { levelId, band: "base" });
        await select(page, [tokens.Hero]);
        await page.click(LADDER);
        await page.waitForFunction(({ id, module }) => canvas.scene.tokens.get(id).getFlag(module, "surface").band === "catwalk",
          { id: tokens.Hero, module: MODULE_ID });
      } finally {
        await context.close();
      }
    });
  });

  await run("73e. a landing preview shows a player nothing about unexplored floor, and pausing blocks both pastes", async () => {
    await reset({ globalLight: false, darkness: 0.85 });
    const { context, page: p } = await join(browser, "Player One");
    try {
      await waitStage(p, ids.iso);
      await p.evaluate(module => game.settings.set(module, "flicker", false), MODULE_ID);
      await select(p, [T.Hero]);
      await waitStats(p, "s => s.controlled === 1 && s.mode === 'sight'");
      await settle(p);
      await p.keyboard.press("Control+KeyX");
      await waitStats(p, "s => s.cutCount === 1");
      await moveTo(p, await cellPoint(p, 6, 6));
      await settle(p);
      assert.ok(await outline(p, "cut", 6, 6) > 20, "the player sees where the token would land nearby");
      // (15, 10) is floor in the Library, (0, 0) is void: neither has been seen, so neither says anything.
      for (const [x, y] of [[15, 10], [0, 0]]) {
        await moveTo(p, await cellPoint(p, x, y));
        await settle(p);
        for (const color of Object.keys(COLORS)) assert.equal(await outline(p, color, x, y), 0, `${color} at ${x},${y}`);
      }
      await page.evaluate(() => game.togglePause(true, { broadcast: true }));
      await p.waitForFunction(() => game.paused);
      await moveTo(p, await cellPoint(p, 6, 6));
      await p.evaluate(() => ui.notifications.clear());
      await p.keyboard.press("Control+KeyV");
      await warned(p, "GAME.PausedWarning");
      assert.deepEqual([(await tokenData(page, T.Hero)).x, (await tokenData(page, T.Hero)).y], [500, 500]);
      assert.equal((await stageState(p)).stats.cutCount, 1, "the tokens stay cut for after the pause");
      await page.evaluate(() => game.togglePause(false, { broadcast: true }));
      await p.waitForFunction(() => !game.paused);
      await p.keyboard.press("Control+KeyV");
      await waitTokenCell(p, T.Hero, 6, 6);
      await p.evaluate(module => game.settings.set(module, "flicker", true), MODULE_ID);
    } finally {
      await page.evaluate(async () => { if (game.paused) await game.togglePause(false, { broadcast: true }); });
      await context.close();
    }
    assert.deepEqual(await notifications(page), []);
  });
}
