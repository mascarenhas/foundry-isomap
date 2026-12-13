import assert from "node:assert/strict";
import { join } from "./browser.mjs";
import { cellPoint, click, moveTo, waitStage, waitStats } from "./harness.mjs";

const HUD = ".isomap-token-hud:not([hidden])";
const COMBAT = `${HUD} button[data-action="combat"]`;

async function checkButton(page, active) {
  await page.waitForFunction(({ selector, active }) => {
    const btn = document.querySelector(selector);
    const label = game.i18n.localize(active ? "HUD.ExitCombat" : "HUD.EnterCombat");
    return btn && !btn.disabled && btn.classList.contains("active") === active
      && btn.getAttribute("aria-pressed") === String(active) && btn.title === label
      && btn.getAttribute("aria-label") === label && !!btn.querySelector("i.fa-solid.fa-swords");
  }, { selector: COMBAT, active });
}

async function members(page) {
  return page.evaluate(() => game.combats.viewed.combatants.map(c => c.tokenId).sort());
}

export async function runCombatTests({ run, browser, page, ids, reset }) {
  await run("58. Toggle Combat follows the viewed encounter, native owner permissions and controlled tokens", async () => {
    await reset({ globalLight: true });
    const { Hero, Goblin, Scout } = ids.tokens;
    // Scout is never delegated to a player. Put it in Hero's room before the player mounts
    // to test an actual visible, unowned hit rather than an empty click or a moving pawn.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 300, y: 500 }, { animate: false }), Scout);
    const { page: p, context } = await join(browser, "Player One");
    try {
      await waitStage(p, ids.iso);
      assert.equal(await page.evaluate(() => game.combats.size), 0);
      assert.equal(await p.evaluate(id => canvas.scene.tokens.get(id).isOwner, Scout), false);
      const unowned = await cellPoint(p, 3, 5, 16);
      await moveTo(p, unowned);
      await waitStats(p, `s => s.hoverToken === "${Scout}"`);
      await click(p, unowned, { button: "right" });
      assert.deepEqual(await p.locator(HUD).evaluateAll(nodes => nodes.map(el => el.dataset.tokenId)),
        [], "no HUD opens for a visible unowned token");
      for (const client of [p, page]) {
        await click(client, await cellPoint(client, 5, 5, 36), { button: "right" });
        await client.waitForSelector(`${HUD}[data-token-id="${Hero}"]`);
        await checkButton(client, false);
      }
      assert.equal(await p.locator(`${HUD} [data-action="visibility"]`).count(), 0);
      await p.click(COMBAT);
      await p.waitForFunction(() => [...document.querySelectorAll("#notifications .notification")]
        .some(n => n.textContent.includes(game.i18n.localize("COMBAT.NoneActive"))));
      assert.equal(await p.evaluate(() => game.combats.size), 0, "players cannot create the missing encounter");
      await checkButton(p, false);

      // A second click before the create settles must not start a second encounter.
      await page.click(`${HUD} [data-action="effects"]`);
      await page.locator(COMBAT).evaluate(b => { b.click(); b.click(); });
      await checkButton(page, true);
      await checkButton(p, true);
      assert.ok(await page.locator(`${HUD} [data-panel="effects"]`).isVisible());
      assert.deepEqual(await page.evaluate(() => ({
        count: game.combats.size,
        members: game.combats.viewed.combatants.map(c => [c.tokenId, c.sceneId, c.actorId, c.hidden]),
      })), { count: 1, members: [[Hero, ids.iso, ids.hero, false]] });
      await page.click(COMBAT);
      await checkButton(page, false);
      await checkButton(p, false);
      assert.deepEqual(await members(page), [], "removing the last combatant leaves the tracker intact");

      // Positive owner control: native API, then HUD leave and HUD join, checking both clients.
      assert.equal(await p.evaluate(id => canvas.scene.tokens.get(id).toggleCombatant(), Hero), true);
      await checkButton(page, true);
      await checkButton(p, true);
      await p.click(COMBAT);
      await checkButton(page, false);
      await checkButton(p, false);
      assert.deepEqual(await members(page), []);
      await p.click(COMBAT);
      await checkButton(page, true);
      await checkButton(p, true);
      assert.deepEqual(await members(page), [Hero]);
      await p.evaluate(id => canvas.scene.tokens.get(id).toggleCombatant(), Hero);
      await checkButton(page, false);

      // Hero is not selected. Already-in-combat Goblin must stay in when Hero joins;
      // hidden Scout must be added hidden, and all three must leave together.
      await page.evaluate(async ({ Goblin, Scout }) => {
        await canvas.scene.updateEmbeddedDocuments("Token", [
          { _id: Goblin, "sight.enabled": false }, { _id: Scout, "sight.enabled": false, hidden: true },
        ]);
        const goblin = canvas.scene.tokens.get(Goblin);
        await goblin.toggleCombatant();
        goblin.object.control({ releaseOthers: true });
        canvas.scene.tokens.get(Scout).object.control({ releaseOthers: false });
      }, ids.tokens);
      await waitStats(page, "s => s.controlled === 2 && s.mode === 'full'");
      assert.deepEqual(await members(page), [Goblin]);
      await page.click(COMBAT);
      await checkButton(page, true);
      assert.deepEqual(await members(page), [Hero, Goblin, Scout].sort());
      assert.equal(await page.evaluate(id => canvas.scene.tokens.get(id).combatant.hidden, Scout), true);
      await page.click(COMBAT);
      await checkButton(page, false);
      assert.deepEqual(await members(page), []);

      // Track a local encounter switch even without any Token or Combatant document update.
      const encounter = await page.evaluate(async id => {
        canvas.tokens.releaseAll();
        await canvas.scene.tokens.get(id).toggleCombatant();
        return game.combats.viewed.id;
      }, Hero);
      await checkButton(page, true);
      await page.evaluate(async () => {
        const combat = await foundry.documents.Combat.implementation.create({ active: false });
        await ui.combat.render({ combat });
      });
      await checkButton(page, false);
      await page.evaluate(id => ui.combat.render({ combat: game.combats.get(id) }).then(() => true), encounter);
      await checkButton(page, true);
      await page.evaluate(id => game.combats.get(id).delete().then(() => true), encounter);
      await checkButton(page, false);
    } finally {
      await context.close();
      await reset();
    }
  });
}
