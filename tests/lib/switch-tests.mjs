import assert from "node:assert/strict";
import { join } from "./browser.mjs";
import { altClick, cellPoint, click, controlled, moveTo, sceneFlags, settle, stageState, viewScene,
  waitStage, waitStats, withAlt } from "./harness.mjs";
import { decode, difference } from "./png.mjs";
import { switchFixture } from "./v2-fixtures.mjs";
import { sceneHarness } from "./v2-tests.mjs";

const LEVER = '.isomap-feature-row input[data-feature-id="lift"]';
const SWITCHES = '#scene-controls button.tool[data-tool="mapFeatures"]';
const shot = async page => decode(await page.screenshot());
const ask = (page, data) => page.evaluate(request =>
  game.users.activeGM.query("foundry-isomap.mapAction", request), data);

async function markerDelta(page, pt) {
  await moveTo(page, pt);
  await settle(page);
  const before = await shot(page);
  return withAlt(page, async () => {
    await settle(page);
    const after = await shot(page);
    return difference(before, after, pt.x - 7, pt.y - 7, pt.x + 7, pt.y + 7);
  });
}

export async function runSwitchTests({ run, browser, page, ids, reset }) {
  await run("66. Alt-click switches share only the authored Level feature or secret, with GM authority", async () => {
    await reset({ globalLight: true });
    const relPath = "isomap-tests/switch-controls.zip";
    await sceneHarness(page, ids)({
      name: "Switch controls", bundle: switchFixture(), relPath, cols: 12, rows: 10,
      tokens: [{ key: "Hero", x: 4, y: 4, actorId: ids.hero, sheet: "" }],
      extraLevels: [{ name: "Other", relPath, bottom: 40, top: 80 }],
    }, async ({ sceneId, levelId, levelIds, tokens }) => {
      const { context, page: p } = await join(browser, "Player One");
      const intent = { op: "switch", id: "lever", expected: false, scene: sceneId, levelId };
      try {
        await viewScene(p, sceneId);
        await waitStage(p, sceneId);
        await waitStats(p, "s => s.mode === 'sight'");
        const forbidden = { ok: false, code: "denied" };
        const untouched = await sceneFlags(page);
        for (const extra of [{}, { id: "panel", expected: "secret" }, { id: "bogus" },
          { user: await page.evaluate(() => game.user.id), gm: true, target: "bank", keys: [levelId, "bank"] }]) {
          assert.deepEqual(await ask(p, { ...intent, ...extra }), forbidden, "player cannot operate or enumerate switches");
        }
        assert.deepEqual(await ask(page, { ...intent, id: "absent" }), forbidden);
        assert.deepEqual(await ask(page, { ...intent, bundleSrc: "#unmounted.zip" }), forbidden);
        assert.deepEqual(await ask(page, { ...intent, levelId: "missing" }), forbidden);
        const pp = await cellPoint(p, 3, 6);
        assert.equal(await markerDelta(p, pp), 0, "player Alt never reveals a marker on empty floor");
        await withAlt(p, async () => {
          await moveTo(p, pp);
          const state = await stageState(p);
          assert.equal(state.stats.hoverDoor, "");
          assert.notEqual(state.stats.cursor, "pointer");
          assert.doesNotMatch(JSON.stringify(state), /floorLever|hoverSwitch|switchCount/);
          await click(p, pp);
        });
        assert.deepEqual(await sceneFlags(page), untouched);
        const lever = await cellPoint(page, 4, 4);
        const panel = await cellPoint(page, 8, 6, 64);
        assert.ok(await markerDelta(page, await cellPoint(page, 3, 6)) > 4, "GM sees a marker only with Alt");
        await altClick(page, panel);
        assert.equal((await stageState(page)).stats.doors.vent, "secret", "no suspended switch on missing deck");
        await click(page, await cellPoint(page, 4, 4, 14));
        await waitStats(page, "s => s.controlled === 1");
        assert.deepEqual(await controlled(page), ["Hero"]);
        assert.equal((await sceneFlags(page)).features[levelId]?.lift, undefined, "ordinary click selects, never switches");
        await page.evaluate(() => canvas.tokens.releaseAll());
        await settle(page);
        await altClick(page, lever);
        await page.waitForFunction(level => canvas.scene.flags["foundry-isomap"]?.features?.[level]?.lift === true, levelId);
        await settle(page);
        assert.equal((await stageState(page)).stats.doors.gate, "closed", "switch before door on left click");
        assert.equal((await sceneFlags(page)).features[levelIds[1]], undefined);
        assert.equal((await ask(page, intent)).code, "stale");
        await page.click(SWITCHES);
        await page.waitForSelector(LEVER);
        assert.equal(await page.isChecked(LEVER), true, "dialog reflects the on-map lever");
        await page.uncheck(LEVER);
        await page.waitForFunction(level => canvas.scene.flags["foundry-isomap"]?.features?.[level]?.lift === undefined, levelId);
        await page.evaluate(() => foundry.applications.instances.get("isomap-map-features").close({ animate: false }));
        await settle(page);
        const replies = await Promise.all([ask(page, { ...intent, feature: "bank", state: "open" }), ask(page, intent)]);
        assert.equal(replies.filter(r => r.ok).length, 1, "only one concurrent toggle may use the same observation");
        assert.equal(replies.filter(r => r.code === "stale").length, 1);
        assert.deepEqual((await sceneFlags(page)).features[levelId], { lift: true }, "only policy target was changed");
        await settle(page);
        await altClick(page, panel);
        await waitStats(p, "s => s.doors.vent === 'closed'");
        await altClick(page, await cellPoint(page, 8, 4, 24));
        await waitStats(page, "s => s.doors.vent === 'open'");
        await altClick(page, panel);
        await waitStats(page, "s => s.doors.vent === 'secret'");
        await waitStats(p, "s => !('vent' in s.doors)");
        assert.equal((await sceneFlags(page)).doorStates[levelId]?.vent, undefined);
        await altClick(page, await cellPoint(page, 4, 4, 20), { button: "right" });
        await waitStats(page, "s => s.doors.gate === 'locked'");
        assert.equal((await sceneFlags(page)).features[levelId].lift, true, "Alt-right still controls the door");
        const old = await page.evaluate(id => canvas.scene.tokens.get(id).x, tokens.Hero);
        assert.equal(old, 400);
        await viewScene(page, ids.plain);
        const second = { ...intent, levelId: levelIds[1] };
        assert.equal((await ask(page, second)).ok, true, "uncached off-scene Level policy");
        assert.equal((await ask(page, { ...second, expected: true })).ok, true, "return to the authored default");
        const final = await sceneFlags(page, sceneId);
        assert.equal(final.features[levelId].lift, true);
        assert.equal(final.features[levelIds[1]]?.lift, undefined);
      } finally {
        await context.close();
      }
    });
  });
}
