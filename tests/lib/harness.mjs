// Helpers shared by the end-to-end tests: a tiny sequential test runner, access to the mounted
// stage through the module's API, pointer gestures in map cells, and screenshots.
import fs from "node:fs";
import path from "node:path";
import { repo } from "./foundry-data.mjs";
import { decode } from "./png.mjs";

export const shots = path.join(repo, "shots");
const results = [];
let failed = 0;

export async function test(name, body) {
  const start = Date.now();
  try {
    await body();
    results.push(`ok   ${name} (${Date.now() - start} ms)`);
    console.log(results.at(-1));
  } catch (error) {
    failed++;
    results.push(`FAIL ${name}\n     ${String(error?.stack ?? error).split("\n").slice(0, 6).join("\n     ")}`);
    console.log(results.at(-1));
  }
}

export function summary() {
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  return failed;
}

const API = 'game.modules.get("foundry-isomap").api';

/** The renderer's last report on the page (phase, map, view, stats, webgl), or null. */
export function stageState(page) {
  return page.evaluate(`${API}.stage?.state ?? null`);
}

/**
 * Views Scene `sceneId`. Foundry refuses to switch while the current view still loads, so this
 * asks again until the canvas shows it.
 */
export async function viewScene(page, sceneId) {
  for (let attempt = 0; attempt < 6; attempt++) {
    await page.waitForFunction(() => !canvas.loading, null, { timeout: 60000 });
    await page.evaluate(id => game.scenes.get(id).view(), sceneId);
    try {
      await page.waitForFunction(id => canvas.ready && !canvas.loading && canvas.scene?.id === id, sceneId,
        { timeout: 20000 });
      return;
    } catch {
      // Not yet: ask again.
    }
  }
  throw new Error(`Scene ${sceneId} could not be viewed`);
}

/** Waits until the stage of Scene `sceneId` is drawing. */
export async function waitStage(page, sceneId) {
  await page.waitForFunction(id => {
    const stage = game.modules.get("foundry-isomap").api.stage;
    return stage?.scene.id === id && canvas.ready && canvas.scene?.id === id && stage.state.phase.state === "ready"
      && stage.state.stats && stage.state.view;
  }, sceneId, { timeout: 60000 });
  await settle(page);
}

/** Waits until `predicate(stats, view)` (a function source evaluated in the page) holds. */
export async function waitStats(page, predicate, timeout = 10000) {
  try {
    await page.waitForFunction(`(() => { const s = ${API}.stage?.state; return !!s?.stats && (${predicate})(s.stats, s.view); })()`,
      null, { timeout });
  } catch (error) {
    const stats = await page.evaluate(`JSON.stringify(${API}.stage?.state?.stats ?? null)`).catch(() => "?");
    throw new Error(`waiting for ${predicate}: ${error.message.split("\n")[0]}\n     stats: ${stats}`);
  }
}

/** Waits until nothing animates (fades, walking tokens, the camera) and a frame has been shown. */
export async function settle(page) {
  await page.waitForTimeout(120);
  await waitStats(page, "s => s.settled && !s.moving");
  await page.waitForTimeout(180);
}

/** The client point of map cell (x, y), `lift` map pixels above the ground. */
export function cellPoint(page, x, y, lift = 0) {
  return page.evaluate(([x, y, lift]) => game.modules.get("foundry-isomap").api.stage.cellToClient(x, y, lift), [x, y, lift]);
}

/** Moves the pointer in steps (drags need intermediate moves). */
export async function moveTo(page, point, steps = 6) {
  await page.mouse.move(point.x, point.y, { steps });
  await page.waitForTimeout(60);
}

export async function click(page, point, options = {}) {
  await moveTo(page, point, 3);
  await page.mouse.down(options);
  await page.waitForTimeout(60);
  await page.mouse.up(options);
  await page.waitForTimeout(80);
}

export async function withAlt(page, asyncFn) {
  await page.keyboard.down("Alt");
  try {
    return await asyncFn();
  } finally {
    await page.keyboard.up("Alt");
  }
}

export async function altClick(page, point, options = {}) {
  return withAlt(page, () => click(page, point, options));
}

export async function drag(page, from, to, { button = "left", hold = null } = {}) {
  await moveTo(page, from, 3);
  await page.mouse.down({ button });
  await page.waitForTimeout(60);
  await moveTo(page, { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, 8);
  await moveTo(page, to, 8);
  await page.waitForTimeout(150);
  if (hold) await hold();
  await page.mouse.up({ button });
  await page.waitForTimeout(100);
}

/** Saves a screenshot under shots/ and returns its decoded pixels. */
export async function shot(page, name) {
  fs.mkdirSync(shots, { recursive: true });
  const buffer = await page.screenshot({ path: path.join(shots, `${name}.png`) });
  return decode(buffer);
}

/** The Token document fields of `id` on the viewed Scene. */
export function tokenData(page, id) {
  return page.evaluate(id => {
    const t = canvas.scene.tokens.get(id);
    return t ? {
      x: t.x, y: t.y, width: t.width, height: t.height, rotation: t.rotation,
      elevation: Number(t.elevation ?? 0),
      lockRotation: t.lockRotation === true,
      controlled: t.object?.controlled === true,
      sheet: t.flags["foundry-isomap"]?.spritesheet ?? "",
      semiGhost: t.flags["foundry-isomap"]?.semiGhost === true,
      surface: t.flags["foundry-isomap"]?.surface ?? null,
      moved: Number(t.flags["foundry-isomap"]?.moved ?? 0),
      movementAction: t.movementAction ?? "walk",
      sourceMovementAction: t._source?.movementAction ?? null,
      statuses: [...(t.actor?.statuses ?? [])].sort(),
    } : null;
  }, id);
}

/** Module flags (`doors`, `doorsEncoded`, `doorStates`, `features`, `templates`) and active Level metadata of a Scene. */
export function sceneFlags(page, sceneId = null) {
  return page.evaluate(sid => {
    const scene = sid ? game.scenes.get(sid) : canvas.scene;
    if (!scene) return null;
    const f = scene.flags?.["foundry-isomap"] ?? {};
    const level = (canvas.level?.parent === scene) ? canvas.level : (scene.levels?.get(scene._view) ?? null);
    return {
      sceneId: scene.id,
      levelId: level?.id ?? null,
      levelBase: Number(level?.elevation?.base ?? 0),
      doors: f.doors ? structuredClone(f.doors) : {},
      doorsEncoded: f.doorsEncoded ? structuredClone(f.doorsEncoded) : {},
      doorStates: f.doorStates ? structuredClone(f.doorStates) : {},

      features: f.features ? structuredClone(f.features) : {},
      templates: f.templates ? structuredClone(f.templates) : {},
    };
  }, sceneId);
}

/** The `map` topic published by the mounted stage (`version`, `uniqueImages`, `uniqueRects`, `mipLevels`, etc.). */
export function mapReport(page) {
  return page.evaluate(`${API}.stage?.state?.map ?? null`);
}

/** GM-only lighting/quality diagnostic counters and active surface/door summaries from `stage.state.stats`. */
export function gmCounters(page) {
  return page.evaluate(() => {
    const s = game.modules.get("foundry-isomap")?.api?.stage?.state?.stats;
    if (!s) return null;
    return {
      quality: s.quality ?? null,
      targetWidth: s.targetWidth ?? null,
      targetHeight: s.targetHeight ?? null,
      mapTexels: s.mapTexels ?? null,
      viewerSamples: s.viewerSamples ?? null,
      lightSamples: s.lightSamples ?? null,
      lightFanRebuilds: s.lightFanRebuilds ?? null,
      activeLights: s.activeLights ?? null,
      plane: s.plane ?? null,
      doors: s.doors ?? null,
    };
  });
}

/** Waits for Token `id` to stand on cell (x, y) (Scene grid 100, no padding). */
export function waitTokenCell(page, id, x, y, timeout = 8000) {
  return page.waitForFunction(([id, x, y]) => {
    const t = canvas.scene.tokens.get(id);
    const d = canvas.scene.dimensions;
    return t && t.x === d.sceneX + x * d.size && t.y === d.sceneY + y * d.size;
  }, [id, x, y], { timeout });
}

export function controlled(page) {
  return page.evaluate(() => canvas.tokens.controlled.map(t => t.document.name).sort());
}

/** The text of the notifications on screen. */
export function notifications(page) {
  return page.evaluate(() => [...document.querySelectorAll("#notifications .notification")].map(n => n.textContent.trim()));
}
