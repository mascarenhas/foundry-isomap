import assert from "node:assert/strict";
import { readFileSync, mkdirSync } from "node:fs";
import { basename, join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { decode, difference, mean } from "../../../tests/lib/png.mjs";
import { renderer } from "../../../site/tests/host.mjs";
import * as riff from "../riff.mjs";

const output = "build/verify/studio-browser";
mkdirSync(output, { recursive: true });

export const canvasOf = page => page.locator("#studio-panel canvas");
export const inputOf = page => page.locator("#studio-panel textarea");

const isWebp = bytes => bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";

/** PNG chunks of a legacy input as `[type, body]`. */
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

/** Sheet metadata: the ISOS chunk of a WebP, or the `isomap` tEXt of a legacy PNG. */
export function metadata(bytes) {
  if (isWebp(bytes)) return riff.meta(bytes, "ISOS");
  const texts = chunks(bytes).filter(([name, body]) => name === "tEXt" && body.toString("utf8", 0, 7) === "isomap\0");
  assert.equal(texts.length, 1);
  return JSON.parse(texts[0][1].toString("utf8", 7));
}

/** A saved sheet is WebP. From a WebP source only ISOS may change: every other chunk, pixels
 * included, is copied byte for byte. A legacy PNG source is encoded once, so only its shape is checked. */
export function sameArt(original, saved) {
  assert.ok(isWebp(saved), "Studio saves WebP only");
  const preserved = buf => riff.chunks(buf).filter(c => c.fourcc !== "ISOS");
  assert.ok(preserved(saved).some(c => c.fourcc === "VP8 " || c.fourcc === "VP8L"));
  assert.ok(riff.meta(saved, "ISOS"), "saved sheet carries ISOS metadata");
  if (!isWebp(original)) return;
  const before = preserved(original);
  assert.deepEqual(preserved(saved).map(c => c.fourcc), before.map(c => c.fourcc));
  preserved(saved).forEach((c, i) => assert.ok(c.payload.equals(before[i].payload), `${c.fourcc} changed`));
}

/** The map.json of a map bundle: the ISOM chunk of an .isomap.webp, or a legacy ZIP entry. */
export function manifest(bytes) {
  if (isWebp(bytes)) return riff.meta(bytes, "ISOM");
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
  mimeType: name.endsWith(".webp") ? "image/webp" : name.endsWith(".png") ? "image/png"
    : name.endsWith(".json") ? "application/json" : "application/zip",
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
  const suffix = /\.isomap\.webp$/i.test(name) ? ".isomap.webp" : name.slice(name.lastIndexOf("."));
  assert.ok(suggested.endsWith(suffix) && !/[<>:/\\]/.test(suggested), suggested);
  assert.ok(suffix === ".isomap.webp" || !suggested.endsWith(".isomap.webp"), `${suggested} is not a map`);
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

/** Count pixels in [x0, y0, x1, y1) whose RGB Manhattan diff exceeds `threshold`. */
export function changedPixels(before, after, [x0, y0, x1, y1], threshold = 8) {
  assert.equal(before.width, after.width);
  assert.equal(before.height, after.height);
  let changed = 0;
  const minY = Math.max(0, Math.round(y0)), maxY = Math.min(before.height, Math.round(y1));
  const minX = Math.max(0, Math.round(x0)), maxX = Math.min(before.width, Math.round(x1));
  for (let y = minY; y < maxY; y++) {
    for (let x = minX; x < maxX; x++) {
      const o = (y * before.width + x) * 4;
      const d = Math.abs(before.pixels[o] - after.pixels[o])
        + Math.abs(before.pixels[o + 1] - after.pixels[o + 1])
        + Math.abs(before.pixels[o + 2] - after.pixels[o + 2]);
      if (d > threshold) changed++;
    }
  }
  return changed;
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Real 1-finger CDP touch swipe (`touchStart` -> interpolated `touchMove` -> `touchEnd`). */
export async function touchSwipe(cdp, x0, y0, x1, y1, steps = 8) {
  const sx = Math.round(x0), sy = Math.round(y0);
  const ex = Math.round(x1), ey = Math.round(y1);
  const n = Math.max(1, steps);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: sx, y: sy, id: 1 }],
  });
  await pause(18);
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: Math.round(sx + (ex - sx) * t), y: Math.round(sy + (ey - sy) * t), id: 1 }],
    });
    await pause(18);
  }
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await pause(24);
}

/**
 * Real 2-finger CDP touch pinch/pan with staggered finger release:
 * finger 2 lifts (`touchEnd` with id:2) while finger 1 remains down for >1 frame
 * (exercising both 2-finger zoom/pan and the 1-finger post-pinch lift guard).
 */
export async function touchPinch(cdp, a0, b0, a1, b1, steps = 8) {
  const [ax0, ay0] = a0.map(Math.round);
  const [bx0, by0] = b0.map(Math.round);
  const [ax1, ay1] = a1.map(Math.round);
  const [bx1, by1] = b1.map(Math.round);
  const n = Math.max(1, steps);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: ax0, y: ay0, id: 1 }],
  });
  await pause(20);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: ax0, y: ay0, id: 1 }, { x: bx0, y: by0, id: 2 }],
  });
  await pause(20);
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        { x: Math.round(ax0 + (ax1 - ax0) * t), y: Math.round(ay0 + (ay1 - ay0) * t), id: 1 },
        { x: Math.round(bx0 + (bx1 - bx0) * t), y: Math.round(by0 + (by1 - by0) * t), id: 2 },
      ],
    });
    await pause(20);
  }
  // Release finger 2 only while finger 1 stays held for >1 frame.
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [{ x: bx1, y: by1, id: 2 }],
  });
  await pause(24);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: ax1 + 4, y: ay1 + 4, id: 1 }],
  });
  await pause(24);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await pause(24);
}
