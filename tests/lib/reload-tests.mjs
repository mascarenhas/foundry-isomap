// Same-tab navigation regressions for the suspended JSPI drive (mascarenhas/titan#481).
import assert from "node:assert/strict";
import { join } from "./browser.mjs";
import { altClick, cellPoint, drag, moveTo, sceneFlags, settle, stageState, viewScene, waitStage, waitStats, withAlt } from "./harness.mjs";
import { BUNDLE, MODULE_ID } from "./world.mjs";

async function settledLibrary(page, ids) {
  await page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60000 });
  await waitStage(page, ids.iso);
  await waitStats(page, "s => s.cachePersistent && s.cachePending === 0 && s.initialSheetPending === 0");
  assert.equal(await page.locator("#isomap-stage > canvas").count(), 1);
  const door = await cellPoint(page, 10.5, 10, 30);
  // A restored camera puts the same door under the recovery click. Move off it
  // first: a pointer resting at that point did not enter the replacement canvas.
  await moveTo(page, { x: door.x - 95, y: door.y + 80 });
  try {
    await withAlt(page, async () => {
      await moveTo(page, door);
      await waitStats(page, "s => s.hoverDoor === 'library'");
    });
  } catch (error) {
    const info = await page.evaluate(({ x, y }) => {
      const stage = game.modules.get("foundry-isomap").api.stage;
      return {
        x, y, top: document.elementFromPoint(x, y)?.outerHTML.slice(0, 180),
        canvasHovered: stage?.element.querySelector("canvas")?.matches(":hover"),
        view: stage?.state.view, menu: ui.menu?.rendered, focused: document.hasFocus(),
      };
    }, door);
    throw new Error(`Library hover failed: ${JSON.stringify(info)}\\n${error.message}`);
  }
}

/**
 * Live HTML documents in the renderer, from a heap snapshot. The renderer-wide document counter
 * (`Memory.getDOMCounters`) also counts the isolated SVG document Chrome builds for every SVG
 * image, and a heap snapshot shows Foundry's 49 control and status icons kept alive only by
 * Blink's MemoryCache, which held them or not from one reload to the next (10 vs 53 documents).
 * A retained page, frame or Stage document is an HTMLDocument; an SVG image never is.
 */
async function htmlDocuments(cdp) {
  const chunks = [];
  const collect = ({ chunk }) => chunks.push(chunk);
  cdp.on("HeapProfiler.addHeapSnapshotChunk", collect);
  try {
    await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
  } finally {
    cdp.off("HeapProfiler.addHeapSnapshotChunk", collect);
  }
  const { snapshot: { meta }, nodes, strings } = JSON.parse(chunks.join(""));
  const stride = meta.node_fields.length;
  const typeAt = meta.node_fields.indexOf("type"), nameAt = meta.node_fields.indexOf("name");
  const native = meta.node_types[typeAt].indexOf("native"), name = strings.indexOf("HTMLDocument");
  let count = 0;
  for (let i = 0; i < nodes.length; i += stride) {
    if (nodes[i + nameAt] === name && nodes[i + typeAt] === native) count++;
  }
  return count;
}

async function measure(page, cdp) {
  await cdp.send("HeapProfiler.collectGarbage");
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await cdp.send("HeapProfiler.collectGarbage");
  const { documents: allDocuments, nodes, jsEventListeners } = await cdp.send("Memory.getDOMCounters");
  const { usedSize } = await cdp.send("Runtime.getHeapUsage");
  return { documents: await htmlDocuments(cdp), allDocuments, nodes, jsEventListeners, usedSize };
}

function checkResources(baseline, now, label) {
  console.log(`     ${label}: ${now.documents} HTML docs (${now.allDocuments} with SVG images), `
    + `${now.nodes} nodes, ${now.jsEventListeners} listeners, ${(now.usedSize / 1048576).toFixed(1)} MiB used`);
  const context = `${label}: ${JSON.stringify(baseline)} → ${JSON.stringify(now)}`;
  assert.ok(now.nodes <= baseline.nodes + 1200, context);
  assert.ok(now.usedSize <= baseline.usedSize + 15 * 1048576, context);
}

function checkBounded(baseline, now, label) {
  checkResources(baseline, now, label);
  assert.ok(now.documents <= baseline.documents + 1,
    `${label}: ${now.documents} documents vs warm upper bound ${baseline.documents} + 1`);
}

async function reloadAndFit(page, ids, cdp) {
  await page.reload();
  await settledLibrary(page, ids);
  await page.evaluate(id => game.modules.get(id).api.stage.fitView(), MODULE_ID);
  await settle(page);
  return measure(page, cdp);
}

async function freshSession(browser, ids, body, { visitPlain = false } = {}) {
  const { page, context } = await join(browser, "Gamemaster");
  const errors = [];
  page.on("pageerror", error => {
    const text = error.stack ?? String(error);
    if (/foundry-isomap|isomap\.wasm|TITAN_BROWSER_|storage worker was terminated/i.test(text)) errors.push(text);
  });
  try {
    const cdp = await context.newCDPSession(page);
    await settledLibrary(page, ids);
    // Establish the HTML document envelope before measurement, on the same tab and with
    // the same interactions (SVG image documents are left out: see htmlDocuments). Guard
    // *all* warm-ups against the cold nodes/heap, so a leaked Stage can't slip into baseline.
    const cold = await measure(page, cdp);
    const baseline = { ...cold };
    if (visitPlain) {
      await leaveLibrary(page, ids);
      await viewScene(page, ids.iso);
      await settledLibrary(page, ids);
    }
    for (let i = 1; i <= 3; i++) {
      const warm = await reloadAndFit(page, ids, cdp);
      checkResources(cold, warm, `warm-up ${i}`);
      baseline.documents = Math.max(baseline.documents, warm.documents);
    }
    console.log("     warm reload bounds:", baseline);
    await body(page, cdp, baseline);
    assert.deepEqual(errors, [], "no module errors on unload or recovery");
    await cdp.detach();
  } finally {
    await context.close();
  }
}

async function leaveLibrary(page, ids) {
  await viewScene(page, ids.plain);
  await page.waitForFunction(id => !game.modules.get(id).api.stage && !document.querySelector("#isomap-stage"), MODULE_ID);
}

/** Another module requests confirmation *after* our handler; only the test sets a veto. */
async function promptedReload(page, leave, { holdShift = false } = {}) {
  // Give Chrome sticky activation without hitting a hotbar slot or changing selection.
  await page.keyboard.down("Shift");
  if (!holdShift) await page.keyboard.up("Shift");
  assert.equal(await page.evaluate(() => navigator.userActivation.hasBeenActive), true);
  await page.evaluate(() => {
    window.addEventListener("beforeunload", event => {
      event.preventDefault();
      event.returnValue = true;
    }, { once: true });
  });
  const dialog = page.waitForEvent("dialog", { timeout: 10000 }).then(async d => {
    const type = d.type();
    if (leave) await d.accept();
    else await d.dismiss();
    assert.equal(type, "beforeunload");
  });
  const commit = leave ? page.waitForEvent("framenavigated", frame => frame === page.mainFrame()) : null;
  const trigger = page.evaluate(() => location.reload()).catch(error => {
    if (!leave || !/Execution context was destroyed/.test(error.message)) throw error;
  });
  await Promise.all([dialog, trigger, commit]);
}

async function recoverWithKey(page, ids) {
  // Capture before the recovery listener is installed. Keep the events themselves:
  // stopImmediatePropagation blocks later listeners, and a microtask can be too early.
  await page.evaluate(() => {
    globalThis.recoveryKeys = [];
    const observe = event => {
      if (event.repeat || event.code === "KeyX") globalThis.recoveryKeys.push(event);
      if (event.code === "KeyX") window.removeEventListener("keydown", observe, true);
    };
    window.addEventListener("keydown", observe, true);
  });
  await promptedReload(page, false, { holdShift: true });
  await page.waitForFunction(id => !game.modules.get(id).api.stage && !document.querySelector("#isomap-stage"), MODULE_ID);
  await page.keyboard.down("Shift"); // Playwright repeats an already-held key.
  await page.keyboard.up("Shift");
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
  assert.equal(await stageState(page), null, "a held key must not recover a retiring Stage");
  await page.keyboard.press("x");
  const keys = await page.evaluate(() => {
    const events = globalThis.recoveryKeys.map(e => ({
      code: e.code, trusted: e.isTrusted, repeat: e.repeat, prevented: e.defaultPrevented,
    }));
    delete globalThis.recoveryKeys;
    return events;
  });
  assert.equal(keys.length, 2);
  assert.ok(keys[0].trusted && keys[0].repeat && keys[0].code === "ShiftLeft");
  assert.deepEqual(keys[1], { code: "KeyX", trusted: true, repeat: false, prevented: false },
    "recovery must leave browser-native key defaults intact");
  await settledLibrary(page, ids);
}

async function cancelledNavigation(page, ids) {
  const fit = (await stageState(page)).view;
  const door = await cellPoint(page, 10.5, 10, 30);
  await moveTo(page, door);
  await page.mouse.wheel(0, -120);
  await waitStats(page, `(s,v) => s.settled && v.zoom > ${fit.zoom}`);
  const before = (await stageState(page)).view;
  await page.evaluate(id => {
    globalThis.oldOwner = new WeakRef(game.modules.get(id).api.stage.instance);
  }, MODULE_ID);
  await promptedReload(page, false);
  await page.waitForFunction(id => !game.modules.get(id).api.stage && !document.querySelector("#isomap-stage"), MODULE_ID);
  // Neither movement, wheel momentum nor scripted events are an intentional recovery gesture.
  await page.mouse.move(690, 480);
  await page.mouse.wheel(0, 60);
  await page.evaluate(() => document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
  assert.equal(await stageState(page), null);
  await page.mouse.click(door.x, door.y);
  await settledLibrary(page, ids);
  const restored = await stageState(page);
  assert.equal(restored.stats.doors.library, "closed", "recovery click must not also operate the door");
  assert.deepEqual(restored.view, before, "cancelled reload restores the previous camera");
  assert.ok(await page.evaluate(id => {
    const owner = game.modules.get(id).api.stage.instance;
    return !!owner && owner !== globalThis.oldOwner.deref();
  }, MODULE_ID), "a new owner drives the replacement canvas");
  await drag(page, { x: 720, y: 500 }, { x: 800, y: 510 }, {
    button: "middle", hold: () => page.waitForTimeout(350),
  });
  await waitStats(page, `(s,v) => s.settled && Math.abs(v.camX - ${before.camX}) > 10`);
  await page.evaluate(id => game.modules.get(id).api.stage.fitView(), MODULE_ID);
  await waitStats(page, `(s,v) => s.settled && v.zoom === ${fit.zoom}`);
  // V14's closeOnBeforeunload closes the transport even when the user chooses Stay.
  // Count the real document submission here; only a new page can confirm the write.
  await page.evaluate(() => {
    globalThis.librarySubmits = 0;
    Hooks.on("preUpdateScene", (_scene, changes) => {
      const lid = canvas.level?.id;
      if (lid && changes.flags?.["foundry-isomap"]?.doorStates?.[lid]?.library === "open") globalThis.librarySubmits++;
    });
  });
  await altClick(page, await cellPoint(page, 10.5, 10, 30));
  await page.waitForFunction(() => globalThis.librarySubmits > 0);
  await settle(page);
  assert.equal(await page.evaluate(() => globalThis.librarySubmits), 1, "one door intent after Stay");
  await recoverWithKey(page, ids);
  await promptedReload(page, true);
  await settledLibrary(page, ids);
  await altClick(page, await cellPoint(page, 10.5, 10, 30));
  await waitStats(page, "s => s.doors.library === 'open'");
  const afterLeave = await sceneFlags(page);
  assert.equal(afterLeave.doorStates?.[afterLeave.levelId]?.library, "open", "real server write after Leave");
  await page.evaluate(id => canvas.scene.unsetFlag(id, "doorStates"), MODULE_ID);
  await waitStats(page, "s => s.doors.library === 'closed'");
}

/** Exercise real Worker initialization and a cold write, not just a ready, idle VM. */
async function reloadWhileBusy(page, ids, phase) {
  await leaveLibrary(page, ids);
  await page.evaluate(async ({ phase, id, sceneId }) => {
    if (phase === "sync") {
      const root = await navigator.storage.getDirectory();
      await root.removeEntry("foundry-isomap.cache", { recursive: true });
    }
    // Delay the actual message to the SDK worker; no dispose or VM patches. The next
    // document gets an unmodified Worker. Observe the *actual* phase at unload.
    const WorkerClass = window.Worker;
    window.Worker = class extends WorkerClass {
      constructor(url, options) {
        super(url, options);
        if (!String(url).includes("isomap.worker.mjs")) return;
        const post = this.postMessage.bind(this);
        this.postMessage = (message, ...rest) => {
          if (message?.type !== phase) return post(message, ...rest);
          globalThis.delayedStorage = true;
          setTimeout(() => post(message, ...rest), phase === "init" ? 1500 : 500);
        };
      }
    };
    sessionStorage.removeItem("busyStage");
    window.addEventListener("beforeunload", () => {
      const s = game.modules.get(id).api.stage?.state;
      sessionStorage.setItem("busyStage", JSON.stringify({
        phase: s?.phase.state, pending: s?.stats?.cachePending, delayed: globalThis.delayedStorage,
      }));
    }, { capture: true, once: true });
    void game.scenes.get(sceneId).view();
  }, { phase, id: MODULE_ID, sceneId: ids.iso });
  await page.waitForFunction(phase => {
    const s = game.modules.get("foundry-isomap").api.stage?.state;
    return globalThis.delayedStorage && (phase === "init" ? s?.phase.state === "mounting"
      : s?.phase.state === "ready" && s.stats?.cachePending > 0);
  }, phase, { polling: 5, timeout: 15000 });
  await page.reload();
  const during = await page.evaluate(() => JSON.parse(sessionStorage.getItem("busyStage")));
  assert.equal(during?.delayed, true);
  assert.equal(during.phase, phase === "init" ? "mounting" : "ready");
  if (phase === "sync") assert.ok(during.pending > 0, "cold write was still pending at beforeunload");
  await settledLibrary(page, ids);
}

/** Suspend an off-scene query on Plain, where there is no Stage to retire it. */
async function cancelPolicyRead(page, browser, ids) {
  await leaveLibrary(page, ids);
  const scene = await page.evaluate(async src => {
    const scene = await Scene.create({
      name: "Reload policy check", navigation: true, active: false, tokenVision: false,
      ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED },
      width: 2400, height: 2400, padding: 0, levels: [{ name: "Ground", background: { src } }],
    });
    return { scene: scene.id, levelId: scene.levels.contents[0].id, bundleSrc: src };
  }, `#${BUNDLE}`);
  const player = await join(browser, "Player One");
  const held = Promise.withResolvers();
  const pattern = `**/${BUNDLE}`;
  const block = async route => {
    await held.promise;
    await route.continue().catch(() => {}); // Cancelled when the policy owner is retired.
  };
  try {
    await waitStage(player.page, ids.iso);
    const ask = () => player.page.evaluate(data => game.users.activeGM.query("foundry-isomap.mapAction", {
      ...data, op: "door", id: "library", state: "open", expected: "closed",
    }, { timeout: 10000 }), scene);
    await page.route(pattern, block, { times: 1 });
    const interrupt = page.waitForRequest(pattern, { timeout: 10000 }).then(async () => {
      await page.reload({ waitUntil: "commit" });
      held.resolve();
    });
    // V14 can reject the in-flight query when the answering GM disconnects, or
    // deliver our explicit denial. Either way the held request must not mutate.
    const [result] = await Promise.all([Promise.allSettled([ask()]), interrupt]);
    if (result[0].status === "fulfilled") assert.equal(result[0].value.ok, false);
    await settledLibrary(page, ids);
    const beforeFresh = await sceneFlags(page, scene.scene);
    assert.deepEqual(beforeFresh.doorStates, {});
    assert.deepEqual(beforeFresh.doors, {});
    await leaveLibrary(page, ids);
    await player.page.waitForFunction(() => !!game.users.activeGM);
    assert.equal((await ask()).ok, true, "a fresh GM page can start a new headless reader");
    assert.equal((await sceneFlags(page, scene.scene)).doorStates?.[scene.levelId]?.library, "open");
  } finally {
    held.resolve();
    await page.unroute(pattern, block);
    await player.context.close();
    await page.evaluate(id => game.scenes.get(id)?.delete(), scene.scene);
  }
}

export async function runReloadTests({ run, browser, ids }) {
  await run("56. same-tab reloads release the previous Stage, Document and JS heap", async () => {
    await freshSession(browser, ids, async (page, cdp, baseline) => {
      const dialogs = [];
      page.on("dialog", d => { dialogs.push(d.type()); return d.accept(); });
      for (let i = 1; i <= 3; i++) {
        checkBounded(baseline, await reloadAndFit(page, ids, cdp), `settled reload ${i}`);
      }
      assert.deepEqual(dialogs, [], "the Stage never prompts on reload");
    });
  });

  await run("60. cancelled navigation, active storage and delayed policy teardown", async () => {
    await freshSession(browser, ids, async (page, cdp, baseline) => {
      await cancelledNavigation(page, ids);
      checkBounded(baseline, await measure(page, cdp), "confirmed Leave");
      for (const phase of ["init", "sync"]) {
        await reloadWhileBusy(page, ids, phase);
        checkBounded(baseline, await measure(page, cdp), `reload during ${phase}`);
      }
      await page.reload();
      await settledLibrary(page, ids);
      checkBounded(baseline, await measure(page, cdp), "subsequent reload");
      await cancelPolicyRead(page, browser, ids);
    }, { visitPlain: true });
  });
}
