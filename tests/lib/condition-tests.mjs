import assert from "node:assert/strict";
import { join } from "./browser.mjs";
import { cellPoint, click, settle, stageState, waitStage, waitStats } from "./harness.mjs";
import { count, decode } from "./png.mjs";

async function frameHero(page) {
  await page.evaluate(() => game.settings.set("foundry-isomap", "flicker", false));
  const pos = await cellPoint(page, 5, 5);
  await page.mouse.move(pos.x, pos.y);
  for (let i = 0; i < 5; i++) {
    await page.mouse.wheel(0, -120);
    await page.waitForTimeout(40);
  }
  await page.mouse.move(720, 860);
  await settle(page);
  const feet = await cellPoint(page, 5, 5);
  const { zoom } = (await stageState(page)).view;
  // The Kenney sheet uses a (31,72) anchor. Probe the actual SVG pixels, not
  // just the document hook, backing rectangle or statistics of a loaded URL.
  const side = Math.ceil(Math.max(14, Math.min(22, 18 * zoom)));
  return { x: Math.round(feet.x - 31 * zoom), y: Math.round(feet.y - 72 * zoom), width: side, height: side };
}

async function badge(page, clip, active, isInk = ([r, g, b]) => r > 213 && g > 213 && b > 213) {
  let pixels;
  for (let i = 0; i < 20; i++) {
    const img = decode(await page.screenshot({ clip }));
    pixels = count(img, 1, 1, img.width - 1, img.height - 1, isInk);
    if (active ? pixels > 6 : pixels <= 2) return;
    await page.waitForTimeout(45);
  }
  assert.fail(`expected icon ${active ? "present" : "absent"}; ${pixels} matching pixels in ${JSON.stringify(clip)}`);
}

export async function runConditionTests({ run, browser, page, ids, reset }) {
  await run("63. Player blindness and burrow preserve the HUD, synchronize actual linked and synthetic badges", async () => {
    await reset({ globalLight: true });
    const id = ids.tokens.Hero;
    const sibling = await page.evaluate(async id => {
      const t = canvas.scene.tokens.get(id);
      await t.update({ actorLink: true });
      const other = await t.actor.getTokenDocument({ x: 700, y: 500, level: t._source.level });
      const [created] = await canvas.scene.createEmbeddedDocuments("Token", [
        { ...other.toObject(), actorLink: true, x: 700, y: 500, sight: { enabled: false } },
      ]);
      return created.id;
    }, id);
    const { context, page: player } = await join(browser, "Player One");
    try {
      await waitStage(player, ids.iso);
      await player.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), id);
      await waitStats(player, "s=>s.controlled===1 && s.mode==='sight'");
      const gmBox = await frameHero(page), playerBox = await frameHero(player);
      const hud = `.isomap-token-hud[data-token-id="${id}"]:not([hidden])`;
      const open = async () => {
        await click(player, await cellPoint(player, 5, 5, 36), { button: "right" });
        await player.click(`${hud} [data-action="effects"]`);
      };
      const close = async () => {
        await player.keyboard.press("Escape");
        await player.waitForSelector(hud, { state: "hidden" });
      };
      await badge(page, gmBox, false);
      for (const linked of [true, false]) {
        if (!linked) await page.evaluate(id => canvas.scene.tokens.get(id).update({ actorLink: false }), id);
        await player.waitForFunction(({ id, linked }) => {
          const t = canvas.scene.tokens.get(id);
          return t.actorLink === linked && t.actor.isToken === !linked;
        }, { id, linked });
        await player.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), id);
        for (const status of ["burrow", "blind"]) {
          await open();
          const btn = `${hud} button[data-status-id="${status}"]`;
          // Prior play may have left genuine explored fog for this user. Blindness
          // must not add to it or display the map, not erase that history.
          const explored = (await stageState(player)).stats.explored;
          await player.click(btn);
          await waitStats(player, "s=>s.mode==='blank' && !s.viewers");
          const stats = (await stageState(player)).stats;
          assert.ok(stats.shown.includes(id) && !stats.shown.includes(ids.tokens.Goblin));
          assert.equal(stats.explored, explored, "no new exploration while blind");
          const ground = await cellPoint(player, 5, 6);
          const blank = decode(await player.screenshot({ clip: {
            x: Math.round(ground.x) - 3, y: Math.round(ground.y) - 3, width: 7, height: 7,
          } }));
          assert.equal(count(blank, 0, 0, 7, 7, ([r, g, b]) => r + g + b > 0), 0,
            "even previously seen ground remains black");
          await player.waitForSelector(`${btn}[aria-pressed=true]`);
          await page.waitForFunction(({ id, status }) => canvas.scene.tokens.get(id).actor.statuses.has(status), { id, status });
          assert.equal(await page.evaluate(({ sibling, status }) => canvas.scene.tokens.get(sibling).actor.statuses.has(status),
            { sibling, status }), linked, "only a linked write affects another linked token");
          await badge(page, gmBox, true);
          await badge(player, playerBox, true);
          if (status === "burrow") {
            await close();
            await open();
            await player.waitForSelector(`${btn}[aria-pressed=true]`);
          }
          await player.click(btn);
          await waitStats(player, "s=>s.mode==='sight' && s.viewers===1");
          await player.waitForSelector(`${btn}[aria-pressed=false]`);
          await page.waitForFunction(({ id, status }) => !canvas.scene.tokens.get(id).actor.statuses.has(status), { id, status });
          await badge(page, gmBox, false);
          await close();
        }
      }
      // A live tint mutation must redraw the remote icon even with an unchanged URL,
      // visibility and ordered figure IDs. No movement or explicit GM refresh between frames.
      const key = await player.evaluate(async id => {
        const [e] = await canvas.scene.tokens.get(id).actor.createEmbeddedDocuments("ActiveEffect", [{
          name: "Probe", img: "icons/svg/fire.svg", showIcon: CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS, tint: "#00ffff",
        }]);
        return e.id;
      }, id);
      const cyan = ([r, g, b]) => r < 80 && g > 160 && b > 160;
      const pink = ([r, g, b]) => r > 160 && g < 80 && b > 160;
      await badge(page, gmBox, true, cyan);
      await player.evaluate(({ id, key }) => canvas.scene.tokens.get(id).actor.effects.get(key).update({ tint: "#ff00ff" }), { id, key });
      await badge(page, gmBox, true, pink);
      await player.evaluate(({ id, key }) => canvas.scene.tokens.get(id).actor.deleteEmbeddedDocuments("ActiveEffect", [key]), { id, key });
      await badge(page, gmBox, false, pink);
    } finally {
      await context.close();
      await page.evaluate(async ({ id, sibling }) => {
        await canvas.scene.deleteEmbeddedDocuments("Token", [sibling]);
        await canvas.scene.tokens.get(id).update({ actorLink: true });
      }, { id, sibling });
      await reset();
    }
  });
}
