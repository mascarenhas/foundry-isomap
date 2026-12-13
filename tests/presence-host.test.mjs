import test from "node:test";
import assert from "node:assert/strict";
import { PeerOrder, permittedFrame, restingFrame, supportsPresence } from "../module/scripts/presence-reducer.mjs";

const epoch = "aaaaaaaaaaaaaaaa", other = "bbbbbbbbbbbbbbbb";
const grants = { showCursor: true, showRuler: true, canPing: true };
const p = [1.25, 4, "deck"], q = [2.5, 7, "deck"];
const path = { kind: "drag", points: [p, q], tokenId: "0123456789abcdef", distance: 15, teleport: false };
const ping = { tokenId: path.tokenId, nonce: 20 };
const check = (frame, allowed, visible = true) => permittedFrame(frame, allowed, () => visible, () => visible);

test("presence ignores pre-371 servers, self echoes and late activity from another tab", () => {
  assert.equal(supportsPresence({ generation: 14, build: 370 }), false);
  assert.equal(supportsPresence({ generation: 14, build: 371 }), true);
  assert.equal(supportsPresence({ generation: 15, build: 3 }), true);
  const order = new PeerOrder();
  const accept = (epoch, seq, time, clear = false) => order.accept("peer", "me", { epoch, seq }, time, clear);
  assert.equal(order.accept("me", "me", { epoch, seq: 2 }, 20, false), false);
  assert.equal(accept(epoch, 2, 10), true);
  assert.equal(accept(epoch, 2, 11), false);
  assert.equal(accept(other, 1, 10), false);
  assert.equal(accept(other, 1, 12), true);
  assert.equal(accept(epoch, 3, 11), false);
  assert.equal(accept(epoch, 4, 13, true), false, "a stale tab cannot clear the new tab's mark");
  assert.equal(accept(epoch, 2, 14), false);
  assert.equal(accept(epoch, 5, 15), true, "a new action switches back to the first tab");
  assert.equal(accept(epoch, 6, 15, true), true);
});

test("visibility and capability filters suppress hidden movement including its paired cursor", () => {
  assert.equal(check({ cursor: p, path }, grants, false), null);
  assert.equal(check({ cursor: p, path }, { ...grants, showRuler: false }), null);
  assert.equal(check({ cursor: p }, { ...grants, showCursor: false }), null);
  const hand = check({ cursor: p, big: true, halo: q, ping }, { ...grants, showCursor: false });
  assert.deepEqual([hand.cursor, hand.halo, hand.ping], [p, q, ping]);
  assert.equal(check({ cursor: p, big: true, halo: q, ping }, { ...grants, canPing: false }), null);
  const ruler = check({ path: { ...path, kind: "ruler" }, cursor: p }, { ...grants, showCursor: false });
  assert.deepEqual([ruler.cursor, ruler.path.tokenId, ruler.path.points], [null, "", [p, q]]);
});

test("refocus preserves only a stationary ruler and halo, respecting revoked grants", () => {
  const ruler = { ...path, kind: "ruler", tokenId: "" };
  const retained = restingFrame({ cursor: p, big: true, ping, halo: q, path: ruler }, false);
  const blurred = check(restingFrame(retained, true), grants);
  assert.deepEqual(blurred, { cursor: null, big: false, ping: null, halo: q, path: null });
  assert.deepEqual(check(retained, grants), { ...blurred, path: ruler });
  assert.deepEqual(check(retained, { ...grants, showRuler: false }), blurred);
  assert.equal(restingFrame({ cursor: p, big: true, ping, path }, false), null, "never replay a drag");
  assert.equal(restingFrame(null, false), null, "explicit clear replaces retained state");
});

test("peer data cannot inject a name, token fields, malformed coordinates or oversized paths", () => {
  assert.equal(check({ cursor: [0, NaN, "deck"] }, grants), undefined);
  assert.equal(check({ cursor: p, path: { ...path, points: Array(257).fill(p) } }, grants), undefined);
  assert.equal(check({ path: { ...path, distance: Infinity } }, grants), undefined);
  const clean = check({ name: "someone else", path: { ...path, color: "orange" } }, grants);
  assert.equal(clean.name, undefined);
  assert.deepEqual(clean.path, path);
});
