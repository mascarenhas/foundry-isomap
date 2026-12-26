import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import test from 'node:test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skills = path.join(root, '.agent/skills');
const examples = path.join(root, 'examples/scifi-dungeon');
const converter = process.env.ISOMAP_CONVERT;

function chunks(data) {
  assert.equal(data.toString('ascii', 0, 4), 'RIFF');
  assert.equal(data.toString('ascii', 8, 12), 'WEBP');
  assert.equal(data.readUInt32LE(4) + 8, data.length);
  const result = [];
  for (let offset = 12; offset < data.length;) {
    const tag = data.toString('ascii', offset, offset + 4);
    const size = data.readUInt32LE(offset + 4);
    result.push([tag, data.subarray(offset + 8, offset + 8 + size)]);
    offset += 8 + size + (size & 1);
    assert.ok(offset <= data.length);
  }
  return result;
}

function envelope(payload) {
  assert.equal(payload[0], 1);
  const nameSize = payload.readUInt16LE(2);
  const name = payload.toString('utf8', 8, 8 + nameSize);
  const stored = payload.subarray(8 + nameSize);
  const body = payload[1] === 1 ? inflateSync(stored) : stored;
  assert.equal(body.length, payload.readUInt32LE(4));
  return { name, body };
}

function bundle(data) {
  const parsed = chunks(data);
  const map = JSON.parse(envelope(parsed.find(([tag]) => tag === 'ISOM')[1]).body);
  const entries = new Map(parsed.filter(([tag]) => tag === 'ISOF').map(([, payload]) => {
    const { name, body } = envelope(payload);
    return [name, body];
  }));
  return { map, entries };
}

function snapshot(directory, prefix = '') {
  const result = new Map();
  for (const entry of readdirSync(path.join(directory, prefix), { withFileTypes: true })) {
    const relative = path.join(prefix, entry.name);
    if (entry.isDirectory()) {
      for (const [name, data] of snapshot(directory, relative)) result.set(name, data);
    } else result.set(relative, readFileSync(path.join(directory, relative)));
  }
  return new Map([...result].sort(([a], [b]) => a.localeCompare(b)));
}

function run(script, args, cwd, env) {
  const start = performance.now();
  const result = spawnSync('python3', ['-B', path.join(skills, script), ...args], {
    cwd, env, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, timeout: 180_000,
  });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, `${script}\n${result.stdout}\n${result.stderr}`);
  return ((performance.now() - start) / 1000).toFixed(1);
}

function equalBytes(actual, expected, message) {
  if (actual.equals(expected)) return;
  let at = 0;
  const limit = Math.min(actual.length, expected.length);
  while (at < limit && actual[at] === expected[at]) at++;
  assert.fail(`${message} (len ${actual.length} vs ${expected.length}, first diff at byte ${at})`);
}

function equalSnapshots(actual, expected, message) {
  assert.deepEqual([...actual.keys()], [...expected.keys()], message);
  for (const [key, data] of actual) equalBytes(data, expected.get(key), `${message}: ${key}`);
}

function equalChunks(actual, expected, message) {
  assert.deepEqual(actual.map(([tag]) => tag), expected.map(([tag]) => tag), message);
  for (let i = 0; i < actual.length; i++) {
    equalBytes(actual[i][1], expected[i][1], `${message} [${actual[i][0]}]`);
  }
}

const pixelTags = new Set(['ALPH', 'VP8 ', 'VP8L']);
function pixels(data) { return chunks(data).filter(([tag]) => pixelTags.has(tag)); }
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}
function multiset(values) { return values.map(value => JSON.stringify(canonical(value))).sort(); }

function encodeRiff(parts) {
  const encoded = parts.map(([tag, payload]) => {
    const header = Buffer.alloc(8);
    header.write(tag, 0, 'ascii');
    header.writeUInt32LE(payload.length, 4);
    return Buffer.concat([header, payload, Buffer.alloc(payload.length & 1)]);
  });
  const body = Buffer.concat([Buffer.from('WEBP'), ...encoded]);
  const header = Buffer.alloc(8);
  header.write('RIFF');
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}

test('skill readers reject malformed containers before extraction', t => {
  const scratch = mkdtempSync(path.join(tmpdir(), 'isomap-reader-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const source = chunks(readFileSync(path.join(examples, 'map/build/scifi-dungeon.isomap.webp')));
  const manifest = source.find(([tag]) => tag === 'ISOM');
  const entry = source.find(([tag]) => tag === 'ISOF');
  const badSize = Buffer.from(manifest[1]);
  badSize.writeUInt32LE(16 * 1024 * 1024 + 1, 4);
  const trailingZlib = Buffer.from(manifest[1]);
  assert.equal(trailingZlib[1], 1);
  const unsafeEntry = Buffer.from(entry[1]);
  unsafeEntry.write('../', 8, 'utf8');
  const cases = [
    ['oversized-manifest', source.map(part => part === manifest ? ['ISOM', badSize] : part)],
    ['trailing-zlib', source.map(part => part === manifest ? ['ISOM', Buffer.concat([trailingZlib, Buffer.from([0])])] : part)],
    ['unsafe-path', source.map(part => part === entry ? ['ISOF', unsafeEntry] : part)],
    ['duplicate-manifest', [...source, manifest]],
    ['missing-reference', source.filter(part => part !== entry)],
  ];
  for (const [name, parts] of cases) {
    const file = path.join(scratch, `${name}.webp`);
    writeFileSync(file, encodeRiff(parts));
    for (const skill of ['isomap-map-authoring', 'isomap-token-spritesheets']) {
      const result = spawnSync('python3', ['-B', path.join(skills, skill, 'scripts/isomap_webp.py'), 'extract', file, path.join(scratch, 'extracted')], { encoding: 'utf8', timeout: 5000 });
      assert.equal(result.status, 1, `${skill} accepted ${name}: ${result.stderr}`);
      assert.equal(existsSync(path.join(scratch, 'extracted')), false, 'Validate the complete bundle before writing any sheet');
    }
  }
});

test('skills reproduce WebP assets without touching unrelated files', t => {
  assert.ok(converter && path.isAbsolute(converter) && existsSync(converter), 'Set ISOMAP_CONVERT to the built isomap-convert executable');
  const scratch = mkdtempSync(path.join(tmpdir(), 'isomap-skills-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const temporary = path.join(scratch, 'temporary');
  mkdirSync(temporary);
  const env = { ...process.env, ISOMAP_CONVERT: converter, TMPDIR: temporary };
  for (const [kind, inputs] of [['map', ['design', 'raw_tiles', 'guides']], ['tokens', ['design', 'raw', 'guides']]]) {
    for (const input of inputs) cpSync(path.join(examples, kind, input), path.join(scratch, kind, input), { recursive: true });
    const build = path.join(scratch, kind, 'build');
    mkdirSync(path.join(build, '.intermediate'), { recursive: true });
    writeFileSync(path.join(build, 'notes.png'), 'unrelated art');
    writeFileSync(path.join(build, '.intermediate', 'notes.webp'), 'unrelated staging directory');
  }
  mkdirSync(path.join(scratch, 'map/build/sheets'));
  writeFileSync(path.join(scratch, 'map/build/sheets/notes.png'), 'unrelated sheet art');
  writeFileSync(path.join(scratch, 'map/build/sheets/notes.webp'), 'unrelated sheet WebP');
  writeFileSync(path.join(scratch, 'map/build/sheets/terrain_99.png'), 'stale generated sheet');
  writeFileSync(path.join(scratch, 'map/build/scifi-dungeon.zip'), 'stale generated bundle');
  const roster = JSON.parse(readFileSync(path.join(scratch, 'tokens/design/roster.json')));
  for (const { id } of roster.characters ?? roster) writeFileSync(path.join(scratch, 'tokens/build', `${id}.png`), 'stale generated token');
  const mapArgs = ['--plan', 'map/design/grid-plan.json', '--manifest', 'map/design/tile-manifest.json', '--raw-dir', 'map/raw_tiles', '--out-dir', 'map/build', '--name', 'scifi-dungeon', '--scale', '2'];
  const tokenArgs = ['--roster', 'tokens/design/roster.json', '--raw-dir', 'tokens/raw', '--out-dir', 'tokens/build'];
  const first = {};
  for (let pass = 1; pass <= 2; pass++) {
    t.diagnostic(`run ${pass}: map ${run('isomap-map-authoring/scripts/compile_isomap_v2.py', mapArgs, scratch, env)}s; tokens ${run('isomap-token-spritesheets/scripts/compile_spritesheets.py', pass === 2 ? [...tokenArgs, '--deploy-dir', 'deployed'] : tokenArgs, scratch, env)}s`);
    assert.deepEqual(readdirSync(temporary), [], 'Private intermediate directories are removed');
    for (const kind of ['map', 'tokens']) {
      const build = path.join(scratch, kind, 'build');
      const current = snapshot(build);
      assert.equal(current.get('notes.png').toString(), 'unrelated art');
      assert.equal(current.get(path.join('.intermediate', 'notes.webp')).toString(), 'unrelated staging directory');
      if (kind === 'map') {
        assert.equal(current.get(path.join('sheets', 'notes.png')).toString(), 'unrelated sheet art');
        assert.equal(current.get(path.join('sheets', 'notes.webp')).toString(), 'unrelated sheet WebP');
      }
      if (pass === 1) first[kind] = current;
      else equalSnapshots(current, first[kind], `${kind} outputs must be byte-identical across runs`);
    }
  }
  assert.equal(existsSync(path.join(scratch, 'map/build/scifi-dungeon.zip')), false);
  assert.equal(existsSync(path.join(scratch, 'map/build/sheets/terrain_99.png')), false);
  const compiled = bundle(readFileSync(path.join(scratch, 'map/build/scifi-dungeon.isomap.webp')));
  const committed = bundle(readFileSync(path.join(examples, 'map/build/scifi-dungeon.isomap.webp')));
  assert.deepEqual([...compiled.entries.keys()].sort(), [...committed.entries.keys()].sort());
  // The published map has curated attach_tile_defaults metadata and Studio-adopted layer order.
  // Compare the encoded pixels and placement multisets, not the curated ISOT/ISOM bytes.
  for (const [name, body] of compiled.entries) {
    if (name.endsWith('.webp')) {
      equalBytes(readFileSync(path.join(scratch, 'map/build/sheets', path.basename(name))), body, `${name} must be extracted verbatim`);
      equalChunks(pixels(body), pixels(committed.entries.get(name)), `${name} encoded pixels changed`);
      equalChunks(chunks(body).filter(([tag]) => tag !== 'ISOT'), chunks(committed.entries.get(name)).filter(([tag]) => tag !== 'ISOT'), `${name}: only ISOT may differ`);
    } else equalBytes(body, committed.entries.get(name), `${name} differs from committed entry`);
  }
  assert.equal(compiled.map.layers.length, committed.map.layers.length);
  for (let index = 0; index < compiled.map.layers.length; index++) {
    const { tiles: actual = [], ...actualLayer } = compiled.map.layers[index];
    const { tiles: expected = [], ...expectedLayer } = committed.map.layers[index];
    assert.deepEqual(actualLayer, expectedLayer);
    assert.deepEqual(multiset(actual), multiset(expected), `Layer ${index} placements changed`);
  }
  for (const { id } of roster.characters ?? roster) {
    const actual = readFileSync(path.join(scratch, 'tokens/build', `${id}.webp`));
    equalBytes(actual, readFileSync(path.join(examples, 'tokens/build', `${id}.webp`)), `${id} differs from the committed token`);
    equalBytes(actual, readFileSync(path.join(scratch, 'deployed', `${id}.webp`)), `${id} deploy must copy the WebP`);
    assert.equal(existsSync(path.join(scratch, 'tokens/build', `${id}.png`)), false);
  }
  t.diagnostic(`validate-only ${run('isomap-map-authoring/scripts/compile_isomap_v2.py', ['--validate-only', 'map/build/scifi-dungeon.isomap.webp', '--plan', 'map/design/grid-plan.json'], scratch, env)}s`);
});

test('extract_dd2vtt --subdivide 2 converts 10-ft half-grid geometry onto exact 5-ft cell edges', t => {
  const scratch = mkdtempSync(path.join(tmpdir(), 'isomap-dd2vtt-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const sample = {
    format: 0.3,
    resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 10, y: 6 }, pixels_per_grid: 100 },
    line_of_sight: [
      [
        { x: 2.0, y: 1.5 }, { x: 4.5, y: 1.5 }, { x: 4.5, y: 3.5 },
        { x: 2.0, y: 3.5 }, { x: 2.0, y: 1.5 },
      ],
    ],
    portals: [
      { position: { x: 3.0, y: 3.5 }, bounds: [{ x: 2.5, y: 3.5 }, { x: 3.5, y: 3.5 }], rotation: 0, closed: true, freestanding: false },
    ],
    lights: [
      { position: { x: 3.25, y: 2.5 }, range: 2.5, intensity: 1.2, color: 'ffffaa58', shadows: true },
    ],
    environment: { baked_lighting: false, ambient_light: 'ffffffff' },
  };
  const ddPath = path.join(scratch, 'hut10ft.dd2vtt');
  writeFileSync(ddPath, JSON.stringify(sample));
  const out1 = path.join(scratch, 'out1');
  const out2 = path.join(scratch, 'out2');
  run('isomap-map-authoring/scripts/extract_dd2vtt.py', [ddPath, '--out-dir', out1], scratch, process.env);
  run('isomap-map-authoring/scripts/extract_dd2vtt.py', [ddPath, '--subdivide', '2', '--out-dir', out2], scratch, process.env);
  const c1 = JSON.parse(readFileSync(path.join(out1, 'hut10ft.cells.json'), 'utf8'));
  const c2 = JSON.parse(readFileSync(path.join(out2, 'hut10ft.cells.json'), 'utf8'));
  assert.equal(c1.isomap.subdivide, 1);
  assert.equal(c2.isomap.subdivide, 2);
  assert.deepEqual([c2.isomap.cols, c2.isomap.rows], [22, 14]);
  assert.deepEqual(c2.isomap.shift, [0, 0]);
  assert.equal(c2.alignment.onCellEdgeFraction, 1.0);
  assert.deepEqual(c2.alignment.offEdgeWalls, []);
  assert.equal(c2.portals[0].width, 2.0);
  assert.equal(c2.portals[0].onCellEdge, true);
  assert.equal(c2.lights[0].radius, 5.0);
  assert.deepEqual([c2.lights[0].x, c2.lights[0].y], [7.0, 5.5]);
});

test('compile_isomap_v2 flags oversized props clipped by the 512px 2x calibration canvas', () => {
  const probe = `
import json, sys
from PIL import Image
sys.path.insert(0, ${JSON.stringify(path.join(skills, 'isomap-map-authoring/scripts'))})
import compile_isomap_v2 as c
im = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
for y in range(350, 670):
    for x in range(100, 924):
        im.putpixel((x, y), (160, 140, 120, 255))
_, _, _, ok_meta = c.calibrate_base_tile(im, "crate", {"expected1xSize": [128, 128], "expected1xAnchor": [64, 96]}, {}, scale_factor=2)
_, _, _, clip_meta = c.calibrate_base_tile(im, "glider", {"expected1xSize": [360, 190], "expected1xAnchor": [180, 120]}, {"scale": 1.0}, scale_factor=2)
print(json.dumps({"ok": ok_meta, "clip": clip_meta}))
`;
  const result = spawnSync('python3', ['-B', '-c', probe], { encoding: 'utf8', timeout: 15_000 });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stderr);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.ok.clipped_2x, undefined);
  assert.ok(Array.isArray(parsed.clip.clipped_2x), 'Expected clipped_2x to be reported for >512px 2x prop');
  assert.ok(parsed.clip.clipped_2x[0] > 512);
});

test('compile_spritesheets --lossless encodes VP8L with ISOS and honors dx/dy overrides', t => {
  assert.ok(converter && path.isAbsolute(converter) && existsSync(converter), 'Set ISOMAP_CONVERT to the built isomap-convert executable');
  const scratch = mkdtempSync(path.join(tmpdir(), 'isomap-lossless-tok-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const env = { ...process.env, ISOMAP_CONVERT: converter };
  const roster = {
    characters: [{
      id: 'tall_guard',
      name: 'Tall Guard',
      tier: 'npc_simple',
      grid_size: 1,
      frame: [240, 288],
      anchor: [120.0, 236.0],
      tile_size: 256,
      target_idle_h: 192.0,
      target_idle_w: 210.0,
      quadruped: false,
      idle_frames: 8,
      run_frames: 8,
    }],
  };
  writeFileSync(path.join(scratch, 'roster.json'), JSON.stringify(roster));
  writeFileSync(path.join(scratch, 'overrides.json'), JSON.stringify({ tall_guard: { dy: 6.0 } }));
  run('isomap-token-spritesheets/scripts/compile_spritesheets.py', [
    '--roster', path.join(scratch, 'roster.json'),
    '--raw-dir', path.join(scratch, 'raw'),
    '--out-dir', path.join(scratch, 'build'),
    '--overrides', path.join(scratch, 'overrides.json'),
    '--placeholder', '--lossless', '--allow-gait-warnings',
  ], scratch, env);
  const data = readFileSync(path.join(scratch, 'build/tall_guard.webp'));
  const tags = chunks(data).map(([tag]) => tag);
  assert.ok(tags.includes('VP8L'), `Expected VP8L lossless bitstream, got ${tags}`);
  assert.ok(!tags.includes('VP8 '), `Lossless sheet must not use lossy VP8 bitstream, got ${tags}`);
  assert.ok(tags.includes('ISOS'), 'Lossless sheet must carry ISOS metadata');
  const meta = JSON.parse(envelope(chunks(data).find(([tag]) => tag === 'ISOS')[1]).body);
  assert.deepEqual(meta.frame, [240, 288]);
  assert.equal(meta.tile_size, 256);
});
