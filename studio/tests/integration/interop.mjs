// Runtime interoperability, not a source-level codec test. The native process
// and the browser page each author their own output and Foundry loads both pairs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { connect } from "../mcp.mjs";
import { studioFixtures } from "../../../tests/lib/studio-tests.mjs";
import { decode } from "../../../tests/lib/png.mjs";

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

async function roundTrip(root, from, to) {
  const client = await connect(root);
  try {
    await client.call("map_open", { path: `${from}/optics.zip` });
    const { source } = await client.call("map_inspect", { section: "source" });
    assert.equal(source.version, 2);
    assert.equal(source.lights[0].optics.angle, 60);
    assert.equal(source.lights[1].optics.intensity, 0);
    await client.call("map_validate", { compatibility: "current" });
    await client.call("map_export", { out: `${to}/optics.zip` });
    await client.call("sheet_open", { path: `${from}/grid.png` });
    const metadata = await client.call("sheet_inspect", { section: "metadata" });
    assert.deepEqual(metadata.frameGrid, { cols: 2, rows: 2, margin: [13, 13], gap: [17, 17] });
    assert.deepEqual(metadata.anchor, [16, 48]);
    await client.call("sheet_validate", { compatibility: "current" });
    await client.call("sheet_export", { out: `${to}/grid.png` });
  } finally {
    await client.close();
  }
}

const root = mkdtempSync(path.join(tmpdir(), "studio-interop-"));
try {
  for (const target of ["input", "native", "browser", "reopened"]) mkdirSync(path.join(root, target));
  const { map, art } = studioFixtures();
  writeFileSync(path.join(root, "input/optics.zip"), map);
  writeFileSync(path.join(root, "input/grid.png"), art);
  await roundTrip(root, "input", "native");
  run(["studio/tests/browser/run.mjs"], {
    STUDIO_BROWSER_IMPORT_DIR: path.join(root, "native"), STUDIO_BROWSER_EXPORT_DIR: path.join(root, "browser"),
  });
  await roundTrip(root, "browser", "reopened");
  const bytes = (dir, file) => readFileSync(path.join(root, dir, file));
  for (const dir of ["native", "browser", "reopened"]) {
    assert.deepEqual(decode(bytes(dir, "grid.png")), decode(art), `changed source pixels in ${dir}`);
  }
  for (const file of ["grid.png", "optics.zip"]) {
    assert.ok(bytes("native", file).equals(bytes("browser", file)), `${file}: identical documents produced different bytes`);
    assert.ok(bytes("browser", file).equals(bytes("reopened", file)), `${file}: native reopening altered the export`);
  }
  run(["tests/run.mjs", "69. Studio Codecs"], { STUDIO_INTEROP_DIR: root }, /\b1 passed, 0 failed\b/);
  console.log("Studio interoperability: native → browser → native, then both hosts → Foundry");
} finally {
  rmSync(root, { recursive: true, force: true });
}
