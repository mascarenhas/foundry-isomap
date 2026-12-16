import assert from "node:assert/strict";
import test from "node:test";
import { assetName, downloadName, effectiveFolder, folderTree, storedAs } from "../module/scripts/asset-store.mjs";

const sha = "0123456789abcdef".repeat(4);

test("the asset folder defaults to the world's isomap folder", () => {
  assert.deepEqual(effectiveFolder("", "dark-sun"), { path: "worlds/dark-sun/isomap", invalid: false });
  assert.deepEqual(effectiveFolder("  ", "dark-sun"), { path: "worlds/dark-sun/isomap", invalid: false });
  assert.deepEqual(effectiveFolder(undefined, "w"), { path: "worlds/w/isomap", invalid: false });
});

test("a data-relative folder is kept, without a trailing slash", () => {
  assert.deepEqual(effectiveFolder("assets/isomap", "w"), { path: "assets/isomap", invalid: false });
  assert.deepEqual(effectiveFolder("assets/my maps/", "w"), { path: "assets/my maps", invalid: false });
});

test("a folder picked in Foundry's picker (URL-encoded) and the same folder typed are one folder", () => {
  assert.deepEqual(effectiveFolder("worlds/w/My%20Maps", "w"), { path: "worlds/w/My Maps", invalid: false });
  assert.deepEqual(effectiveFolder("worlds/w/Mapas%20%C3%81/", "w"), { path: "worlds/w/Mapas Á", invalid: false });
  assert.deepEqual(effectiveFolder("worlds/w/Mapas Á", "w"), { path: "worlds/w/Mapas Á", invalid: false });
  assert.deepEqual(effectiveFolder("worlds/w/100% maps", "w"), { path: "worlds/w/100% maps", invalid: false });
});

test("an upload is accepted only as the exact expected file, whichever way Foundry encodes it", () => {
  const dir = "worlds/w/Mapas Á/tokens";
  assert.ok(storedAs("worlds/w/Mapas%20%C3%81/tokens/duster-01234567.webp", dir, "duster-01234567.webp"));
  assert.ok(storedAs("worlds/w/Mapas Á/tokens/duster-01234567.webp", dir, "duster-01234567.webp"));
  assert.ok(!storedAs("worlds/w/Mapas%20%C3%81/tokens/duster-01234567(1).webp", dir, "duster-01234567.webp"));
  assert.ok(!storedAs("worlds/w/Mapas%20%C3%81/maps/duster-01234567.webp", dir, "duster-01234567.webp"));
  assert.ok(!storedAs("worlds/w/Mapas%20%C3%81/tokens/sub/duster-01234567.webp", dir, "duster-01234567.webp"));
});

test("folders outside the data directory or with ambiguous segments fall back to the default", () => {
  for (const value of ["/etc/isomap", "a//b", "../up", "a/../b", "a/./b", "a\\b", "maps#1", "maps?x", "./maps",
    "a/%2E%2E/b", "maps%23x", "a%2F..%2Fb"]) {
    assert.deepEqual(effectiveFolder(value, "w"), { path: "worlds/w/isomap", invalid: true }, value);
  }
});

test("provisioning creates every parent first, then maps/ and tokens/", () => {
  assert.deepEqual(folderTree("worlds/w/isomap"), [
    "worlds", "worlds/w", "worlds/w/isomap", "worlds/w/isomap/maps", "worlds/w/isomap/tokens",
  ]);
});

test("saved names are a folded slug of the editor's stem and the first 8 hex digits of the hash", () => {
  assert.equal(assetName("map", "image/webp", "Arcane Library.isomap.webp", sha), "arcane-library-01234567.isomap.webp");
  assert.equal(assetName("map", "image/webp", "dir/sub\\Biblioteca Arcána.zip.isomap.webp", sha),
    "biblioteca-arcana-01234567.isomap.webp");
  assert.equal(assetName("sheet", "image/webp", "Duster (v2).png", sha), "duster-v2-01234567.webp");
  assert.equal(assetName("sheet", "image/webp", "x".repeat(80) + ".webp", sha), `${"x".repeat(48)}-01234567.webp`);
});

test("an empty slug falls back to the kind", () => {
  assert.equal(assetName("map", "image/webp", "…!.isomap.webp", sha), "map-01234567.isomap.webp");
  assert.equal(assetName("sheet", "image/webp", "", sha), "token-01234567.webp");
});

test("only WebP saves are stored and hashes must be SHA-256 hex", () => {
  assert.throws(() => assetName("map", "application/zip", "a.zip", sha), /Unsupported export type/);
  assert.throws(() => assetName("map", "image/png", "a.png", sha), /Unsupported export type/);
  assert.throws(() => assetName("sheet", "image/png", "a.png", sha), /Unsupported export type/);
  assert.throws(() => assetName("tileset", "image/webp", "a.webp", sha), /Unsupported export type/);
  assert.throws(() => assetName("map", "image/webp", "a", sha.toUpperCase()), /Invalid content hash/);
  assert.throws(() => assetName("map", "image/webp", "a", sha.slice(1)), /Invalid content hash/);
});

test("tileset downloads keep a safe stem and are WebP", () => {
  assert.equal(downloadName("sheets/Kenney Dungeon.png", "image/webp"), "Kenney Dungeon.webp");
  assert.equal(downloadName("../..hidden<x>.webp", "image/webp"), "hidden_x_.webp");
  assert.equal(downloadName("", "image/webp"), "tileset.webp");
  assert.throws(() => downloadName("a.png", "image/png"), /Unsupported export type/);
});
