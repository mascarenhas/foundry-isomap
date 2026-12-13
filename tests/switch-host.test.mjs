import assert from "node:assert/strict";
import test from "node:test";
import { updatesFor } from "../module/scripts/map-actions-patch.mjs";

const policy = { version: 2, switches: [
  { id: "lever", feature: "bridge", secretDoor: "" },
  { id: "panel", feature: "", secretDoor: "vent" },
] };
const deleted = Symbol("delete");
const write = (id, changes, p = policy) => updatesFor(changes, "map", { op: "switch", id }, p, "L", () => deleted);
const bridge = { bucket: "features", keys: ["L", "bridge"], value: false };
const door = { bucket: "doorStates", keys: ["L", "vent"], value: "closed" };

test("GM switch permits exactly the authored target, including restoring an omitted override", () => {
  assert.deepEqual(write("lever", [bridge]), { features: { L: { bridge: false } } });
  assert.deepEqual(write("panel", [door]), { doorStates: { L: { vent: "closed" } } });
  assert.deepEqual(write("panel", [{ bucket: door.bucket, keys: door.keys, delete: true }]),
    { doorStates: { L: { vent: deleted } } });
});

test("a switch cannot write a sibling feature, a different bucket or Level, or any additional paths", () => {
  for (const changes of [[], [bridge, door], [bridge, bridge], [door],
    [{ ...bridge, bucket: "doorStates" }], [{ ...bridge, keys: ["L", "other"] }],
    [{ ...bridge, keys: ["L", "bridge", "value"] }], [{ ...bridge, keys: ["L"] }],
    [{ ...bridge, keys: ["other", "bridge"] }], [{ ...bridge, value: "false" }],
    [{ ...bridge, delete: true }], [{ ...bridge, delete: 1 }]]) {
    assert.throws(() => write("lever", changes));
  }
  assert.throws(() => write("panel", [{ ...door, keys: ["L", "sibling"] }]));
  assert.throws(() => write("panel", [{ ...door, value: "open" }]));
  assert.throws(() => write("unknown", [bridge]));
  assert.throws(() => write("lever", [bridge], { ...policy, version: 1 }));
});

test("ordinary v1 and v2 action paths retain distinct flag layouts", () => {
  assert.deepEqual(updatesFor([{ bucket: "doorsEncoded", keys: ["k_d%2Ee"], value: "open" }],
    "map", { op: "door" }, { version: 1 }, "L"), { doorsEncoded: { "k_d%2Ee": "open" } });
  assert.deepEqual(updatesFor([{ bucket: "features", keys: ["L"], delete: true }],
    "map", { op: "resetFeature" }, policy, "L", () => deleted), { features: { L: deleted } });
  assert.throws(() => updatesFor([bridge], "map", { op: "door" }, policy, "L"));
});
