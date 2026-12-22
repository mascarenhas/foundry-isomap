import { MODULE_ID } from "./scene.mjs";
import { SURFACE_FLAG, pausedForUser } from "./map-actions.mjs";
import { WalkTickets, priorHistory } from "./movement-reducer.mjs";

const MOVED = `flags.${MODULE_ID}.moved`;
const SURFACE = `flags.${MODULE_ID}.${SURFACE_FLAG}`;
const positionKeys = ["width", "height", "elevation", "depth", "shape", "level"];

/** Raw stored support (for restoring a missing override) vs the support on this Level. */
export function surfaceOf(document, levelId) {
  const surface = document.getFlag(MODULE_ID, SURFACE_FLAG);
  return (surface?.levelId ?? null) === levelId ? surface?.band ?? "" : "";
}

/** Whether this user may move, turn, cut or copy `doc`: a lock binds everyone but Gamemasters. */
export function mayMove(doc) {
  return doc.canUserModify(game.user, "update") && (game.user.isGM || !doc.locked);
}

export function participant(combat, doc) {
  if (!combat?.started) return;
  const c = combat.combatants.find(c => c.tokenId === doc.id && c.token === doc);
  if (c && (!c.hidden || game.user.isGM)) return c;
}

function playbackOrigin(raw, movement) {
  if (!raw || !Number.isFinite(raw.x) || !Number.isFinite(raw.y) || !Number.isFinite(raw.rotation)
      || typeof raw.surface !== "string" || raw.surface.length > 64) return;
  if (movement?.origin && (movement.origin.x !== raw.x || movement.origin.y !== raw.y)) return;
  return { x: raw.x, y: raw.y, rotation: raw.rotation, surface: raw.surface };
}

/** A Stage-local journal. No journal state is stored on a Token or granted by a remote move. */
export class Movement {
  tickets = new WalkTickets();
  last = new Map();
  turns = new Map();
  #ackTimers = new Set();

  constructor(bridge) {
    this.bridge = bridge;
  }

  reset() {
    for (const timer of this.#ackTimers) clearTimeout(timer);
    this.#ackTimers.clear();
    this.tickets.reset();
    this.last.clear();
    this.turns.clear();
  }

  remove(id) {
    this.tickets.discard(id);
    this.last.delete(id);
    this.turns.delete(id);
  }

  #eligible(doc) {
    const b = this.bridge;
    return !b.disposed && b.isCurrent() && b.token(doc.id) === doc && doc.object?.controlled
      && (!b.level || doc.locatedInLevel(b.level)) && mayMove(doc);
  }

  // Foundry can report the same movement through both updateToken and moveToken.
  observe(doc, movement, operation, userId, changed) {
    const { id, _source: src } = doc;
    const { x, y } = src;
    const old = this.last.get(id);
    const type = operation?.isomapMove;
    const transfer = type === "transfer" && operation.isomapTransferId;
    const cancelOf = type === "cancel" && operation?.isUndo && operation.isomapCancelOf;
    const moveId = movement?.passed?.waypoints?.length ? movement.id : transfer || (cancelOf && operation.isomapUndoId);
    if (!moveId) {
      if (changed?.flags?.[MODULE_ID]?.[SURFACE_FLAG] !== undefined || changed?.level !== undefined) this.remove(id);
      else if (changed?.rotation !== undefined) {
        if (old) old.restOf = operation?.isomapRestOf === old.id ? old.id : "";
        const t = this.tickets.get(id, performance.now());
        if (t && operation?.isomapRestOf !== t.moveId) t.manual = true;
      }
      return false;
    }
    if (old?.id === moveId && old.x === x && old.y === y) return false;
    const kind = cancelOf ? "cancel" : transfer ? "transfer" : type === "move" ? "walk" : "";
    const action = movement?.passed?.waypoints.at(-1)?.action;
    const cfg = action && CONFIG.Token.movement?.actions?.[action];
    const teleport = type === "teleport" || (!kind && operation?.animate !== false && cfg?.teleport && cfg.visualize !== false);
    this.last.set(id, { id: moveId, x, y, teleport: Boolean(teleport), kind,
      from: playbackOrigin(operation?.isomapFrom, movement), cancelOf: cancelOf || "", restOf: "" });
    if (kind === "cancel" && userId === this.bridge.userId) {
      this.tickets.settleCancel(id, cancelOf, performance.now());
    } else if (userId !== this.bridge.userId || !["walk", "transfer"].includes(kind)) this.tickets.discard(id);
    else {
      const t = this.tickets.commit(id, moveId, performance.now());
      if (t && !this.#matches(t)) this.tickets.discard(id);
    }
    return true;
  }

  snapshot(doc) {
    const m = this.last.get(doc.id);
    if (!m) return {};
    const t = this.tickets.get(doc.id, performance.now());
    if (t && !this.#eligible(doc)) this.tickets.discard(doc.id);
    const self = t?.moveId === m.id && this.tickets.get(doc.id, performance.now()) === t;
    return { moveId: m.id, moveX: m.x, moveY: m.y, moveTeleport: m.teleport, moveKind: m.kind,
      moveFrom: m.from, moveSelf: self, cancelPending: self && t.cancelled, cancelOf: m.cancelOf, restOf: m.restOf };
  }

  // Keep the most recent requested manual turn while a previous turn is awaiting Foundry.
  async #turn(doc, rotation, restOf = "") {
    const { id } = doc;
    const ticket = this.tickets.get(id, performance.now());
    if (ticket && !restOf) ticket.manual = true;
    const busy = this.turns.has(id);
    this.turns.set(id, rotation);
    if (busy) return;
    try {
      do {
        rotation = this.turns.get(id);
        if (rotation !== doc._source.rotation) {
          await doc.update({ rotation }, { animate: false, isomapRestOf: restOf });
        }
        restOf = "";
      } while (this.turns.has(id) && this.turns.get(id) !== rotation);
    } catch (error) {
      console.error(`${MODULE_ID} |`, error);
    } finally {
      this.turns.delete(id);
      if (!this.bridge.disposed) queueMicrotask(() => this.bridge.changed("rotation"));
    }
  }

  move(id, x, y, rotation, moved, teleport, surface, action) {
    const b = this.bridge;
    const doc = b.token(id);
    if (!doc || !mayMove(doc) || !b.isCurrent()) return;
    if (pausedForUser(game.user)) {
      ui.notifications.warn(game.i18n.localize("GAME.PausedWarning"));
      return;
    }
    // Compare the committed source, never PIXI's in-flight tween.
    const src = doc._source;
    const p = x === src.x && y === src.y ? src : doc.getSnappedPosition({ x, y });
    const xy = p.x !== src.x || p.y !== src.y;
    const prev = surfaceOf(doc, b.levelId);
    const transfer = b.mapVersion >= 2 && surface && surface !== prev;
    if (!xy && !transfer) {
      if (rotation >= 0) this.#turn(doc, rotation);
      return;
    }
    const active = this.tickets.get(id, performance.now());
    if (active && (!active.committed || active.cancelled)) return;
    const config = CONFIG.Token.movement;
    const fallback = config?.defaultAction ?? "walk";
    const current = doc.movementAction ?? fallback;
    if (xy && action !== (teleport ? "blink" : config?.actions?.[current]?.teleport ? fallback : current)) return;
    const extra = {};
    const oldMoved = doc.getFlag(MODULE_ID, "moved");
    if (rotation >= 0 && rotation !== src.rotation) extra.rotation = rotation;
    if (transfer) extra[SURFACE] = { levelId: b.levelId, band: surface };
    if (moved > 0) extra[MOVED] = Math.round((Math.max(0, Number(oldMoved) || 0) + moved) * 100) / 100;
    const options = { animate: false, autoRotate: false, showRuler: false,
      isomapMove: xy ? (teleport ? "teleport" : "move") : "transfer" };
    let t;
    if (teleport) this.tickets.discard(id);
    else {
      const moveId = foundry.utils.randomID();
      const from = { x: src.x, y: src.y, rotation: src.rotation, surface: prev };
      options.isomapFrom = from;
      if (xy) options.id = moveId;
      else options.isomapTransferId = moveId;
      const history = src._movementHistory;
      t = this.tickets.start(id, moveId, performance.now(), { doc, from, xy, endX: p.x, endY: p.y,
        dimensions: positionKeys.map(k => src[k]), support: transfer ? surface : prev, oldMoved,
        oldSurface: doc.getFlag(MODULE_ID, SURFACE_FLAG), transfer, extra,
        historyLength: history.length, tailId: history.at(-1)?.movementId,
        combatId: participant(game.combats.active, doc)?.parent.id ?? "" });
    }
    if (xy) options.constrainOptions = { ignoreWalls: true, ignoreCost: true };
    const promise = xy ? doc.move({ x: p.x, y: p.y, action, snapped: true, ...extra }, options) : doc.update(extra, options);
    promise.then(done => {
      if (!t || this.tickets.get(id, performance.now()) !== t) return;
      if (!done || !t.committed) this.#rejected(t);
      else if (t.cancelled && (t.beforeCommit || t.live)) this.#undo(t);
    }, error => {
      if (t) this.#rejected(t);
      console.error(`${MODULE_ID} |`, error);
    });
  }

  /**
   * Teleports a cut formation with one `Scene#moveTokens`. Returns false, moving nobody, when a
   * member cannot move now: its last step may still be on its way to the server.
   */
  moveTokens(moves) {
    const b = this.bridge;
    if (!b.isCurrent()) return false;
    const refuse = key => {
      ui.notifications.warn(game.i18n.localize(key));
      return false;
    };
    if (pausedForUser(game.user)) return refuse("GAME.PausedWarning");
    const now = performance.now();
    const instructions = {}, transfers = [], targets = [];
    for (const { id, x, y, surface } of moves) {
      const doc = b.token(id);
      if (!doc) return refuse("ISOMAP.Teleport.InvalidPaste");
      if (!mayMove(doc)) return refuse("ISOMAP.TokenLocked");
      const active = this.tickets.get(id, now);
      if (active && (!active.committed || active.cancelled)) return refuse("ISOMAP.Teleport.Busy");
      const src = doc._source;
      const p = x === src.x && y === src.y ? src : doc.getSnappedPosition({ x, y });
      const extra = b.mapVersion >= 2 && surface && surface !== surfaceOf(doc, b.levelId)
        ? { [SURFACE]: { levelId: b.levelId, band: surface } } : {};
      if (p.x !== src.x || p.y !== src.y) {
        instructions[id] = { destination: { x: p.x, y: p.y, action: "blink", snapped: true, ...extra } };
      } else if (extra[SURFACE]) transfers.push({ _id: id, ...extra });
      else continue;
      targets.push({ doc, x: p.x, y: p.y, surface: extra[SURFACE] ? surface : null });
    }
    for (const { doc } of targets) this.tickets.discard(doc.id);
    const options = { animate: false, autoRotate: false, showRuler: false };
    const operations = [];
    if (Object.keys(instructions).length) {
      operations.push(b.scene.moveTokens(instructions, { ...options, isomapMove: "teleport",
        constrainOptions: { ignoreWalls: true, ignoreCost: true } }));
    }
    if (transfers.length) {
      operations.push(b.scene.updateEmbeddedDocuments("Token", transfers, { ...options, isomapMove: "transfer" }));
    }
    Promise.all(operations).then(() => {
      // Another module or a Region can still hold a member back.
      const left = targets.filter(({ doc, x, y, surface }) => b.scene.tokens.has(doc.id)
        && (doc._source.x !== x || doc._source.y !== y || (surface && surfaceOf(doc, b.levelId) !== surface)));
      if (left.length) {
        ui.notifications.warn(game.i18n.format("ISOMAP.Teleport.Partial", { count: left.length, total: targets.length }));
      }
    }, error => console.error(`${MODULE_ID} |`, error));
    return true;
  }

  #matches(t) {
    const { doc, endX, endY, dimensions, support } = t.data;
    const src = doc._source;
    return this.#eligible(doc) && src.x === endX && src.y === endY && positionKeys.every((k, i) => src[k] === dimensions[i])
      && surfaceOf(doc, this.bridge.levelId) === support && this.last.get(t.id)?.id === t.moveId;
  }

  #rejected(t) {
    const now = performance.now();
    if (this.tickets.get(t.id, now) !== t) return;
    if (t.cancelled) this.tickets.settleCancel(t.id, t.moveId, now);
    else this.tickets.discard(t.id);
    this.bridge.changed("moveRejected");
    if (t.cancelled && !t.cohort.warned) {
      t.cohort.warned = true;
      ui.notifications.warn(game.i18n.localize("ISOMAP.WalkCancelFailed"));
    }
  }

  report(walking) {
    const now = performance.now();
    this.tickets.report(walking, now);
    for (const { id, moveId } of walking) {
      const t = this.tickets.get(id, now);
      if (t?.moveId === moveId && t.live && t.cancelled && !t.undoing) queueMicrotask(() => this.#undo(t));
    }
  }

  cancel() {
    const now = performance.now(), cohort = { warned: false };
    let started = false, consumed = false;
    for (const token of canvas.tokens.controlled) {
      const doc = token.document;
      if (!this.#eligible(doc)) continue;
      if (this.tickets.cancelling(doc.id, now)) {
        this.tickets.armGrace(now);
        consumed = true;
        continue;
      }
      const t = this.tickets.cancel(doc.id, now);
      if (!t) continue;
      started = consumed = true;
      t.cohort = cohort;
      if (t.live) queueMicrotask(() => this.#undo(t));
      else if (t.committed) {
        // The document changed before its first renderer acknowledgement. Don't
        // roll it back unless the renderer actually starts this walk.
        const timer = setTimeout(() => {
          this.#ackTimers.delete(timer);
          if (!t.live && !t.undoing) this.#rejected(t);
        }, Math.max(0, t.ackBy - now));
        this.#ackTimers.add(timer);
      }
    }
    return { started, consumed };
  }

  async #undo(t) {
    if (t.undoing || this.tickets.get(t.id, performance.now()) !== t) return;
    t.undoing = true;
    if (pausedForUser(game.user) || !this.#matches(t)) return this.#rejected(t);
    const { doc, from, xy, extra, oldMoved, oldSurface, transfer, historyLength, tailId } = t.data;
    const change = {};
    if (xy) {
      const history = priorHistory(doc._source._movementHistory, historyLength, tailId, t.moveId);
      if (history) change._movementHistory = history;
      Object.assign(change, { x: from.x, y: from.y, action: "displace" });
    }
    if (!t.manual && doc._source.rotation === extra.rotation) change.rotation = from.rotation;
    if (transfer) change[SURFACE] = oldSurface ?? new foundry.data.operators.ForcedDeletion();
    if (extra[MOVED] !== undefined && doc.getFlag(MODULE_ID, "moved") === extra[MOVED]) {
      change[MOVED] = oldMoved ?? new foundry.data.operators.ForcedDeletion();
    }
    try {
      // Native regions may have left a checkpoint pending after the initial write.
      // Stop only this move's continuation; ordinarily V14 has already completed it.
      if (doc.movement.id === t.moveId && doc.movement.pending.waypoints.length) {
        doc.stopMovement();
        if (!this.#matches(t)) return this.#rejected(t);
      }
      const updated = await doc.update(change, { isUndo: true, diff: false, animate: false, autoRotate: false,
        isomapMove: "cancel", isomapCancelOf: t.moveId, isomapUndoId: foundry.utils.randomID() });
      if (!updated) this.#rejected(t);
    } catch (error) {
      this.#rejected(t);
      console.error(`${MODULE_ID} |`, error);
    }
  }

  finish(id, moveId, rest, combatId) {
    const t = this.tickets.finish(id, moveId, performance.now());
    if (!t || t.manual || !t.data.xy || !(rest >= 0 && rest < 360) || this.turns.has(id)
        || !this.#matches(t) || !combatId || t.data.combatId !== combatId || pausedForUser(game.user)) return;
    const { doc } = t.data;
    const member = participant(game.combats.active, doc);
    if (member?.parent.id !== combatId || member.isDefeated || member.hidden
        || doc.sight.angle < 360 || doc.light.angle < 360 || doc._source.rotation === rest) return;
    this.#turn(doc, rest, moveId);
  }
}
