import { MODULE_ID } from "./scene.mjs";
import { PeerOrder, permittedFrame, restingFrame, supportsPresence } from "./presence-reducer.mjs";

const INTERVAL = 60;
const CLEAR = { cursor: null, big: false, halo: null, path: null, ping: null };

export function capabilities(user) {
  return { showCursor: user.hasPermission("SHOW_CURSOR"), showRuler: user.hasPermission("SHOW_RULER"),
    canPing: user.hasPermission("PING_CANVAS") };
}

function secret(doc) {
  return doc.hidden || doc.isSecret || doc.disposition === CONST.TOKEN_DISPOSITIONS.SECRET;
}

/** One transport per ready Stage. All cursor geometry lives in Titan; native activity
 * already tags the sender and orders messages at the server. Never send a top-level
 * sceneId, cursor, ping or ruler: those would also drive the invisible PIXI canvas. */
export class Presence {
  #peers = new Map();
  #latest;
  #sent = false;
  #next = 0;
  #timer;
  #seq = 0;
  #started = false;
  #suspended = false;

  constructor(bridge) {
    this.bridge = bridge;
  }

  start() {
    if (this.#started || !supportsPresence(game.release)) return;
    this.#started = true;
    this.scope = { v: 1, sceneId: this.bridge.sceneId, levelId: this.bridge.levelId, epoch: foundry.utils.randomID() };
    game.socket.on("userActivity", this.#receive);
    game.socket.on("disconnect", this.#disconnect);
    game.socket.on("connect", this.#hello);
    this.#hello();
  }

  dispose() {
    if (!this.#started) return;
    this.#started = false;
    clearTimeout(this.#timer);
    if (this.#sent && game.socket.connected) this.#broadcast(CLEAR, false);
    game.socket.off("userActivity", this.#receive);
    game.socket.off("disconnect", this.#disconnect);
    game.socket.off("connect", this.#hello);
    this.#peers.clear();
    this.#latest = undefined;
  }

  #hello = () => {
    if (this.#started && game.socket.connected && game.users.some(u => this.#here(u))) {
      this.#broadcast({ hello: true }, false);
      this.#schedule();
    }
  };

  #disconnect = () => {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    for (const id of this.#peers.keys()) this.drop(id);
    this.#sent = false;
  };

  #here(user) {
    return user?.active && user.id !== this.bridge.userId && user.viewedScene === this.scope.sceneId
      && (user.viewedLevel ?? null) === this.scope.levelId;
  }

  #broadcast(fields, volatile) {
    game.user.broadcastActivity({ [MODULE_ID]: { ...this.scope, seq: ++this.#seq, ...fields } }, { volatile });
  }

  #filter(frame, user) {
    const here = id => {
      const doc = this.bridge.token(id);
      return doc && !secret(doc) && (!this.bridge.level || doc.locatedInLevel(this.bridge.level)) ? doc : null;
    };
    return permittedFrame(frame, capabilities(user), id => here(id)?.canUserModify(user, "update")
      && (user !== game.user || !canvas.tokens.controlled.some(t => secret(t.document))), id => !!here(id));
  }

  /** Losing focus cancels live pointing but does not revoke a placed marker. */
  suspend() {
    if (!this.#started || this.#suspended) return;
    this.#suspended = true;
    this.#latest = restingFrame(this.#latest, false);
    this.#schedule(true);
  }

  resume() {
    if (!this.#suspended) return;
    this.#suspended = false;
    if (this.#latest?.path) this.#schedule(true);
  }

  send(json, immediate) {
    if (!this.#started || json.length > 32768) return;
    if (this.#suspended && json) return;
    this.#latest = json ? JSON.parse(json) : null;
    this.#schedule(immediate || !json);
  }

  #schedule(immediate = false) {
    if (!this.#started || (!this.#latest && !this.#sent)) return;
    if (!immediate && this.#timer !== undefined) return;
    const delay = this.#next - performance.now();
    if (!immediate && delay > 0) this.#timer = setTimeout(this.#flush, delay);
    else {
      clearTimeout(this.#timer);
      this.#flush(immediate);
    }
  }

  #flush = (immediate = false) => {
    this.#timer = undefined;
    if (!this.#started || !game.socket.connected || !this.bridge.isCurrent()) return;
    // Re-check grants and the current Token/selection here too: they can change
    // while an ordinary update waits for the trailing edge of the throttle.
    const permitted = this.#latest && this.#filter(this.#latest, game.user);
    if (this.#latest?.ping) this.#latest.ping = null; // Never replay pulses on hello.
    if (!permitted || this.#suspended) this.#latest = permitted;
    const frame = this.#suspended ? restingFrame(permitted, true) : permitted;
    if (!frame && !this.#sent) return;
    if (!game.users.some(u => this.#here(u))) {
      this.#sent = false;
      return;
    }
    this.#broadcast(frame ?? CLEAR, !!frame && !immediate);
    this.#sent = !!frame;
    this.#next = performance.now() + INTERVAL;
  };

  // Permission changes are not guaranteed to coincide with a pointer movement.
  changed(user) {
    if (!this.#started) return;
    if (!user || user.isSelf) this.#schedule(true);
    for (const [id, peer] of this.#peers) {
      if (user && id !== user.id) continue;
      const sender = game.users.get(id);
      if (!this.#here(sender)) this.drop(id);
      else this.#deliver(sender, peer, peer.frame && this.#filter(peer.frame, sender));
    }
  }

  drop(id) {
    if (this.#peers.delete(id)) this.bridge.send("presence", JSON.stringify({ userId: id, drop: true, frame: null }));
  }

  #deliver(user, peer, frame) {
    // An ordinary cursor clear does not end a pulse, but a permission change does,
    // even if that cursor clear left us with no other state for this peer.
    const canPing = user.hasPermission("PING_CANVAS");
    if (!frame && !peer.frame && canPing) return;
    const msg = { userId: user.id, name: user.name.slice(0, 64), rgb: Number(user.color), canPing, frame: frame ?? null };
    this.bridge.send("presence", JSON.stringify(msg));
    if (frame?.ping) frame.ping = null;
    peer.frame = frame;
  }

  #receive = (id, activity) => {
    if (id === this.bridge.userId || !this.#started || !this.bridge.isCurrent()) return;
    const user = game.users.get(id);
    if (!this.#here(user) || activity?.active === false) return this.drop(id);
    let peer = this.#peers.get(id);
    if (activity?.idle && peer?.frame) {
      this.#deliver(user, peer, peer.frame.halo ? { ...CLEAR, halo: peer.frame.halo } : null);
      return;
    }
    const frame = activity?.[MODULE_ID];
    if (frame?.v !== 1 || frame.sceneId !== this.scope.sceneId || frame.levelId !== this.scope.levelId) return;
    if (!peer) this.#peers.set(id, peer = { order: new PeerOrder() });
    if (frame.hello === true) {
      // Coalesce simultaneous joins, including the first response.
      if (this.#latest && this.#timer === undefined) this.#timer = setTimeout(this.#flush, INTERVAL);
      return;
    }
    const permitted = this.#filter(frame, user);
    if (permitted === undefined || !peer.order.accept(id, this.bridge.userId, frame, activity.lastActivityTime, !permitted)) return;
    this.#deliver(user, peer, permitted);
  };
}
