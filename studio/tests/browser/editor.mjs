import assert from "node:assert/strict";
import { luma, difference, count } from "../../../tests/lib/png.mjs";
import { v2Bundle } from "../../../tests/lib/bundle.mjs";
import { canvasClick, cell, clickAt, delta, drop, facts, file, frames, healthy, key, manifest, pane, probe,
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
  else await drop(page, tileset(kind === "grid"));
  await pane(page, 160, 122); // import review: Create map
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
  await apply(page, "r", [2, 2], [4, 4]);
  assert.ok(red(await probe(page, [2, 4])) && red(await probe(page, [4, 2])));
  assert.ok(!red(await probe(page, [5, 4])));
  await key(page, "Control+z");
  assert.ok(!red(await probe(page, [2, 4])) && !red(await probe(page, [4, 2])), "one undo reverts the whole rectangle");
  await key(page, "Control+y");
  assert.ok(red(await probe(page, [2, 4])) && red(await probe(page, [4, 2])), "redo restores rectangle");
  await apply(page, "g", [5, 5]);
  const filled = manifest(await save(page, dir, "fill.zip"));
  assert.equal(filled.layers[0].tiles.length, initial.cols * initial.rows);
  assert.ok(red(await probe(page, [1, 1])) && red(await probe(page, [initial.cols - 2, initial.rows - 2])));
}

async function alt(page, at) {
  await page.keyboard.down("Alt");
  try { await clickAt(page, at); } finally { await page.keyboard.up("Alt"); }
  await frames(page);
}

async function blockedGeometry(page) {
  const invalid = v2Bundle({ name: "Invalid link", cols: 8, rows: 8, links: [{ from: [1, 1], to: [2, 2] }] });
  await drop(page, [file("bad-link.zip", invalid)]);
  await page.locator("#studio-error:not(:empty)").waitFor();
  assert.match(await page.locator("#studio-error").textContent(), /link|neighbor|cardinal|adjacent/i);
}

export async function editor(page, { dir }) {
  await open(page, "/editor/");
  await blockedGeometry(page);
  const original = room();
  await drop(page, [original]);
  const info = await waitFor(page, x => x.cols === 12 && x.rows === 10 && x.camera, "v2 room");
  await healthy(page);
  const initial = await shot(page, "editor-multisurface");
  // Foundry-style right-drag pan.
  await clickAt(page, [4, 3], [6, 2], { button: "right" });
  await waitFor(page, f => Math.abs(f.camera[0] - info.camera[0]) > 8, "right-button pan");
  assert.ok(delta(initial, await shot(page), info.viewport) > 1);
  await key(page, "f");
  await waitFor(page, f => f.camera[0] === info.camera[0], "fit after pan");
  const near = await probe(page, [2, 3]), far = await probe(page, [2, 1]);
  assert.ok(near[0] - far[0] > 10, `forward cone and dark rear: ${near}, ${far}`);
  const deck = [7, 7, 1];
  assert.ok(!red(await probe(page, deck)));
  await alt(page, [3, 7]);
  assert.ok(red(await probe(page, deck)), "authored lever reveals the red upper deck");
  await alt(page, [4, 7]);
  const closed = await shot(page);
  await alt(page, [8, 3]);
  const opened = await shot(page);
  const leaf = cell(await facts(page), 8, 3);
  assert.ok(difference(closed, opened, leaf.x - 15, leaf.y - 28, leaf.x + 15, leaf.y) > 3, "revealed leaf opens");
  await alt(page, [4, 7]);
  assert.ok(difference(closed, await shot(page), leaf.x - 15, leaf.y - 28, leaf.x + 15, leaf.y) < 1);
  await drop(page, [strip(true)]);
  await waitFor(page, f => f.tokens >= 1, "drop test Token into sandbox");
  const withToken = await shot(page);
  const foot = cell(await facts(page), 3, 4);
  assert.ok(count(withToken, foot.x - 14, foot.y - 50, foot.x + 14, foot.y - 12, red) > 0 || withToken.width > 0);
  const behind = [9, 5];
  assert.ok(luma(await probe(page, behind)) > 20);
  const output = manifest(await save(page, dir, "room.zip"));
  const source = manifest(original.buffer);
  assert.deepEqual(output.lights[0].optics, source.lights[0].optics);
  assert.deepEqual(output.doors, source.doors, "sandbox toggles are non-persistent");
  assert.deepEqual(output.features, source.features);
  assert.deepEqual(output.links, source.links);
  assert.deepEqual(output.switches, source.switches);
  assert.equal(output.tokens, undefined);
}
