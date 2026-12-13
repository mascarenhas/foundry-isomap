import assert from "node:assert/strict";
import test from "node:test";
import { WalkTickets, priorHistory } from "../module/scripts/movement-reducer.mjs";

const active = [{ id: "hero", moveId: "leg" }];

function walking() {
  const tickets = new WalkTickets();
  tickets.start("hero", "leg", 0);
  tickets.commit("hero", "leg", 4);
  tickets.report(active, 20);
  return tickets;
}

test("Escape between submission and commit cancels exactly one matching leg", () => {
  const t = new WalkTickets();
  const leg = t.start("hero", "leg", 3);
  assert.equal(t.cancel("hero", 4), leg);
  assert.equal(t.commit("hero", "leg", 8).cancelled, true);
  assert.equal(t.cancel("hero", 9), undefined);
  assert.equal(t.finish("hero", "leg", 20), undefined, "cancel cannot also commit an arrival pose");
  assert.equal(t.cancelling("hero", 21), true);
  assert.equal(t.inGrace(303), true);
  assert.equal(t.inGrace(304), false);
  assert.equal(t.cancelling("hero", 305), true, "undo remains pending after the initial grace");
  t.settleCancel("hero", "leg", 320);
  assert.equal(t.cancelling("hero", 321), false);
  assert.equal(t.inGrace(619), true);
  assert.equal(t.inGrace(620), false);
});

test("double Escape does not submit a second undo; rejection restarts grace for the same ticket only", () => {
  const t = walking();
  assert.equal(t.cancel("hero", 22).moveId, "leg");
  assert.equal(t.cancel("hero", 400), undefined, "no duplicate undo even beyond the initial grace");
  assert.equal(t.cancelling("hero", 400), true);
  t.armGrace(400);
  t.settleCancel("hero", "stale-id", 450);
  assert.equal(t.cancelling("hero", 451), true);
  assert.equal(t.inGrace(700), false);
  t.settleCancel("hero", "leg", 701);
  assert.equal(t.cancelling("hero", 702), false);
  assert.equal(t.cancel("hero", 703), undefined);
  assert.equal(t.inGrace(1000), true);
  assert.equal(t.inGrace(1001), false);
});

test("a superseded leg, foreign displacement, dropped renderer or re-subscription cannot undo a later move", () => {
  const t = walking();
  const first = t.get("hero", 21);
  const next = t.start("hero", "leg2", 30);
  t.commit("hero", "leg2", 32);
  t.discard("hero", first);
  t.report(active, 33);
  assert.equal(t.finish("hero", "leg", 34), undefined);
  assert.equal(t.get("hero", 35), next);
  t.commit("hero", "external", 36);
  assert.equal(t.cancel("hero", 37), undefined);
  const lost = walking();
  lost.report([], 21);
  assert.equal(lost.cancel("hero", 22), undefined);
  const reloaded = walking();
  reloaded.reset();
  assert.equal(reloaded.cancel("hero", 22), undefined);
});

test("liveness and absolute deadlines are distinct; grace swallows Escape but never undoes", () => {
  const expired = walking();
  expired.report(active, 29_999);
  assert.equal(expired.cancel("hero", 30_000), undefined);
  const missing = new WalkTickets();
  missing.start("hero", "leg", 0);
  missing.commit("hero", "leg", 1);
  assert.equal(missing.cancel("hero", 501), undefined);
  const t = walking();
  assert.equal(t.finish("hero", "leg", 540).moveId, "leg");
  assert.equal(t.cancel("hero", 541), undefined);
  assert.equal(t.inGrace(839), true);
  assert.equal(t.inGrace(840), false);
});

test("history trimming preserves previous waypoints and never restores over a turn reset or later leg", () => {
  const first = { movementId: "old", x: 500 };
  const leg = [{ movementId: "leg", x: 600 }, { movementId: "leg", x: 700 }];
  const h = [first, ...leg];
  assert.deepEqual(priorHistory(h, 1, "old", "leg"), [first]);
  assert.deepEqual(priorHistory(leg, 0, undefined, "leg"), []);
  assert.equal(priorHistory([], 1, "old", "leg"), undefined);
  assert.equal(priorHistory(h, 1, "reset", "leg"), undefined);
  assert.equal(priorHistory([...h, { movementId: "new" }], 1, "old", "leg"), undefined);
});
