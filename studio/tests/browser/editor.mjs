import assert from "node:assert/strict";
import { luma, difference, count } from "../../../tests/lib/png.mjs";
import { v2Bundle } from "../../../tests/lib/bundle.mjs";
import { canvasClick, cell, clickAt, delta, drop, facts, file, frames, healthy, key, manifest, pane, pick, probe,
  save, shot, open, waitFor } from "./driver.mjs";
import { loose, room, strip, tileset } from "./fixtures.mjs";

async function apply(page, shortcut, start, end) {
  const before = (await facts(page)).revision;
  await key(page, shortcut);
  await clickAt(page, start, end);
  return waitFor(page, f => f.revision > before, `edit ${shortcut} at ${start}`);
}

const red = ([r, g, b]) => r > 80 && r > g * 1.9 && r > b * 1.9;

export async function importArt(page, { kind, dir }) {
  await open(page, "/editor/");
  if (kind === "baked") await drop(page, loose());
  else await pick(page, "tileset", tileset(kind === "grid"));
  await pane(page, 160, 122); // public import review: Create map
  const initial = await waitFor(page, x => x.cols > 4 && x.rows > 4 && x.camera, "new palette map");
  // Loose-file review preserves the incoming order; choose brick after wave.
  if (kind === "baked") await canvasClick(page, 48, 383);
  await apply(page, "b", [3, 3]);
  assert.ok(red(await probe(page, [3, 3])), "painted brick uses the imported red pixels");
  assert.ok(!red(await probe(page, [4, 3])), "its neighbor is still empty");
  const out = manifest(await save(page, dir, `${kind}.zip`));
  assert.deepEqual(Object.keys(out.tiles).sort(), ["brick", "wave"]);
  assert.equal(out.tiles.brick.image, out.tiles.wave.image, "one physical sheet");
  assert.notDeepEqual(out.tiles.brick.rect, out.tiles.wave.rect);
  assert.equal(out.layers[0].tiles[0].tile, "brick");
  if (kind !== "grid") return;
  await apply(page, "e", [3, 3]);
  assert.ok(!red(await probe(page, [3, 3])));
  await key(page, "Control+z");
  assert.ok(red(await probe(page, [3, 3])), "undo restores the actual tile");
  await key(page, "Control+y");
  assert.ok(!red(await probe(page, [3, 3])), "redo erases it again");
  await apply(page, "r", [2, 2], [4, 4]);
  assert.ok(red(await probe(page, [2, 4])) && red(await probe(page, [4, 2])));
  assert.ok(!red(await probe(page, [5, 4])));
  await key(page, "Control+z");
  assert.ok(!red(await probe(page, [2, 4])) && !red(await probe(page, [4, 2])), "one undo reverts the whole rectangle");
  await apply(page, "u", [4, 4]);
  const filled = manifest(await save(page, dir, "fill.zip"));
  assert.equal(filled.layers[0].tiles.length, initial.cols * initial.rows);
  assert.ok(red(await probe(page, [1, 1])) && red(await probe(page, [initial.cols - 2, initial.rows - 2])));
  await key(page, "a");
  await key(page, "Shift+2");
  const ordered = manifest(await save(page, dir, "ordered.zip"));
  assert.deepEqual(ordered.layers.map(x => x.name), [...filled.layers].reverse().map(x => x.name));
  await key(page, "Control+z");
  assert.deepEqual(manifest(await save(page, dir, "layers.zip")).layers, filled.layers);
}

async function alt(page, at) {
  await page.keyboard.down("Alt");
  try { await clickAt(page, at); } finally { await page.keyboard.up("Alt"); }
  await frames(page);
}

async function blockedGeometry(page) {
  const invalid = v2Bundle({ name: "Invalid link", cols: 8, rows: 8, links: [{ from: [1, 1], to: [2, 2] }] });
  await pick(page, "map", file("bad-link.zip", invalid));
  await page.locator("#studio-error:not(:empty)").waitFor();
  assert.match(await page.locator("#studio-error").textContent(), /link|neighbor|cardinal|adjacent/i);
}

export async function editor(page, { dir }) {
  await open(page, "/editor/");
  await blockedGeometry(page);
  const original = room();
  await pick(page, "map", original);
  const info = await waitFor(page, x => x.cols === 12 && x.rows === 10 && x.camera, "v2 room");
  await healthy(page);
  const initial = await shot(page, "editor-multisurface");
  await clickAt(page, [4, 3], [6, 2], { button: "middle" });
  await waitFor(page, f => Math.abs(f.camera[0] - info.camera[0]) > 8, "real middle-button pan");
  assert.ok(delta(initial, await shot(page), info.viewport) > 1);
  await key(page, "f");
  await waitFor(page, f => f.camera[0] === info.camera[0], "fit after pan");
  const near = await probe(page, [2, 3]), far = await probe(page, [2, 1]);
  assert.ok(near[0] - far[0] > 10, `forward cone and dark rear: ${near}, ${far}`);
  const deck = [7, 7, 1];
  assert.ok(!red(await probe(page, deck)));
  await alt(page, [3, 7]);
  assert.ok(red(await probe(page, deck)), "authored lever reveals the red upper deck");
  await key(page, "n");
  assert.ok(!red(await probe(page, deck)), "base-only view hides the upper deck");
  const water = await probe(page, [7, 7, -0.5]);
  assert.ok(water[2] > water[0] * 1.8, `negative-elevation canal: ${water}`);
  await key(page, "n");
  assert.ok(red(await probe(page, deck)), "deck plane restores elevated surface");
  await key(page, "n");
  // The secret door starts concealed. Its panel reveals it as closed, then a
  // direct Alt-click opens the leaf. A second panel click conceals it again.
  await alt(page, [4, 7]);
  const closed = await shot(page);
  await alt(page, [8, 3]);
  const opened = await shot(page);
  const leaf = cell(await facts(page), 8, 3);
  assert.ok(difference(closed, opened, leaf.x - 15, leaf.y - 28, leaf.x + 15, leaf.y) > 3, "revealed leaf opens");
  await alt(page, [4, 7]);
  assert.ok(difference(closed, await shot(page), leaf.x - 15, leaf.y - 28, leaf.x + 15, leaf.y) < 1);
  await pick(page, "tokens", strip(true));
  await key(page, "t");
  await clickAt(page, [3, 4]);
  await waitFor(page, f => f.tokens === 1, "place imported test Token");
  const withToken = await shot(page);
  const foot = cell(await facts(page), 3, 4);
  assert.ok(count(withToken, foot.x - 14, foot.y - 50, foot.x + 14, foot.y - 12, red) > 25, "actual sheet, not placeholder");
  await key(page, "c");
  const solid = await shot(page);
  assert.ok(difference(withToken, solid, foot.x - 48, foot.y - 54, foot.x + 25, foot.y + 16) > 0.2, "foreground cutaway changes upright pixels");
  await key(page, "c");
  const behind = [9, 5];
  assert.ok(luma(await probe(page, behind)) > 30);
  await key(page, "v");
  await waitFor(page, f => f.viewMode === "sight", "sight preview");
  assert.ok(luma(await probe(page, [2, 4])) > 20, "near floor visible");
  assert.ok(luma(await probe(page, behind)) < 6, "no sight behind the crossing wall");
  await shot(page, "token-sight");
  await key(page, "v");
  await key(page, "m");
  await clickAt(page, [3, 4], [8, 5]);
  await page.locator("#studio-error:not(:empty)").waitFor();
  assert.match(await page.locator("#studio-error").textContent(), /route|blocked|travers/i);
  // A successful validation is also an explicit dismissal of the failed move.
  await key(page, "k");
  await apply(page, "l", [2, 6]);
  const lit = await shot(page);
  const point = cell(await facts(page), 2, 6);
  assert.ok(difference(initial, lit, point.x - 12, point.y - 12, point.x + 12, point.y + 12) > 5, "painted light changes floor");
  const output = manifest(await save(page, dir, "room.zip"));
  const source = manifest(original.buffer);
  assert.equal(output.lights.length, source.lights.length + 1);
  assert.deepEqual(output.lights[0].optics, source.lights[0].optics);
  assert.deepEqual(output.doors, source.doors, "sandbox toggles are non-persistent");
  assert.deepEqual(output.features, source.features);
  assert.deepEqual(output.links, source.links);
  assert.deepEqual(output.switches, source.switches);
  assert.equal(output.tokens, undefined);
  await key(page, "w");
  await clickAt(page, [1, 5], [4, 5]);
  const walls = manifest(await save(page, dir, "wall.zip")).walls;
  assert.equal(walls.length, source.walls.length + 1);
  const [left, top, width, height] = (await facts(page)).viewport;
  await canvasClick(page, left + width * 0.5, top + height * 0.5, { button: "right" });
}
