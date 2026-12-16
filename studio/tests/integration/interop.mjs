// Runtime interoperability, not a source-level codec test. The native process
// and the browser pages each author their own output and Foundry loads both pairs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { connect } from "../mcp.mjs";
import { studioFixtures } from "../../../tests/lib/studio-tests.mjs";
import { chunks, meta, pixels } from "../riff.mjs";

function run(args, vars, expect) {
  const child = spawnSync(process.execPath, args, {
    env: { ...process.env, ...vars }, encoding: "utf8", timeout: 240_000, maxBuffer: 16 * 1024 * 1024,
  });
  process.stdout.write(child.stdout ?? "");
  process.stderr.write(child.stderr ?? "");
  if (child.error) throw child.error;
  assert.equal(child.status, 0, `${args[0]} failed (signal=${child.signal})`);
  if (expect) assert.match(child.stdout, expect, "required Foundry case not executed");
}

// Legacy inputs convert once on open; every later host only splices metadata chunks.
const MAP = "optics.isomap.webp", SHEET = "grid.webp";

async function roundTrip(root, from, to, names = { map: MAP, sheet: SHEET }) {
  const client = await connect(root);
  try {
    await client.call("map_open", { path: `${from}/${names.map}` });
    const { source } = await client.call("map_inspect", { section: "source" });
    assert.equal(source.version, 2);
    assert.equal(source.lights[0].optics.angle, 60);
    assert.equal(source.lights[1].optics.intensity, 0);
    await client.call("map_validate", {});
    await client.call("map_export", { out: `${to}/${MAP}` });
    await client.call("sheet_open", { path: `${from}/${names.sheet}` });
    const metadata = await client.call("sheet_inspect", { section: "metadata" });
    assert.deepEqual(metadata.frameGrid, { cols: 2, rows: 2, margin: [13, 13], gap: [17, 17] });
    assert.deepEqual(metadata.anchor, [16, 48]);
    await client.call("sheet_validate", {});
    await client.call("sheet_export", { out: `${to}/${SHEET}` });
  } finally {
    await client.close();
  }
}

const root = mkdtempSync(path.join(tmpdir(), "studio-interop-"));
try {
  for (const target of ["input", "native", "browser", "reopened"]) mkdirSync(path.join(root, target));
  const { map, art, mapName, artName } = studioFixtures();
  writeFileSync(path.join(root, "input", mapName), map);
  writeFileSync(path.join(root, "input", artName), art);
  await roundTrip(root, "input", "native", { map: mapName, sheet: artName });
  run(["studio/tests/browser/run.mjs"], {
    STUDIO_BROWSER_IMPORT_DIR: path.join(root, "native"), STUDIO_BROWSER_EXPORT_DIR: path.join(root, "browser"),
  });
  await roundTrip(root, "browser", "reopened");
  const bytes = (dir, file) => readFileSync(path.join(root, dir, file));
  // Exact WebP chunks: the pixels encoded once by the native import never change again, and every
  // later save of an unchanged document is byte-identical across hosts.
  for (const dir of ["browser", "reopened"]) {
    assert.ok(pixels(bytes(dir, SHEET)).equals(pixels(bytes("native", SHEET))), `re-encoded sheet pixels in ${dir}`);
    assert.deepEqual(meta(bytes(dir, SHEET), "ISOS").frameGrid, { cols: 2, rows: 2, margin: [13, 13], gap: [17, 17] });
  }
  for (const file of [SHEET, MAP]) {
    const layout = chunks(bytes("native", file)).map(c => c.fourcc);
    assert.ok(!layout.includes("ISOM") || file === MAP, `${file}: unexpected map chunk`);
    assert.ok(bytes("native", file).equals(bytes("browser", file)), `${file}: identical documents produced different bytes`);
    assert.ok(bytes("browser", file).equals(bytes("reopened", file)), `${file}: native reopening altered the export`);
  }
  run(["tests/run.mjs", "69. Studio Codecs"], { STUDIO_INTEROP_DIR: root }, /\b1 passed, 0 failed\b/);
  console.log("Studio interoperability: native → browser → native, then both hosts → Foundry");
} finally {
  rmSync(root, { recursive: true, force: true });
}
