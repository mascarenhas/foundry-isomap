// A clean Foundry run uses only Node-built legacy fixtures (.zip + .png, still readable). The Studio
// interop gate supplies both exported WebP pairs (.isomap.webp + .webp), so a missing, invalid or
// empty artifact can never use the fixture instead.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { diamond, png, publish, rectPng, v2Bundle } from "./bundle.mjs";
import { dataPath } from "./foundry-data.mjs";
import { altClick, cellPoint, settle, stageState, viewScene, waitStage, waitStats, waitTokenCell } from "./harness.mjs";
import { decode, luma, mean } from "./png.mjs";
import { sceneHarness } from "./v2-tests.mjs";
import { join as joinWorld } from "./browser.mjs";

const cols = 14, rows = 12;
const tag = "Studio beam lab";
const frame = [44, 52];

// Opaque yellow gutters and an opaque magenta first column make contiguous slicing
// and off-by-one frame selection visibly different from either correct facing.
function sheet(spaced) {
  const [w, h] = frame;
  const margin = spaced ? 13 : 0, gap = spaced ? 17 : 0;
  const meta = {
    frame, anchor: [16, 48], tile_size: 128, facings: ["se", "nw"],
    animations: { idle: { start: 1, count: 1 }, run: { start: 0, count: 1 } },
  };
  if (spaced) meta.frameGrid = { cols: 2, rows: 2, margin: [margin, margin], gap: [gap, gap] };
  return png(2 * (w + margin) + gap, 2 * (h + margin) + gap, (x, y) => {
    const u = x - margin, v = y - margin, a = u % (w + gap), b = v % (h + gap);
    if (u < 0 || v < 0 || a >= w || b >= h || u >= 2 * w + gap || v >= 2 * h + gap) return [255, 255, 0, 255];
    if (a < 5 || a > 27 || b < 6 || b > 47) return [0, 0, 0, 0];
    if (u < w) return [255, 0, 255, 255];
    return v < h ? [246, 28, 20, 255] : [18, 45, 248, 255];
  }, { isomap: JSON.stringify(meta), credit: "Studio interoperability" });
}

export function studioFixtures() {
  const ground = Array.from({ length: cols * rows }, (_, i) => ({ tile: "floor", x: i % cols, y: Math.floor(i / cols) }));
  const deck = ground.filter(({ x, y }) => x >= 8 && x <= 12 && y >= 9 && y <= 10)
    .map(({ x, y }) => ({ tile: "deck", x, y, terrain: "#" }));
  const map = v2Bundle({
    name: tag, cols, rows,
    tiles: {
      floor: diamond([200, 200, 200, 255]), deck: diamond([70, 180, 140, 255]),
      shut: { png: rectPng(14, 48, [120, 100, 50, 255]), anchor: [7, 47] },
      leaf: { png: rectPng(4, 8, [60, 48, 20, 255]), anchor: [2, 8] },
    },
    layers: [
      { kind: "ground", name: "Floor", tiles: ground },
      { kind: "ground", name: "Deck", passUnder: true, surface: "deck", elevation: 1, tiles: deck },
    ],
    walls: [{ a: [6.5, -0.5], b: [6.5, 5] }, { a: [6.5, 7], b: [6.5, 11.5] }],
    doors: [{ id: "iris", kind: "wall-e", x: 7, y: 6, a: [6.5, 5], b: [6.5, 7],
      state: "closed", tiles: { closed: "shut", open: "leaf" } }],
    lights: [
      { x: 3, y: 6, radius: 7, color: [1, 1, 1], flicker: false, halo: false,
        optics: { direction: 270, angle: 60, bright: 3, intensity: 0.64 } },
      { x: 4, y: 2, radius: 3, color: [1, 0, 1], optics: { intensity: 0 } },
    ],
  });
  return { map, art: sheet(true), mapName: "optics.zip", artName: "grid.png" };
}

async function sample(page, im, x, y, lift = 0, radius = 3) {
  const p = await cellPoint(page, x, y, lift);
  return mean(im, p.x, p.y, radius);
}

async function lightChecks(page, ids) {
  // Use Player One to distinguish true black from a GM's deliberately dim ghost map.
  await page.evaluate(async id => {
    canvas.scene.tokens.get(id).object.control({ releaseOthers: true });
    await game.settings.set("foundry-isomap", "flicker", false);
  }, ids.eye);
  await waitStats(page, `s => s.mode === 'sight' && s.doors.iris==='closed' && s.shown.includes('${ids.lit}')`);
  const before = (await stageState(page)).stats;
  for (const key of ["dark", "rear", "beyond"]) assert.ok(!before.shown.includes(ids[key]), `${key} hidden before door opens`);
  const dark = decode(await page.screenshot());
  const inner = luma(await sample(page, dark, 5.1, 6));
  const outside = luma(await sample(page, dark, 5, 8));
  const off = luma(await sample(page, dark, 4, 2));
  const behind = luma(await sample(page, dark, 8, 6));
  assert.ok(inner > 130 && inner < 190, `inner 0.64 gain in linear light: ${inner}`);
  assert.ok(Math.max(off, outside, behind) < 5, `dark cone edge, zero intensity, closed iris: ${outside}, ${off}, ${behind}`);
  await altClick(page, await cellPoint(page, 6.5, 6, 16));
  await waitStats(page, `s => s.doors.iris==='open' && s.shown.includes('${ids.beyond}') && s.explored > ${before.explored}`);
  await page.mouse.move(720, 860);
  await settle(page);
  const after = decode(await page.screenshot());
  const beam = luma(await sample(page, after, 8, 6));
  assert.ok(beam > 35 && beam < inner - 8, `outer beam falls off through the doorway: ${beam} vs ${inner}`);
  assert.ok(luma(await sample(page, after, 5, 8)) < 5, "opening the door does not uncover cells outside the beam");
}

async function sheetChecks(page, id, x, red) {
  const im = decode(await page.screenshot());
  const rgb = await sample(page, im, x, 9, 64 + 23);
  const other = await sample(page, im, 11, 9, 64 + 23);
  assert.ok(red ? rgb[0] > 210 && rgb[1] < 65 && rgb[2] < 65 : rgb[2] > 210 && rgb[0] < 65 && rgb[1] < 75,
    `${id} ${red ? "se" : "nw"} on the raised deck, not a gutter: ${rgb}`);
  assert.ok(other[0] > 210 && other[1] < 65 && other[2] < 65, `legacy tight sheet: ${other}`);
  const foot = await sample(page, im, x, 9, 64 + 5, 1);
  const below = await sample(page, im, x, 9, 64 - 6, 1);
  assert.ok(foot[red ? 0 : 2] > 180 && below[1] > below[0] + 40, `anchor rests on deck: foot=${foot} below=${below}`);
}

async function exercise(page, player, ids, pair, suffix) {
  const dir = `isomap-tests/studio-${suffix}`;
  publish(dataPath, `${dir}/${pair.artName}`, pair.art);
  publish(dataPath, `${dir}/tight.png`, sheet(false));
  const pawn = { actorId: ids.goblin, sheet: "", sightEnabled: false };
  await sceneHarness(page, ids)({
    name: tag, cols, rows, bundle: pair.map, relPath: `${dir}/${pair.mapName}`, globalLight: false, darkness: 1, fog: true,
    tokens: [
      { key: "eye", x: 2, y: 6, actorId: ids.hero, sightRange: 0, sheet: "" },
      { ...pawn, key: "lit", x: 4, y: 6 }, { ...pawn, key: "rear", x: 1, y: 6 },
      { ...pawn, key: "dark", x: 4, y: 3 }, { ...pawn, key: "beyond", x: 9, y: 6 },
      { ...pawn, key: "grid", x: 9, y: 9, surface: "deck", rotation: 270, sheet: `${dir}/${pair.artName}` },
      { ...pawn, key: "tight", x: 11, y: 9, surface: "deck", rotation: 270, sheet: `${dir}/tight.png` },
    ],
  }, async ({ tokens, sceneId }) => {
    await viewScene(player, sceneId);
    try {
      await waitStage(player, sceneId);
      await lightChecks(player, tokens);
    } finally {
      await viewScene(player, ids.iso);
      await waitStage(player, ids.iso);
    }
    await page.evaluate(async () => {
      canvas.tokens.releaseAll();
      await canvas.scene.update({ "environment.globalLight.enabled": true });
    });
    await waitStats(page, "s => s.mode==='full' && s.controlled===0");
    await settle(page);
    await sheetChecks(page, tokens.grid, 9, true);
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ rotation: 90 }).then(() => true), tokens.grid);
    await settle(page);
    await sheetChecks(page, tokens.grid, 9, false);
    await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), tokens.grid);
    await page.keyboard.press("ArrowRight");
    await waitTokenCell(page, tokens.grid, 10, 9);
    await settle(page);
    await page.evaluate(() => canvas.tokens.releaseAll());
    await waitStats(page, "s => s.controlled===0 && s.cachePersistent && s.cachePending===0");
    await sheetChecks(page, tokens.grid, 10, true);
    await viewScene(page, ids.plain);
    await viewScene(page, sceneId);
    await waitStage(page, sceneId);
    await waitStats(page, "s => s.mapCacheHits>0 && s.sheetCacheHits>=2 && s.initialSheetPending===0");
    await sheetChecks(page, tokens.grid, 10, true);
  });
}

export async function runStudioTests({ run, browser, page, ids, reset }) {
  await run("69. Studio Codecs — v2 Optics & Spritesheet FrameGrid", async () => {
    await reset();
    const root = process.env.STUDIO_INTEROP_DIR;
    const player = await joinWorld(browser, "Player One");
    try {
      await waitStage(player.page, ids.iso);
      if (root === undefined) {
        await exercise(page, player.page, ids, studioFixtures(), "node");
      } else {
        assert.ok(root, "STUDIO_INTEROP_DIR must name an artifact directory");
        for (const source of ["native", "browser"]) {
          const input = file => readFileSync(join(root, source, file));
          await exercise(page, player.page, ids, { map: input("optics.isomap.webp"), art: input("grid.webp"),
            mapName: "optics.isomap.webp", artName: "grid.webp" }, source);
        }
      }
    } finally {
      await player.context.close();
    }
  });
}
