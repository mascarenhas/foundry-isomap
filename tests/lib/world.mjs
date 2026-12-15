// The test world's content, created through Foundry's own document API from the Gamemaster's
// page: users, Actors, an isometric Scene on the sample bundle, and a plain Scene.
export const MODULE_ID = "foundry-isomap";
export const BUNDLE = "modules/foundry-isomap/maps/arcane-library.isomap.webp";
export const SPRITESHEET = "modules/foundry-isomap/tokens/kenney-adventurer.webp";

/** Enables the module in the world; returns whether the page must reload for it to load. */
export async function enableModule(page) {
  return page.evaluate(async id => {
    // A fresh world greets its Gamemaster with a tour (and a Scene of its own): marked as done.
    const welcome = game.tours.get("core.welcome");
    if (welcome && welcome.status !== foundry.nue.Tour.STATUS.COMPLETED) {
      const progress = foundry.utils.deepClone(game.settings.get("core", "tourProgress") ?? {});
      progress.core = { ...progress.core, welcome: welcome.steps.length };
      await game.settings.set("core", "tourProgress", progress);
      foundry.nue.Tour.activeTour?.exit();
      if (game.modules.get(id)?.active) return true;
    }
    if (game.modules.get(id)?.active) return false;
    const configuration = { ...game.settings.get("core", "moduleConfiguration"), [id]: true };
    await game.settings.set("core", "moduleConfiguration", configuration);
    return true;
  }, MODULE_ID);
}

/**
 * Replaces the world's Scenes, Actors and players. Tokens stand on cells of the sample map
 * (see tools/make_sample_map.titan for the floorplan). Returns the ids by name.
 */
export async function buildWorld(page) {
  return page.evaluate(async ({ MODULE_ID, BUNDLE, SPRITESHEET }) => {
    if (game.paused) await game.togglePause(false, { broadcast: true });
    foundry.nue.Tour.activeTour?.exit();
    await Scene.deleteDocuments(game.scenes.map(s => s.id));
    await Actor.deleteDocuments(game.actors.map(a => a.id));
    await User.deleteDocuments(game.users.filter(u => !u.isGM).map(u => u.id));
    const player = await User.create({ name: "Player One", role: CONST.USER_ROLES.PLAYER });
    const owned = { default: 0, [player.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER };
    const hero = await Actor.create({
      name: "Hero", type: "character", ownership: owned,
      prototypeToken: { name: "Hero", disposition: CONST.TOKEN_DISPOSITIONS.FRIENDLY, actorLink: true,
        sight: { enabled: true, range: 30 }, flags: { [MODULE_ID]: { spritesheet: SPRITESHEET } } },
    });
    await player.update({ character: hero.id });
    const goblin = await Actor.create({ name: "Goblin", type: "npc",
      prototypeToken: { name: "Goblin", disposition: CONST.TOKEN_DISPOSITIONS.HOSTILE } });
    const scout = await Actor.create({ name: "Scout", type: "npc",
      prototypeToken: { name: "Scout", disposition: CONST.TOKEN_DISPOSITIONS.NEUTRAL } });

    const iso = await Scene.create({
      name: "Arcane Library", navigation: true, tokenVision: true, padding: 0, width: 2400, height: 2400,
      grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: 5, units: "ft" },
      environment: { darknessLevel: 0.85, globalLight: { enabled: false } },
      levels: [{ name: "Ground", background: { src: `#${BUNDLE}` } }],
    });
    const plain = await Scene.create({
      name: "Plain", navigation: true, tokenVision: false, padding: 0, width: 1200, height: 800,
      grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: 5, units: "ft" },
      backgroundColor: "#335533",
    });
    await iso.activate();
    // On the Scene's own Level (not whatever Level the canvas showed when they were made).
    const level = iso.levels.contents[0].id;
    const cell = (x, y) => ({ x: x * 100, y: y * 100, level });
    const tokens = await iso.createEmbeddedDocuments("Token", [
      { ...(await hero.getTokenDocument(cell(5, 5))).toObject(), ...cell(5, 5) },
      { ...(await goblin.getTokenDocument(cell(3, 6))).toObject(), ...cell(3, 6),
        sight: { enabled: true, range: 15, angle: 120 }, rotation: 270 },
      { ...(await scout.getTokenDocument(cell(14, 4))).toObject(), ...cell(14, 4) },
    ]);
    return {
      player: player.id, hero: hero.id, goblin: goblin.id, scout: scout.id, iso: iso.id, plain: plain.id,
      tokens: Object.fromEntries(tokens.map(t => [t.name, t.id])),
    };
  }, { MODULE_ID, BUNDLE, SPRITESHEET });
}
