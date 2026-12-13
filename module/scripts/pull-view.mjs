// One-shot isometric camera requests. Foundry's native pullUsers changes the viewed Scene;
// a pull here must never navigate, select tokens, change the view plane, or grant sight.
import { MODULE_ID } from "./scene.mjs";

const QUERY = `${MODULE_ID}.pullView`;

function ready(stage) {
  return stage?.state.phase.state === "ready" && canvas.ready && !canvas.loading
    && stage.bridge && !stage.bridge.disposed && stage.bridge.userId === game.user.id
    && stage.scene === canvas.scene && stage.bridge.levelId === (canvas.level?.id ?? null)
    && stage.isSourceCurrent() && stage.state.stats && stage.state.stats.mode !== "blank";
}

function validCamera(view) {
  return Number.isFinite(view?.camX) && Number.isFinite(view.camY) && Number.isFinite(view.zoom) && view.zoom > 0;
}

/** Authenticate only the querying User supplied by V14, never an ID in the request. */
export function registerPullView(currentStage) {
  CONFIG.queries[QUERY] = async (request, context) => {
    const user = context?.user;
    if (!user?.active || !user.isGM || game.users.get(user.id) !== user || game.user.isGM) return false;
    const stage = currentStage();
    if (!ready(stage) || request?.sceneId !== stage.scene.id || request.levelId !== stage.bridge.levelId
        || request.bundleSrc !== stage.mountedBundleSrc || !validCamera(request)) return false;
    const { camX, camY, zoom } = request;
    // True means Titan accepted the request; a subsequent sight change can still cancel it.
    return (await stage.bridge.send("pullView", JSON.stringify({ camX, camY, zoom }))) === true;
  };
}

/** Activity is only a recipient filter. Every recipient validates its own live mount. */
export async function pullPlayersToView(stage) {
  if (!game.user.isGM || !game.user.hasPermission("QUERY_USER") || !ready(stage) || !validCamera(stage.state.view)) {
    return false;
  }
  const { camX, camY, zoom } = stage.state.view;
  const { sceneId, levelId } = stage.bridge;
  const request = { sceneId, levelId, bundleSrc: stage.mountedBundleSrc, camX, camY, zoom };
  const players = game.users.filter(u => u.active && !u.isGM && u.viewedScene === sceneId && u.viewedLevel === levelId);
  const replies = await Promise.allSettled(players.map(user => user.query(QUERY, request, { timeout: 3000 })));
  const n = replies.filter(r => r.status === "fulfilled" && r.value === true).length;
  if (game.user.isGM && ready(stage)) ui.notifications.info(game.i18n.format("ISOMAP.Pulled", { n, m: players.length }));
  return n > 0;
}
