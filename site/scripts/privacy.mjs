// Scan the bytes we actually serve. No archive member is ever extracted to disk.
import { createHash } from "node:crypto";
import { crc32, gunzipSync, inflateRawSync, inflateSync } from "node:zlib";

const MiB = 1024 ** 2;
const png = Buffer.from("89504e470d0a1a0a", "hex");
const sdkPath = /^\/tmp\/luarocks_titan-browser-0\.6\.7-1-\d+\/titan\/vendor\/lpeglabel\/lpl(vm|tree|code|cap)\.c$/;
const maxExpanded = 256 * MiB;
// Verbatim upstream OFL notice; the copyright line includes the author's address.
const interLicense = "cc36dd53b88f8c7f138b9708e0c4b598816e4e52c7e252859e67e1e7edbcf117";
const webpLicenses = new Map([
  ["licenses/libwebp-COPYING.txt", "5aec868f669e384a22372a4e8a1a6cd7d44c64cd451f960ca69cc170d1e13acf"],
  ["licenses/libwebp-PATENTS.txt", "cc3273e0694ea5896145e0677699b53471b03ea43021ddc50e7923fbb9f5023c"],
]);

const studioForbidden = [
  "isomap.state", "isomap.flags", "isomap.pose", "isomap.bridge",
  "isomap.authority", "isomap.cache", "isomap.presence", "isomap.keys",
];
export const forbiddenSymbols = Object.freeze({
  map: Object.freeze([...studioForbidden, "tools/list", "jsonrpc", "studio.tuner", "studio.analysis", "studio.token_app"]),
  token: Object.freeze([
    ...studioForbidden, "isomap.model", "isomap.terrain", "isomap.lighting", "isomap.explored",
    "isomap.renderer", "visibility.segments", "archive.zip", "archive.zip_writer",
    "studio.maps", "studio.edits", "studio.tilesets", "studio.simulation", "studio.diagnostics",
    "studio.map_app", "tools/list", "jsonrpc",
  ]),
});

const privatePatterns = [
  ["local path", /\/(?:home|Users|private\/tmp|root)\/|[a-z]:[\\/]Users[\\/]|[\\/]\.ssh[\\/]/i],
  // DNS labels are at most 63 characters. Titan C type names such as
  // typedef@c-header-<64 hex digits>.typedef are not mailboxes.
  ["email address", /[\w.+%-]{1,64}@(?:[a-z0-9-]{1,63}\.)+[a-z]{2,63}\b/i],
  ["private key", /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/],
  ["local user", /\b(?:username|user_name|logname)["']?\s*[:=]\s*["'][\w.-]+["']/i],
  ["credential", /\b(?:gh[pousr]_[a-zA-Z0-9]{25,}|github_pat_[\w]{25,}|AKIA[A-Z0-9]{16}|sk-[a-zA-Z0-9_-]{24,}|Bearer\s+[\w.+/=-]{12,})/i],
  ["credential assignment", /\b(?:api[_-]?key|(?:access|auth|cloudflare_api)[_-]?token|password|secret|client_secret)["']?\s*[:=]\s*["']?[^\s"'{};,<]{8,}/i],
];

function scanText(text, name, wasm = false) {
  for (const [type, pattern] of privatePatterns) {
    if (pattern.test(text)) throw Error(`Private ${type} in ${name}`);
  }
  const seen = new Set();
  for (let at = text.indexOf("/tmp/"); at !== -1; at = text.indexOf("/tmp/", at + 1)) {
    if (wasm && text[at - 1] === "\0") {
      const end = text.indexOf("\0", at);
      const literal = text.slice(at, end);
      const key = literal === "/tmp/lua_%012llx" ? "lua" : sdkPath.exec(literal)?.[1];
      if (end > at && key && !seen.has(key)) {
        seen.add(key);
        continue;
      }
    }
    throw Error(`Private temporary path in ${name}`);
  }
}

function scanPng(bytes, name) {
  let pos = 8;
  while (pos + 12 <= bytes.length) {
    const size = bytes.readUInt32BE(pos);
    const kind = bytes.toString("ascii", pos + 4, pos + 8);
    const start = pos + 8, end = start + size;
    if (end + 4 > bytes.length || crc32(bytes.subarray(pos + 4, end)) !== bytes.readUInt32BE(end)) {
      throw Error(`Damaged PNG ${name}`);
    }
    pos = end + 4;
    if (kind === "IEND") {
      if (size || pos !== bytes.length) throw Error(`Trailing data in ${name}`);
      return;
    }
    if (kind === "IDAT" || kind === "PLTE" || kind === "IHDR") continue;
    const chunk = bytes.subarray(start, end);
    const label = `${name} ${kind}`;
    scanText(chunk.toString("latin1"), label);
    if (kind !== "zTXt" && kind !== "iTXt" && kind !== "iCCP") continue;
    const after = i => {
      const zero = chunk.indexOf(0, i);
      if (zero < 0) throw Error(`Bad PNG metadata in ${label}`);
      return zero + 1;
    };
    let offset = after(0);
    if (kind === "iTXt") {
      const flag = chunk[offset++];
      if (flag === 0) continue;
      if (flag !== 1) throw Error(`Bad PNG compression flag in ${label}`);
    }
    if (chunk[offset++] !== 0) throw Error(`Unknown PNG compression in ${label}`);
    if (kind === "iTXt") offset = after(after(offset));
    const contents = inflateSync(chunk.subarray(offset), { maxOutputLength: 16 * MiB });
    scanText(contents.toString("latin1"), label);
  }
  throw Error(`Incomplete PNG ${name}`);
}

// Public examples are classic ZIPs (stored or deflated); reject unknown layouts,
// truncated records, unexpected names and expansion beyond the shared scan budget.
function scanZip(bytes, name, budget, depth) {
  const end = bytes.lastIndexOf(Buffer.from("504b0506", "hex"));
  if (depth > 4 || end < 0 || end + 22 > bytes.length || end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length
      || bytes.readUInt32LE(end + 4) !== 0) throw Error(`Invalid ZIP ${name}`);
  let pos = bytes.readUInt32LE(end + 16);
  const count = bytes.readUInt16LE(end + 10);
  if (count > 4096 || count !== bytes.readUInt16LE(end + 8) || pos + bytes.readUInt32LE(end + 12) !== end) {
    throw Error(`Invalid ZIP directory ${name}`);
  }
  const names = new Set();
  scanText(bytes.toString("latin1", end + 22), name);
  for (let i = 0; i < count; ++i) {
    if (pos + 46 > end || bytes.readUInt32LE(pos) !== 0x02014b50) throw Error(`Bad ZIP directory in ${name}`);
    const method = bytes.readUInt16LE(pos + 10), crc = bytes.readUInt32LE(pos + 16);
    const packed = bytes.readUInt32LE(pos + 20), size = bytes.readUInt32LE(pos + 24);
    const len = bytes.readUInt16LE(pos + 28), offset = bytes.readUInt32LE(pos + 42);
    const file = bytes.toString("utf8", pos + 46, pos + 46 + len);
    const next = pos + 46 + len + bytes.readUInt16LE(pos + 30) + bytes.readUInt16LE(pos + 32);
    if (!file || names.has(file) || /(^|\/)\.\.?\/|^\/|[\\\0]/.test(file) || next > end
        || bytes.readUInt16LE(pos + 8) & 0x2041 || ![0, 8].includes(method)
        || size > 64 * MiB || size > budget.left || offset + 30 > bytes.length
        || bytes.readUInt32LE(offset) !== 0x04034b50 || bytes.readUInt16LE(offset + 8) !== method
        || bytes.readUInt16LE(offset + 26) !== len || bytes.toString("utf8", offset + 30, offset + 30 + len) !== file) {
      throw Error(`Invalid ZIP member in ${name}`);
    }
    budget.left -= size;
    names.add(file);
    const start = offset + 30 + len + bytes.readUInt16LE(offset + 28);
    scanText(bytes.toString("latin1", pos + 46, next), name);
    scanText(bytes.toString("latin1", offset + 30, start), name);
    const raw = bytes.subarray(start, start + packed);
    const contents = method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: Math.max(1, size) });
    if (contents.length !== size || raw.length !== packed || crc32(contents) !== crc) throw Error(`Invalid ZIP CRC in ${name}`);
    inspect(contents, `${name}/${file}`, budget, depth + 1);
    pos = next;
  }
  if (pos !== end) throw Error(`Unexpected ZIP data in ${name}`);
}

function isWebp(bytes) {
  return bytes.length >= 12 && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP";
}

// ICC profiles carry ASCII descriptions and UTF-16BE multilingual text, not pixels.
function scanIcc(bytes, name) {
  scanText(bytes.toString("latin1"), name);
  for (let alignment = 0; alignment < 2; ++alignment) {
    let run = "";
    for (let at = alignment; at + 1 < bytes.length; at += 2) {
      const code = bytes.readUInt16BE(at);
      if (code >= 32 && code <= 126 || code === 9 || code === 10 || code === 13) {
        run += String.fromCharCode(code);
      } else if (run) {
        scanText(run, name);
        run = "";
      }
    }
    if (run) scanText(run, name);
  }
}

function scanWebp(bytes, name, budget, depth) {
  const damaged = () => Error(`Invalid WebP framing in ${name}`);
  if (depth > 2 || !isWebp(bytes) || bytes.readUInt32LE(4) % 2 || bytes.readUInt32LE(4) + 8 !== bytes.length) {
    throw damaged();
  }
  let pos = 12, count = 0, image = false, alpha = false, extended = false, icc = false;
  const roles = new Set(), files = new Set();
  while (pos < bytes.length) {
    if (pos + 8 > bytes.length) throw damaged();
    const kind = bytes.toString("latin1", pos, pos + 4);
    const size = bytes.readUInt32LE(pos + 4), start = pos + 8, end = start + size;
    const next = end + (size & 1);
    if (next > bytes.length || size & 1 && bytes[end] !== 0) throw damaged();
    const chunk = bytes.subarray(start, end), label = `${name} ${kind}`;
    if (alpha && kind !== "VP8 ") throw damaged();
    if (kind === "VP8X") {
      if (pos !== 12 || size !== 10 || chunk[0] & 2) throw damaged();
      extended = true;
    } else if (kind === "VP8 " || kind === "VP8L") {
      if (image || alpha && kind !== "VP8 ") throw damaged();
      image = true;
      alpha = false;
    } else if (kind === "ALPH") {
      if (!extended || image || alpha) throw damaged();
      alpha = true;
    } else if (kind === "ANIM" || kind === "ANMF") {
      throw damaged();
    } else if (kind === "ICCP") {
      if (!extended || image || icc) throw damaged();
      icc = true;
      scanIcc(chunk, label);
    } else {
      if (!extended || !image) throw damaged();
      if (["ISOM", "ISOS", "ISOT", "ISOF"].includes(kind)) {
        if (depth && (kind === "ISOM" || kind === "ISOF")) throw Error(`Nested ${kind} in ${name}`);
        if (size < 8 || chunk[0] !== 1 || chunk[1] > 1) throw Error(`Invalid WebP envelope in ${label}`);
        const codec = chunk[1], len = chunk.readUInt16LE(2), decodedSize = chunk.readUInt32LE(4);
        const limit = (kind === "ISOF" ? 64 : kind === "ISOM" ? 16 : 4) * MiB;
        if (8 + len > size || (kind === "ISOF" ? len < 1 || len > 1024 : len !== 0)
            || decodedSize > limit || decodedSize > budget.left) throw Error(`Invalid WebP envelope in ${label}`);
        budget.left -= decodedSize;
        const file = chunk.toString("utf8", 8, 8 + len);
        if (kind === "ISOF") {
          scanText(file, `${label} name`);
          if (files.has(file) || file === "map.json" || /[\\:\0]|^\/|(?:^|\/)\.{0,2}(?:\/|$)/.test(file)) {
            throw Error(`Invalid WebP entry name in ${label}`);
          }
          files.add(file);
        } else {
          if (roles.has(kind)) throw Error(`Duplicate ${kind} in ${name}`);
          roles.add(kind);
          if (roles.size > 1) throw Error(`Conflicting WebP roles in ${name}`);
        }
        const body = chunk.subarray(8 + len);
        let contents = body;
        if (codec === 1) {
          const inflated = inflateSync(body, { maxOutputLength: decodedSize, info: true });
          contents = inflated.buffer;
          if (inflated.engine.bytesWritten !== body.length) throw Error(`Trailing WebP zlib data in ${label}`);
        }
        if (contents.length !== decodedSize) throw Error(`Invalid WebP decoded size in ${label}`);
        if (kind === "ISOF" && /\.webp$/i.test(file) && !isWebp(contents)) throw Error(`Invalid file header: ${file}`);
        if (kind === "ISOF" && isWebp(contents)) scanWebp(contents, `${name}/${file}`, budget, depth + 1);
        else if (kind === "ISOF" && contents.subarray(0, 8).equals(png)) scanPng(contents, `${name}/${file}`);
        else {
          if (kind === "ISOF" && /\.(?:png|webp)$/i.test(file)) throw Error(`Invalid file header: ${file}`);
          scanText(contents.toString("latin1"), label);
        }
      } else {
        scanText(chunk.toString("latin1"), label);
      }
    }
    ++count;
    pos = next;
  }
  if (!image || alpha || !extended && count !== 1) throw damaged();
}

function inspect(bytes, name, budget, depth) {
  if (/\.webp$/i.test(name) && !isWebp(bytes)) throw Error(`Invalid file header: ${name}`);
  if (bytes.subarray(0, 8).equals(png)) return scanPng(bytes, name);
  // WebP nesting is independent of any surrounding ZIP nesting.
  if (isWebp(bytes)) return scanWebp(bytes, name, budget, 0);
  if (bytes.length >= 4 && bytes.readUInt32LE(0) === 0x04034b50) return scanZip(bytes, name, budget, depth);
  if (/\.(?:png|zip|webp)$/i.test(name)) throw Error(`Invalid file header: ${name}`);
  scanText(bytes.toString("latin1"), name);
}

export function scanAsset(name, bytes) {
  if (bytes.length > 25 * MiB) throw Error(`Exceeds Cloudflare asset limit: ${name}`);
  scanText(name, "asset name");
  if (name === "licenses/LICENSE-Inter.txt") {
    if (createHash("sha256").update(bytes).digest("hex") !== interLicense) throw Error("Unexpected Inter license content");
    return;
  }
  if (webpLicenses.has(name)) {
    if (createHash("sha256").update(bytes).digest("hex") !== webpLicenses.get(name)) throw Error(`Unexpected libwebp license content: ${name}`);
    return;
  }
  const wasmMatch = /^apps\/(map|token)\/[0-9a-f]{64}\/(map|token)-editor\.wasm\.bin$/.exec(name);
  if (wasmMatch && wasmMatch[1] === wasmMatch[2]) {
    const app = wasmMatch[1];
    const wasm = gunzipSync(bytes, { maxOutputLength: 128 * MiB });
    if (!WebAssembly.validate(wasm)) throw Error(`Invalid ${app} WebAssembly`);
    for (const symbol of forbiddenSymbols[app]) {
      if (wasm.includes(symbol)) {
        if (symbol === "tools/list" || symbol === "jsonrpc") throw Error("MCP included in browser runtime");
        throw Error(`Forbidden ${app} symbol in ${name}: ${symbol}`);
      }
    }
    scanText(wasm.toString("latin1"), name, true);
    return;
  }
  const traceMatch = /^apps\/(map|token)\/[0-9a-f]{64}\/(map|token)-editor\.wasm\.trace\.bin$/.exec(name);
  if (traceMatch && traceMatch[1] === traceMatch[2]) {
    const trace = gunzipSync(bytes, { maxOutputLength: 64 * MiB });
    scanText(trace.toString("latin1"), name, false);
    return;
  }
  if (/\.(?:wasm\.bin|wasm\.trace\.bin)$/i.test(name)) {
    throw Error(`Unexpected compressed runtime path: ${name}`);
  }
  inspect(bytes, name, { left: maxExpanded }, 0);
}
