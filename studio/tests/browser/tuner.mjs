import assert from "node:assert/strict";
import { count } from "../../../tests/lib/png.mjs";
import { strip } from "./fixtures.mjs";
import { canvasClick, canvasOf, drop, facts, frames, healthy, metadata, open, pane, sameArt, save, shot, waitFor } from "./driver.mjs";

const red = ([r, g, b]) => r > 160 && g < 100 && b < 80;
const colors = (img, [x, y, w, h], match) => count(img, x, y, x + w, y + h, match);

export async function tuner(page, { dir }) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "/tokens/");
  const raw = strip(false), source = strip(true);

  // 1. Raw untagged PNG requires explicit grid confirmation before export.
  await drop(page, [raw]);
  await waitFor(page, f => f.raw === true, "raw sheet needs confirmation");
  await shot(page, "raw-candidates");
  const downloads = [];
  page.on("download", d => downloads.push(d));
  await pane(page, 55, 24);
  await frames(page, 3);
  assert.equal(downloads.length, 0, "no raw export without explicit confirmation");

  // 2. Tagged PNG loads directly on the isometric diamond with exact source pixels preserved.
  await drop(page, [source]);
  const loaded = await waitFor(page, f => f.raw === false && f.anchor?.[0] === 16 && f.anchor[1] === 48 && f.viewport, "tagged sheet loaded");
  const initial = await shot(page, "grounding");
  const one = colors(initial, loaded.viewport, red);
  assert.ok(one > 200, "real red frame visible on the isometric diamond");

  // 3. Swipe outside the explicit foot handle MUST NOT mutate anchor/revision.
  const box = await canvasOf(page).boundingBox();
  const [vx, vy, vw, vh] = loaded.viewport;
  const revBefore = loaded.revision;
  await page.mouse.move(box.x + vx + vw * 0.25, box.y + vy + vh * 0.25);
  await page.mouse.down();
  await page.mouse.move(box.x + vx + vw * 0.25, box.y + vy + vh * 0.65, { steps: 6 });
  await page.mouse.up();
  await frames(page, 4);
  const afterSwipe = await facts(page);
  assert.equal(afterSwipe.revision, revBefore, "dragging outside foot handle must not mutate anchor");
  assert.deepEqual(afterSwipe.anchor, [16, 48]);

  // 4. Lossless export preserves all non-isomap PNG chunks and frameGrid byte-for-byte.
  await healthy(page);
  const edited = await save(page, dir, "edited.png");
  sameArt(source.buffer, edited);
  const result = metadata(edited);
  assert.deepEqual(result.frame, [32, 48]);
  assert.deepEqual(result.frameGrid, { cols: 3, rows: 4, margin: [3, 4], gap: [5, 3] });
  assert.deepEqual(result.animations.rune, metadata(source.buffer).animations.rune, "existing custom animation is preserved");

  // 5. Compact / mobile resize (< 860 pt) switches cleanly without reloading the app.
  await page.setViewportSize({ width: 390, height: 844 });
  await waitFor(page, f => f.compact === true && f.viewport, "compact mobile layout on resize");
  await shot(page, "token-compact-390");
  await page.setViewportSize({ width: 1440, height: 900 });
  await waitFor(page, f => f.compact === false && f.viewport, "desktop layout restored on resize");
  await canvasClick(page, vx + vw * 0.5, vy + vh * 0.5);
}
