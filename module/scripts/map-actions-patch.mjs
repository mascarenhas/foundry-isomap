// Only the private planner can propose a flag update. Validate its destination
// before translating the deletion bit to Foundry's ForcedDeletion operator.
function validateSwitch(changes, policy, id) {
  const sw = policy?.version === 2 && policy.switches?.find(s => s.id === id);
  if (!sw || changes.length !== 1 || Boolean(sw.feature) === Boolean(sw.secretDoor)) {
    throw new Error("Invalid switch target");
  }
  const { bucket, keys, value, delete: remove } = changes[0];
  if (bucket !== (sw.feature ? "features" : "doorStates") || keys[1] !== (sw.feature || sw.secretDoor)
      || (remove === true ? value !== undefined
        : remove !== undefined || (sw.feature ? typeof value !== "boolean" : value !== "closed"))) {
    throw new Error("Invalid switch change");
  }
}

/** The caller wraps these literal keys in the module's own flag namespace. */
export function updatesFor(changes, channel, intent, policy, levelId, forcedDeletion) {
  if (intent.op === "switch") {
    if (channel !== "map") throw new Error("Invalid switch channel");
    validateSwitch(changes, policy, intent.id);
  }
  const flags = {};
  for (const { bucket, keys, value, delete: remove } of changes) {
    if (!Array.isArray(keys)) throw new Error("Expected flag keys");
    const depth = keys.length;
    if (channel === "template") {
      if (bucket !== "templates" || depth !== 1) throw new Error("Invalid template patch");
    } else if (policy.version === 1) {
      if (intent.op !== "door" || (bucket !== "doors" && bucket !== "doorsEncoded") || depth !== 1) {
        throw new Error("Invalid legacy door patch");
      }
    } else {
      const resetAll = intent.op === "resetFeature" && !intent.id;
      if (policy.version !== 2 || (intent.op !== "switch" && bucket !== (intent.op === "door" ? "doorStates" : "features"))
          || depth !== (resetAll ? 1 : 2) || keys[0] !== (levelId || "_")) throw new Error("Invalid level patch");
    }
    const root = flags[bucket] ??= {};
    const parent = depth === 2 ? (root[keys[0]] ??= {}) : root;
    Object.defineProperty(parent, keys.at(-1), {
      value: remove ? forcedDeletion() : value,
      enumerable: true, writable: true, configurable: true,
    });
  }
  return flags;
}
