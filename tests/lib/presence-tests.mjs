import assert from "node:assert/strict";
import { join } from "./browser.mjs";
import { cellPoint, click, drag, moveTo, sceneFlags, settle, stageState, tokenData,
  viewScene, waitStage, waitStats, waitTokenCell } from "./harness.mjs";
import { decode, difference } from "./png.mjs";
import { presenceFixture } from "./v2-fixtures.mjs";
import { sceneHarness } from "./v2-tests.mjs";

const snapshot = async p => decode(await p.screenshot());
const delta = (a, b, { x, y }, radius = 8) => difference(a, b, x - radius, y - radius, x + radius, y + radius);
const observe = async page => page.evaluate(() => {
  const state = globalThis.activityTrace = { frames: [] };
  state.log = (id, data) => {
    const f = data?.["foundry-isomap"];
    if (id !== game.user.id && f && !f.hello) state.frames.push({ f, t: performance.now() });
  };
  game.socket.on("userActivity", state.log);
});
const clear = page => page.evaluate(() => { activityTrace.frames.length = 0; });
const frames = page => page.evaluate(() => activityTrace.frames.map(x => x.f));
const latest = async (page, test) => {
  await page.waitForFunction(`() => activityTrace.frames.length && (${test})(activityTrace.frames.at(-1).f)`, null, { timeout: 6000 });
  // Capture the next rendered CUI overlay, not just a socket receipt.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
};
/**
 * Captures `page` until `ok(screenshot)` holds, or for at most `ms`, and returns the last capture.
 * Two animation frames after a socket receipt are not always enough for the overlay to reach a
 * screenshot when the whole suite loads the GPU, so pixel checks wait for the rendered result.
 */
const rendered = async (page, ok, ms = 3000) => {
  const end = performance.now() + ms;
  for (;;) {
    const shot = await snapshot(page);
    if (ok(shot) || performance.now() > end) return shot;
    await page.waitForTimeout(50);
  }
};
const rights = async (page, p, id, name, yes) => {
  await page.evaluate(({ id, name, yes }) => game.users.get(id).update({ [`permissions.${name}`]: yes }), { id, name, yes });
  await p.waitForFunction(({ name, yes }) => game.user.hasPermission(name) === yes, { name, yes });
  await settle(p);
};

/** The disposable map keeps pixel controls independent of lighting, sprite phases and prior fog. */
async function fixture({ browser, ids, page, reset }, body) {
  await reset({ globalLight: true });
  const relPath = "isomap-tests/shared-presence.zip";
  const userId = ids.player;
  const permissions = await page.evaluate(id => structuredClone(game.users.get(id)._source.permissions), userId);
  await sceneHarness(page, ids)({
    name: "Shared measurements", bundle: presenceFixture(), relPath, cols: 18, rows: 14, fog: true,
    tokens: [
      { key: "Hero", actorId: ids.hero, x: 4, y: 6, sheet: "", sightRange: 200 },
      { key: "Secret", actorId: ids.goblin, x: 4, y: 9, sheet: "", hidden: true },
    ],
    extraLevels: [{ name: "Other", relPath, bottom: 40, top: 70 }],
  }, async scene => {
    const { context, page: p } = await join(browser, "Player One");
    try {
      await viewScene(p, scene.sceneId);
      await waitStage(p, scene.sceneId);
      await waitStats(p, "s => s.mode === 'sight' && s.controlled === 1");
      await page.waitForFunction(id => {
        const user = game.users.get(id);
        return user.active && user.viewedScene === canvas.scene.id && user.viewedLevel === canvas.level.id;
      }, userId);
      await Promise.all([observe(p), observe(page)]);
      await body(p, scene);
    } finally {
      await context.close();
      await page.evaluate(async ({ userId, permissions }) => {
        game.socket.off("userActivity", activityTrace.log);
        delete globalThis.activityTrace;
        const user = game.users.get(userId);
        const restore = {};
        for (const key of ["SHOW_CURSOR", "SHOW_RULER", "PING_CANVAS"]) {
          if (user._source.permissions[key] === permissions[key]) continue;
          restore[`permissions.${key}`] = permissions[key] ?? new foundry.data.operators.ForcedDeletion();
        }
        if (Object.keys(restore).length) await user.update(restore);
      }, { userId, permissions });
    }
  });
}

export async function runPresenceTests(suite) {
  const { run, page, ids } = suite;
  await run("64. Shared cursor, X hand, persistent marker, chat, permission and Level boundaries", () =>
    fixture(suite, async (p, { tokens, levelIds }) => {
      const local = await cellPoint(p, 6, 9);
      const remote = await cellPoint(page, 6, 9);
      const near = "f => Math.abs(f.cursor?.[0]-6) < .05 && Math.abs(f.cursor?.[1]-9) < .05";
      const other = await cellPoint(page, 9, 8);
      const plain = await snapshot(page);
      const before = await tokenData(p, tokens.Hero);
      const flags = await sceneFlags(page);
      const camera = (await stageState(page)).view;
      await moveTo(p, local);
      await latest(page, near);
      const dot = shot => delta(plain, shot, remote) > 6 && delta(plain, shot, { x: remote.x, y: remote.y - 22 }, 12) > 8;
      const small = await rendered(page, dot);
      assert.ok(delta(plain, small, remote) > 6, "remote passive dot");
      assert.ok(delta(plain, small, { x: remote.x, y: remote.y - 22 }, 12) > 8, "remote name pill");
      const start = await snapshot(p);
      await p.keyboard.down("x");
      await latest(page, "f => f.big && !!f.cursor");
      const handAt = (from, at) => shot => delta(shot, from, { x: at.x, y: at.y + 18 }, 15) > 5;
      assert.ok(handAt(small, remote)(await rendered(page, handAt(small, remote))), "hand replaces passive dot");
      assert.ok(handAt(start, local)(await rendered(p, handAt(start, local))), "local hand");
      await click(p, local);
      await latest(page, "f => f.big && Math.abs(f.halo?.[0]-6) < .05");
      await p.keyboard.up("x");
      await moveTo(p, await cellPoint(p, 9, 8));
      await latest(page, "f => !f.big && Math.abs(f.halo?.[0]-6) < .05 && Math.abs(f.cursor?.[0]-9) < .05");
      const marker = shot => delta(plain, shot, remote, 34) > 3;
      assert.ok(marker(await rendered(page, marker)), "first marker persists after key release");
      await p.keyboard.down("x");
      await click(p, await cellPoint(p, 9, 8));
      await p.keyboard.up("x");
      await latest(page, "f => Math.abs(f.halo?.[0]-9) < .05 && !f.big");
      const replaced = shot => delta(plain, shot, remote, 30) === 0;
      assert.equal(delta(plain, await rendered(page, replaced), remote, 30), 0, "marker replaced, not accumulated");
      await p.keyboard.press("Escape");
      await latest(page, "f => !f.halo && !f.big");
      assert.deepEqual(await tokenData(p, tokens.Hero), before, "X and Escape neither move nor deselect Hero");
      assert.deepEqual(await sceneFlags(page), flags, "pointing does not write Scene flags");
      assert.deepEqual((await stageState(page)).view, camera, "remote motion does not pull the camera");
      for (const modifier of ["Shift", "Alt"]) {
        await p.keyboard.down("x");
        await latest(page, "f => f.big");
        await p.keyboard.down(modifier);
        await p.keyboard.up("x");
        await p.keyboard.up(modifier);
        await latest(page, "f => !f.big");
      }
      await p.keyboard.press("Control+x");
      await waitStats(p, "s => s.cutCount === 1");
      await p.keyboard.press("Escape");
      await waitStats(p, "s => !s.cutCount");
      await clear(page);
      await p.evaluate(() => {
        const text = document.createElement("textarea");
        text.id = "presence-text";
        document.body.append(text);
        text.focus();
      });
      await p.keyboard.press("x");
      assert.equal(await p.locator("#presence-text").inputValue(), "x");
      assert.ok(!(await frames(page)).some(f => f.big), "typing is not a pointing command");
      await p.evaluate(() => document.querySelector("#presence-text").remove());
      await p.keyboard.down("x");
      await latest(page, "f => f.big");
      await p.evaluate(() => window.dispatchEvent(new Event("blur")));
      await p.keyboard.up("x");
      await latest(page, "f => !f.big");
      await moveTo(p, local);
      await latest(page, near);
      await clear(page);
      await p.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
      await settle(p);
      assert.equal((await frames(page)).length, 0, "Fit alone does not wake native user activity");
      const to = await cellPoint(p, 9, 8);
      const began = performance.now();
      await p.mouse.move(to.x, to.y, { steps: 42 });
      await latest(page, "f => Math.abs(f.cursor?.[0]-9) < .05 && Math.abs(f.cursor?.[1]-8) < .05");
      assert.ok((await frames(page)).length <= 2 + Math.ceil((performance.now() - began) / 60), "latest-only cadence");
      await rights(page, p, ids.player, "SHOW_CURSOR", false);
      await moveTo(p, local);
      await settle(page);
      assert.equal(delta(plain, await snapshot(page), remote), 0, "passive cursor revoked");
      await p.keyboard.down("x");
      await latest(page, "f => f.big");
      await rights(page, p, ids.player, "PING_CANVAS", false);
      await p.keyboard.up("x");
      await clear(page);
      await p.keyboard.down("x");
      // This key does not consume ordinary input when PING_CANVAS is denied.
      await moveTo(p, to);
      await p.keyboard.up("x");
      assert.ok(!(await frames(page)).some(f => f.halo || f.big), "ping permission enforced independently");
      await rights(page, p, ids.player, "SHOW_CURSOR", true);
      await rights(page, p, ids.player, "PING_CANVAS", true);
      await rights(page, p, ids.player, "SHOW_RULER", false);
      await p.click('#scene-controls button.tool[data-tool="ruler"]');
      await waitStats(p, "s => s.tool === 'ruler'");
      await clear(page);
      await drag(p, local, to);
      await waitStats(p, "s => s.path !== ''");
      assert.ok(!(await frames(page)).some(f => f.path), "ruler-sharing privilege is independent of cursor visibility");
      await rights(page, p, ids.player, "SHOW_RULER", true);
      await drag(p, to, local);
      await latest(page, "f => f.path?.kind === 'ruler'");
      await p.click('#scene-controls button.tool[data-tool="select"]');
      await waitStats(p, "s => s.tool === 'select'");
      await moveTo(p, to);
      await latest(page, "f => !!f.cursor");
      await p.keyboard.down("x");
      await click(p, to);
      await p.keyboard.up("x");
      await latest(page, "f => Math.abs(f.halo?.[0]-9) < .05");
      await click(p, local);
      await latest(page, "f => !f.halo");
      assert.equal(delta(plain, await snapshot(page), other, 32), 0, "ordinary click clears marker");
      await inject(p, { cursor: [9, 8, "base"], levelId: levelIds[1] });
      await settle(page);
      assert.equal(delta(plain, await snapshot(page), other, 8), 0, "same XY on the other Level is ignored");
      await viewScene(p, ids.plain);
      await settle(page);
      assert.equal(delta(plain, await snapshot(page), remote, 12), 0, "unmount clears remote cursor");
    }));
  await run("65. Private transient drag and ruler previews, exact paths, fog, decks and BLANK", () =>
    fixture(suite, async (p, { tokens }) => {
      const origin = await cellPoint(page, 4, 6, 16);
      const end = await cellPoint(page, 9, 6);
      const target = await cellPoint(p, 9, 6);
      const baseline = await snapshot(p);
      await drag(page, origin, end, { hold: async () => {
        await latest(p, "f => f.path?.kind === 'drag' && f.path.points.at(-1)[0] === 9");
        const path = (await frames(p)).at(-1).path;
        assert.equal(path.tokenId, tokens.Hero);
        assert.ok(path.points.length >= 3 && path.points.some(pt => pt[1] !== 6), "real detour around (6,6)");
        assert.equal(`${path.distance} ft`, (await stageState(page)).stats.path);
        const drawn = await snapshot(p);
        assert.ok(delta(baseline, drawn, { x: target.x, y: target.y - 23 }, 12) > 8, "peer distance label");
        const [x, y] = path.points[1];
        assert.ok(delta(baseline, drawn, await cellPoint(p, x, y), 8) > 3, "detour corner is visible");
        await page.mouse.down({ button: "right" });
        await page.mouse.up({ button: "right" });
        await latest(p, "f => !f.path");
      } });
      assert.equal((await tokenData(page, tokens.Hero)).x, 400);
      await clear(p);
      await drag(page, origin, end, { hold: async () => {
        await latest(p, "f => f.path?.kind === 'drag'");
        await page.keyboard.press("Escape");
        await latest(p, "f => !f.path");
      } });
      await drag(page, origin, end);
      await waitTokenCell(page, tokens.Hero, 9, 6);
      await latest(p, "f => !f.path");
      await settle(page);
      await page.evaluate(async ({ Hero, Secret }) => {
        await canvas.scene.tokens.get(Hero).update({ x: 400, y: 600 }, { animate: false });
        canvas.scene.tokens.get(Hero).object.control({ releaseOthers: true });
        canvas.scene.tokens.get(Secret).object.control({ releaseOthers: false });
      }, tokens);
      await settle(page);
      for (const from of [origin, await cellPoint(page, 4, 9, 16)]) {
        await moveTo(page, from);
        await page.mouse.down();
        await page.waitForTimeout(120);
        await clear(p);
        await moveTo(page, end, 18);
        await waitStats(page, "s => s.gesture === 3");
        const sent = await frames(p);
        assert.ok(sent.every(f => !f.path && !f.cursor && !f.big), "no hidden drag or paired cursor on the wire");
        assert.ok(!JSON.stringify(sent).includes(tokens.Secret));
        await page.keyboard.press("Escape");
        await page.mouse.up();
      }
      await page.evaluate(() => canvas.tokens.releaseAll());
      await page.click('#scene-controls button.tool[data-tool="ruler"]');
      await waitStats(page, "s => s.tool === 'ruler'");
      const deck = await cellPoint(p, 7, 4, 64);
      const beforeRuler = await snapshot(p);
      await drag(page, await cellPoint(page, 6, 4, 64), await cellPoint(page, 9, 4, 64));
      await latest(p, "f => f.path?.kind === 'ruler' && f.path.points.at(-1)[0] === 9");
      assert.ok((await frames(p)).at(-1).path.points.every(pt => pt[2] === "deck"));
      const measured = await snapshot(p);
      const deckEnd = await cellPoint(p, 9, 4, 64);
      assert.ok(delta(beforeRuler, measured, deck, 8) > 3, "ruler follows the one-cell-wide catwalk over a pit");
      assert.ok(delta(beforeRuler, measured, { x: deckEnd.x, y: deckEnd.y - 23 }, 12) > 8,
        "distance remains legible even though the pill overhangs the catwalk");
      await page.evaluate(() => window.dispatchEvent(new Event("blur")));
      await latest(p, "f => !f.path");
      assert.equal(delta(beforeRuler, await snapshot(p), deck), 0, "blur clears the peer ruler");
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await latest(p, "f => f.path?.kind === 'ruler' && !f.cursor");
      assert.ok(delta(beforeRuler, await snapshot(p), deck) > 3, "refocus restores the stationary ruler");
      await click(page, end, { button: "right" });
      await latest(p, "f => !f.path");
      await page.click('#scene-controls button.tool[data-tool="select"]');
      await moveTo(page, await cellPoint(page, 3, 8));
      await settle(p);
      const hidden = await cellPoint(p, 14, 8);
      const unseen = await snapshot(p);
      const peer = await cellPoint(p, 7, 9);
      const pxy = [7, 9, "base"];
      const clearFrame = { cursor: null };
      await inject(page, { cursor: pxy });
      await latest(p, "f => f.cursor?.[0] === 7");
      assert.ok(delta(unseen, await snapshot(p), peer) > 6, "positive control on known ground");
      await inject(page, { cursor: [14, 8, "base"], big: true, halo: [14, 8, "base"],
        path: { kind: "ruler", tokenId: "", teleport: false, distance: 25,
          points: [pxy, [14, 8, "base"], [8, 9, "base"]] } });
      await settle(p);
      const denied = await snapshot(p);
      assert.equal(delta(denied, unseen, hidden, 48), 0, "no hand, halo or path into unseen room");
      assert.equal(delta(denied, unseen, peer, 15), 0, "hidden interior suppresses the entire path");
      // An icon or label may overhang the wall, but its anchor must stay on the visible side.
      const edge = await cellPoint(p, 11.45, 8);
      const index = { x: edge.x, y: edge.y + 18 };
      await inject(page, { cursor: [11.45, 8, "base"], big: true });
      await settle(p);
      assert.ok(delta(unseen, await snapshot(p), index, 14) > 5, "wall-adjacent hand stays visible");
      await inject(page, { halo: [11.45, 8, "base"] });
      await settle(p);
      assert.ok(delta(unseen, await snapshot(p), edge, 32) > 3, "wall-adjacent halo stays visible");
      await inject(page, { cursor: [11.55, 8, "base"], big: true, halo: [11.55, 8, "base"] });
      await settle(p);
      assert.equal(delta(unseen, await snapshot(p), edge, 40), 0, "an anchor across the wall remains invisible");
      // (6,3) on base projects under the opaque center of (7,4) on the deck (+64 px).
      await inject(page, { cursor: [6, 3, "base"], big: true, halo: [6, 3, "base"] });
      await settle(p);
      assert.equal(delta(unseen, await snapshot(p), deck, 40), 0, "a lower anchor behind the deck stays invisible");
      await inject(page, { cursor: [7, 4, "deck"], big: true });
      await settle(p);
      assert.ok(delta(unseen, await snapshot(p), { x: deck.x, y: deck.y + 18 }, 14) > 5,
        "the upper hand at the same projected point is visible");
      const diagonal = [[7, 11, "base"], [8, 10, "base"]];
      for (const cursor of diagonal) {
        await inject(page, { cursor });
        await settle(p);
        assert.ok(delta(unseen, await snapshot(p), await cellPoint(p, cursor[0], cursor[1])) > 5,
          "both diagonal endpoints are visible");
      }
      await inject(page, { path: { kind: "ruler", tokenId: "", teleport: false, distance: 5, points: diagonal } });
      await settle(p);
      const corner = await snapshot(p);
      assert.equal(delta(unseen, corner, await cellPoint(p, 7.5, 10.5), 18), 0,
        "a diagonal grazing dark (8,11) must not draw");
      assert.equal(delta(unseen, corner, await cellPoint(p, 8, 10), 32), 0,
        "a denied supercover also suppresses the endpoint and label");
      await inject(page, { cursor: [7, 9, "unknown"], path: { kind: "ruler", distance: -1, points: [pxy, pxy] } });
      await settle(p);
      assert.equal(delta(unseen, await snapshot(p), peer, 10), 0, "malformed update does not draw");
      await inject(page, clearFrame);
      // Explore the eastern room with a real Foundry viewer, then leave it behind.
      const relocate = x => page.evaluate(({ id, x }) => canvas.scene.tokens.get(id).update({ x: x * 100, y: 600 },
        { animate: false }), { id: tokens.Hero, x });
      await relocate(14);
      await waitStats(p, "s => !s.moving && s.mode === 'sight'");
      await settle(p);
      await relocate(4);
      await settle(p);
      const memory = await snapshot(p);
      await inject(page, { cursor: [14, 8, "base"] });
      await settle(p);
      assert.equal(delta(memory, await snapshot(p), hidden), 0, "passive cursor requires current sight");
      await inject(page, { halo: [14, 8, "base"] });
      await settle(p);
      assert.ok(delta(memory, await snapshot(p), hidden, 36) > 3, "deliberate marker accepts remembered ground");
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ "sight.enabled": false }), tokens.Hero);
      await waitStats(p, "s => s.mode === 'blank'");
      const blank = await snapshot(p);
      await inject(page, { halo: pxy, cursor: pxy, big: true });
      await settle(p);
      assert.equal(delta(blank, await snapshot(p), peer, 36), 0, "BLANK suppresses even explicit pointing");
      assert.doesNotMatch(JSON.stringify((await stageState(p)).stats), /peer|cursorPath|remotePath|halo|pingToken/i);
      await clear(page);
      await moveTo(p, peer);
      assert.ok((await frames(page)).every(f => !f.cursor && !f.path && !f.halo), "BLANK broadcasts no coordinates");
    }));
}

// Exercise the real authenticated activity stream without assuming client pointer visibility.
async function inject(page, data) {
  return page.evaluate(data => {
    globalThis.isomapEpoch ??= foundry.utils.randomID();
    globalThis.isomapSeq = (globalThis.isomapSeq ?? 0) + 1;
    game.user.broadcastActivity({ "foundry-isomap": { v: 1, epoch: isomapEpoch, seq: isomapSeq,
      sceneId: canvas.scene.id, levelId: canvas.level.id,
      cursor: null, big: false, halo: null, ping: null, path: null, ...data } });
  }, data);
}
