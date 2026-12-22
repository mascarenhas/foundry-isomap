// What foundry-relay may ask, through the Foundry REST API module, of the map a Gamemaster has
// open: where it looks, and a picture of it. Players' browsers never answer, and a picture shows
// what that Gamemaster sees.
import { MODULE_ID, isIsometric } from "./scene.mjs";

const RELAY_MODULE = "foundry-rest-api";
/** foundry-relay drops the connection over a 16 MiB message; the rest of the reply is small. */
const MAX_IMAGE = 16 * 1024 * 1024 - 64 * 1024;
const READY_MS = 15000;
const SETTLE_MS = 4000;
const FRAME_MS = 5000;
/** Zoom and cells of surroundings when framing Tokens without a zoom. */
const FRAME_ZOOM = 1.5;
const FRAME_MARGIN = 4;

const FORMATS = { png: "image/png", jpeg: "image/jpeg" };

/** The first truthy result of `test`, or undefined after `ms`. */
async function until(test, ms) {
  for (const end = performance.now() + ms; ;) {
    const result = test();
    if (result) return result;
    if (performance.now() > end) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}

/** The stage drawing the viewed Scene, once it does: a Scene switch may have just begun. */
async function liveStage(currentStage) {
  if (document.hidden) throw new Error("The browser tab with the map is in the background, where it draws nothing.");
  const stage = await until(() => {
    if (canvas.loading) return;
    if (!isIsometric(canvas.scene)) throw new Error("The viewed Scene is not an isometric map.");
    const stage = currentStage();
    const { phase, stats, view } = stage?.state ?? {};
    if (phase?.state === "failed") throw new Error(`The isometric map failed to load: ${phase.message}`);
    return phase?.state === "ready" && stage.scene === canvas.scene && stats && view && stage;
  }, READY_MS);
  if (!stage) throw new Error("The isometric map is not showing: it is still loading, or open in the Map Editor.");
  return stage;
}

/** Waits for the next drawn frame; the canvas can be read right after the await. */
async function frame(stage) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("The isometric map did not draw a frame in time.")), FRAME_MS);
  });
  try {
    await Promise.race([stage.bridge.nextFrame(), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Waits until what was asked is on screen: camera, selection, walking Tokens and fades. */
async function settled(stage) {
  await frame(stage);
  await until(() => stage.state.stats.settled && !stage.state.stats.moving, SETTLE_MS);
}

function tokensOf(stage, list, name) {
  if (!Array.isArray(list)) throw new Error(`'${name}' must be an array of Token UUIDs or IDs.`);
  return list.map(id => {
    const doc = stage.scene.tokens.find(t => t.uuid === id || t.id === id);
    if (!doc?.object) throw new Error(`No such Token on the viewed Scene and Level: ${id}`);
    return doc;
  });
}

const project = ({ halfW, halfH }, x, y) => [(x - y) * halfW, (x + y) * halfH];

/** The camera that shows `documents` with some of their surroundings. */
function framing(stage, documents) {
  if (!documents.length) throw new Error("'tokens' must name at least one Token.");
  const { view } = stage.state;
  const { size, sceneX, sceneY } = stage.scene.dimensions;
  const points = documents.map(({ _source: t }) =>
    project(view, (t.x - sceneX) / size + t.width / 2 - 0.5, (t.y - sceneY) / size + t.height / 2 - 0.5));
  const span = axis => {
    const values = points.map(p => p[axis]);
    return [Math.min(...values), Math.max(...values)];
  };
  const [x0, x1] = span(0), [y0, y1] = span(1);
  return { camX: (x0 + x1) / 2, camY: (y0 + y1) / 2, zoom: Math.min(FRAME_ZOOM,
    view.width / (x1 - x0 + 4 * FRAME_MARGIN * view.halfW), view.height / (y1 - y0 + 4 * FRAME_MARGIN * view.halfH)) };
}

function cameraOf(stage, { cellX, cellY, zoom, fit, tokens }) {
  const centered = cellX !== undefined || cellY !== undefined;
  if ([centered, fit === true, tokens !== undefined].filter(Boolean).length > 1) {
    throw new Error("Give only one of 'cellX' and 'cellY', 'fit', or 'tokens'.");
  }
  if (centered && !(Number.isFinite(cellX) && Number.isFinite(cellY))) throw new Error("'cellX' and 'cellY' must both be numbers.");
  if (zoom !== undefined && !(Number.isFinite(zoom) && zoom > 0)) throw new Error("'zoom' must be a positive number.");
  const { view, map } = stage.state;
  let camera;
  if (tokens !== undefined) camera = framing(stage, tokensOf(stage, tokens, "tokens"));
  else if (centered || fit === true) {
    const [camX, camY] = centered ? project(view, cellX, cellY) : project(view, (map.cols - 1) / 2, (map.rows - 1) / 2);
    camera = { camX, camY, zoom: view.zoom };
  } else if (zoom !== undefined) camera = { camX: view.camX, camY: view.camY };
  return camera && { ...camera, ...(zoom !== undefined && { zoom }) };
}

/** Reads the view after changing what `request` names; the reply describes what is on screen. */
async function answerView(stage, request) {
  const { select, surface, fit, zoom } = request;
  // Check everything first: a refused request changes nothing.
  const selected = select !== undefined && tokensOf(stage, select, "select");
  if (surface !== undefined && surface !== "" && !stage.surfaces.includes(surface)) {
    throw new Error(`No such surface on this map: ${surface}`);
  }
  const camera = cameraOf(stage, request);
  if (selected) stage.bridge.controlTokens(JSON.stringify(selected.map(t => t.id)), false);
  if (surface !== undefined) stage.bridge.surface(surface);
  if (fit === true && zoom === undefined) stage.fitView();
  else if (camera && (await stage.bridge.send("camera", JSON.stringify(camera))) !== true) {
    throw new Error("The map cannot move now: the Gamemaster is dragging on it.");
  }
  await settled(stage);
  await frame(stage);

  const { view, map } = stage.state;
  const a = view.camX / view.halfW, b = view.camY / view.halfH;
  const round = v => Math.round(v * 1000) / 1000;
  return { data: {
    sceneId: stage.scene.id, sceneName: stage.scene.name, levelId: stage.bridge.levelId,
    columns: map.cols, rows: map.rows, cellX: round((a + b) / 2), cellY: round((b - a) / 2), zoom: view.zoom,
    width: view.width, height: view.height, surface: stage.lastSurfaceSelected, surfaces: stage.surfaces,
    selected: canvas.tokens.controlled.map(t => t.document.uuid),
  } };
}

/** The map as it is on screen, without Foundry's interface. */
async function answerImage(stage, { format, quality = 0.9, width }) {
  // The relay itself understands "base64": the same PNG inside its JSON reply.
  const mimeType = FORMATS[format === undefined || format === "base64" ? "png" : format];
  if (!mimeType) throw new Error("'format' must be png, jpeg or base64.");
  if (!(quality >= 0 && quality <= 1)) throw new Error("'quality' must be between 0 and 1.");
  if (width !== undefined && !(width >= 1)) throw new Error("'width' must be a positive number.");
  await settled(stage);
  const source = stage.element.querySelector("canvas");
  const scale = Math.min(1, (width ?? source.width) / source.width);
  const copy = new OffscreenCanvas(Math.max(1, Math.round(source.width * scale)), Math.max(1, Math.round(source.height * scale)));
  const context = copy.getContext("2d");
  context.imageSmoothingQuality = "high";
  await frame(stage);
  context.drawImage(source, 0, 0, copy.width, copy.height);
  const blob = await copy.convertToBlob({ type: mimeType, quality });
  if (blob.size * 4 / 3 > MAX_IMAGE) {
    throw new Error("The picture is too large to send. Ask for format jpeg, or a smaller width.");
  }
  const imageData = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return { imageData, mimeType, width: copy.width, height: copy.height };
}

/** Answers foundry-relay's `/isomap` routes. Call it once Foundry is ready. */
export function registerRemote(currentStage) {
  // One at a time: a picture must not show half of the next request's view.
  let queue = Promise.resolve();
  const handler = (type, answer) => (request, { socketManager }) => {
    queue = queue.then(async () => {
      let reply;
      try {
        if (!game.user?.isGM) throw new Error("Only a Gamemaster's browser answers for the isometric map.");
        reply = await answer(await liveStage(currentStage), request);
      } catch (error) {
        console.warn(`${MODULE_ID} |`, error);
        reply = { error: error.message };
      }
      socketManager.send({ ...reply, type: `${type}-result`, requestId: request.requestId });
    });
  };
  const view = handler("isomap-view", answerView);
  const image = handler("isomap-image", answerImage);
  // The REST API module makes its connection when it can, and may replace it later.
  const attach = () => {
    const api = game.modules.get(RELAY_MODULE)?.api;
    if (!game.user?.isGM || !api?.isRelayConnected?.()) return;
    const manager = api.getWebSocketManager();
    manager.onMessageType("isomap-view", view);
    manager.onMessageType("isomap-image", image);
  };
  attach();
  Hooks.on(`${RELAY_MODULE}.relayConnected`, attach);
}
