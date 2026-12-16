// Map bundles made by the tests: PNG images and a stored (uncompressed) .zip, or the same files in
// an RFC 9649 `.isomap.webp` container (doc/map-format.md), written with Node's zlib only.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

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
  const textChunks = [];
  if (text) {
    for (const [key, value] of Object.entries(text)) textChunks.push(textChunk(key, value));
  }
  return Buffer.concat([PNG_SIGNATURE, pngChunk("IHDR", pngHeader(width, height)),
    ...textChunks, pngChunk("IDAT", zlib.deflateSync(raw)), pngChunk("IEND", Buffer.alloc(0))]);
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body));
  return Buffer.concat([length, body, crc]);
}

function pngHeader(width, height) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return header;
}

function textChunk(key, value) {
  return pngChunk("tEXt", Buffer.concat([Buffer.from(key, "latin1"), Buffer.from([0]), Buffer.from(String(value), "utf8")]));
}

/** The `{ type, data }` chunks of a PNG file. */
function pngChunks(bytes) {
  if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error("not a PNG file");
  const chunks = [];
  for (let at = 8; at < bytes.length;) {
    const size = bytes.readUInt32BE(at);
    chunks.push({ type: bytes.toString("latin1", at + 4, at + 8), data: bytes.subarray(at + 8, at + 8 + size) });
    at += 12 + size;
  }
  return chunks;
}

/** The UTF-8 text of a PNG's `tEXt` chunk named `key`, or null. */
export function pngText(bytes, key) {
  const prefix = Buffer.from(`${key}\0`, "latin1");
  const chunk = pngChunks(bytes).find(c => c.type === "tEXt" && c.data.subarray(0, prefix.length).equals(prefix));
  return chunk ? chunk.data.subarray(prefix.length).toString("utf8") : null;
}

/** `bytes` with its `tEXt` chunk `key` replaced by `value`; every other chunk is kept as is. */
export function withPngText(bytes, key, value) {
  const prefix = Buffer.from(`${key}\0`, "latin1");
  return Buffer.concat([PNG_SIGNATURE, ...pngChunks(bytes).map(c =>
    c.type === "tEXt" && c.data.subarray(0, prefix.length).equals(prefix) ? textChunk(key, value) : pngChunk(c.type, c.data))]);
}

/** A PNG whose header is valid but whose `IDAT` is not a zlib stream: framing passes, decoding fails. */
export function brokenPng(width, height) {
  return Buffer.concat([PNG_SIGNATURE, pngChunk("IHDR", pngHeader(width, height)),
    pngChunk("IDAT", Buffer.from([0, 0, 0xde, 0xad, 0xbe, 0xef])), pngChunk("IEND", Buffer.alloc(0))]);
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

/** A whole cell's diamond of `color` ([r, g, b, a], straight alpha), `tileWidth` x `tileHeight`. */
export function diamondSized(tileWidth, tileHeight, color, border = null) {
  const hw = tileWidth / 2;
  const hh = tileHeight / 2;
  return png(tileWidth, tileHeight, (x, y) => {
    const d = Math.abs(x + 0.5 - hw) / hw + Math.abs(y + 0.5 - hh) / hh;
    if (d > 1) return [0, 0, 0, 0];
    if (border && d > 0.88) return border;
    return color;
  });
}

/** A whole cell's diamond of `color` ([r, g, b, a], straight alpha), 128 x 64. */
export function diamond(color) {
  return diamondSized(128, 64, color);
}

/** A solid RGBA rectangle PNG (`width` x `height`), optionally inset with transparent `pad` px. */
export function rectPng(width, height, color, pad = 0) {
  return png(width, height, (x, y) =>
    (x >= pad && x < width - pad && y >= pad && y < height - pad ? color : [0, 0, 0, 0]));
}

/**
 * An upright wall/door/prop panel PNG (`width` x `height`), opaque from `marginX`..`width-marginX`
 * and `topPad`..`height-bottomPad`, with an optional contrasting `capColor` strip along the top.
 */
export function panelPng(width, height, color, { marginX = 4, topPad = 4, bottomPad = 4, capColor = null } = {}) {
  return png(width, height, (x, y) => {
    if (x < marginX || x >= width - marginX || y < topPad || y >= height - bottomPad) return [0, 0, 0, 0];
    if (capColor && y < topPad + Math.max(4, Math.floor(height * 0.12))) return capColor;
    return color;
  });
}

/**
 * A v1 map bundle (kept 100% backward-compatible for all 42 v1/v0.2 tests): `cols` x `rows` floor
 * cells, ground tiles `floor`, further `layers`, from `tiles` (name -> PNG Buffer, anchored at center).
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

/**
 * Flexible map bundle builder for `version: 2` (and custom/legacy/malformed test bundles).
 * - `images`: archive-relative PNG path -> Buffer (e.g. `{ "sheets/atlas.png": buf }`)
 * - `tiles`: logical tile key -> `{ image?, png?, anchor, rect?, flipX?, ... }`; if `png` is
 *   supplied without `image`, the Buffer is stored at `tiles/<key>.png` automatically.
 * - `extra`: optional top-level fields merged into `map.json` (useful for malformed or legacy cases).
 */
export function v2Bundle({
  name,
  cols,
  rows,
  version = 2,
  tileWidth = 128,
  tileHeight = 64,
  maxStep,
  images = {},
  tiles = {},
  cells = null,
  layers = [],
  walls = [],
  doors = [],
  lights = [],
  features,
  cellOverrides,
  links,
  extra = {},
}) {
  const files = { ...images };
  const defs = {};
  for (const [key, def] of Object.entries(tiles)) {
    if (Buffer.isBuffer(def)) {
      const imgPath = `tiles/${key}.png`;
      files[imgPath] = def;
      defs[key] = { image: imgPath, anchor: [tileWidth / 2, tileHeight / 2] };
      continue;
    }
    const { png: pngBuf, ...rest } = def;
    const entry = { ...rest };
    if (pngBuf !== undefined) {
      const imgPath = entry.image ?? `tiles/${key}.png`;
      files[imgPath] = pngBuf;
      entry.image = imgPath;
    }
    defs[key] = entry;
  }
  const map = {
    format: "foundry-isomap",
    version,
    name,
    grid: { cols, rows },
    projection: { tileWidth, tileHeight },
    tiles: defs,
    cells: cells ?? Array.from({ length: rows }, () => "#".repeat(cols)),
    layers,
    walls,
    doors,
    lights,
    ...extra,
  };
  if (maxStep !== undefined) map.maxStep = maxStep;
  if (features !== undefined) map.features = features;
  if (cellOverrides !== undefined) map.cellOverrides = cellOverrides;
  if (links !== undefined) map.links = links;
  return zip({ "map.json": JSON.stringify(map), ...files });
}

/** The `name -> Buffer` entries of a .zip (stored or deflated), the inverse of `zip`. */
export function unzip(bytes) {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error("not a ZIP archive");
  const count = bytes.readUInt16LE(end + 10);
  let at = bytes.readUInt32LE(end + 16);
  const files = {};
  for (let i = 0; i < count; i++) {
    if (bytes.readUInt32LE(at) !== 0x02014b50) throw new Error("bad ZIP central directory");
    const method = bytes.readUInt16LE(at + 10);
    const size = bytes.readUInt32LE(at + 20);
    const nameLength = bytes.readUInt16LE(at + 28);
    const extra = bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
    const local = bytes.readUInt32LE(at + 42);
    const name = bytes.toString("utf8", at + 46, at + 46 + nameLength);
    const body = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const data = bytes.subarray(body, body + size);
    files[name] = method === 8 ? zlib.inflateRawSync(data) : Buffer.from(data);
    at += 46 + nameLength + extra;
  }
  return files;
}

/** The top-level chunks of a RIFF/WEBP file as `{ fourcc, payload }` (pad bytes dropped). */
export function webpChunks(bytes) {
  if (bytes.toString("latin1", 0, 4) !== "RIFF" || bytes.toString("latin1", 8, 12) !== "WEBP") {
    throw new Error("not a RIFF/WEBP file");
  }
  if (bytes.readUInt32LE(4) + 8 !== bytes.length) throw new Error("RIFF size does not match the file");
  const chunks = [];
  for (let at = 12; at < bytes.length;) {
    const size = bytes.readUInt32LE(at + 4);
    chunks.push({ fourcc: bytes.toString("latin1", at, at + 4), payload: bytes.subarray(at + 8, at + 8 + size) });
    at += 8 + size + (size & 1);
  }
  return chunks;
}

/** A RIFF/WEBP file holding `chunks` (`{ fourcc, payload }`) in order, odd payloads padded. */
export function webpFile(chunks) {
  const parts = [];
  for (const { fourcc, payload } of chunks) {
    const head = Buffer.alloc(8);
    head.write(fourcc, 0, "latin1");
    head.writeUInt32LE(payload.length, 4);
    parts.push(head, payload);
    if (payload.length & 1) parts.push(Buffer.alloc(1));
  }
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(12);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(body.length + 4, 4);
  head.write("WEBP", 8, "latin1");
  return Buffer.concat([head, body]);
}

/** An isomap chunk envelope (format 1): `body` stored (codec 0) or zlib (codec 1), `name` for ISOF. */
export function envelope(body, name = "", { zlib: compress = false } = {}) {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const nameBytes = Buffer.from(name, "utf8");
  const head = Buffer.alloc(8);
  head.writeUInt8(1, 0);
  head.writeUInt8(compress ? 1 : 0, 1);
  head.writeUInt16LE(nameBytes.length, 2);
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, nameBytes, compress ? zlib.deflateSync(data) : data]);
}

/** Decodes an isomap chunk envelope into `{ name, body }`. */
export function openEnvelope(payload) {
  const nameLength = payload.readUInt16LE(2);
  const name = payload.toString("utf8", 8, 8 + nameLength);
  const raw = payload.subarray(8 + nameLength);
  const body = payload.readUInt8(1) === 1 ? zlib.inflateSync(raw) : Buffer.from(raw);
  if (body.length !== payload.readUInt32LE(4)) throw new Error("envelope size mismatch");
  return { name, body };
}

/** The decoded payload of the first `fourcc` envelope in a WebP file (`ISOM`, `ISOS`, `ISOT`), or null. */
export function webpMeta(bytes, fourcc) {
  const chunk = webpChunks(bytes).find(c => c.fourcc === fourcc);
  return chunk ? openEnvelope(chunk.payload).body : null;
}

/** `bytes` with the first `fourcc` chunk's payload replaced by `payload`, every other chunk kept as is. */
export function replaceChunk(bytes, fourcc, payload) {
  const chunks = webpChunks(bytes);
  const at = chunks.findIndex(c => c.fourcc === fourcc);
  if (at < 0) throw new Error(`no ${fourcc} chunk`);
  chunks[at] = { fourcc, payload };
  return webpFile(chunks);
}

/** The `{ fourcc, payload }` image chunks (`VP8X`, `ALPH`, `VP8 `/`VP8L`) of a committed fixture's cover. */
function fixtureCover() {
  const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "legacy",
    "v1-synthetic.isomap.webp");
  return webpChunks(fs.readFileSync(fixture)).filter(c => !c.fourcc.startsWith("ISO"));
}

/**
 * The `.isomap.webp` form of a bundle's files (`map.json` plus entries, as for `zip`): a cover image,
 * the manifest in `ISOM` and one `ISOF` per entry, sorted by path. Entries are stored byte for byte,
 * so nested PNG images stay PNG (readers accept both).
 */
export function isomapWebp(files) {
  const manifest = files["map.json"];
  if (manifest === undefined) throw new Error("a bundle needs map.json");
  const entries = Object.keys(files).filter(name => name !== "map.json").sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  return webpFile([
    ...fixtureCover(),
    { fourcc: "ISOM", payload: envelope(manifest) },
    ...entries.map(name => ({ fourcc: "ISOF", payload: envelope(files[name], name) })),
  ]);
}

/** Writes `bytes` under the Foundry user data directory `dataPath`, at Data/`relative`. */
export function publish(dataPath, relative, bytes) {
  const file = path.join(dataPath, "Data", relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
}
