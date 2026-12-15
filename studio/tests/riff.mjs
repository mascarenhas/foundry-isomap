// Independent RFC 9649 RIFF reader for Studio tests: no Titan code, so a writer bug cannot hide
// behind the same reader. Envelopes follow plan §1.1: u8 format=1, u8 codec (0 stored, 1 zlib),
// u16le name length, u32le decoded size, then the name and the body.
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";

export const PIXELS = new Set(["VP8X", "VP8 ", "VP8L", "ALPH"]);

/** Every chunk of a WebP file in order: `{ fourcc, payload }` (payload excludes the pad byte). */
export function chunks(data) {
  const buf = Buffer.from(data);
  assert.equal(buf.toString("ascii", 0, 4), "RIFF", "RIFF magic");
  assert.equal(buf.toString("ascii", 8, 12), "WEBP", "WEBP form type");
  assert.equal(buf.readUInt32LE(4) + 8, buf.length, "RIFF size covers the whole file");
  const out = [];
  for (let at = 12; at < buf.length;) {
    assert(at + 8 <= buf.length, "truncated chunk header");
    const fourcc = buf.toString("ascii", at, at + 4);
    const size = buf.readUInt32LE(at + 4);
    assert(at + 8 + size <= buf.length, `truncated ${fourcc}`);
    out.push({ fourcc, payload: buf.subarray(at + 8, at + 8 + size) });
    at += 8 + size + (size & 1);
  }
  return out;
}

/** Decodes one envelope payload to `{ name, body }`. */
export function envelope(payload) {
  assert.equal(payload[0], 1, "envelope format");
  const codec = payload[1];
  const nameLength = payload.readUInt16LE(2);
  const size = payload.readUInt32LE(4);
  const name = payload.toString("utf8", 8, 8 + nameLength);
  const raw = payload.subarray(8 + nameLength);
  const body = codec === 0 ? raw : inflateSync(raw);
  assert.equal(body.length, size, `envelope ${name} decoded size`);
  return { name, body };
}

/** The decoded JSON of the single `fourcc` metadata chunk (ISOM / ISOS / ISOT), or undefined. */
export function meta(data, fourcc) {
  const found = chunks(data).filter(c => c.fourcc === fourcc);
  assert(found.length <= 1, `duplicate ${fourcc}`);
  return found.length ? JSON.parse(envelope(found[0].payload).body.toString("utf8")) : undefined;
}

/** `{ path: body }` of every nested ISOF entry of a map bundle. */
export function entries(data) {
  return Object.fromEntries(chunks(data).filter(c => c.fourcc === "ISOF").map(c => {
    const { name, body } = envelope(c.payload);
    return [name, body];
  }));
}

/** The FourCCs whose payloads differ between two WebP files (chunk order must match). */
export function changed(a, b) {
  const x = chunks(a), y = chunks(b);
  assert.deepEqual(x.map(c => c.fourcc), y.map(c => c.fourcc), "chunk layout");
  return x.filter((c, i) => !c.payload.equals(y[i].payload)).map(c => c.fourcc);
}

/** The concatenated pixel chunks (VP8X, ALPH, VP8, VP8L) of a WebP image. */
export function pixels(data) {
  return Buffer.concat(chunks(data).filter(c => PIXELS.has(c.fourcc)).map(c => c.payload));
}
