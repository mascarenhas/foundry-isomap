// Only a locally submitted movement can be cancelled. Foundry owns the destination;
// a matching renderer acknowledgement owns the (shorter) animation lifetime.
const TTL = 30_000;
const ACK_WINDOW = 500;

export class WalkTickets {
  #current = new Map();
  #graceUntil = 0;

  reset() {
    this.#current.clear();
    this.#graceUntil = 0;
  }

  start(id, moveId, now, data) {
    const ticket = { id, moveId, data, expires: now + TTL, committed: false, live: false, cancelled: false, manual: false };
    this.#current.set(id, ticket);
    return ticket;
  }

  discard(id, expected) {
    if (!expected || this.#current.get(id) === expected) this.#current.delete(id);
  }

  get(id, now) {
    const t = this.#current.get(id);
    if (!t || now < t.expires) return t;
    this.discard(id);
  }

  commit(id, moveId, now) {
    const t = this.get(id, now);
    if (!t) return;
    if (t.moveId !== moveId) return this.discard(id);
    if (!t.committed) {
      t.committed = true;
      t.ackBy = now + ACK_WINDOW;
    }
    return t;
  }

  // Replacement list, not a stream of toggles. An unrelated older frame arriving just
  // before the first matching render cannot authorize or retire a newer submission.
  report(walking, now) {
    for (const [id, t] of this.#current) {
      if (!this.get(id, now) || !t.committed || t.undoing) continue;
      if (walking.some(row => row.id === id && row.moveId === t.moveId)) t.live = true;
      else if (t.live || now >= t.ackBy) this.discard(id);
    }
  }

  cancel(id, now) {
    const t = this.get(id, now);
    if (!t || t.cancelled || (t.committed && !t.live && now >= t.ackBy)) return;
    t.cancelled = true;
    this.armGrace(now);
    // Escape arriving while Foundry still owns the pending request must be consumed
    // at its first actual commit. A committed leg instead requires a live frame.
    t.beforeCommit = !t.committed;
    return t;
  }

  cancelling(id, now) {
    return this.get(id, now)?.cancelled === true;
  }

  settleCancel(id, moveId, now) {
    const t = this.get(id, now);
    if (!t?.cancelled || t.moveId !== moveId) return;
    this.armGrace(now);
    this.discard(id);
  }

  armGrace(now) {
    this.#graceUntil = Math.max(this.#graceUntil, now + 300);
  }

  finish(id, moveId, now) {
    const t = this.get(id, now);
    if (!t?.committed || t.cancelled || moveId !== t.moveId) return;
    this.discard(id);
    this.armGrace(now);
    return t;
  }

  inGrace(now) { return now < this.#graceUntil; }
}

// Only trim the suffix appended by this particular walk; a turn reset, divergent
// prefix or any later recorded leg belongs to somebody else's transaction.
export function priorHistory(history, length, tailId, moveId) {
  if (history.length <= length || (length && history[length - 1].movementId !== tailId)) return;
  for (let i = length; i < history.length; ++i) if (history[i].movementId !== moveId) return;
  return history.slice(0, length);
}
