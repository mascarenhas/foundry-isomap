// Pure planning for a Map Editor save: which Tokens a new map size and band list affect, whether
// a commit applied, and how to undo only what it applied. No Foundry globals: the overlay reads
// committed `_source` values into plain objects and builds the documents' operations from these plans.

/**
 * @typedef {object} TokenFacts  Committed Token `_source` values.
 * @property {string} id
 * @property {number} x
 * @property {number} y
 * @property {number} width     In grid units.
 * @property {number} height    In grid units.
 * @property {string|null} level
 * @property {{levelId?: string|null, band?: string}|null} surface   `flags.foundry-isomap.surface`
 */

/**
 * @typedef {object} TokenPlan
 * @property {string} id
 * @property {number} x            Committed (snapshot) x.
 * @property {number} y
 * @property {number} toX          Intended x (equal to x when not moved).
 * @property {number} toY
 * @property {boolean} moved
 * @property {boolean} dropSurface Whether the stale `surface` flag is deleted.
 * @property {object|null} surface The snapshot `surface` flag.
 */

const clamp = (value, low, high) => Math.min(Math.max(value, low), high);

/**
 * The Tokens a save of a `cols`×`rows` map with surface `bands` changes on Level `levelId`:
 * - Tokens located on the Level (`level === levelId`, not merely visible) whose footprint is not
 *   inside the map move to the nearest cell that holds it (multi-cell aware; padding and
 *   off-scene positions included). Tokens already inside are left alone.
 * - Tokens supported by a band of this Level that the map no longer has lose that support.
 * @param {TokenFacts[]} tokens
 * @param {{levelId: string, sceneX: number, sceneY: number, size: number, cols: number, rows: number, bands: string[]}} map
 * @returns {TokenPlan[]}
 */
export function planClamp(tokens, { levelId, sceneX, sceneY, size, cols, rows, bands }) {
  const plans = [];
  for (const t of tokens) {
    let toX = t.x, toY = t.y;
    if (t.level === levelId) {
      const w = t.width, h = t.height;
      const tx = (t.x - sceneX) / size, ty = (t.y - sceneY) / size;
      const maxX = Math.max(0, cols - w), maxY = Math.max(0, rows - h);
      if (!(tx >= 0 && ty >= 0 && tx <= maxX && ty <= maxY)) {
        toX = sceneX + clamp(Math.round(tx), 0, maxX) * size;
        toY = sceneY + clamp(Math.round(ty), 0, maxY) * size;
      }
    }
    const surface = t.surface ?? null;
    const dropSurface = (surface?.levelId ?? null) === levelId && typeof surface?.band === "string"
      && surface.band !== "" && !bands.includes(surface.band);
    const moved = toX !== t.x || toY !== t.y;
    if (moved || dropSurface) plans.push({ id: t.id, x: t.x, y: t.y, toX, toY, moved, dropSurface, surface });
  }
  return plans;
}

/** Whether two plans change the same Tokens from the same committed state to the same result. */
export function samePlan(a, b) {
  if (a.length !== b.length) return false;
  const key = p => JSON.stringify([p.id, p.x, p.y, p.toX, p.toY, p.dropSurface, p.surface]);
  const seen = new Set(a.map(key));
  return b.every(p => seen.has(key(p)));
}

const sameSurface = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * The parts of `plans` (and of the Level change) that are not in the committed state after a commit.
 * @param {TokenPlan[]} plans
 * @param {Map<string, {x: number, y: number, surface: object|null}|undefined>} after  Committed Token state by id.
 * @param {{from: string|null, to: string|null, now: string|null}|null} level  The Level change (null: none).
 * @returns {string[]}  What is missing, e.g. "Level", "Token <id>".
 */
export function missingChanges(plans, after, level) {
  const missing = [];
  if (level && level.now !== level.to) missing.push("Level");
  for (const p of plans) {
    const now = after.get(p.id);
    if (!now || (p.moved && (now.x !== p.toX || now.y !== p.toY)) || (p.dropSurface && now.surface != null)) {
      missing.push(`Token ${p.id}`);
    }
  }
  return missing;
}

/**
 * The compensation that restores what a partial commit applied, never what someone else changed
 * since: a value is restored only where it still holds exactly what this save wrote. A Token
 * deleted meanwhile keeps nothing of this save.
 * @returns {{level: string|null|undefined, tokens: {id: string, x?: number, y?: number, surface?: object}[], conflicts: string[]}}
 *   `level` is the source to restore (undefined: leave the Level alone).
 */
export function compensation(plans, after, level) {
  const tokens = [];
  const conflicts = [];
  let restoreLevel;
  if (level && level.to !== level.from) {
    if (level.now === level.to) restoreLevel = level.from;
    else if (level.now !== level.from) conflicts.push("Level");
  }
  for (const p of plans) {
    const now = after.get(p.id);
    if (!now) continue;
    const undo = { id: p.id };
    if (p.moved) {
      if (now.x === p.toX && now.y === p.toY) Object.assign(undo, { x: p.x, y: p.y });
      else if (now.x !== p.x || now.y !== p.y) conflicts.push(`Token ${p.id}`);
    }
    if (p.dropSurface) {
      if (now.surface == null) undo.surface = p.surface;
      else if (!sameSurface(now.surface, p.surface)) conflicts.push(`Token ${p.id}`);
    }
    if (Object.keys(undo).length > 1) tokens.push(undo);
  }
  return { level: restoreLevel, tokens, conflicts: [...new Set(conflicts)] };
}
