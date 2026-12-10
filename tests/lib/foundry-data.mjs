// Prepares a scratch Foundry VTT user-data directory for the end-to-end tests: its own port, no
// UPnP, a world on the minimal test system, and this repository's module linked in. The local
// Foundry install and its license are read, never written.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const foundryRoot = process.env.FOUNDRY_ROOT ?? path.join(process.env.HOME, "foundryvtt");
export const licenseFile = process.env.FOUNDRY_LICENSE ?? path.join(process.env.HOME, "foundrydata/Config/license.json");
export const dataPath = process.env.ISOMAP_FOUNDRY_DATA ?? path.join(repo, "build/foundry-data");
export const port = Number(process.env.ISOMAP_FOUNDRY_PORT ?? 30614);
export const worldId = "isomap-test";

function link(target, at) {
  fs.rmSync(at, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(target, at, "dir");
}

/** Builds the directory from scratch (`fresh`) or completes an existing one. */
export function prepare({ fresh = true } = {}) {
  const release = JSON.parse(fs.readFileSync(path.join(foundryRoot, "package.json"), "utf8")).release;
  const version = `${release.generation}.${release.build}`;
  if (fresh) fs.rmSync(dataPath, { recursive: true, force: true });
  for (const d of ["Config", "Data/modules", "Data/systems", "Data/worlds", "Logs"]) {
    fs.mkdirSync(path.join(dataPath, d), { recursive: true });
  }
  fs.copyFileSync(licenseFile, path.join(dataPath, "Config/license.json"));
  fs.writeFileSync(path.join(dataPath, "Config/options.json"), JSON.stringify({
    dataPath, port, upnp: false, world: worldId, hostname: null, routePrefix: null, compressStatic: false,
    updateChannel: "stable", language: "en.core", telemetry: false, hotReload: false, noBackups: true,
  }, null, 2));
  link(path.join(repo, "module"), path.join(dataPath, "Data/modules/foundry-isomap"));
  link(path.join(repo, "tests/fixtures/isomap-test-system"), path.join(dataPath, "Data/systems/isomap-test-system"));
  const world = path.join(dataPath, "Data/worlds", worldId);
  fs.mkdirSync(world, { recursive: true });
  fs.writeFileSync(path.join(world, "world.json"), JSON.stringify({
    id: worldId, title: "Isomap Test World", description: "", version: "1.0.0", system: "isomap-test-system",
    coreVersion: version, systemVersion: "1.0.0",
    compatibility: { minimum: String(release.generation), verified: version },
  }, null, 2));
  return { dataPath, port, version };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(JSON.stringify(prepare(), null, 2));
