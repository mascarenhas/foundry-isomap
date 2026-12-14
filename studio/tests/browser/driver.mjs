import assert from "node:assert/strict";
import { readFileSync, mkdirSync } from "node:fs";
import { basename, join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { decode, difference, mean } from "../../../tests/lib/png.mjs";
import { renderer } from "../../../site/tests/host.mjs";

const output = "build/verify/studio-browser";
mkdirSync(output, { recursive: true });

export const canvasOf = page => page.locator("#studio-panel canvas");
export const inputOf = page => page.locator("#studio-panel textarea");

export function chunks(bytes) {
  assert.equal(bytes.toString("hex", 0, 8), "89504e470d0a1a0a");
  const result = [];
  for (let i = 8; i < bytes.length;) {
    const n = bytes.readUInt32BE(i);
    assert.ok(i + 12 + n <= bytes.length);
    result.push([bytes.toString("ascii", i + 4, i + 8), bytes.subarray(i + 8, i + 8 + n)]);
    i += n + 12;
  }
  return result;
}

export function metadata(bytes) {
  const texts = chunks(bytes).filter(([name, body]) => name === "tEXt" && body.toString("utf8", 0, 7) === "isomap\0");
  assert.equal(texts.length, 1);
  return JSON.parse(texts[0][1].toString("utf8", 7));
}

export function sameArt(original, saved) {
  const preserved = buf => chunks(buf).filter(([type, data]) => type !== "tEXt" || data.toString("utf8", 0, 7) !== "isomap\0");
  const before = preserved(original);
  assert.ok(before.some(([type]) => type === "IDAT"));
  assert.deepEqual(preserved(saved), before, "Only the isomap text may change; preserve IDAT and other chunks");
}

export function manifest(bytes) {
  const end = bytes.lastIndexOf(Buffer.from("504b0506", "hex"));
  assert.ok(end > 0, "missing ZIP directory");
  let offset = bytes.readUInt32LE(end + 16);
  for (let i = 0; i < bytes.readUInt16LE(end + 10); ++i) {
    assert.equal(bytes.readUInt32LE(offset), 0x02014b50);
    const length = bytes.readUInt16LE(offset + 28);
    if (bytes.toString("utf8", offset + 46, offset + 46 + length) === "map.json") {
      const local = bytes.readUInt32LE(offset + 42);
      const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
      const data = bytes.subarray(start, start + bytes.readUInt32LE(offset + 20));
      return JSON.parse((bytes.readUInt16LE(offset + 10) === 8 ? inflateRawSync(data) : data).toString("utf8"));
    }
    offset += 46 + length + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
  }
  assert.fail("No map.json");
}

export const file = (name, buffer) => ({
  name,
  buffer,
  mimeType: name.endsWith(".png") ? "image/png" : name.endsWith(".json") ? "application/json" : "application/zip",
});

export const fromPath = filePath => file(basename(filePath), readFileSync(filePath));

export async function frames(page, count = 3) {
  await page.evaluate(async n => { while (n-- > 0) await new Promise(requestAnimationFrame); }, count);
}

export async function open(page, path) {
  await page.goto(path);
  await page.waitForSelector("[data-ready=true], #studio-error:not(:empty)", { timeout: 30000 });
  await healthy(page);
  assert.ok(await renderer(page));
  return canvasOf(page);
}

export async function openGuarded(page, path) {
  await page.goto(path);
  await page.waitForSelector("[data-guarded=true]", { timeout: 10000 });
  assert.equal(await page.locator("#studio-error").textContent(), "", "Guarded page must not show startup error");
  assert.equal(await page.locator("#map-viewport-guard").isVisible(), true);
  assert.equal(await page.locator("[data-ready=true]").count(), 0);
}

export async function healthy(page) {
  assert.equal(await page.locator("#studio-error").textContent(), "", "Studio display error");
  assert.equal(await page.locator("[data-app]").getAttribute("data-ready"), "true");
}

export async function facts(page) {
  return JSON.parse(await page.locator("#studio-status").getAttribute("data-selection") || "{}");
}

export async function waitFor(page, predicate, label, timeout = 12000) {
  const stop = Date.now() + timeout;
  let info;
  do {
    info = await facts(page);
    if (predicate(info)) return info;
    if (await page.locator("#studio-error").isVisible()) break;
    await frames(page, 2);
  } while (Date.now() < stop);
  await page.screenshot({ path: `${output}/failure.png` });
  const message = await page.locator("#studio-status, #studio-error").allTextContents();
  assert.fail(`${label}: ${JSON.stringify(info)} ${JSON.stringify(message)}`);
}

export async function chooseVia(page, trigger, files) {
  const chooser = page.waitForEvent("filechooser");
  await trigger();
  await (await chooser).setFiles(files);
  await frames(page);
}

export async function drop(page, files) {
  const list = (Array.isArray(files) ? files : [files]).map(item => typeof item === "string" ? fromPath(item) : item);
  const source = list.map(({ name, buffer, mimeType }) => [name, Array.from(buffer), mimeType]);
  await canvasOf(page).evaluate((canvas, input) => {
    const transfer = new DataTransfer();
    for (const [name, bytes, type] of input) transfer.items.add(new File([Uint8Array.from(bytes)], name, { type }));
    const e = new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true });
    if (canvas.dispatchEvent(e)) throw Error("Drop did not prevent browser navigation");
  }, source);
  await frames(page);
}

export async function canvasClick(page, x, y, options = {}) {
  await canvasOf(page).click({ position: { x, y }, ...options });
  await frames(page);
}

export async function pane(page, dx, y) {
  const { width } = await canvasOf(page).boundingBox();
  await canvasClick(page, width - dx, y);
}

export async function save(page, directory, name, trigger = null) {
  const pending = page.waitForEvent("download", { timeout: 30000 });
  if (trigger) {
    await trigger();
  } else {
    const { width } = await canvasOf(page).boundingBox();
    await pane(page, width >= 860 ? 55 : 46, 24);
  }
  const download = await pending;
  const suggested = download.suggestedFilename();
  assert.ok(suggested.endsWith(name.slice(name.lastIndexOf("."))) && !/[<>:/\\]/.test(suggested), suggested);
  assert.equal(await page.locator("#studio-save").getAttribute("download"), suggested);
  assert.equal(await page.locator("#studio-save").isVisible(), true);
  const path = join(directory, name);
  await download.saveAs(path);
  await healthy(page);
  return readFileSync(path);
}

export async function key(page, shortcut) {
  // Never move focus if CUI already owns the keyboard, including while editing a field.
  if (!await inputOf(page).evaluate(e => e === document.activeElement)) {
    const { height } = await canvasOf(page).boundingBox();
    await canvasClick(page, 9, height - 16);
  }
  await page.keyboard.press(shortcut);
  await frames(page);
}

// Pointer coordinates come from the public, read-only display geometry. The proof
// of a change is independent: rendered screenshot pixels and/or the exported file.
export function cell(info, x, y, elevation = 0) {
  const [left, top, w, h] = info.viewport, [cx, cy, zoom] = info.camera;
  return {
    x: left + w / 2 + ((x - y) * info.tileWidth / 2 - cx) * zoom,
    y: top + h / 2 + ((x + y - 2 * elevation) * info.tileHeight / 2 - cy) * zoom,
  };
}

export async function clickAt(page, pos, end, options = {}) {
  const info = await facts(page);
  const box = await canvasOf(page).boundingBox();
  const a = cell(info, ...pos);
  await page.mouse.move(box.x + a.x, box.y + a.y);
  await page.mouse.down(options);
  await frames(page, 2);
  if (end) {
    const b = cell(info, ...end);
    await page.mouse.move(box.x + b.x, box.y + b.y, { steps: 7 });
  }
  await page.mouse.up(options);
  await page.mouse.move(box.x + 20, box.y + 24);
  await frames(page);
}

export async function shot(page, label) {
  const bytes = await canvasOf(page).screenshot({ scale: "css", path: label ? `${output}/${label}.png` : undefined });
  return decode(bytes);
}

export async function probe(page, cellPos) {
  const info = await facts(page), p = cell(info, ...cellPos);
  const image = await shot(page);
  assert.ok(p.x > 4 && p.y > 4 && p.x + 4 < image.width && p.y + 4 < image.height, `Projected point outside ${image.width}×${image.height}`);
  return mean(image, p.x, p.y, 3);
}

export function delta(before, after, viewport) {
  assert.equal(before.width, after.width);
  assert.equal(before.height, after.height);
  const [x, y, w, h] = viewport;
  return difference(before, after, x + 4, y + 4, x + w - 4, y + h - 4);
}
