// Map bundles made by the tests: PNG images and a stored (uncompressed) .zip, written with
// Node's zlib only.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

/**
 * A PNG of `width` x `height` RGBA pixels: `pixel(x, y)` returns [r, g, b, a] (straight alpha).
 * Optional `text` maps PNG `tEXt` chunk keywords to UTF-8 strings (e.g. `{ isomap: JSON.stringify(meta) }`).
 */
export function png(width, height, pixel, text = null) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1);
    for (let x = 0; x < width; x++) raw.set(pixel(x, y), row + 1 + x * 4);
  }
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const textChunks = [];
  if (text) {
    for (const [key, value] of Object.entries(text)) {
      textChunks.push(chunk("tEXt", Buffer.concat([Buffer.from(key, "latin1"), Buffer.from([0]), Buffer.from(String(value), "utf8")])));
    }
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header),
    ...textChunks, chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/**
 * Builds a synthetic PNG token spritesheet with an embedded `isomap` `tEXt` JSON chunk.
 * `pixel(col, row, lx, ly)` receives the 0-based grid cell and frame-local coordinates.
 */
export function spritesheet(meta, cols, rows, pixel) {
  const [fw, fh] = meta.frame;
  return png(fw * cols, fh * rows, (x, y) => {
    const col = Math.floor(x / fw);
    const row = Math.floor(y / fh);
    return pixel(col, row, x - col * fw, y - row * fh);
  }, { isomap: JSON.stringify(meta) });
}

/** A .zip of `files` (name -> Buffer or string), every entry stored. */
export function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content);
    const nameBytes = Buffer.from(name);
    const crc = zlib.crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, data);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/** A whole cell's diamond of `color` ([r, g, b, a], straight alpha), 128 x 64. */
export function diamond(color) {
  return png(128, 64, (x, y) => (Math.abs(x + 0.5 - 64) / 64 + Math.abs(y + 0.5 - 32) / 32 <= 1 ? color : [0, 0, 0, 0]));
}

/**
 * A map bundle: `cols` x `rows` floor cells, the ground tiles `floor` lists ({tile, x, y}) and
 * the further `layers`, from the images `tiles` (name -> PNG Buffer, anchored at their center);
 * no walls, doors or lights.
 */
export function mapBundle({ name, cols, rows, tiles, floor, layers = [], cells = null, walls = [], doors = [], lights = [] }) {
  const files = {};
  const defs = {};
  for (const [tile, image] of Object.entries(tiles)) {
    files[`tiles/${tile}.png`] = image;
    defs[tile] = { image: `tiles/${tile}.png`, anchor: [64, 32] };
  }
  const map = {
    format: "foundry-isomap", version: 1, name, grid: { cols, rows }, projection: { tileWidth: 128, tileHeight: 64 },
    tiles: defs, cells: cells ?? Array.from({ length: rows }, () => "#".repeat(cols)),
    layers: [{ name: "floor", kind: "ground", elevation: 0, tiles: floor }, ...layers], walls, doors, lights,
  };
  return zip({ "map.json": JSON.stringify(map), ...files });
}

/** Writes `bytes` under the Foundry user data directory `dataPath`, at Data/`relative`. */
export function publish(dataPath, relative, bytes) {
  const file = path.join(dataPath, "Data", relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
}
