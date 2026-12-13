import assert from "node:assert/strict";
import { count } from "../../../tests/lib/png.mjs";
import { strip } from "./fixtures.mjs";
import { canvasClick, drop, facts, frames, healthy, metadata, open, pane, pick, sameArt, save, shot, waitFor } from "./driver.mjs";

// Pane-local coordinates from the wide CUI layout (94 points of chrome).
const left = (page, x, y) => canvasClick(page, x, y + 94);
const right = (page, x, y) => pane(page, 588 - x, y + 94);
const red = ([r, g, b]) => r > 160 && g < 100 && b < 80;
const blue = ([r, g, b]) => b > 170 && r < 80;
const colors = (img, [x, y, w, h], match) => count(img, x, y, x + w, y + h, match);

async function section(page, index) {
  await right(page, 398, 140);
  await right(page, 398, 186 + 32 * index);
  // The closing popup still intercepts clicks on controls revealed beneath it.
  await frames(page, 10);
}

export async function tuner(page, { dir }) {
  await page.setViewportSize({ width: 1440, height: 1140 });
  await open(page, "/tuner/");
  const raw = strip(false), source = strip(true);
  await drop(page, [raw]);
  await waitFor(page, f => f.raw === true, "raw sheet needs confirmation");
  await shot(page, "raw-candidates");
  const downloads = [];
  page.on("download", d => downloads.push(d));
  await pane(page, 55, 25);
  await frames(page, 3);
  assert.equal(downloads.length, 0, "no raw export without explicit confirmation");
  await right(page, 400, 30);
  await waitFor(page, f => f.raw === false && f.anchor, "confirmed first raw candidate");
  const approved = await save(page, dir, "raw.png");
  sameArt(raw.buffer, approved);
  const rawMeta = metadata(approved);
  assert.deepEqual(rawMeta.frame, [32, 48]);
  assert.deepEqual(rawMeta.frameGrid, { cols: 3, rows: 4, margin: [3, 4], gap: [5, 3] });
  assert.deepEqual(rawMeta.anchor, [16, 48]);

  // New document, independent metadata but identical IDAT. The source contact
  // grid is centered at x134 and shows all three cells of the first row.
  await pick(page, "sheet", source);
  await frames(page, 6);
  const { viewport } = await facts(page);
  const initial = await shot(page, "grounding");
  const one = colors(initial, viewport, red);
  assert.ok(one > 200, "real red frame visible on the isometric diamond");
  await left(page, 134, 82);
  await waitFor(page, f => f.frame === 1, "scrub second column");
  const scrub = await shot(page);
  assert.ok(colors(scrub, viewport, blue) > one * 0.6 && colors(scrub, viewport, red) < one * 0.2,
    "blue frame replaces red, not a second sprite drawn on top");
  await left(page, 103, 82);
  await waitFor(page, f => f.frame === 0, "scrub back");
  const sw = await shot(page);
  await left(page, 196, 30);
  const nw = await shot(page);
  // Rows of this sheet have distinct green channels, but the whole sprite
  // occupies less than one percent of the viewport. Measure only its pixels.
  const orange = ([r, g, b]) => r > 160 && g > 60 && g < 100 && b < 80;
  assert.ok(colors(sw, viewport, orange) < one * 0.1 && colors(nw, viewport, orange) > one * 0.8,
    "next facing row changes red sprite to orange");
  // Multi-frame clips include an extra slider between Facing and Play.
  await left(page, 134, 547);
  await waitFor(page, f => f.frame !== 0, "playing animation advances");
  await left(page, 103, 82);
  await waitFor(page, f => f.frame === 0, "contact selection pauses playback");
  await left(page, 134, 657);
  const two = colors(await shot(page), viewport, red);
  await left(page, 210, 657);
  const three = colors(await shot(page), viewport, red);
  assert.ok(two > one * 2.5 && three > two * 1.6, `1×/2×/3× preview areas: ${one}, ${two}, ${three}`);
  await left(page, 48, 657);
  await right(page, 316, 30); // move art left by increasing the source anchor
  await waitFor(page, f => f.anchor?.[0] === 17, "grounding X nudge");
  await right(page, 540, 30);
  await waitFor(page, f => f.anchor?.[1] === 47, "grounding Y nudge");
  await right(page, 558, 475); // nominal width +1
  await right(page, 400, 518);
  await section(page, 1); // frame grid
  await right(page, 408, 338); // left margin +1
  await right(page, 400, 492);
  await section(page, 2); // facing rows
  await right(page, 380, 316); // row 0 (four rows, only one preset)
  await right(page, 380, 362); // nw; swaps with the existing row
  await frames(page, 10);
  await right(page, 410, 559);
  await section(page, 3); // animation clips
  await right(page, 370, 273);
  await page.keyboard.type("victory", { delay: 25 });
  await frames(page);
  await right(page, 400, 315);
  await right(page, 400, 559);
  await healthy(page);
  const edited = await save(page, dir, "edited.png");
  sameArt(source.buffer, edited);
  const result = metadata(edited);
  assert.deepEqual(result.anchor, [17, 47]);
  assert.equal(result.tile_size, 73);
  assert.deepEqual(result.frameGrid, { cols: 3, rows: 4, margin: [4, 4], gap: [5, 3] });
  assert.notDeepEqual(result.facings, metadata(source.buffer).facings, "facing-row edit survives export");
  assert.equal(result.facings.length, 4);
  assert.equal(new Set(result.facings).size, 4);
  assert.equal(result.animations.victory.count, 1);
  assert.deepEqual(result.animations.rune, metadata(source.buffer).animations.rune, "existing custom animation is preserved");
  await right(page, 385, 73); // Test on map
  await waitFor(page, f => f.mode === "editor" && f.camera, "send sheet to test map");
}
