import assert from "node:assert/strict";
import test from "node:test";
import { compensation, missingChanges, planClamp, samePlan } from "../module/scripts/token-clamp.mjs";

// A 2400×2400 px scene (24×24 cells of 100 px) with 300 px of padding around it.
const map = { levelId: "L1", sceneX: 300, sceneY: 300, size: 100, cols: 12, rows: 10, bands: ["base", "deck"] };
const token = (id, cx, cy, extra = {}) => ({
  id, x: 300 + cx * 100, y: 300 + cy * 100, width: 1, height: 1, level: "L1", surface: null, ...extra,
});

test("tokens inside the new map are left alone; outside ones move to the nearest cell inside", () => {
  const plans = planClamp([
    token("inside", 11, 9),
    token("east", 20, 4),
    token("south", 3, 17),
    token("corner", 23, 23),
  ], map);
  assert.deepEqual(plans.map(p => [p.id, (p.toX - 300) / 100, (p.toY - 300) / 100]), [
    ["east", 11, 4],
    ["south", 3, 9],
    ["corner", 11, 9],
  ]);
  assert.ok(plans.every(p => p.moved && !p.dropSurface));
});

test("multi-cell footprints stay whole inside the map", () => {
  const [big] = planClamp([token("big", 11, 9, { width: 2, height: 3 })], map);
  assert.equal((big.toX - 300) / 100, 10);
  assert.equal((big.toY - 300) / 100, 7);
  // A footprint larger than the map is pinned to the top-left corner.
  const [huge] = planClamp([token("huge", 5, 5, { width: 14, height: 2 })], map);
  assert.equal(huge.toX, 300);
  assert.equal((huge.toY - 300) / 100, 5);
});

test("tokens in the padding or off the scene are clamped in, rounding off-grid positions", () => {
  const plans = planClamp([
    { id: "pad", x: 120, y: 40, width: 1, height: 1, level: "L1", surface: null },
    { id: "off", x: -5000, y: 9000, width: 1, height: 1, level: "L1", surface: null },
    { id: "between", x: 300 + 12.6 * 100, y: 300 + 3.2 * 100, width: 1, height: 1, level: "L1", surface: null },
  ], map);
  assert.deepEqual(plans.map(p => [p.id, p.toX, p.toY]), [
    ["pad", 300, 300],
    ["off", 300, 300 + 9 * 100],
    ["between", 300 + 11 * 100, 300 + 3 * 100],
  ]);
});

test("only tokens located on the Level move; a visible token of another Level does not", () => {
  assert.deepEqual(planClamp([token("other", 20, 20, { level: "L2" }), token("none", 20, 20, { level: null })], map), []);
});

test("removed bands of this Level lose their support; other Levels' and surviving bands keep it", () => {
  const plans = planClamp([
    token("gone", 2, 2, { surface: { levelId: "L1", band: "bridge" } }),
    token("kept", 2, 3, { surface: { levelId: "L1", band: "deck" } }),
    token("otherLevel", 2, 4, { level: "L2", surface: { levelId: "L2", band: "bridge" } }),
    token("goneAndOut", 30, 2, { surface: { levelId: "L1", band: "bridge" } }),
  ], map);
  assert.deepEqual(plans.map(p => [p.id, p.moved, p.dropSurface]), [
    ["gone", false, true],
    ["goneAndOut", true, true],
  ]);
  assert.deepEqual(plans[0].surface, { levelId: "L1", band: "bridge" });
});

test("plans compare by content, not order", () => {
  const tokens = [token("a", 20, 1), token("b", 1, 20)];
  assert.ok(samePlan(planClamp(tokens, map), planClamp([...tokens].reverse(), map)));
  assert.ok(!samePlan(planClamp(tokens, map), planClamp([token("a", 21, 1), token("b", 1, 20)], map)));
  assert.ok(!samePlan(planClamp(tokens, map), planClamp(tokens.slice(0, 1), map)));
});

const plans = planClamp([
  token("mover", 20, 4),
  token("lifted", 2, 2, { surface: { levelId: "L1", band: "bridge" } }),
], map);
const committed = (mover, lifted) => new Map([["mover", mover], ["lifted", lifted]]);
const level = { from: "#old.isomap.webp", to: "#new.isomap.webp" };

test("a full commit misses nothing", () => {
  const after = committed({ x: 1400, y: 700, surface: null }, { x: 500, y: 500, surface: null });
  assert.deepEqual(missingChanges(plans, after, { ...level, now: level.to }), []);
});

test("a partial commit names the Level and every Token it did not change", () => {
  const after = committed({ x: 2300, y: 700, surface: null }, { x: 500, y: 500, surface: { levelId: "L1", band: "bridge" } });
  assert.deepEqual(missingChanges(plans, after, { ...level, now: level.from }), ["Level", "Token mover", "Token lifted"]);
  assert.deepEqual(missingChanges(plans, new Map(), null), ["Token mover", "Token lifted"]);
});

test("compensation restores only what this save wrote", () => {
  // The Level and the move applied; the surface deletion did not.
  const after = committed({ x: 1400, y: 700, surface: null }, { x: 500, y: 500, surface: { levelId: "L1", band: "bridge" } });
  assert.deepEqual(compensation(plans, after, { ...level, now: level.to }), {
    level: level.from,
    tokens: [{ id: "mover", x: 2300, y: 700 }],
    conflicts: [],
  });
  // Only the surface deletion applied: it comes back exactly.
  const dropped = committed({ x: 2300, y: 700, surface: null }, { x: 500, y: 500, surface: null });
  assert.deepEqual(compensation(plans, dropped, { ...level, now: level.from }), {
    level: undefined,
    tokens: [{ id: "lifted", surface: { levelId: "L1", band: "bridge" } }],
    conflicts: [],
  });
});

test("compensation never overwrites a concurrent edit and reports it", () => {
  const after = committed({ x: 900, y: 900, surface: null }, { x: 500, y: 500, surface: { levelId: "L1", band: "deck" } });
  const undo = compensation(plans, after, { ...level, now: "#someone-else.isomap.webp" });
  assert.equal(undo.level, undefined);
  assert.deepEqual(undo.tokens, []);
  assert.deepEqual(undo.conflicts, ["Level", "Token mover", "Token lifted"]);
});

test("a Token deleted meanwhile needs no compensation", () => {
  assert.deepEqual(compensation(plans, new Map(), null), { level: undefined, tokens: [], conflicts: [] });
});
