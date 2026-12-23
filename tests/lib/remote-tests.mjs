import assert from "node:assert/strict";
import { join } from "./browser.mjs";
import { cellPoint, settle, stageState, viewScene, waitStage } from "./harness.mjs";
import { count, decode, difference, mean } from "./png.mjs";
import { stackedDungeonFixture } from "./v2-fixtures.mjs";
import { sceneHarness } from "./v2-tests.mjs";
import { MODULE_ID } from "./world.mjs";

/** Stands in for the REST API module and its connection; `make test-relay` uses the real ones. */
export const connect = page => page.evaluate(() => {
  const handlers = new Map(), waiting = new Map();
  let sequence = 0;
  const manager = {
    onMessageType: (type, handler) => handlers.set(type, handler),
    send: reply => waiting.get(reply.requestId)(reply),
  };
  globalThis.isomapRelay = {
    handlers,
    ask: (type, request) => new Promise(resolve => {
      const requestId = `request-${++sequence}`;
      waiting.set(requestId, resolve);
      handlers.get(type)({ ...request, type, requestId }, { socketManager: manager });
    }),
  };
  game.modules.set("foundry-rest-api", { api: { isRelayConnected: () => true, getWebSocketManager: () => manager } });
  Hooks.callAll("foundry-rest-api.relayConnected", "test");
  return [...handlers.keys()].sort();
});

const pixels = reply => decode(Buffer.from(reply.imageData.split(",")[1], "base64"));

export async function runRemoteTests({ run, browser, page, ids, reset }) {
  const T = ids.tokens;
  const ask = (type, request = {}) => page.evaluate(([type, request]) => isomapRelay.ask(type, request), [type, request]);
  const view = request => ask("isomap-view", request);
  const image = request => ask("isomap-image", request);
  const uuid = name => `Scene.${ids.iso}.Token.${T[name]}`;
  const disconnect = () => page.evaluate(() => {
    game.modules.delete("foundry-rest-api");
    delete globalThis.isomapRelay;
  });

  await run("74a. a relay moves the Gamemaster's isometric view and selection, and every reply is already on screen", async () => {
    await reset({ globalLight: true });
    await page.evaluate(module => game.settings.set(module, "flicker", false), MODULE_ID);
    assert.deepEqual(await connect(page), ["isomap-image", "isomap-view"]);
    try {
      const { data: start, type } = await view();
      assert.equal(type, "isomap-view-result");
      assert.deepEqual([start.sceneId, start.columns, start.rows, start.selected, start.width],
        [ids.iso, 24, 24, [], (await stageState(page)).view.width]);

      const { data: framed } = await view({ tokens: [uuid("Hero")] });
      assert.ok(Math.abs(framed.cellX - 5) < 0.01 && Math.abs(framed.cellY - 5) < 0.01, "the Token's cell is at the center");
      assert.ok(framed.zoom > start.zoom && framed.zoom <= 1.5, `with surroundings (${framed.zoom})`);
      // The picture taken right after the reply shows that view, and the same map as the screen.
      const hero = pixels(await image());
      const screen = decode(await page.screenshot());
      const [cx, cy] = [hero.width / 2, hero.height / 2];
      assert.deepEqual([hero.width, hero.height], [screen.width, screen.height]);
      assert.ok(difference(hero, screen, cx - 120, cy - 120, cx + 120, cy + 120) < 1, "same pixels as on screen");
      const both = (await view({ tokens: [uuid("Hero"), T.Scout] })).data;
      assert.ok(both.zoom < framed.zoom && both.cellX > 5 && both.cellX < 14, "several Tokens fit together");
      const moved = pixels(await image());
      assert.ok(difference(hero, moved, cx - 120, cy - 120, cx + 120, cy + 120) > 5, "the next picture shows the next view");

      const { data: centered } = await view({ cellX: 14, cellY: 6, zoom: 99 });
      assert.deepEqual([Math.round(centered.cellX), Math.round(centered.cellY), centered.zoom], [14, 6, 3], "the zoom is clamped");
      const { data: fitted } = await view({ fit: true });
      assert.ok(Math.abs(fitted.zoom - start.zoom) < 1e-3);

      assert.deepEqual((await view({ select: [uuid("Hero"), uuid("Goblin")] })).data.selected.sort(),
        [uuid("Hero"), uuid("Goblin")].sort());
      assert.equal((await stageState(page)).stats.controlled, 2, "the renderer has drawn the selection");
      assert.deepEqual((await view({ select: [] })).data.selected, []);

      // A refused request changes nothing, whatever else it asked for.
      const before = (await view()).data;
      for (const [bad, message] of [
        [{ select: [uuid("Hero")], tokens: ["Scene.x.Token.y"] }, /No such Token/],
        [{ select: [uuid("Hero")], surface: "moon" }, /No such surface/],
        [{ select: [uuid("Hero")], fit: true, tokens: [uuid("Hero")] }, /only one/],
        [{ select: [uuid("Hero")], cellX: 4 }, /both/],
        [{ select: [uuid("Hero")], zoom: -1 }, /positive/],
        [{ select: "Hero" }, /array/],
      ]) {
        const reply = await view(bad);
        assert.match(reply.error, message);
        assert.equal(reply.data, undefined);
      }
      assert.deepEqual((await view()).data, before);
    } finally {
      await disconnect();
      await page.evaluate(module => game.settings.set(module, "flicker", true), MODULE_ID);
    }
  });

  await run("74b. relay pictures: never a cleared canvas, format, size limit, decks, Scene switches and clear refusals", async () => {
    await reset({ globalLight: true });
    await page.evaluate(module => game.settings.set(module, "flicker", false), MODULE_ID);
    await connect(page);
    try {
      // A still map draws nothing on its own, and its canvas reads as empty between frames.
      const lit = [];
      for (let i = 0; i < 12; i++) {
        const picture = pixels(await image());
        lit.push(count(picture, 0, 0, picture.width, picture.height, ([r, g, b]) => r + g + b > 60));
        await page.waitForTimeout(40 * (i % 4));
      }
      assert.ok(lit[0] > 20000 && lit.every(n => n === lit[0]), `every picture is whole (${lit})`);

      const small = await image({ format: "jpeg", quality: 0.5, width: 640 });
      assert.match(small.imageData, /^data:image\/jpeg;base64,/);
      assert.deepEqual([small.mimeType, small.width, small.height], ["image/jpeg", 640, Math.round(640 * 900 / 1440)]);
      assert.match((await image({ format: "gif" })).error, /png, jpeg or base64/);
      const large = await page.evaluate(async () => {
        const real = OffscreenCanvas.prototype.convertToBlob;
        OffscreenCanvas.prototype.convertToBlob = async () => new Blob([new Uint8Array(13 * 1024 * 1024)]);
        try {
          return await isomapRelay.ask("isomap-image", {});
        } finally {
          OffscreenCanvas.prototype.convertToBlob = real;
        }
      });
      assert.match(large.error, /too large/);
      assert.equal(large.imageData, undefined);

      const hidden = await page.evaluate(async () => {
        Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
        try {
          return await isomapRelay.ask("isomap-image", {});
        } finally {
          delete document.hidden;
        }
      });
      assert.match(hidden.error, /background/);

      await viewScene(page, ids.plain);
      const started = Date.now();
      assert.match((await image()).error, /not an isometric map/);
      assert.match((await view({ fit: true })).error, /not an isometric map/);
      assert.ok(Date.now() - started < 2000, "an ordinary Scene is refused at once");

      // A request that follows a Scene switch waits for the map to appear.
      const switched = await page.evaluate(async id => {
        void game.scenes.get(id).view();
        await new Promise(resolve => setTimeout(resolve, 20));
        return isomapRelay.ask("isomap-view", { fit: true });
      }, ids.iso);
      assert.equal(switched.data?.sceneId, ids.iso, switched.error);

      await sceneHarness(page, ids)({
        name: "Relay Decks", bundle: stackedDungeonFixture(), relPath: "isomap-tests/relay-stacked.zip",
        cols: 16, rows: 14, gridDistance: 2, gridUnits: "m", levelBase: 10, levelTop: 30, globalLight: true, tokens: [],
      }, async () => {
        const { data: top } = await view({ cellX: 7, cellY: 6, zoom: 1, surface: "" });
        assert.deepEqual([top.surface, top.surfaces], ["", ["", "base", "catwalk", "upperWalk"]]);
        const deck = pixels(await image());
        assert.equal((await view({ surface: "base" })).data.surface, "base");
        const below = pixels(await image());
        const p = await cellPoint(page, 7, 6, 96);
        assert.notDeepEqual(mean(deck, p.x, p.y).map(Math.round), mean(below, p.x, p.y).map(Math.round), "the deck is hidden");
        await view({ surface: "" });
      });
    } finally {
      await disconnect();
      await page.evaluate(module => game.settings.set(module, "flicker", true), MODULE_ID);
    }
    await settle(page);

    const { context, page: p } = await join(browser, "Player One");
    try {
      await waitStage(p, ids.iso);
      assert.deepEqual(await connect(p), [], "a player's browser answers nothing");
    } finally {
      await context.close();
    }
  });
}
