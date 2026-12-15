// Unified OPFS Atlas Cache, Preload-Before-Ready, Fallback & Privacy Tests (Tests 45–50).
// Covers native codec/LRU unit gate (`tests/cache_unit_test.titan`) plus real Foundry V14.369
// + HW-GPU Chromium E2E tests for v1/v2 warm hits, content invalidation, bloodsplat tiers 1..3,
// bounded 2,250 ms preload timeout/late arrival/404/abort, concurrent same-context tabs,
// --policy isolation, worker GET/boot, fallback resilience, and Player One privacy.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { base, join } from "./browser.mjs";
import {
  cellPoint, notifications, settle, stageState, viewScene, waitStage, waitStats,
} from "./harness.mjs";
import { count, decode as decodeShot, difference } from "./png.mjs";
import { diamondSized, mapBundle, publish, spritesheet, v2Bundle } from "./bundle.mjs";
import { dataPath, repo } from "./foundry-data.mjs";
import { sharedTilesheetFixture } from "./v2-fixtures.mjs";
import { MODULE_ID, SPRITESHEET } from "./world.mjs";

const GM_ONLY_CACHE_KEYS = [
  "sheetCacheHits",
  "sheetCacheMisses",
  "mapCacheHits",
  "mapCacheMisses",
  "bloodCacheHits",
  "bloodCacheMisses",
  "cacheWrites",
  "cachePending",
  "cacheBytes",
  "sheetPreloadTimedOut",
  "initialSheetPending",
];

function titanEnv() {
  const home = os.homedir();
  const extra = [`${home}/.local/titan/bin`, "/home/linuxbrew/.linuxbrew/bin"];
  const curPath = process.env.PATH ?? "";
  const fullPath = [...extra.filter(p => !curPath.split(":").includes(p)), curPath].filter(Boolean).join(":");
  const env = { ...process.env, PATH: fullPath };
  if (!env.TITAN_NODE && fs.existsSync("/home/linuxbrew/.linuxbrew/bin/node")) {
    env.TITAN_NODE = "/home/linuxbrew/.linuxbrew/bin/node";
  }
  if (!env.WASI_SDK_PATH && fs.existsSync(`${home}/.local/wasi-sdk-34.0`)) {
    env.WASI_SDK_PATH = `${home}/.local/wasi-sdk-34.0`;
  }
  if (!env.BINARYEN_ROOT && fs.existsSync(`${home}/.local/binaryen-version_133`)) {
    env.BINARYEN_ROOT = `${home}/.local/binaryen-version_133`;
  }
  return env;
}

/** Compiles a tiny Titan browser Wasm helper that corrupts `.bin` files in `/cache` via Titan `fs`. */
function buildOpfsCorruptorImage(tmpDir) {
  const env = titanEnv();
  const titanRoot = execFileSync("titanc", ["--print-root"], { cwd: repo, env, encoding: "utf8" }).trim();
  const profilePath = path.join(titanRoot, "lib/titan-browser/0.6/build-profile");
  const profile = fs.readFileSync(profilePath, "utf8").trim();
  const srcDir = path.join(tmpDir, "src");
  const outDir = path.join(tmpDir, "out");
  const objDir = path.join(tmpDir, "obj");
  fs.mkdirSync(srcDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(srcDir, "corrupt_opfs.titan"), [
    'local fs = import "fs"',
    'local io = import "io"',
    'local strings = import "string"',
    "",
    "function main(_: {string}): integer",
    '  const entries = fs.list("/cache")',
    "  local corrupted = 0",
    "  for i = 1, #entries do",
    "    const name = entries[i]",
    '    if #name >= 4 and strings.sub(name, #name - 3) == ".bin" then',
    '      fs.write_file("/cache/" .. name, strings.rep("CORRUPT!", 16))',
    "      corrupted = corrupted + 1",
    "    end",
    "  end",
    '  io.print("CORRUPTED=" .. corrupted)',
    "  return 0",
    "end",
    "",
  ].join("\n"));
  execFileSync("titanc", [
    "-q", "-T", "browser", "--tree", srcDir, "-o", objDir,
    "--exe", path.join(outDir, "corrupt.mjs"), "corrupt_opfs",
  ], {
    cwd: repo,
    env: { ...env, TITAN_BUILD_PROFILE: profile },
    stdio: "pipe",
  });
  return {
    "corrupt.mjs": { body: fs.readFileSync(path.join(outDir, "corrupt.mjs")), contentType: "text/javascript" },
    "corrupt.worker.mjs": { body: fs.readFileSync(path.join(outDir, "corrupt.worker.mjs")), contentType: "text/javascript" },
    "corrupt.wasm": { body: fs.readFileSync(path.join(outDir, "corrupt.wasm")), contentType: "application/wasm" },
    "corrupt.wasm.trace": { body: fs.readFileSync(path.join(outDir, "corrupt.wasm.trace")), contentType: "application/octet-stream" },
  };
}

/** Triggers WebGL2 context loss & restore on `page` and waits for full settled recovery. */
async function loseAndRestoreContext(page) {
  await page.evaluate(() => {
    const el = document.querySelector("#isomap-stage > canvas");
    const gl = el?.getContext("webgl2");
    const ext = gl?.getExtension("WEBGL_lose_context");
    globalThis.__isomapCacheRestored = false;
    el.addEventListener("webglcontextrestored", () => { globalThis.__isomapCacheRestored = true; }, { once: true });
    ext.loseContext();
    setTimeout(() => ext.restoreContext(), 80);
  });
  await page.waitForFunction(() => globalThis.__isomapCacheRestored === true, null, { timeout: 15000 });
  await page.waitForTimeout(350);
  await settle(page);
}

/** Waits until the non-iso Plain scene is active and `#isomap-stage` is fully torn down. */
async function waitPlain(page, plainId) {
  await viewScene(page, plainId);
  await page.waitForFunction(id => canvas.ready && canvas.scene?.id === id
    && !document.querySelector("#isomap-stage") && !game.modules.get("foundry-isomap")?.api?.stage, plainId, { timeout: 20000 });
}

/** Creates an isolated v2 Scene on `page` with optional initial tokens, returning `{ sceneId, levelId, tokens }`. */
async function createScene(page, {
  name, relPath, cols, rows, globalLight = true, darkness = 0.0, tokenVision = true, tokens = [],
}) {
  return page.evaluate(async arg => {
    const scene = await Scene.create({
      name: arg.name,
      active: false,
      navigation: true,
      ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED },
      padding: 0,
      width: arg.cols * 100,
      height: arg.rows * 100,
      grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: 5, units: "ft" },
      tokenVision: arg.tokenVision,
      environment: { darknessLevel: arg.darkness, globalLight: { enabled: arg.globalLight } },
      levels: [{ name: "Main", background: { src: `#${arg.relPath}` } }],
    });
    const level = scene.levels.contents[0];
    const tokIds = {};
    if (arg.tokens.length) {
      const docs = [];
      const wanted = [];
      for (let i = 0; i < arg.tokens.length; i++) {
        const spec = arg.tokens[i];
        const actor = game.actors.get(spec.actorId);
        const doc = (await actor.getTokenDocument({
          x: spec.x * 100,
          y: spec.y * 100,
          width: spec.width ?? 1,
          height: spec.height ?? 1,
          rotation: spec.rotation ?? 0,
          level: level.id,
        })).toObject();
        const id = foundry.utils.randomID();
        doc._id = id;
        doc.name = spec.name ?? actor.name;
        doc.flags = { ...(doc.flags ?? {}), [arg.MODULE_ID]: { ...(doc.flags?.[arg.MODULE_ID] ?? {}) } };
        if (spec.sheet !== undefined) doc.flags[arg.MODULE_ID].spritesheet = spec.sheet;
        docs.push(doc);
        wanted.push({ key: spec.key ?? spec.name ?? `t${i}`, id });
      }
      await scene.createEmbeddedDocuments("Token", docs, { keepId: true });
      for (const w of wanted) tokIds[w.key] = w.id;
    }
    return { sceneId: scene.id, levelId: level.id, tokens: tokIds };
  }, { name, relPath, cols, rows, globalLight, darkness, tokenVision, tokens, MODULE_ID });
}

/** Restores `ids.iso` tokens, environment, and effects to clean defaults on `page`. */
async function restoreIsoDefaults(page, ids) {
  await page.evaluate(async ({ ids, SPRITESHEET, MODULE_ID }) => {
    for (const aid of [ids.hero, ids.goblin, ids.scout]) {
      const actor = game.actors.get(aid);
      const effs = actor?.effects.map(e => e.id) ?? [];
      if (effs.length) await actor.deleteEmbeddedDocuments("ActiveEffect", effs);
    }
    const scene = game.scenes.get(ids.iso);
    if (!scene) return;
    await scene.update({
      "environment.darknessLevel": 0.85,
      "environment.globalLight.enabled": false,
      tokenVision: true,
    });
    const del = () => new foundry.data.operators.ForcedDeletion();
    await scene.updateEmbeddedDocuments("Token", [
      { _id: ids.tokens.Hero, x: 500, y: 500, width: 1, height: 1, rotation: 0, hidden: false,
        displayName: CONST.TOKEN_DISPLAY_MODES.NONE,
        [`flags.${MODULE_ID}.spritesheet`]: SPRITESHEET, [`flags.${MODULE_ID}.moved`]: del() },
      { _id: ids.tokens.Goblin, x: 300, y: 600, width: 1, height: 1, rotation: 270, hidden: false,
        displayName: CONST.TOKEN_DISPLAY_MODES.NONE,
        [`flags.${MODULE_ID}.spritesheet`]: "", [`flags.${MODULE_ID}.moved`]: del() },
      { _id: ids.tokens.Scout, x: 1400, y: 400, width: 1, height: 1, rotation: 0, hidden: false,
        displayName: CONST.TOKEN_DISPLAY_MODES.NONE,
        [`flags.${MODULE_ID}.spritesheet`]: "", [`flags.${MODULE_ID}.moved`]: del() },
    ], { animate: false });
  }, { ids, SPRITESHEET, MODULE_ID });
}

/**
 * Registers and runs Tests 45–50 (Unified OPFS Atlas Cache & Preload-Before-Ready suite).
 * Runs after `gm.context.close()` so Gamemaster & Player One are free to join fresh isolated contexts.
 */
export async function runCacheTests({ run, browser, ids }) {
  // ---------------------------------------------------------------------------
  // 45. Native codec, LRU eviction, corruption & cooperative yield unit gate
  // ---------------------------------------------------------------------------
  await run("45. native OPFS codec, LRU eviction, corruption recovery & cooperative yield unit gate", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "isomap-cache-unit-"));
    const env = titanEnv();
    try {
      const bin = path.join(tmp, "cache_unit_test");
      const jobs = String(Math.max(1, os.cpus().length));
      const webp = ["libwebpenc.a", "libwebpdec.a"].map(name => path.join("build/webp/native", name));
      for (const archive of webp) {
        assert.ok(fs.existsSync(path.join(repo, archive)), `${archive} is missing: run make (make test builds it)`);
      }
      // -X consumes the rest of the command line, so the libwebp archives come last.
      execFileSync("titanc", [
        "-q", "-j", jobs, "--test", "-t", "src", "-t", "packages/titan-archive/src", "-t", "packages/titan-image/src",
        "-t", "packages/titan-visibility/src", "-t", "tests", "-I", "packages/titan-image/vendor/libwebp/src",
        "-o", tmp, "--exe", bin, "cache_unit_test", "-X", ...webp,
      ], { cwd: repo, env, stdio: "pipe" });
      const out = execFileSync(bin, [], {
        cwd: repo,
        env: { ...env, ISOMAP_REPO: repo },
        encoding: "utf8",
      });
      const match = out.match(/\[==========\]\s+(\d+)\s+tests?\s+ran\./);
      assert.ok(match && Number(match[1]) >= 9, `expected >= 9 native unit tests to run:\n${out}`);
      assert.ok(!/\[  FAILED  \]/.test(out), `native unit tests reported failure:\n${out}`);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  // ---------------------------------------------------------------------------
  // 46. Cold miss -> persist -> zero pawn flash -> warm reload & scene-switch (v1 & v2)
  // ---------------------------------------------------------------------------
  await run("46. OPFS cold miss -> zero pawn flash -> warm reload & scene-switch hits (v2 Arcane Library, dedicated v1 bundle & v2 shared tilesheet + context loss)", async () => {
    const gm = await join(browser, "Gamemaster");
    const page = gm.page;
    const sharedRel = "isomap-tests/cache-shared-rescaled.png";
    const v1Rel = "isomap-tests/cache-v1.zip";
    const v2Rel = "isomap-tests/cache-shared-v2.zip";
    let v1SceneId = null;
    let v2SceneId = null;
    try {
      // Distinctive 2-facing, 2-frame rescaled sheet (`tile_size: 64` -> 2x upscale on 128px map):
      // Row 0 ("s"): bright magenta (245, 25, 235); Row 1 ("e"): bright gold (250, 215, 15).
      const isMagenta = c => c[0] > 180 && c[2] > 170 && c[1] < 85;
      const isGold = c => c[0] > 185 && c[1] > 155 && c[2] < 75;
      publish(dataPath, sharedRel, spritesheet({
        frame: [32, 32],
        anchor: [16, 28],
        tile_size: 64,
        facings: ["s", "e"],
        animations: {
          idle: { start: 0, count: 1, fps: 4 },
          run: { start: 0, count: 2, fps: 10 },
        },
      }, 2, 2, (_col, row, lx, ly) => {
        if (Math.hypot(lx - 16, ly - 16) > 13) return [0, 0, 0, 0];
        return row === 0 ? [245, 25, 235, 255] : [250, 215, 15, 255];
      }));

      // Move off Arcane Library first, wipe OPFS only if any initial auto-mount occurred while joining,
      // then configure Hero + Goblin to share `sharedRel` and perform a true clean COLD mount!
      await waitPlain(page, ids.plain);
      await page.evaluate(async () => {
        try {
          const root = await navigator.storage.getDirectory();
          await root.removeEntry("foundry-isomap.cache", { recursive: true });
        } catch { /* empty already */ }
      });
      await page.evaluate(async ({ ids, sharedRel, MODULE_ID }) => {
        const scene = game.scenes.get(ids.iso);
        await scene.update({ "environment.globalLight.enabled": true, "environment.darknessLevel": 0 });
        await scene.updateEmbeddedDocuments("Token", [
          { _id: ids.tokens.Hero, x: 500, y: 500, rotation: 0, [`flags.${MODULE_ID}.spritesheet`]: sharedRel },
          { _id: ids.tokens.Goblin, x: 300, y: 600, rotation: 0, [`flags.${MODULE_ID}.spritesheet`]: sharedRel },
        ], { animate: false });
      }, { ids, sharedRel, MODULE_ID });

      let sheetGets = 0;
      const onReq = req => { if (req.url().includes(sharedRel)) sheetGets++; };
      page.on("request", onReq);

      // --- ARCANE LIBRARY (V2 SINGLE-SHEET) COLD MOUNT ---
      await viewScene(page, ids.iso);
      await waitStage(page, ids.iso);
      await waitStats(page, "s => s.cachePending === 0 && s.cacheWrites >= 2", 15000);
      await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
      await settle(page);

      const arcaneCold = await stageState(page);
      assert.equal(arcaneCold.map.version, 2, "Arcane Library sample is v2");
      assert.equal(arcaneCold.map.mipLevels, 5, "v2 Arcane Library builds 5-level mip chain");
      assert.equal(arcaneCold.stats.cachePersistent, true, "Arcane Library cold mount has persistent OPFS cache");
      assert.equal(sheetGets, 1, `two visible tokens sharing one URL perform exactly 1 GET (got ${sheetGets})`);
      assert.equal(arcaneCold.stats.sheetCacheMisses, 1, "shared sheet decoded/missed exactly once");
      assert.equal(arcaneCold.stats.sheetCacheHits, 0, "cold sheet has 0 hits");
      assert.equal(arcaneCold.stats.mapCacheMisses, 1, "cold Arcane Library map missed once");
      assert.equal(arcaneCold.stats.mapCacheHits, 0, "cold Arcane Library map has 0 hits");
      assert.equal(arcaneCold.stats.firstFramePendingPawns, 0, "zero pawn flash on Frame 1 (cold preload)");
      assert.ok(arcaneCold.stats.firstFrameSheetCount >= 2, `both tokens rendered sheets on Frame 1 (${arcaneCold.stats.firstFrameSheetCount})`);
      assert.ok(arcaneCold.stats.cacheBytes > 0, `OPFS cache recorded persisted bytes (${arcaneCold.stats.cacheBytes})`);
      assert.equal(typeof arcaneCold.initMs, "number", "stage records numeric initMs");

      // Frame 1 non-pawn pixel probe at Hero (5,5) and Goblin (3,6) -> bright magenta rescaled sprites!
      const coldImg = decodeShot(await page.screenshot());
      const hp = await cellPoint(page, 5, 5, 22);
      const gp = await cellPoint(page, 3, 6, 22);
      const heroMag = count(coldImg, hp.x - 28, hp.y - 28, hp.x + 28, hp.y + 28, isMagenta);
      const gobMag = count(coldImg, gp.x - 28, gp.y - 28, gp.x + 28, gp.y + 28, isMagenta);
      assert.ok(heroMag > 25 && gobMag > 25, `cold Frame 1 shows real magenta rescaled sprites (hero=${heroMag}, goblin=${gobMag})`);

      // --- ARCANE LIBRARY WARM SCENE-SWITCH ---
      sheetGets = 0;
      await waitPlain(page, ids.plain);
      await viewScene(page, ids.iso);
      await waitStage(page, ids.iso);
      await waitStats(page, "s => s.cachePending === 0", 10000);
      const arcaneWarmSwitch = await stageState(page);
      assert.equal(arcaneWarmSwitch.stats.cachePersistent, true);
      assert.equal(arcaneWarmSwitch.stats.mapCacheHits, 1, "Arcane Library scene-switch map warm hit");
      assert.equal(arcaneWarmSwitch.stats.mapCacheMisses, 0, "Arcane Library scene-switch 0 map misses");
      assert.equal(arcaneWarmSwitch.stats.sheetCacheHits, 1, "Arcane Library scene-switch sheet warm hit");
      assert.equal(arcaneWarmSwitch.stats.sheetCacheMisses, 0, "Arcane Library scene-switch 0 sheet misses");
      assert.equal(arcaneWarmSwitch.stats.firstFramePendingPawns, 0, "Arcane Library scene-switch zero pawn flash");
      assert.ok(arcaneWarmSwitch.stats.firstFrameSheetCount >= 2);
      assert.equal(arcaneWarmSwitch.stats.cacheWrites, 0, "unchanged Arcane Library warm switch performs 0 writes");
      assert.equal(sheetGets, 1, "warm mount still fetches current PNG bytes before content-hash lookup");

      // --- ARCANE LIBRARY WARM FULL PAGE RELOAD + FACING + CONTEXT LOSS ---
      await page.reload();
      await page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60000 });
      await waitStage(page, ids.iso);
      await waitStats(page, "s => s.cachePending === 0", 10000);
      const arcaneWarmReload = await stageState(page);
      assert.equal(arcaneWarmReload.stats.cachePersistent, true);
      assert.equal(arcaneWarmReload.stats.mapCacheHits, 1, "Arcane Library reload map warm hit");
      assert.equal(arcaneWarmReload.stats.mapCacheMisses, 0, "Arcane Library reload 0 map misses");
      assert.equal(arcaneWarmReload.stats.sheetCacheHits, 1, "Arcane Library reload sheet warm hit");
      assert.equal(arcaneWarmReload.stats.sheetCacheMisses, 0, "Arcane Library reload 0 sheet misses");
      assert.equal(arcaneWarmReload.stats.firstFramePendingPawns, 0, "Arcane Library reload zero pawn flash");
      assert.ok(arcaneWarmReload.stats.firstFrameSheetCount >= 2);
      assert.equal(arcaneWarmReload.stats.cacheWrites, 0, "unchanged Arcane Library reload performs 0 writes");

      // Verify warm-restored facing change ("s" -> "e" = gold) and WebGL context-loss recovery!
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ rotation: 270 }, { animate: false }), ids.tokens.Hero);
      await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
      await settle(page);
      const goldBeforeLoss = decodeShot(await page.screenshot());
      const hp2 = await cellPoint(page, 5, 5, 22);
      const goldPx = count(goldBeforeLoss, hp2.x - 28, hp2.y - 28, hp2.x + 28, hp2.y + 28, isGold);
      assert.ok(goldPx > 25, `warm-restored sheet switches facing to gold row 'e' (gold=${goldPx})`);

      await loseAndRestoreContext(page);
      const goldAfterLoss = decodeShot(await page.screenshot());
      const goldRecovered = count(goldAfterLoss, hp2.x - 28, hp2.y - 28, hp2.x + 28, hp2.y + 28, isGold);
      assert.ok(goldRecovered > 25, `warm-cached Arcane Library map & sheet recover after WebGL context loss (gold=${goldRecovered})`);
      page.off("request", onReq);

      // --- DEDICATED LEGACY V1 BUNDLE COLD -> WARM SCENE-SWITCH & RELOAD + CONTEXT LOSS ---
      const v1Floor = [];
      for (let y = 1; y < 7; y++) {
        for (let x = 1; x < 7; x++) v1Floor.push({ x, y, tile: (x === 5 && y === 4) ? "accent" : "stone" });
      }
      publish(dataPath, v1Rel, mapBundle({
        name: "Cache V1 Legacy",
        cols: 8,
        rows: 8,
        tiles: {
          stone: diamondSized(128, 64, [135, 130, 120, 255]),
          accent: diamondSized(128, 64, [60, 175, 195, 255]),
        },
        floor: v1Floor,
      }));
      const v1 = await createScene(page, {
        name: "Cache V1 Legacy",
        relPath: v1Rel,
        cols: 8,
        rows: 8,
        globalLight: true,
        darkness: 0,
        tokens: [{ key: "h", actorId: ids.hero, x: 3, y: 4, rotation: 0, sheet: sharedRel }],
      });
      v1SceneId = v1.sceneId;

      await viewScene(page, v1SceneId);
      await waitStage(page, v1SceneId);
      await waitStats(page, "s => s.cachePending === 0 && s.cacheWrites >= 1", 15000);
      await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
      await settle(page);
      const v1Cold = await stageState(page);
      assert.equal(v1Cold.map.version, 1, "dedicated v1 bundle reports version 1");
      assert.equal(v1Cold.map.mipLevels, 3, "dedicated v1 bundle retains 3-level mip chain");
      assert.equal(v1Cold.stats.cachePersistent, true);
      assert.equal(v1Cold.stats.mapCacheMisses, 1, "dedicated v1 cold map missed once");
      assert.equal(v1Cold.stats.mapCacheHits, 0);
      assert.equal(v1Cold.stats.sheetCacheHits, 1, "shared sheet warm-cached from Arcane Library mount");
      assert.equal(v1Cold.stats.sheetCacheMisses, 0);
      assert.equal(v1Cold.stats.cacheWrites, 1, "dedicated v1 cold mount writes 1 map entry");
      assert.equal(v1Cold.stats.firstFramePendingPawns, 0);
      assert.equal(v1Cold.stats.firstFrameSheetCount, 1);
      const v1ColdImg = decodeShot(await page.screenshot());

      await waitPlain(page, ids.plain);
      await viewScene(page, v1SceneId);
      await waitStage(page, v1SceneId);
      await page.evaluate(id => game.scenes.get(id).activate(), v1SceneId);
      await page.reload();
      await page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60000 });
      await waitStage(page, v1SceneId);
      await waitStats(page, "s => s.cachePending === 0", 10000);
      await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
      await settle(page);
      const v1Warm = await stageState(page);
      assert.equal(v1Warm.map.version, 1);
      assert.equal(v1Warm.map.mipLevels, 3);
      assert.equal(v1Warm.stats.cachePersistent, true);
      assert.equal(v1Warm.stats.mapCacheHits, 1, "dedicated v1 warm reload map hit");
      assert.equal(v1Warm.stats.mapCacheMisses, 0);
      assert.equal(v1Warm.stats.sheetCacheHits, 1);
      assert.equal(v1Warm.stats.sheetCacheMisses, 0);
      assert.equal(v1Warm.stats.cacheWrites, 0, "unchanged v1 warm reload performs 0 writes");
      assert.equal(v1Warm.stats.firstFramePendingPawns, 0);
      assert.equal(v1Warm.stats.firstFrameSheetCount, 1);
      const v1WarmImg = decodeShot(await page.screenshot());
      const v1AccPt = await cellPoint(page, 5, 4);
      const v1Diff = difference(v1ColdImg, v1WarmImg, v1AccPt.x - 24, v1AccPt.y - 16, v1AccPt.x + 24, v1AccPt.y + 16);
      assert.ok(v1Diff < 2.0, `dedicated v1 warm render matches cold render (diff=${v1Diff.toFixed(2)})`);
      await loseAndRestoreContext(page);
      const v1RecImg = decodeShot(await page.screenshot());
      const v1RecDiff = difference(v1WarmImg, v1RecImg, v1AccPt.x - 24, v1AccPt.y - 16, v1AccPt.x + 24, v1AccPt.y + 16);
      assert.ok(v1RecDiff < 2.0, `dedicated v1 warm map recovers after context loss (diff=${v1RecDiff.toFixed(2)})`);

      // --- V2 SHARED TILESHEET COLD -> WARM SCENE-SWITCH & RELOAD + MULTI-URL & IDENTICAL-CONTENT ALIASES ---
      // Publish 4 new distinct sheet URLs: two (`aliasARel`, `aliasBRel`) serve byte-identical PNGs
      // (exercising full-identity content-key flight/RAM dedup) plus two distinct URLs (`dist1Rel`, `dist2Rel`)
      // alongside already-warm `sharedRel` -> 5 distinct concurrent URLs across the 4 preload workers!
      const aliasARel = "isomap-tests/cache-v2-alias-a.png";
      const aliasBRel = "isomap-tests/cache-v2-alias-b.png";
      const dist1Rel = "isomap-tests/cache-v2-distinct-1.png";
      const dist2Rel = "isomap-tests/cache-v2-distinct-2.png";
      const makeColorSheet = rgb => spritesheet({
        frame: [32, 32], anchor: [16, 28], tile_size: 64, facings: ["s"],
        animations: { idle: { start: 0, count: 1, fps: 4 }, run: { start: 0, count: 1, fps: 10 } },
      }, 1, 1, (_c, _r, lx, ly) => (Math.hypot(lx - 16, ly - 16) <= 13 ? [...rgb, 255] : [0, 0, 0, 0]));
      const aliasBytes = makeColorSheet([20, 225, 235]);
      publish(dataPath, aliasARel, aliasBytes);
      publish(dataPath, aliasBRel, aliasBytes);
      publish(dataPath, dist1Rel, makeColorSheet([250, 140, 20]));
      publish(dataPath, dist2Rel, makeColorSheet([165, 65, 245]));

      publish(dataPath, v2Rel, sharedTilesheetFixture({ extraAliases: true }));
      const v2 = await createScene(page, {
        name: "Cache V2 Shared",
        relPath: v2Rel,
        cols: 10,
        rows: 10,
        globalLight: true,
        darkness: 0,
        tokens: [
          { key: "h", actorId: ids.hero, x: 3, y: 5, rotation: 0, sheet: sharedRel },
          { key: "a1", actorId: ids.goblin, x: 6, y: 5, rotation: 0, sheet: aliasARel },
          { key: "a2", actorId: ids.scout, x: 8, y: 5, rotation: 0, sheet: aliasBRel },
          { key: "d1", actorId: ids.goblin, x: 3, y: 7, rotation: 0, sheet: dist1Rel },
          { key: "d2", actorId: ids.scout, x: 6, y: 7, rotation: 0, sheet: dist2Rel },
        ],
      });
      v2SceneId = v2.sceneId;

      const v2FetchedUrls = new Set();
      const onV2Req = req => {
        for (const rel of [sharedRel, aliasARel, aliasBRel, dist1Rel, dist2Rel]) {
          if (req.url().includes(rel)) v2FetchedUrls.add(rel);
        }
      };
      page.on("request", onV2Req);

      await viewScene(page, v2SceneId);
      await waitStage(page, v2SceneId);
      await waitStats(page, "s => s.cachePending === 0 && s.cacheWrites >= 4", 15000);
      await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
      await settle(page);
      page.off("request", onV2Req);

      const v2Cold = await stageState(page);
      assert.equal(v2Cold.map.version, 2);
      assert.equal(v2Cold.map.uniqueImages, 2);
      assert.equal(v2Cold.map.uniqueRects, 5);
      assert.equal(v2Cold.map.tiles, 12);
      assert.equal(v2Cold.map.mipLevels, 5);
      assert.equal(v2FetchedUrls.size, 5, `all 5 distinct token sheet URLs fetched (${[...v2FetchedUrls].join(", ")})`);
      assert.equal(v2Cold.stats.mapCacheMisses, 1, "v2 cold map missed once");
      assert.equal(v2Cold.stats.mapCacheHits, 0);
      assert.equal(v2Cold.stats.sheetCacheHits, 1, "shared sheet already warm-cached from v1 mount");
      assert.equal(v2Cold.stats.sheetCacheMisses, 3,
        "4 new URLs with 2 byte-identical aliases coalesce to exactly 3 sheet cache misses");
      assert.equal(v2Cold.stats.cacheWrites, 4,
        "1 map + 3 unique new sheets written (identical-content alias writes only once)");
      assert.equal(v2Cold.stats.firstFramePendingPawns, 0, "all 5 concurrent tokens rendered without pawn flash");
      assert.equal(v2Cold.stats.firstFrameSheetCount, 5, "all 5 tokens drew spritesheets on Frame 1");
      const v2ColdImg = decodeShot(await page.screenshot());

      // Warm scene-switch + reload on v2 (activate v2SceneId so Foundry reloads directly onto it)!
      await waitPlain(page, ids.plain);
      await viewScene(page, v2SceneId);
      await waitStage(page, v2SceneId);
      await page.evaluate(id => game.scenes.get(id).activate(), v2SceneId);
      await page.reload();
      await page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60000 });
      await waitStage(page, v2SceneId);
      await waitStats(page, "s => s.cachePending === 0", 10000);
      await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
      await settle(page);
      const v2Warm = await stageState(page);
      assert.equal(v2Warm.stats.cachePersistent, true);
      assert.equal(v2Warm.stats.mapCacheHits, 1, "v2 warm reload map hit");
      assert.equal(v2Warm.stats.mapCacheMisses, 0, "v2 warm reload 0 map misses");
      assert.equal(v2Warm.stats.sheetCacheHits, 4,
        "v2 warm reload hits all 4 unique content keys (identical-content alias coalesced via RAM/flight)");
      assert.equal(v2Warm.stats.sheetCacheMisses, 0, "v2 warm reload 0 sheet misses");
      assert.equal(v2Warm.stats.cacheWrites, 0, "v2 warm reload performs 0 writes");
      assert.equal(v2Warm.stats.firstFramePendingPawns, 0);
      assert.equal(v2Warm.stats.firstFrameSheetCount, 5);
      assert.deepEqual(
        { v: v2Warm.map.version, ui: v2Warm.map.uniqueImages, ur: v2Warm.map.uniqueRects, t: v2Warm.map.tiles, m: v2Warm.map.mipLevels },
        { v: 2, ui: 2, ur: 5, t: 12, m: 5 },
        "v2 warm map metadata & 5-level mips match cold exactly",
      );

      // Verify restored alias prop positions (`redBase`, flipped `redBase`, `greenTile`, `redAlias`) match cold!
      const v2WarmImg = decodeShot(await page.screenshot());
      for (const [cx, cy, label] of [[2, 3, "redBase"], [4, 3, "redFlipped"], [4, 6, "greenOffset"], [7, 5, "redAlias"]]) {
        const pt = await cellPoint(page, cx, cy, 24);
        const diff = difference(v2ColdImg, v2WarmImg, pt.x - 28, pt.y - 28, pt.x + 28, pt.y + 28);
        assert.ok(diff < 2.0, `v2 warm alias ${label} matches cold render (diff=${diff.toFixed(2)})`);
      }

      // Context-loss recovery after v2 warm hit.
      await loseAndRestoreContext(page);
      const v2RecoveredImg = decodeShot(await page.screenshot());
      const v2RedPt = await cellPoint(page, 2, 3, 24);
      const v2RecDiff = difference(v2WarmImg, v2RecoveredImg, v2RedPt.x - 28, v2RedPt.y - 28, v2RedPt.x + 28, v2RedPt.y + 28);
      assert.ok(v2RecDiff < 2.0, `v2 warm map alias recovers cleanly after context loss (diff=${v2RecDiff.toFixed(2)})`);

      console.log(`     [cache-timings] arcane-v2-cold: init=${arcaneCold.initMs}ms load=${arcaneCold.map.loadMs.toFixed(1)}ms`
        + ` | arcane-v2-warm-switch: init=${arcaneWarmSwitch.initMs}ms load=${arcaneWarmSwitch.map.loadMs.toFixed(1)}ms`
        + ` | arcane-v2-warm-reload: init=${arcaneWarmReload.initMs}ms load=${arcaneWarmReload.map.loadMs.toFixed(1)}ms`
        + ` | v1-cold: init=${v1Cold.initMs}ms load=${v1Cold.map.loadMs.toFixed(1)}ms`
        + ` | v1-warm-reload: init=${v1Warm.initMs}ms load=${v1Warm.map.loadMs.toFixed(1)}ms`
        + ` | v2-shared-cold: init=${v2Cold.initMs}ms load=${v2Cold.map.loadMs.toFixed(1)}ms`
        + ` | v2-shared-warm-reload: init=${v2Warm.initMs}ms load=${v2Warm.map.loadMs.toFixed(1)}ms`);
    } finally {
      await restoreIsoDefaults(page, ids).catch(() => {});
      if (v1SceneId || v2SceneId) {
        await page.evaluate(id => game.scenes.get(id)?.activate(), ids.iso).catch(() => {});
        await viewScene(page, ids.iso).catch(() => {});
        for (const sid of [v1SceneId, v2SceneId]) {
          if (sid) await page.evaluate(async id => { await game.scenes.get(id)?.delete(); }, sid).catch(() => {});
        }
      }
      await gm.context.close();
    }
  });

  // ---------------------------------------------------------------------------
  // 47. Content invalidation (same URL changed pixels, metadata-only tEXt, replaced ZIP / tileWidth)
  // ---------------------------------------------------------------------------
  await run("47. OPFS content invalidation (same URL changed PNG bytes, metadata-only tEXt edit, replaced ZIP & tileWidth change)", async () => {
    const gm = await join(browser, "Gamemaster");
    const page = gm.page;
    const mapRel = "isomap-tests/cache-inval-map.zip";
    const sheetRel = "isomap-tests/cache-inval-sheet.png";
    let sceneId = null;

    const makeSimpleMap = (floorRgb, tileWidth, tileHeight) => {
      const floor = [];
      for (let y = 1; y < 7; y++) for (let x = 1; x < 7; x++) floor.push({ x, y, tile: "f" });
      return v2Bundle({
        name: `InvalMap-${tileWidth}`,
        cols: 8,
        rows: 8,
        tileWidth,
        tileHeight,
        tiles: { f: { png: diamondSized(tileWidth, tileHeight, [...floorRgb, 255]), anchor: [tileWidth / 2, tileHeight / 2] } },
        layers: [{ name: "floor", kind: "ground", elevation: 0, tiles: floor }],
      });
    };

    const makeTwoColSheet = (col0Rgb, col1Rgb, idleStart) => spritesheet({
      frame: [64, 64],
      anchor: [32, 56],
      tile_size: 128,
      facings: ["s"],
      animations: {
        idle: { start: idleStart, count: 1, fps: 4 },
        run: { start: 0, count: 2, fps: 10 },
      },
    }, 2, 1, (col, _row, lx, ly) => {
      if (Math.hypot(lx - 32, ly - 32) > 22) return [0, 0, 0, 0];
      return col === 0 ? [...col0Rgb, 255] : [...col1Rgb, 255];
    });

    const isGreen = c => c[1] > 175 && c[0] < 70 && c[2] < 70;
    const isOrange = c => c[0] > 190 && c[1] > 85 && c[1] < 165 && c[2] < 60;
    const isViolet = c => c[0] > 140 && c[2] > 180 && c[1] < 70;
    const isBlueFloor = c => c[2] > 145 && c[0] < 85 && c[1] < 110;
    const isRedFloor = c => c[0] > 155 && c[1] < 85 && c[2] < 85;

    try {
      publish(dataPath, mapRel, makeSimpleMap([35, 75, 210], 128, 64));
      publish(dataPath, sheetRel, makeTwoColSheet([25, 235, 45], [175, 30, 240], 0));
      const created = await createScene(page, {
        name: "Cache Invalidation",
        relPath: mapRel,
        cols: 8,
        rows: 8,
        globalLight: true,
        darkness: 0,
        tokens: [{ key: "h", actorId: ids.hero, x: 4, y: 4, rotation: 0, sheet: sheetRel }],
      });
      sceneId = created.sceneId;

      // Cold mount: green sprite + blue floor.
      await viewScene(page, sceneId);
      await waitStage(page, sceneId);
      await waitStats(page, "s => s.cachePending === 0 && s.cacheWrites >= 2", 15000);
      await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
      await settle(page);
      const sCold = await stageState(page);
      assert.equal(sCold.stats.mapCacheMisses, 1);
      assert.equal(sCold.stats.sheetCacheMisses, 1);
      const imgCold = decodeShot(await page.screenshot());
      const tp = await cellPoint(page, 4, 4, 24);
      const fp = await cellPoint(page, 2, 2, 0);
      assert.ok(count(imgCold, tp.x - 36, tp.y - 36, tp.x + 36, tp.y + 36, isGreen) > 80, "cold green sprite rendered");
      assert.ok(count(imgCold, fp.x - 24, fp.y - 16, fp.x + 24, fp.y + 16, isBlueFloor) > 80, "cold blue floor rendered");

      // Warm sanity check before mutations.
      await waitPlain(page, ids.plain);
      await viewScene(page, sceneId);
      await waitStage(page, sceneId);
      const sWarm = await stageState(page);
      assert.equal(sWarm.stats.mapCacheHits, 1);
      assert.equal(sWarm.stats.sheetCacheHits, 1);
      assert.equal(sWarm.stats.mapCacheMisses, 0);
      assert.equal(sWarm.stats.sheetCacheMisses, 0);

      // A. Same sheet URL, changed pixel bytes (col 0 green -> orange; col 1 violet).
      publish(dataPath, sheetRel, makeTwoColSheet([250, 125, 15], [175, 30, 240], 0));
      await waitPlain(page, ids.plain);
      await viewScene(page, sceneId);
      await waitStage(page, sceneId);
      await waitStats(page, "s => s.cachePending === 0", 10000);
      await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
      await settle(page);
      const sA = await stageState(page);
      assert.equal(sA.stats.sheetCacheMisses, 1, "changed PNG bytes at same URL invalidates sheet cache");
      assert.equal(sA.stats.sheetCacheHits, 0);
      assert.equal(sA.stats.mapCacheHits, 1, "unchanged map stays a warm hit");
      assert.equal(sA.stats.mapCacheMisses, 0);
      const imgA = decodeShot(await page.screenshot());
      assert.ok(count(imgA, tp.x - 36, tp.y - 36, tp.x + 36, tp.y + 36, isOrange) > 80, "updated orange sprite rendered");
      assert.equal(count(imgA, tp.x - 36, tp.y - 36, tp.x + 36, tp.y + 36, isGreen), 0, "zero stale green pixels");

      // B. Same sheet URL, METADATA-ONLY `isomap` tEXt chunk change (exact same pixel grid, idle.start: 0 -> 1 = violet!).
      publish(dataPath, sheetRel, makeTwoColSheet([250, 125, 15], [175, 30, 240], 1));
      await waitPlain(page, ids.plain);
      await viewScene(page, sceneId);
      await waitStage(page, sceneId);
      await waitStats(page, "s => s.cachePending === 0", 10000);
      await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
      await settle(page);
      const sB = await stageState(page);
      assert.equal(sB.stats.sheetCacheMisses, 1, "metadata-only tEXt chunk edit invalidates sheet cache");
      assert.equal(sB.stats.sheetCacheHits, 0);
      assert.equal(sB.stats.mapCacheHits, 1);
      const imgB = decodeShot(await page.screenshot());
      assert.ok(count(imgB, tp.x - 36, tp.y - 36, tp.x + 36, tp.y + 36, isViolet) > 80, "metadata-only idle switch renders violet");
      assert.equal(count(imgB, tp.x - 36, tp.y - 36, tp.x + 36, tp.y + 36, isOrange), 0, "zero stale orange pixels");

      // C. Same map ZIP URL replaced with red floor + different `tileWidth: 256` (invalidates BOTH map & sheet key!).
      publish(dataPath, mapRel, makeSimpleMap([215, 40, 40], 256, 128));
      await waitPlain(page, ids.plain);
      await viewScene(page, sceneId);
      await waitStage(page, sceneId);
      await waitStats(page, "s => s.cachePending === 0", 10000);
      await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
      await settle(page);
      const sC = await stageState(page);
      assert.equal(sC.stats.mapCacheMisses, 1, "replaced ZIP at same URL invalidates map cache");
      assert.equal(sC.stats.mapCacheHits, 0);
      assert.equal(sC.stats.sheetCacheMisses, 1, "tileWidth 128->256 changes sheet key target_tile_w -> clean miss");
      assert.equal(sC.stats.sheetCacheHits, 0);
      assert.equal(sC.view.halfW, 128, "map projection updated to tileWidth=256 (halfW=128)");
      const imgC = decodeShot(await page.screenshot());
      const fpC = await cellPoint(page, 2, 2, 0);
      assert.ok(count(imgC, fpC.x - 24, fpC.y - 16, fpC.x + 24, fpC.y + 16, isRedFloor) > 80, "updated red floor rendered");
      assert.equal(count(imgC, fpC.x - 24, fpC.y - 16, fpC.x + 24, fpC.y + 16, isBlueFloor), 0, "zero stale blue floor");
    } finally {
      if (sceneId) {
        await viewScene(page, ids.iso).catch(() => {});
        await page.evaluate(async sid => { await game.scenes.get(sid)?.delete(); }, sceneId).catch(() => {});
      }
      await gm.context.close();
    }
  });

  // ---------------------------------------------------------------------------
  // 48. Bloodsplat tiers 1..3 OPFS persistence, lazy generation & warm reload hits
  // ---------------------------------------------------------------------------
  await run("48. OPFS bloodsplat tiers 1..3 lazy generation, persistence, revive/re-kill & warm reload hits", async () => {
    const gm = await join(browser, "Gamemaster");
    const page = gm.page;
    const isBlood = c => c[0] > 75 && c[0] > c[1] * 2.2 && c[0] > c[2] * 2.2;
    try {
      await waitPlain(page, ids.plain);
      await page.evaluate(async () => {
        try {
          const root = await navigator.storage.getDirectory();
          await root.removeEntry("foundry-isomap.cache", { recursive: true });
        } catch { /* empty */ }
      });
      // Set Hero=1x1 (tier 1), Goblin=2x2 (tier 2), Scout=3x3 (tier 3) on bright Arcane Library.
      await page.evaluate(async ({ ids }) => {
        const scene = game.scenes.get(ids.iso);
        await scene.update({ "environment.globalLight.enabled": true, "environment.darknessLevel": 0 });
        await scene.updateEmbeddedDocuments("Token", [
          { _id: ids.tokens.Hero, x: 500, y: 500, width: 1, height: 1 },
          { _id: ids.tokens.Goblin, x: 800, y: 500, width: 2, height: 2 },
          { _id: ids.tokens.Scout, x: 1300, y: 400, width: 3, height: 3 },
        ], { animate: false });
      }, { ids });

      // Cold mount with all alive -> 0 blood misses, 0 blood hits (zero lazy generation while alive).
      await viewScene(page, ids.iso);
      await waitStage(page, ids.iso);
      await waitStats(page, "s => s.cachePending === 0", 15000);
      const aliveCold = await stageState(page);
      assert.equal(aliveCold.stats.cachePersistent, true);
      assert.equal(aliveCold.stats.bloodCacheHits, 0, "0 blood hits when alive & empty cache");
      assert.equal(aliveCold.stats.bloodCacheMisses, 0, "0 phantom blood misses when alive");

      // Kill all 3 tokens -> generates and caches tiers 1, 2, 3 (3 misses, 0 hits).
      await page.evaluate(async ({ ids }) => {
        for (const aid of [ids.hero, ids.goblin, ids.scout]) {
          await game.actors.get(aid).toggleStatusEffect("dead", { active: true });
        }
      }, { ids });
      await waitStats(page, "s => s.bloodCacheMisses === 3 && s.cachePending === 0 && s.settled", 15000);
      const deadCold = await stageState(page);
      assert.equal(deadCold.stats.bloodCacheHits, 0);
      assert.equal(deadCold.stats.bloodCacheMisses, 3, "tiers 1..3 each generated and cached once");

      // Revive all 3, switch Plain -> Arcane Library -> warm preload loads all 3 cached tiers with 0 misses!
      await page.evaluate(async ({ ids }) => {
        for (const aid of [ids.hero, ids.goblin, ids.scout]) {
          await game.actors.get(aid).toggleStatusEffect("dead", { active: false });
        }
      }, { ids });
      await waitPlain(page, ids.plain);
      await viewScene(page, ids.iso);
      await waitStage(page, ids.iso);
      await waitStats(page, "s => s.cachePending === 0", 10000);
      const warmRevived = await stageState(page);
      assert.equal(warmRevived.stats.bloodCacheHits, 3, "warm mount preloads all 3 cached blood tiers");
      assert.equal(warmRevived.stats.bloodCacheMisses, 0, "0 blood misses on warm mount");
      assert.equal(warmRevived.stats.cacheWrites, 0, "0 writes on warm mount");

      // Re-kill all 3 mid-scene -> ZERO new blood misses, crimson pools render across all 3 tiers!
      await page.evaluate(async ({ ids }) => {
        for (const aid of [ids.hero, ids.goblin, ids.scout]) {
          await game.actors.get(aid).toggleStatusEffect("dead", { active: true });
        }
      }, { ids });
      await page.waitForTimeout(650);
      await settle(page);
      const warmRekill = await stageState(page);
      assert.equal(warmRekill.stats.bloodCacheHits, 3);
      assert.equal(warmRekill.stats.bloodCacheMisses, 0, "mid-scene re-kill across tiers 1..3 causes 0 misses");

      // Full page reload while all 3 tokens are ALREADY dead -> warm hits, 0 misses, settled crimson pools visible!
      await page.reload();
      await page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60000 });
      await waitStage(page, ids.iso);
      await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
      await settle(page);
      const deadReload = await stageState(page);
      assert.equal(deadReload.stats.bloodCacheHits, 3, "dead reload hits all 3 blood tiers");
      assert.equal(deadReload.stats.bloodCacheMisses, 0, "dead reload has 0 blood misses");
      assert.equal(deadReload.stats.cacheWrites, 0);
      const img = decodeShot(await page.screenshot());
      for (const [gx, gy, label] of [[5, 5, "tier1"], [8.5, 5.5, "tier2"], [14, 5, "tier3"]]) {
        const pt = await cellPoint(page, gx, gy, 0);
        const crimson = count(img, pt.x - 45, pt.y - 30, pt.x + 45, pt.y + 30, isBlood);
        assert.ok(crimson > 12, `warm dead reload renders ${label} bloodsplat (crimson=${crimson})`);
      }
    } finally {
      await restoreIsoDefaults(page, ids).catch(() => {});
      await gm.context.close();
    }
  });

  // ---------------------------------------------------------------------------
  // 49. Bounded 2,250 ms preload timeout, late arrival, 404 resilience & mid-fetch abort
  // ---------------------------------------------------------------------------
  await run("49. bounded 2,250 ms preload timeout, late arrival without duplicate fetch, 404 resilience & mid-fetch scene switch abort", async () => {
    const gm = await join(browser, "Gamemaster");
    const page = gm.page;
    const slowRel = "isomap-tests/cache-slow-sheet.png";
    const abortRel = "isomap-tests/cache-abort-sheet.png";
    const missingRel = "isomap-tests/cache-missing-404.png";
    const isLime = c => c[1] > 200 && c[0] > 80 && c[0] < 170 && c[2] < 60;
    const isFriendlyCyan = c => c[1] > 160 && c[2] > 160 && c[0] < 100;
    const pageErrors = [];
    page.on("pageerror", e => pageErrors.push(String(e)));

    try {
      const limePng = spritesheet({
        frame: [64, 64], anchor: [32, 56], facings: ["s"],
        animations: { idle: { start: 0, count: 1, fps: 4 }, run: { start: 0, count: 1, fps: 10 } },
      }, 1, 1, (_c, _r, lx, ly) => (Math.hypot(lx - 32, ly - 32) <= 24 ? [125, 245, 25, 255] : [0, 0, 0, 0]));
      publish(dataPath, slowRel, limePng);
      publish(dataPath, abortRel, limePng);

      const slowRel2 = "isomap-tests/cache-slow-sheet-2.png";
      publish(dataPath, slowRel2, spritesheet({
        frame: [64, 64], anchor: [32, 56], facings: ["s"],
        animations: { idle: { start: 0, count: 1, fps: 4 }, run: { start: 0, count: 1, fps: 10 } },
      }, 1, 1, (_c, _r, lx, ly) => (Math.hypot(lx - 32, ly - 32) <= 24 ? [250, 210, 20, 255] : [0, 0, 0, 0])));

      // A. Multiple distinct held URLs past 2,250 ms -> measure GET-to-ready window (~2,250 ms),
      // verify pawn fallback meanwhile, and verify late arrival updates live with 0 duplicate fetches!
      await waitPlain(page, ids.plain);
      await page.evaluate(async ({ ids, slowRel, slowRel2, MODULE_ID }) => {
        const scene = game.scenes.get(ids.iso);
        await scene.update({ "environment.globalLight.enabled": true, "environment.darknessLevel": 0 });
        await scene.updateEmbeddedDocuments("Token", [
          { _id: ids.tokens.Hero, x: 500, y: 500, rotation: 0, [`flags.${MODULE_ID}.spritesheet`]: slowRel },
          { _id: ids.tokens.Goblin, x: 300, y: 600, rotation: 0, [`flags.${MODULE_ID}.spritesheet`]: slowRel2 },
        ], { animate: false });
      }, { ids, slowRel, slowRel2, MODULE_ID });

      let slow1Fetches = 0;
      let slow2Fetches = 0;
      let firstGetAt = 0;
      let releaseSlow = null;
      const slowGate = new Promise(r => { releaseSlow = r; });
      const slowPattern = /isomap-tests\/cache-slow-sheet(-2)?\.png/;
      await page.route(slowPattern, async route => {
        if (firstGetAt === 0) firstGetAt = Date.now();
        if (route.request().url().includes(slowRel2)) slow2Fetches++;
        else slow1Fetches++;
        await slowGate;
        await route.continue().catch(() => {});
      });

      try {
        await viewScene(page, ids.iso);
        // Observe `phase.state === "ready"` immediately (before settle delays) to verify the 2,250 ms curtain!
        await page.waitForFunction(id => {
          const st = game.modules.get("foundry-isomap")?.api?.stage;
          return st?.scene.id === id && st.state.phase.state === "ready";
        }, ids.iso, { timeout: 15000 });
        const readyAt = Date.now();
        assert.ok(firstGetAt > 0, "slow sheet GET arrived before ready");
        const getToReadyMs = readyAt - firstGetAt;
        assert.ok(getToReadyMs >= 1900 && getToReadyMs <= 4500,
          `bounded 2,250 ms preload waited near budget from sheet GET to ready (${getToReadyMs} ms)`);
        await waitStage(page, ids.iso);
        await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
        await settle(page);

        const duringTimeout = await stageState(page);
        assert.equal(duringTimeout.stats.sheetPreloadTimedOut, true, "sheetPreloadTimedOut latched true");
        assert.ok(duringTimeout.stats.firstFramePendingPawns >= 2,
          `both delayed tokens showed pending pawns on Frame 1 (${duringTimeout.stats.firstFramePendingPawns})`);
        assert.equal(duringTimeout.stats.initialSheetPending, 2, "both held URLs still pending during timeout");
        assert.equal(slow1Fetches, 1, "exactly 1 in-flight fetch for slowRel");
        assert.equal(slow2Fetches, 1, "exactly 1 in-flight fetch for slowRel2");

        // While held, Hero renders friendly cyan placeholder pawn (0 lime pixels yet).
        const pawnImg = decodeShot(await page.screenshot());
        const hp = await cellPoint(page, 5, 5, 22);
        assert.ok(count(pawnImg, hp.x - 32, hp.y - 36, hp.x + 32, hp.y + 24, isFriendlyCyan) > 20, "fallback pawn visible while sheet delayed");
        assert.equal(count(pawnImg, hp.x - 32, hp.y - 36, hp.x + 32, hp.y + 24, isLime), 0, "no lime sprite before late arrival");

        // Release both slow routes -> updates live to real spritesheets with ZERO duplicate fetches and persists!
        releaseSlow();
        await waitStats(page, "s => s.initialSheetPending === 0 && s.cachePending === 0", 10000);
        await settle(page);
        assert.equal(slow1Fetches, 1, "zero duplicate fetch on late arrival (slowRel)");
        assert.equal(slow2Fetches, 1, "zero duplicate fetch on late arrival (slowRel2)");
        const lateImg = decodeShot(await page.screenshot());
        assert.ok(count(lateImg, hp.x - 32, hp.y - 36, hp.x + 32, hp.y + 24, isLime) > 40, "late arrival updated canvas to real lime sheet");
      } finally {
        releaseSlow?.();
        await page.unroute(slowPattern).catch(() => {});
      }

      // Subsequent warm switch uses cached slow sheet with 0 misses and zero timeout!
      await waitPlain(page, ids.plain);
      await viewScene(page, ids.iso);
      await waitStage(page, ids.iso);
      const warmAfterLate = await stageState(page);
      assert.equal(warmAfterLate.stats.sheetPreloadTimedOut, false);
      assert.equal(warmAfterLate.stats.firstFramePendingPawns, 0);
      assert.equal(warmAfterLate.stats.sheetCacheHits, 2, "both late-arriving sheets persisted and hit warmly");
      assert.equal(warmAfterLate.stats.sheetCacheMisses, 0);

      // B. 404/failing sheet URL does NOT stall startup -> reaches ready cleanly with warning.
      await waitPlain(page, ids.plain);
      await page.evaluate(async ({ ids, missingRel, MODULE_ID }) => {
        ui.notifications.clear();
        await game.scenes.get(ids.iso).updateEmbeddedDocuments("Token", [
          { _id: ids.tokens.Hero, [`flags.${MODULE_ID}.spritesheet`]: missingRel },
        ], { animate: false });
      }, { ids, missingRel, MODULE_ID });
      await viewScene(page, ids.iso);
      await waitStage(page, ids.iso);
      const st404 = await stageState(page);
      assert.equal(st404.phase.state, "ready", "404 sheet does not fail or stall Stage");
      assert.equal(st404.stats.sheetPreloadTimedOut, false, "404 fails fast before preload timeout");
      assert.equal(st404.stats.initialSheetPending, 0);
      const notes = await notifications(page);
      assert.ok(notes.some(n => /Hero|spritesheet|404/i.test(n)), `404 sheet surfaced normal diagnostic (${notes.join(" | ")})`);

      // C. Mid-fetch scene switch: hold delayed request THROUGH observed unmount, THEN release real 200 bytes!
      const consoleErrors = [];
      const onConsoleErr = msg => {
        if (msg.type() === "error" && /foundry-isomap|wasm|worker|opfs/i.test(msg.text())) consoleErrors.push(msg.text());
      };
      page.on("console", onConsoleErr);
      await waitPlain(page, ids.plain);
      await page.evaluate(async ({ ids, abortRel, MODULE_ID }) => {
        await game.scenes.get(ids.iso).updateEmbeddedDocuments("Token", [
          { _id: ids.tokens.Hero, [`flags.${MODULE_ID}.spritesheet`]: abortRel },
          { _id: ids.tokens.Goblin, [`flags.${MODULE_ID}.spritesheet`]: "" },
        ], { animate: false });
      }, { ids, abortRel, MODULE_ID });

      let markFetchStarted = null;
      const fetchStarted = new Promise(r => { markFetchStarted = r; });
      let releaseHold = null;
      const holdGate = new Promise(r => { releaseHold = r; });
      let raceTimer = null;
      await page.route(`**/${abortRel}*`, async route => {
        markFetchStarted();
        await holdGate;
        await route.continue().catch(() => {});
      });

      try {
        await page.evaluate(id => { game.scenes.get(id).view(); }, ids.iso);
        await Promise.race([
          fetchStarted,
          new Promise((_, rej) => {
            raceTimer = setTimeout(() => rej(new Error("timed out waiting for held sheet fetch")), 15000);
          }),
        ]);
        clearTimeout(raceTimer);
        raceTimer = null;

        // Wait until Foundry finishes scene transition, then switch to Plain WHILE abortRel is STILL HELD!
        await page.waitForFunction(() => !canvas.loading, null, { timeout: 20000 });
        await waitPlain(page, ids.plain);

        // Unmount is now observed (`Plain` active, `#isomap-stage` & `api.stage` gone): NOW release real bytes!
        releaseHold();
        await page.waitForTimeout(400);
        assert.equal(await page.evaluate(() => canvas.scene?.id), ids.plain, "stayed cleanly on Plain after late release");
        assert.equal(await page.evaluate(() => game.modules.get("foundry-isomap")?.api?.stage), null, "no stale stage replay");
        assert.equal(await page.evaluate(() => document.querySelector("#isomap-stage")), null, "no stale canvas DOM");
      } finally {
        clearTimeout(raceTimer);
        releaseHold?.();
        await page.unroute(`**/${abortRel}*`).catch(() => {});
        page.off("console", onConsoleErr);
      }

      // Subsequent remount after held-through-unmount must cleanly reacquire persistent OPFS!
      await viewScene(page, ids.iso);
      await waitStage(page, ids.iso);
      const afterAbortRemount = await stageState(page);
      assert.equal(afterAbortRemount.stats.cachePersistent, true, "remount after held-through-unmount reacquires OPFS");
      assert.equal(pageErrors.length, 0, `zero pageerror during timeout/404/abort (got ${pageErrors.join("; ")})`);
      assert.equal(consoleErrors.length, 0, `zero module console errors during abort (got ${consoleErrors.join("; ")})`);
    } finally {
      await restoreIsoDefaults(page, ids).catch(() => {});
      await gm.context.close();
    }
  });

  // ---------------------------------------------------------------------------
  // 50. Concurrent same-context tabs, reacquisition, --policy, worker GET/boot, fallbacks & privacy
  // ---------------------------------------------------------------------------
  await run("50. concurrent same-context tabs (OPFSStoreBusyError) & reacquisition, --policy isolation, worker GET/boot, fallbacks & Player One privacy", async () => {
    const gm1 = await join(browser, "Gamemaster");
    const page1 = gm1.page;
    let offSceneId = null;
    const offMapRel = "isomap-tests/cache-policy-offscene.zip";
    let tmpCorruptDir = null;
    try {
      await viewScene(page1, ids.iso);
      await waitStage(page1, ids.iso);
      await waitStats(page1, "s => s.cachePending === 0", 15000);
      const st1 = await stageState(page1);
      assert.equal(st1.stats.cachePersistent, true, "Tab 1 holds persistent OPFS cache");

      // 50a. Live Foundry Express GET /modules/foundry-isomap/wasm/isomap.worker.mjs (200 + JS MIME) + module Worker boot!
      const workerCheck = await page1.evaluate(async () => {
        const url = "/modules/foundry-isomap/wasm/isomap.worker.mjs";
        const res = await fetch(url, { cache: "no-store" });
        const contentType = res.headers.get("content-type") ?? "";
        const bodyLen = (await res.text()).length;
        const booted = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("module worker boot timed out")), 8000);
          const w = new Worker(url, { type: "module" });
          w.onerror = ev => {
            clearTimeout(timer);
            w.terminate();
            reject(new Error(`worker error: ${ev.message || "unknown"}`));
          };
          w.onmessage = ev => {
            clearTimeout(timer);
            w.terminate();
            resolve(ev.data);
          };
          w.postMessage({ type: "init", id: 1, root: 1, base: [], mounts: [], limit: 1024 });
        });
        return { status: res.status, contentType, bodyLen, booted };
      });
      assert.equal(workerCheck.status, 200, "Foundry Express serves isomap.worker.mjs with HTTP 200");
      assert.match(workerCheck.contentType, /(text|application)\/javascript/i,
        `worker served with JS MIME type (${workerCheck.contentType})`);
      assert.ok(workerCheck.bodyLen > 10000, "worker script is non-empty");
      assert.equal(workerCheck.booted?.type, "reply", "module Worker executed init command and replied cleanly");
      assert.deepEqual(workerCheck.booted?.value, { mounts: [] }, "module Worker init returned empty mounts");

      // 50b. Concurrent Tab 2 in the EXACT SAME BrowserContext -> observe real `OPFSStoreBusyError` via
      // passive Worker message observer -> ephemeral fallback -> reacquire after Tab 1 UNMOUNTS (while still open)!
      let tab2WorkerReqs = 0;
      const tab2Errors = [];
      const page2 = await gm1.context.newPage();
      await page2.addInitScript(() => {
        const NativeWorker = globalThis.Worker;
        globalThis.__isomapWorkerMsgs = [];
        globalThis.Worker = class ObservedWorker extends NativeWorker {
          constructor(url, opts) {
            super(url, opts);
            if (String(url).includes("isomap.worker.mjs")) {
              this.addEventListener("message", ev => {
                globalThis.__isomapWorkerMsgs.push({
                  type: ev.data?.type ?? null,
                  errorName: ev.data?.error?.name ?? null,
                  errorMessage: ev.data?.error?.message ?? null,
                });
              });
            }
          }
        };
      });
      page2.on("pageerror", e => tab2Errors.push(String(e)));
      const imageFetches = { wasm: 0, trace: 0 };
      let policyReads = 0;
      page2.on("request", req => {
        const url = new URL(req.url()).pathname;
        if (url.endsWith("/isomap.worker.mjs")) tab2WorkerReqs++;
        if (url.endsWith("/wasm/isomap.wasm")) imageFetches.wasm++;
        if (url.endsWith("/wasm/isomap.wasm.trace")) imageFetches.trace++;
        if (url.endsWith(`/${offMapRel}`)) policyReads++;
      });
      await page2.goto(`${base}/game`);
      await page2.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60000 });
      await waitStage(page2, ids.iso);
      const st2 = await stageState(page2);
      assert.equal(st2.phase.state, "ready", "Tab 2 mounts cleanly despite OPFSStoreBusyError");
      assert.equal(st2.stats.cachePersistent, false, "Tab 2 falls back cleanly to ephemeral (non-persistent)");
      assert.equal(tab2WorkerReqs, 1, `Tab 2 tried storage worker once and omitted worker on fallback (${tab2WorkerReqs})`);
      assert.deepEqual(imageFetches, { wasm: 1, trace: 1 }, "ephemeral retry reuses the initial compiled image");
      assert.equal(tab2Errors.length, 0, `Tab 2 had zero pageerror (${tab2Errors.join("; ")})`);
      const tab2WorkerMsgs = await page2.evaluate(() => globalThis.__isomapWorkerMsgs ?? []);
      assert.ok(tab2WorkerMsgs.some(m => m.errorName === "OPFSStoreBusyError"),
        `Tab 2 worker actually reported OPFSStoreBusyError (saw ${JSON.stringify(tab2WorkerMsgs)})`);
      const tab2Img = decodeShot(await page2.screenshot());
      assert.ok(count(tab2Img, 200, 150, 1250, 760, c => c[0] + c[1] + c[2] > 90) > 30000, "Tab 2 renders full playable map");

      // Unmount Tab 1 (`Plain`) WHILE KEEPING TAB 1 OPEN -> proves `Stage#unmount()` (not tab destruction) releases lock!
      await waitPlain(page1, ids.plain);
      assert.equal(page1.isClosed(), false, "Tab 1 stays open on Plain during Tab 2 reacquisition");
      // A document reload gets a fresh compiled image; mounting again within that page must not.
      imageFetches.wasm = imageFetches.trace = 0;
      await page2.reload();
      await page2.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60000 });
      await waitStage(page2, ids.iso);
      await waitStats(page2, "s => s.cachePending === 0", 10000);
      const st2Acq = await stageState(page2);
      assert.equal(page1.isClosed(), false, "Tab 1 remained open throughout reacquisition");
      assert.equal(st2Acq.stats.cachePersistent, true, "Tab 2 acquired persistent OPFS after Tab 1 unmounted (while Tab 1 open)");
      assert.equal(st2Acq.stats.mapCacheHits, 1, "Tab 2 got warm map hit from Tab 1's persisted OPFS cache");
      assert.equal(st2Acq.stats.mapCacheMisses, 0);
      await page1.close();

      // 50c. Off-scene `--policy` service runs with zero OPFS / worker interference!
      const floor3 = [];
      for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) floor3.push({ x, y, tile: "f" });
      publish(dataPath, offMapRel, v2Bundle({
        name: "OffScenePolicy",
        cols: 3,
        rows: 3,
        tiles: { f: { png: diamondSized(128, 64, [90, 95, 110, 255]), anchor: [64, 32] } },
        layers: [{ name: "floor", kind: "ground", elevation: 0, tiles: floor3 }],
        features: { gate: { active: false, gmOnly: true }, lamp: { active: false, gmOnly: true } },
      }));
      const offCreated = await createScene(page2, { name: "OffScene Policy", relPath: offMapRel, cols: 3, rows: 3 });
      offSceneId = offCreated.sceneId;
      const workerReqsBeforePolicy = tab2WorkerReqs;
      const policy = await page2.evaluate(async ({ sceneId, levelId }) => {
        const replies = await Promise.all(["gate", "lamp"].map(id => game.users.activeGM.query("foundry-isomap.mapAction", {
          op: "feature", scene: sceneId, levelId, id, active: true,
        })));
        return { replies, flags: game.scenes.get(sceneId).getFlag("foundry-isomap", "features")?.[levelId] };
      }, { sceneId: offSceneId, levelId: offCreated.levelId });
      assert.ok(policy.replies.every(reply => reply?.ok), `parallel off-scene actions succeeded (${JSON.stringify(policy)})`);
      assert.deepEqual(policy.flags, { gate: true, lamp: true }, "both policy decisions commit without losing a sibling flag");
      assert.equal(policyReads, 1, "parallel off-scene actions share one policy ZIP read");
      assert.deepEqual(imageFetches, { wasm: 1, trace: 1 }, "isolated off-scene owner reuses the live compiled image");
      assert.equal(tab2WorkerReqs, workerReqsBeforePolicy, "--policy spawned zero storage workers");
      assert.equal((await stageState(page2)).stats.cachePersistent, true, "live Stage OPFS unaffected by --policy");

      // 50d-1. Corrupt OPFS record via a real minimal Titan browser test image on the SAME scratch origin while unmounted!
      await waitPlain(page2, ids.plain);
      tmpCorruptDir = fs.mkdtempSync(path.join(os.tmpdir(), "isomap-opfs-corrupt-"));
      const corruptAssets = buildOpfsCorruptorImage(tmpCorruptDir);
      await gm1.context.route("**/__isomap_opfs_corrupt/*", async route => {
        const name = new URL(route.request().url()).pathname.split("/").pop();
        const asset = corruptAssets[name];
        if (!asset) return route.fulfill({ status: 404 });
        return route.fulfill({ status: 200, contentType: asset.contentType, body: asset.body });
      });
      const corruptOut = await page2.evaluate(async () => {
        const mod = await import("/__isomap_opfs_corrupt/corrupt.mjs");
        const lines = [];
        const dec = new TextDecoder();
        const inst = mod.default({
          locateFile: name => new URL(name, new URL("/__isomap_opfs_corrupt/", location.href)).href,
          stdout: chunk => { lines.push(typeof chunk === "string" ? chunk : dec.decode(chunk)); },
          vfs: { mounts: { "/cache": { backend: "opfs", directory: "foundry-isomap.cache" } } },
        });
        await inst.initialize();
        const res = await inst.run([]);
        await inst.dispose();
        return {
          kind: res.kind,
          status: res.status,
          out: lines.join(""),
          err: dec.decode(res.bytes ?? new Uint8Array()),
          trace: dec.decode(res.trace ?? new Uint8Array()),
        };
      });
      await gm1.context.unroute("**/__isomap_opfs_corrupt/*");
      assert.ok((corruptOut.kind === "returned" || corruptOut.kind === "exited") && corruptOut.status === 0,
        `Titan OPFS corruptor exited cleanly (${JSON.stringify(corruptOut)})`);
      const corrMatch = corruptOut.out.match(/CORRUPTED=(\d+)/);
      assert.ok(corrMatch && Number(corrMatch[1]) >= 2, `corrupted >= 2 real OPFS .bin records (${corruptOut.out})`);

      // Remount Arcane Library -> silent miss + unlink + clean rebuild + real pixels (no blank Stage)!
      await viewScene(page2, ids.iso);
      await waitStage(page2, ids.iso);
      await waitStats(page2, "s => s.cachePending === 0 && s.cacheWrites >= 2", 15000);
      const afterCorrupt = await stageState(page2);
      assert.equal(afterCorrupt.phase.state, "ready");
      assert.equal(afterCorrupt.stats.cachePersistent, true, "corrupt OPFS entries stay persistent and self-heal");
      assert.equal(afterCorrupt.stats.mapCacheMisses, 1, "corrupt map record silently missed");
      assert.equal(afterCorrupt.stats.sheetCacheMisses, 1, "corrupt sheet record silently missed");
      assert.equal(afterCorrupt.stats.mapCacheHits, 0);
      assert.equal(afterCorrupt.stats.sheetCacheHits, 0);
      const healedImg = decodeShot(await page2.screenshot());
      assert.ok(count(healedImg, 200, 150, 1250, 760, c => c[0] + c[1] + c[2] > 90) > 30000, "healed stage draws full map");

      // Next switch back confirms rebuilt records now hit cleanly!
      await waitPlain(page2, ids.plain);
      await viewScene(page2, ids.iso);
      await waitStage(page2, ids.iso);
      const afterHeal = await stageState(page2);
      assert.equal(afterHeal.stats.mapCacheHits, 1, "rebuilt map hits after corrupt recovery");
      assert.equal(afterHeal.stats.sheetCacheHits, 1, "rebuilt sheet hits after corrupt recovery");
      assert.equal(afterHeal.stats.mapCacheMisses, 0);
      assert.equal(afterHeal.stats.sheetCacheMisses, 0);
      assert.deepEqual(imageFetches, { wasm: 1, trace: 1 }, "two more stage mounts did not fetch the image or trace again");

      // 50d-2. Real over-cap hydration `RangeError` (same populated OPFS store, 64 KiB cap) -> clean ephemeral fallback!
      await waitPlain(page2, ids.plain);
      await gm1.context.route("**/modules/foundry-isomap/scripts/wasm-runtime.mjs*", async route => {
        const res = await route.fetch();
        const text = await res.text();
        const patched = text.replace("160 * 1024 * 1024", "65536");
        assert.notEqual(patched, text, "patched MAX_HYDRATED_BYTES in test route");
        await route.fulfill({ response: res, body: patched });
      });
      await page2.reload();
      await page2.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60000 });
      await viewScene(page2, ids.iso);
      await waitStage(page2, ids.iso);
      const overCap = await stageState(page2);
      assert.equal(overCap.phase.state, "ready", "over-cap hydration RangeError falls back without blank Stage");
      assert.equal(overCap.stats.cachePersistent, false, "over-cap hydration fell back to ephemeral");
      const overCapImg = decodeShot(await page2.screenshot());
      assert.ok(count(overCapImg, 200, 150, 1250, 760, c => c[0] + c[1] + c[2] > 90) > 30000, "over-cap fallback draws map");
      await gm1.context.unroute("**/modules/foundry-isomap/scripts/wasm-runtime.mjs*");

      // Clean up temporary off-scene policy Scene before closing GM context.
      if (offSceneId) {
        await page2.evaluate(async sid => { await game.scenes.get(sid)?.delete(); }, offSceneId);
        offSceneId = null;
      }

      // 50e. Player One privacy + Finding #1 hidden/unseen/shared-URL diagnostic gating + GM control!
      const hidden404Rel = "isomap-tests/privacy-hidden-npc-404.png";
      const unseen404Rel = "isomap-tests/privacy-unseen-goblin-404.png";
      const unseenClampRel = "isomap-tests/privacy-unseen-clamped.png";
      const shared404Rel = "isomap-tests/privacy-shared-404.png";
      const sharedClampRel = "isomap-tests/privacy-shared-clamped.png";
      const clampedPng = spritesheet({
        frame: [32, 32], anchor: [16, 28], tile_size: 0.001, facings: ["s"],
        animations: { idle: { start: 0, count: 1, fps: 4 }, run: { start: 0, count: 1, fps: 10 } },
      }, 1, 1, (_c, _r, lx, ly) => (Math.hypot(lx - 16, ly - 16) <= 12 ? [240, 180, 40, 255] : [0, 0, 0, 0]));
      publish(dataPath, unseenClampRel, clampedPng);
      publish(dataPath, sharedClampRel, clampedPng);

      // Place (all with `displayName: ALWAYS` so token names are populated in snapshots, genuinely testing
      // Finding #1 name/URL leak suppression): Hero (5,5 owned visible), Scout (6,5 hidden=true + 404),
      // Goblin (14,4 unseen behind walls + 404), and temporary ClampedNpc (15,4 unseen behind walls + clamped sheet).
      const clampedNpcId = await page2.evaluate(async ({ ids, hidden404Rel, unseen404Rel, unseenClampRel, SPRITESHEET, MODULE_ID }) => {
        const scene = game.scenes.get(ids.iso);
        const ALWAYS = CONST.TOKEN_DISPLAY_MODES.ALWAYS;
        await scene.update({ tokenVision: true, "environment.darknessLevel": 0.85, "environment.globalLight.enabled": false });
        await scene.updateEmbeddedDocuments("Token", [
          { _id: ids.tokens.Hero, x: 500, y: 500, hidden: false, displayName: ALWAYS, [`flags.${MODULE_ID}.spritesheet`]: SPRITESHEET },
          { _id: ids.tokens.Scout, x: 600, y: 500, hidden: true, displayName: ALWAYS, [`flags.${MODULE_ID}.spritesheet`]: hidden404Rel },
          { _id: ids.tokens.Goblin, x: 1400, y: 400, hidden: false, displayName: ALWAYS, [`flags.${MODULE_ID}.spritesheet`]: unseen404Rel },
        ], { animate: false });
        const level = scene.levels.contents[0].id;
        const doc = (await game.actors.get(ids.scout).getTokenDocument({ x: 1500, y: 400, level })).toObject();
        doc.name = "ClampedNpc";
        doc.hidden = false;
        doc.displayName = ALWAYS;
        doc.flags = { ...(doc.flags ?? {}), [MODULE_ID]: { spritesheet: unseenClampRel } };
        const [made] = await scene.createEmbeddedDocuments("Token", [doc]);
        return made.id;
      }, { ids, hidden404Rel, unseen404Rel, unseenClampRel, SPRITESHEET, MODULE_ID });

      const player = await join(browser, "Player One");
      try {
        let hiddenProbes = 0;
        player.page.on("request", req => { if (req.url().includes(hidden404Rel)) hiddenProbes++; });
        // Remount Player One after installing request counter so initial preload is observed cleanly.
        await player.page.reload();
        await player.page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60000 });
        await waitStage(player.page, ids.iso);
        await player.page.waitForTimeout(350);

        const pState = await stageState(player.page);
        assert.equal(pState.stats.cachePersistent, true, "Player One has independent persistent OPFS cache");
        assert.equal(typeof pState.stats.firstFrameSheetCount, "number");
        assert.equal(typeof pState.stats.firstFramePendingPawns, "number");
        assert.equal(pState.stats.firstFramePendingPawns, 0, "Player One sees zero pawn flash on Frame 1");
        assert.ok(pState.stats.firstFrameSheetCount >= 1, "Player One sees own Hero spritesheet on Frame 1");
        const leaked = GM_ONLY_CACHE_KEYS.filter(k => k in pState.stats);
        assert.deepEqual(leaked, [], `Player One must NOT receive any GM-only cache counters (leaked=${leaked.join(",")})`);
        const serialized = JSON.stringify({ stats: pState.stats, map: pState.map });
        assert.ok(!/kenney-adventurer|\.png|\.webp|\.zip|\bHero\b|\bGoblin\b|\bScout\b|\bClampedNpc\b/.test(serialized),
          `Player One stats/map leak zero URLs, filenames, or actor names: ${serialized}`);

        // Finding #1 negative: hidden NPC sheet is NEVER fetched, and hidden + unseen 404/clamped NPCs emit 0 notices!
        assert.equal(hiddenProbes, 0, `Player One made 0 GET requests for hidden NPC 404 URL (got ${hiddenProbes})`);
        const hiddenNotes = await notifications(player.page);
        assert.equal(hiddenNotes.length, 0,
          `Player One received 0 sheet failure/clamp notices for hidden/unseen NPCs (got ${hiddenNotes.join(" | ")})`);

        // Finding #1 shared-URL 404: unseen Goblin + visible owned Hero share `shared404Rel` ->
        // Player One sees sanitized notice with Hero's name + "unavailable", NEVER Goblin or raw URL/404!
        await page2.evaluate(async ({ ids, shared404Rel, MODULE_ID }) => {
          await game.scenes.get(ids.iso).updateEmbeddedDocuments("Token", [
            { _id: ids.tokens.Goblin, [`flags.${MODULE_ID}.spritesheet`]: shared404Rel },
            { _id: ids.tokens.Hero, [`flags.${MODULE_ID}.spritesheet`]: shared404Rel },
          ], { animate: false });
        }, { ids, shared404Rel, MODULE_ID });
        await player.page.evaluate(() => ui.notifications.clear());
        await player.page.reload();
        await player.page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60000 });
        await waitStage(player.page, ids.iso);
        await player.page.waitForFunction(() => [...document.querySelectorAll("#notifications .notification")]
          .some(n => /Hero/i.test(n.textContent)), null, { timeout: 8000 });
        const shared404Notes = await notifications(player.page);
        assert.ok(shared404Notes.some(n => /Hero/i.test(n) && /unavailable/i.test(n)),
          `Player One got sanitized Hero unavailable notice (${shared404Notes.join(" | ")})`);
        assert.ok(!shared404Notes.some(n => /Goblin|Scout|ClampedNpc|privacy-shared-404|404|http/i.test(n)),
          `Player One shared-404 notice leaked zero NPC names/URLs/HTTP status (${shared404Notes.join(" | ")})`);

        // Finding #1 shared-URL clamped: unseen Goblin + visible owned Hero share `sharedClampRel` ->
        // Player One sees rescale-clamped notice with Hero's name, NEVER Goblin or URL!
        await page2.evaluate(async ({ ids, sharedClampRel, MODULE_ID }) => {
          await game.scenes.get(ids.iso).updateEmbeddedDocuments("Token", [
            { _id: ids.tokens.Goblin, [`flags.${MODULE_ID}.spritesheet`]: sharedClampRel },
            { _id: ids.tokens.Hero, [`flags.${MODULE_ID}.spritesheet`]: sharedClampRel },
          ], { animate: false });
        }, { ids, sharedClampRel, MODULE_ID });
        await player.page.evaluate(() => ui.notifications.clear());
        await player.page.reload();
        await player.page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60000 });
        await waitStage(player.page, ids.iso);
        await player.page.waitForFunction(() => [...document.querySelectorAll("#notifications .notification")]
          .some(n => /Hero/i.test(n.textContent)), null, { timeout: 8000 });
        const sharedClampNotes = await notifications(player.page);
        assert.ok(sharedClampNotes.some(n => /Hero/i.test(n)),
          `Player One got clamped notice for owned visible Hero (${sharedClampNotes.join(" | ")})`);
        assert.ok(!sharedClampNotes.some(n => /Goblin|Scout|ClampedNpc|privacy-shared-clamped|http/i.test(n)),
          `Player One shared-clamp notice leaked zero NPC names/URLs (${sharedClampNotes.join(" | ")})`);

        // Finding #1 legitimate GM control: GM still receives full SheetFailed (name + real reason) & SheetRescaleClamped!
        await waitPlain(page2, ids.plain);
        await page2.evaluate(async ({ ids, unseen404Rel, SPRITESHEET, MODULE_ID }) => {
          ui.notifications.clear();
          await game.scenes.get(ids.iso).updateEmbeddedDocuments("Token", [
            { _id: ids.tokens.Hero, [`flags.${MODULE_ID}.spritesheet`]: SPRITESHEET },
            { _id: ids.tokens.Goblin, [`flags.${MODULE_ID}.spritesheet`]: unseen404Rel },
          ], { animate: false });
        }, { ids, unseen404Rel, SPRITESHEET, MODULE_ID });
        await viewScene(page2, ids.iso);
        await waitStage(page2, ids.iso);
        await page2.waitForFunction(() => [...document.querySelectorAll("#notifications .notification")].length >= 3,
          null, { timeout: 10000 });
        const gmNotes = await notifications(page2);
        assert.ok(gmNotes.some(n => /Scout/i.test(n) && /404|privacy-hidden-npc-404/i.test(n)),
          `GM received full SheetFailed diagnostic for hidden Scout (${gmNotes.join(" | ")})`);
        assert.ok(gmNotes.some(n => /Goblin/i.test(n) && /404|privacy-unseen-goblin-404/i.test(n)),
          `GM received full SheetFailed diagnostic for unseen Goblin (${gmNotes.join(" | ")})`);
        assert.ok(gmNotes.some(n => /ClampedNpc/i.test(n)),
          `GM received SheetRescaleClamped diagnostic for ClampedNpc (${gmNotes.join(" | ")})`);
      } finally {
        await player.context.close();
        await page2.evaluate(async ({ sid, tid }) => {
          const s = game.scenes.get(sid);
          if (s?.tokens.get(tid)) await s.deleteEmbeddedDocuments("Token", [tid]);
        }, { sid: ids.iso, tid: clampedNpcId }).catch(() => {});
        await restoreIsoDefaults(page2, ids).catch(() => {});
      }
    } finally {
      if (tmpCorruptDir) fs.rmSync(tmpCorruptDir, { recursive: true, force: true });
      await gm1.context.close();
    }

    // 50d-3. Finding #2 — Wrong-kind OPFS mount (`TypeMismatchError`): regular file at "foundry-isomap.cache"
    // must trigger single ephemeral fallback WITHOUT blanking Stage AND preserve the file untouched!
    const mismatch = await join(browser, "Gamemaster", {
      init: () => {
        const NativeWorker = globalThis.Worker;
        globalThis.__isomapWorkerMsgs = [];
        globalThis.Worker = class ObservedWorker extends NativeWorker {
          constructor(url, opts) {
            super(url, opts);
            if (String(url).includes("isomap.worker.mjs")) {
              this.addEventListener("message", ev => {
                globalThis.__isomapWorkerMsgs.push({
                  type: ev.data?.type ?? null,
                  errorName: ev.data?.error?.name ?? null,
                });
              });
            }
          }
        };
      },
    });
    const mismatchErrors = [];
    mismatch.page.on("pageerror", e => mismatchErrors.push(String(e)));
    let mismatchWorkerReqs = 0;
    mismatch.page.on("request", req => { if (req.url().includes("isomap.worker.mjs")) mismatchWorkerReqs++; });
    try {
      await waitPlain(mismatch.page, ids.plain);
      await mismatch.page.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        try { await root.removeEntry("foundry-isomap.cache", { recursive: true }); } catch { /* absent */ }
        const fh = await root.getFileHandle("foundry-isomap.cache", { create: true });
        const w = await fh.createWritable();
        await w.write("KEEP_USER_FILE_SENTINEL_V030");
        await w.close();
        globalThis.__isomapWorkerMsgs = [];
      });
      mismatchWorkerReqs = 0;
      await viewScene(mismatch.page, ids.iso);
      await waitStage(mismatch.page, ids.iso);
      const mState = await stageState(mismatch.page);
      assert.equal(mState.phase.state, "ready", "TypeMismatchError falls back without blanking Stage");
      assert.equal(mState.stats.cachePersistent, false, "TypeMismatchError falls back cleanly to ephemeral");
      assert.equal(mismatchWorkerReqs, 1, `TypeMismatchError attempted storage worker once (${mismatchWorkerReqs})`);
      assert.equal(mismatchErrors.length, 0, `zero pageerror on TypeMismatchError (${mismatchErrors.join("; ")})`);
      const mMsgs = await mismatch.page.evaluate(() => globalThis.__isomapWorkerMsgs ?? []);
      assert.ok(mMsgs.some(m => m.errorName === "TypeMismatchError"),
        `worker actually reported TypeMismatchError (saw ${JSON.stringify(mMsgs)})`);
      const mImg = decodeShot(await mismatch.page.screenshot());
      assert.ok(count(mImg, 200, 150, 1250, 760, c => c[0] + c[1] + c[2] > 90) > 30000, "TypeMismatchError fallback draws full map");
      // Verify the pre-existing sentinel regular file is preserved untouched!
      const preserved = await mismatch.page.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        const fh = await root.getFileHandle("foundry-isomap.cache");
        return (await fh.getFile()).text();
      });
      assert.equal(preserved, "KEEP_USER_FILE_SENTINEL_V030", "wrong-kind OPFS file preserved untouched");
    } finally {
      await mismatch.page.evaluate(async () => {
        try {
          const root = await navigator.storage.getDirectory();
          await root.removeEntry("foundry-isomap.cache", { recursive: true });
        } catch { /* ignore */ }
      }).catch(() => {});
      await mismatch.context.close();
    }

    // 50d-4. Finding #2 — Actual 2 s storage-start watchdog (held worker response > 2s, NOT immediate abort)
    // + zero pageerrors/unhandled rejections + subsequent OPFS lock reacquisition!
    const stalled = await join(browser, "Gamemaster", {
      init: () => {
        globalThis.__isomapUnhandled = [];
        globalThis.addEventListener("unhandledrejection", ev => {
          globalThis.__isomapUnhandled.push(String(ev.reason));
        });
      },
    });
    const stalledErrors = [];
    stalled.page.on("pageerror", e => stalledErrors.push(String(e)));
    let releaseStall = null;
    const stallGate = new Promise(r => { releaseStall = r; });
    try {
      await waitPlain(stalled.page, ids.plain);
      let workerReqAt = 0;
      await stalled.context.route("**/isomap.worker.mjs*", async route => {
        if (workerReqAt === 0) workerReqAt = Date.now();
        await stallGate;
        await route.continue().catch(() => {});
      });
      await viewScene(stalled.page, ids.iso);
      await waitStage(stalled.page, ids.iso);
      const readyAfterStallAt = Date.now();
      assert.ok(workerReqAt > 0, "storage worker request intercepted by stall route");
      assert.ok(readyAfterStallAt - workerReqAt >= 1800,
        `2 s storage-start watchdog waited before falling back (${readyAfterStallAt - workerReqAt} ms)`);
      const stState = await stageState(stalled.page);
      assert.equal(stState.phase.state, "ready", "stalled storage worker recovers via 2 s watchdog");
      assert.equal(stState.stats.cachePersistent, false, "watchdog fallback runs ephemeral");
      const stImg = decodeShot(await stalled.page.screenshot());
      assert.ok(count(stImg, 200, 150, 1250, 760, c => c[0] + c[1] + c[2] > 90) > 30000, "watchdog fallback draws full map");
      assert.equal(stalledErrors.length, 0, `zero pageerror on watchdog fallback (${stalledErrors.join("; ")})`);
      const unhandled = await stalled.page.evaluate(() => globalThis.__isomapUnhandled ?? []);
      assert.equal(unhandled.length, 0, `zero unhandledrejection on watchdog fallback (${unhandled.join("; ")})`);

      // Release & unroute stall -> remount cleanly reacquires persistent OPFS!
      releaseStall();
      await stalled.context.unroute("**/isomap.worker.mjs*");
      await waitPlain(stalled.page, ids.plain);
      await viewScene(stalled.page, ids.iso);
      await waitStage(stalled.page, ids.iso);
      assert.equal((await stageState(stalled.page)).stats.cachePersistent, true,
        "remount after watchdog fallback cleanly reacquires persistent OPFS");

      // Inject a TypeError *after* the real durable Wasm initialization. This
      // name is retryable during OPFS startup only. Reaching a playable
      // no-VFS Stage here would hide the actual initialization failure.
      await waitPlain(stalled.page, ids.plain);
      await stalled.page.route("**/modules/foundry-isomap/wasm/isomap.mjs", route => route.fulfill({
        contentType: "text/javascript",
        body: `
          import create, { compile } from "./isomap.mjs?real-image";
          export { compile };
          globalThis.__isomapInitAttempts = [];
          export default function(options) {
            globalThis.__isomapInitAttempts.push(options.vfs ? "persistent" : "ephemeral");
            const owner = create(options);
            if (!options.vfs || globalThis.__isomapInitAttempts.length !== 1) return owner;
            return {
              async initialize() {
                await owner.initialize();
                throw new TypeError("post-storage initialization fault");
              },
              dispose: (...args) => owner.dispose(...args),
            };
          }
        `,
      }));
      await stalled.page.reload();
      await stalled.page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60000 });
      await viewScene(stalled.page, ids.iso);
      await stalled.page.waitForFunction(() => ["failed", "ready"].includes(
        game.modules.get("foundry-isomap").api.stage?.state.phase.state));
      const failed = await stageState(stalled.page);
      assert.equal(failed.phase.state, "failed", "a post-storage initialization error must fail visibly, not retry");
      assert.match(failed.phase.message, /post-storage initialization fault/);
      assert.deepEqual(await stalled.page.evaluate(() => globalThis.__isomapInitAttempts), ["persistent"],
        "no ephemeral attempt after the durable mount started successfully");
      await waitPlain(stalled.page, ids.plain);
      await viewScene(stalled.page, ids.iso);
      await waitStage(stalled.page, ids.iso);
      assert.equal((await stageState(stalled.page)).stats.cachePersistent, true,
        "failed initialization released its OPFS handle for the next real mount");
    } finally {
      releaseStall?.();
      await stalled.context.unroute("**/isomap.worker.mjs*").catch(() => {});
      await stalled.context.close();
    }

    // 50d-5. Worker-blocked / CSP fallback in a fresh context -> ephemeral, playable, no blank Stage!
    const blocked = await join(browser, "Gamemaster");
    try {
      await waitPlain(blocked.page, ids.plain);
      await blocked.context.route("**/isomap.worker.mjs*", route => route.abort("blockedbyclient"));
      await viewScene(blocked.page, ids.iso);
      await waitStage(blocked.page, ids.iso);
      const bState = await stageState(blocked.page);
      assert.equal(bState.phase.state, "ready", "worker-blocked/CSP context still mounts cleanly");
      assert.equal(bState.stats.cachePersistent, false, "worker-blocked falls back to ephemeral");
      const bImg = decodeShot(await blocked.page.screenshot());
      assert.ok(count(bImg, 200, 150, 1250, 760, c => c[0] + c[1] + c[2] > 90) > 30000, "worker-blocked renders full map");
    } finally {
      await blocked.context.close();
    }

    // 50d-6. Insecure context (`isSecureContext === false`) -> 0 worker requests, ephemeral, playable!
    let insecureWorkerReqs = 0;
    const insecure = await join(browser, "Gamemaster", {
      init: () => {
        Object.defineProperty(globalThis, "isSecureContext", { get: () => false, configurable: true });
      },
    });
    try {
      insecure.page.on("request", req => { if (req.url().includes("isomap.worker.mjs")) insecureWorkerReqs++; });
      await waitPlain(insecure.page, ids.plain);
      insecureWorkerReqs = 0;
      await viewScene(insecure.page, ids.iso);
      await waitStage(insecure.page, ids.iso);
      const iState = await stageState(insecure.page);
      assert.equal(iState.phase.state, "ready", "insecure context mounts cleanly");
      assert.equal(iState.stats.cachePersistent, false, "insecure context bypasses OPFS");
      assert.equal(insecureWorkerReqs, 0, "insecure context never requests isomap.worker.mjs");
      const iImg = decodeShot(await insecure.page.screenshot());
      assert.ok(count(iImg, 200, 150, 1250, 760, c => c[0] + c[1] + c[2] > 90) > 30000, "insecure context draws full map");
    } finally {
      await insecure.context.close();
    }
  });
}
