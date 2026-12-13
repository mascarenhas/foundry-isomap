// Foundry supplies the authenticated sender and activity time separately from this payload.
export const supportsPresence = ({ generation, build }) => generation > 14 || (generation === 14 && build >= 371);

/** Only epochs with recent server stamps can win. Same-user tabs may alternate; a delayed
 * clear from one tab cannot remove the other tab's pointer, even with a newer local seq. */
export class PeerOrder {
  #seq = new Map();
  #epoch;
  #time = -1;

  accept(userId, selfId, { epoch, seq }, stamp, clear) {
    if (userId === selfId || !Number.isSafeInteger(stamp) || stamp < this.#time
        || typeof epoch !== "string" || !/^[A-Za-z0-9]{16}$/.test(epoch)
        || !Number.isSafeInteger(seq) || seq <= (this.#seq.get(epoch) ?? 0)) return false;
    if (this.#epoch && this.#epoch !== epoch && (clear || stamp === this.#time)) return false;
    this.#time = stamp;
    this.#epoch = epoch;
    this.#seq.delete(epoch);
    this.#seq.set(epoch, seq);
    if (this.#seq.size > 8) this.#seq.delete(this.#seq.keys().next().value);
    return true;
  }
}

/** Only a stationary measurement and pinned marker survive losing focus.
 * While suspended the marker alone remains visible to other players. */
export function restingFrame(frame, suspended) {
  const halo = frame?.halo ?? null;
  const path = !suspended && frame?.path?.kind === "ruler" ? frame.path : null;
  return halo || path ? { cursor: null, big: false, halo, path, ping: null } : null;
}

const tokenId = id => typeof id === "string" && /^[A-Za-z0-9]{16}$/.test(id);
const point = p => Array.isArray(p) && p.length === 3
  && Number.isFinite(p[0]) && p[0] >= -0.5 && p[0] < 200
  && Number.isFinite(p[1]) && p[1] >= -0.5 && p[1] < 200
  && typeof p[2] === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(p[2]);

/** Rebuild the payload by allowlist; do not forward user-supplied properties, names or colors.
 * Reject malformed frames before allocating or serializing a potentially long path. Titan
 * verifies map dimensions, actual supports, occlusion and recipient sight. */
export function permittedFrame(frame, permissions, allowDrag, allowPing) {
  if (!frame || typeof frame !== "object" || Array.isArray(frame)) return;
  const { cursor, halo, path, ping } = frame;
  if ((cursor != null && !point(cursor)) || (halo != null && !point(halo))
      || (frame.big !== undefined && typeof frame.big !== "boolean")) return;
  const big = !!(permissions.canPing && frame.big && cursor);
  const out = { cursor: (big || (!frame.big && permissions.showCursor)) ? cursor ?? null : null,
    big, halo: permissions.canPing ? halo ?? null : null, path: null, ping: null };
  if (path != null) {
    const { kind, points, distance, teleport } = path;
    if ((kind !== "drag" && kind !== "ruler") || !Array.isArray(points)
        || points.length < 2 || points.length > 256 || !points.every(point)
        || !Number.isFinite(distance) || distance < 0 || typeof teleport !== "boolean") return;
    if (kind === "drag") {
      if (!tokenId(path.tokenId)) return;
      // Never fall back to a passive cursor at a forbidden drag destination.
      if (!permissions.showRuler || !allowDrag(path.tokenId)) return null;
    }
    if (permissions.showRuler) out.path = { kind, tokenId: kind === "drag" ? path.tokenId : "", points, distance, teleport };
  }
  if (ping != null && permissions.canPing && tokenId(ping.tokenId)
      && Number.isSafeInteger(ping.nonce) && ping.nonce > 0 && allowPing(ping.tokenId)) {
    out.ping = { tokenId: ping.tokenId, nonce: ping.nonce };
  }
  return out.cursor || out.halo || out.path || out.ping ? out : null;
}
