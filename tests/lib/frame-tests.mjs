import assert from "node:assert/strict";
import { join } from "./browser.mjs";
import { cellPoint, moveTo, settle, waitStage, waitStats } from "./harness.mjs";
import { decode, difference } from "./png.mjs";
import { MODULE_ID } from "./world.mjs";

// Titan captures the WebGL sinks when the image module is evaluated. Install before the first
// mount, in a dedicated browser context. Only count the renderer's 16k-quad sprite chunks
// (v1: 36 floats/quad, v2: 64 floats/quad), never PIXI, CUI, light fans, indices or the UBO.
function observeSprites() {
  if (sessionStorage.skipSpriteProbe) return;
  const proto = WebGL2RenderingContext.prototype;
  const { bufferSubData } = proto;
  const uploads = { count: 0, bytes: 0 };
  const V1_CHUNK = 16384 * 36 * 4;
  const V2_CHUNK = 16384 * 64 * 4;
  proto.bufferSubData = function (target, offset, data) {
    const result = bufferSubData.apply(this, arguments);
    // The SDK can fill a vertex buffer through a copy binding rather than ARRAY_BUFFER.
    // Read the allocation actually bound to the upload's target, not the draw binding.
    const size = this.canvas?.parentElement?.id === "isomap-stage"
      ? this.getBufferParameter(target, this.BUFFER_SIZE) : 0;
    if (size === V1_CHUNK || size === V2_CHUNK) {
      uploads.count++;
      uploads.bytes += data.byteLength;
    }
    return result;
  };
  globalThis.spriteProbe = { uploads, restore() {
    proto.bufferSubData = bufferSubData;
    sessionStorage.skipSpriteProbe = "1";
  } };
}

function sample(page) {
  return page.evaluate(id => {
    const { perf, view, stats } = game.modules.get(id).api.stage.state;
    return { ...perf, view, gesture: stats.gesture, gl: globalThis.spriteProbe.uploads };
  }, MODULE_ID);
}

// With flicker disabled the app sleeps. Drive fresh samples with real input, not a continuous
// diagnostic redraw. Under a held pan the tiny motion stays within the guard after the first miss.
async function advance(page, x, y, previous) {
  for (let n = 0; n < 10; n++) {
    await page.mouse.move(x + 1, y);
    await page.mouse.move(x, y);
    const p = await sample(page);
    if (p.spriteHits > previous.spriteHits && p.spriteUploads === p.gl.count) return p;
    await page.waitForTimeout(45);
  }
  assert.fail(`no new matching perf/GL sample: ${JSON.stringify(await sample(page))}`);
}

export async function runFrameTests({ run, browser, page, ids, reset }) {
  await run("57. world-space sprite batch reuses VBOs within a pan and redraws changed geometry", async () => {
    await reset({ globalLight: true });
    const name = "Sprite Observer";
    const user = await page.evaluate(async name => (await User.create({ name, role: CONST.USER_ROLES.GAMEMASTER })).id, name);
    let gm;
    try {
      gm = await join(browser, name, { init: observeSprites });
      const client = gm.page;
      await waitStage(client, ids.iso);
      await client.evaluate(async id => {
        canvas.tokens.releaseAll();
        await game.settings.set(id, "flicker", false);
        await game.settings.set(id, "perfMetrics", true);
      }, MODULE_ID);
      await client.waitForFunction(id => game.modules.get(id).api.stage.state.perf?.spriteUploads > 0, MODULE_ID);
      const home = await cellPoint(client, 5, 5, 36);
      await moveTo(client, home);
      await waitStats(client, `s => s.hoverToken === "${ids.tokens.Hero}"`);
      const start = await advance(client, home.x, home.y, await sample(client));
      assert.ok(start.gl.bytes > 0 && start.spriteEmits === start.spriteUploads, "nonempty batches hit the GPU");
      const x = Math.round(home.x), y = Math.round(home.y);
      await client.mouse.down({ button: "middle" });
      try {
        await client.mouse.move(x + 32, y, { steps: 12 });
        await waitStats(client, "s => s.gesture === 2");
        const first = await advance(client, x + 32, y, start);
        const a = decode(await client.screenshot());
        await client.mouse.move(x + 60, y, { steps: 12 });
        const nearby = await advance(client, x + 60, y, first);
        const b = decode(await client.screenshot());
        assert.ok(Math.abs(nearby.view.camX - first.view.camX) * first.view.zoom > 20);
        assert.ok(difference(a, b, 300, 200, 1100, 650) > 1, "the projected picture really panned");
        assert.equal(nearby.spriteEmits, first.spriteEmits);
        assert.equal(nearby.spriteUploads, first.spriteUploads);
        assert.deepEqual(nearby.gl, first.gl, "moving inside the padded rect reused the sprite buffer");
        await client.mouse.move(x + 260, y, { steps: 12 });
        const beyond = await advance(client, x + 260, y, nearby);
        assert.ok(beyond.spriteEmits > nearby.spriteEmits && beyond.gl.bytes > nearby.gl.bytes,
          "leaving the padded rect refreshed both the CPU layout and GPU buffer");
        // At a fixed camera force a cold batch with the same appearance (no selection or vision).
        const padded = decode(await client.screenshot());
        const cutaway = await client.evaluate(id => game.settings.get(id, "cutaway"), MODULE_ID);
        await client.evaluate(([id, on]) => game.settings.set(id, "cutaway", !on), [MODULE_ID, cutaway]);
        await client.waitForFunction(n => globalThis.spriteProbe.uploads.count > n, beyond.gl.count);
        await settle(client);
        const exact = decode(await client.screenshot());
        assert.equal(difference(padded, exact, 280, 180, 1120, 690), 0, "guard and exact-rect pixels agree");
      } finally {
        await client.mouse.up({ button: "middle" });
      }
      await settle(client);
      await moveTo(client, home);
      await waitStats(client, `s => s.hoverToken !== "${ids.tokens.Hero}"`);
      const old = await sample(client);
      await moveTo(client, await cellPoint(client, 5, 5, 36));
      await waitStats(client, `s => s.hoverToken === "${ids.tokens.Hero}"`);
      const hover = await sample(client);
      assert.ok(hover.gl.count > old.gl.count, "picking uses the moved figure and redraws its hover");
      await client.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), ids.tokens.Hero);
      await waitStats(client, "s => s.mode === 'sight' && s.controlled === 1");
      await settle(client);
      const selected = await sample(client);
      assert.ok(selected.gl.count > hover.gl.count, "sight and selection invalidate geometry");
      await client.evaluate(id => canvas.scene.update({
        [`flags.${id}.doorStates.${canvas.level.id}.library`]: "open",
      }), MODULE_ID);
      await waitStats(client, "s => s.doors.library === 'open'");
      assert.ok((await sample(client)).gl.count > selected.gl.count, "a changed door invalidates the batch");
    } finally {
      try {
        if (gm) {
          await gm.page.evaluate(() => globalThis.spriteProbe.restore());
          // The captured sink is module-local: a fresh document drops it too.
          await gm.page.reload();
          await gm.page.waitForFunction(() => globalThis.game?.ready);
          await waitStage(gm.page, ids.iso);
        }
      } finally {
        await gm?.context.close();
        await page.evaluate(id => game.users.get(id).delete(), user);
        await reset();
      }
    }
  });

  await run("57b. per-sprite mipmap selection keeps level 1 at Medium tactical zoom and for 2x2 tokens", async () => {
    await reset({ globalLight: true });
    // Observe WebGL2 texture allocations and unit-0 bindings during indexed sprite draws.
    function observeMips() {
      if (sessionStorage.skipMipProbe) return;
      const proto = WebGL2RenderingContext.prototype;
      const { texImage2D, texStorage2D, activeTexture, bindTexture, drawElements } = proto;
      const texInfo = new WeakMap();
      const unit0 = new WeakMap();
      const activeUnit = new WeakMap();
      const drawn = new Map();
      const recordAlloc = (gl, tex, w, h) => {
        if (gl.canvas?.parentElement?.id !== "isomap-stage" || !tex) return;
        texInfo.set(tex, { w, h });
      };
      proto.activeTexture = function (unit) {
        activeUnit.set(this, unit);
        return activeTexture.apply(this, arguments);
      };
      proto.bindTexture = function (target, tex) {
        if (target === this.TEXTURE_2D && (activeUnit.get(this) ?? this.TEXTURE0) === this.TEXTURE0) {
          unit0.set(this, tex);
        }
        return bindTexture.apply(this, arguments);
      };
      proto.texImage2D = function (target, level, internalformat, w, h) {
        if (target === this.TEXTURE_2D && level === 0 && typeof w === "number" && typeof h === "number") {
          recordAlloc(this, unit0.get(this), w, h);
        }
        return texImage2D.apply(this, arguments);
      };
      proto.texStorage2D = function (target, levels, internalformat, w, h) {
        if (target === this.TEXTURE_2D && typeof w === "number" && typeof h === "number") {
          recordAlloc(this, unit0.get(this), w, h);
        }
        return texStorage2D.apply(this, arguments);
      };
      proto.drawElements = function (mode, count) {
        if (this.canvas?.parentElement?.id === "isomap-stage" && count > 0) {
          const tex = unit0.get(this);
          const info = tex && texInfo.get(tex);
          if (info && info.w >= 64) {
            const key = `${info.w}x${info.h}`;
            drawn.set(key, (drawn.get(key) ?? 0) + count);
          }
        }
        return drawElements.apply(this, arguments);
      };
      globalThis.mipProbe = {
        clear() { drawn.clear(); },
        snapshot() { return Object.fromEntries(drawn.entries()); },
        restore() {
          proto.texImage2D = texImage2D;
          proto.texStorage2D = texStorage2D;
          proto.activeTexture = activeTexture;
          proto.bindTexture = bindTexture;
          proto.drawElements = drawElements;
          sessionStorage.skipMipProbe = "1";
        },
      };
    }

    const name = "Mip Observer";
    const user = await page.evaluate(async name => (await User.create({ name, role: CONST.USER_ROLES.GAMEMASTER })).id, name);
    let gm;
    try {
      gm = await join(browser, name, { init: observeMips });
      const client = gm.page;
      await waitStage(client, ids.iso);
      await client.evaluate(async id => {
        canvas.tokens.releaseAll();
        await game.settings.set(id, "graphicsQuality", "medium");
        await game.settings.set(id, "flicker", false);
      }, MODULE_ID);
      await settle(client);
      const mapInfo = await client.evaluate(id => game.modules.get(id).api.stage.state.map, MODULE_ID);
      const mapFull = `${mapInfo.atlasWidth}x${mapInfo.atlasHeight}`;
      const mapHalf = `${mapInfo.atlasWidth >> 1}x${mapInfo.atlasHeight >> 1}`;

      const probeAtZoom = async (targetZoom) => {
        const home = await cellPoint(client, 5, 5, 36);
        await moveTo(client, home);
        for (let step = 0; step < 30; step++) {
          const cur = (await client.evaluate(id => game.modules.get(id).api.stage.state.view.zoom, MODULE_ID));
          if (Math.abs(cur - targetZoom) <= 0.04) break;
          await client.mouse.wheel(0, cur < targetZoom ? -120 : 120);
          await client.waitForTimeout(60);
        }
        await settle(client);
        await client.evaluate(() => globalThis.mipProbe.clear());
        // Trigger one fresh frame without changing zoom.
        await client.mouse.move(home.x + 1, home.y);
        await client.mouse.move(home.x, home.y);
        await client.waitForTimeout(140);
        const view = await client.evaluate(id => game.modules.get(id).api.stage.state.view, MODULE_ID);
        const drawn = await client.evaluate(() => globalThis.mipProbe.snapshot());
        return { zoom: view.zoom, drawn };
      };

      // 1. Medium quality tactical zoom (~0.62, strictly inside (0.5, 0.75)): must stay on level 1!
      const tac = await probeAtZoom(0.62);
      assert.ok(tac.zoom > 0.52 && tac.zoom < 0.74, `expected zoom in (0.52, 0.74), got ${tac.zoom}`);
      assert.ok(tac.drawn[mapFull] > 0, `Medium tactical zoom ${tac.zoom} must draw map at level 1 (${mapFull}), got ${JSON.stringify(tac.drawn)}`);
      assert.equal(tac.drawn[mapHalf] ?? 0, 0, `Medium tactical zoom ${tac.zoom} must not drop map to level 2 (${mapHalf})`);

      // Capture the 1x1 token's full level-1 atlas key (distinct from mapFull).
      const sheetFull = Object.keys(tac.drawn).find(k => k !== mapFull && k !== mapHalf);
      assert.ok(sheetFull, `expected Hero spritesheet texture draw at zoom ${tac.zoom}, got ${JSON.stringify(tac.drawn)}`);

      // 2. Make Hero 2x2 and zoom out to ~0.38: map (scale 0.38 <= 0.5) drops to level 2 (mapHalf),
      //    while the 2x2 Hero (effective scale 0.76 > 0.5) MUST stay on full-resolution level 1 (sheetFull)!
      await page.evaluate(tid => canvas.scene.tokens.get(tid).update({ width: 2, height: 2 }), ids.tokens.Hero);
      await settle(client);
      const wide = await probeAtZoom(0.38);
      assert.ok(wide.zoom > 0.28 && wide.zoom < 0.48, `expected zoom in (0.28, 0.48), got ${wide.zoom}`);
      assert.ok(wide.drawn[mapHalf] > 0, `zoom ${wide.zoom} should draw map at level 2 (${mapHalf}), got ${JSON.stringify(wide.drawn)}`);
      assert.ok(wide.drawn[sheetFull] > 0, `2x2 token at zoom ${wide.zoom} (eff ${(wide.zoom * 2).toFixed(2)}) must stay on level 1 (${sheetFull}), got ${JSON.stringify(wide.drawn)}`);
    } finally {
      try {
        await page.evaluate(tid => canvas.scene.tokens.get(tid).update({ width: 1, height: 1 }), ids.tokens.Hero);
        if (gm) {
          await gm.page.evaluate(() => globalThis.mipProbe.restore());
          await gm.page.reload();
          await gm.page.waitForFunction(() => globalThis.game?.ready);
          await waitStage(gm.page, ids.iso);
        }
      } finally {
        await gm?.context.close();
        await page.evaluate(id => game.users.get(id).delete(), user);
        await reset();
      }
    }
  });
}
