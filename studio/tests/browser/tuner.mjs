import assert from "node:assert/strict";
import { count } from "../../../tests/lib/png.mjs";
import { strip } from "./fixtures.mjs";
import { canvasClick, canvasOf, changedPixels, drop, facts, frames, healthy, metadata, open, pane, sameArt, save,
  shot, touchPinch, touchSwipe, waitFor } from "./driver.mjs";

const red = ([r, g, b]) => r > 160 && g < 100 && b < 80;
const colors = (img, [x, y, w, h], match) => count(img, x, y, x + w, y + h, match);

export async function tuner(page, { dir }) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "/tokens/");
  const raw = strip(false), source = strip(true);

  // 1. Raw untagged PNG requires explicit grid confirmation before export,
  //    and does not leave a stuck floating #studio-status banner obstructing the top bar.
  await drop(page, [raw]);
  const rawFacts = await waitFor(page, f => f.raw === true && f.cols >= 1 && f.rows >= 1, "raw sheet needs confirmation");
  await frames(page, 3);
  assert.equal(await page.locator("#studio-status").textContent(), "", "raw onboarding must not display stuck top banner");
  await shot(page, "raw-candidates");
  const downloads = [];
  page.on("download", d => downloads.push(d));
  await pane(page, 55, 24);
  await frames(page, 3);
  assert.equal(downloads.length, 0, "no raw export without explicit confirmation");
  assert.equal(rawFacts.raw, true);

  // 2. A tagged legacy PNG loads directly on the isometric diamond (its pixels are encoded to WebP once).
  await drop(page, [source]);
  const loaded = await waitFor(page, f => f.raw === false && f.anchor?.[0] === 16 && f.anchor[1] === 48 && f.viewport, "tagged sheet loaded");
  const initial = await shot(page, "grounding");
  const one = colors(initial, loaded.viewport, red);
  assert.ok(one > 200, "real red frame visible on the isometric diamond");

  // 3. Swipe outside the explicit foot handle MUST NOT mutate anchor/revision.
  const box = await canvasOf(page).boundingBox();
  const [vx, vy, vw, vh] = loaded.viewport;
  const revBefore = loaded.revision;
  await page.mouse.move(box.x + vx + vw * 0.25, box.y + vy + vh * 0.25);
  await page.mouse.down();
  await page.mouse.move(box.x + vx + vw * 0.25, box.y + vy + vh * 0.65, { steps: 6 });
  await page.mouse.up();
  await frames(page, 4);
  const afterSwipe = await facts(page);
  assert.equal(afterSwipe.revision, revBefore, "dragging outside foot handle must not mutate anchor");
  assert.deepEqual(afterSwipe.anchor, [16, 48]);

  // 4. Export writes WebP with the sheet metadata in ISOS (frameGrid and custom clips intact),
  //    and #studio-save hides automatically when clicking or editing again.
  await healthy(page);
  const edited = await save(page, dir, "edited.webp");
  sameArt(source.buffer, edited);
  await page.locator("#studio-save").click();
  await page.waitForFunction(() => document.getElementById("studio-save")?.hidden === true, null, { timeout: 2000 });
  const result = metadata(edited);
  assert.deepEqual(result.frame, [32, 48]);
  assert.deepEqual(result.frameGrid, { cols: 3, rows: 4, margin: [3, 4], gap: [5, 3] });
  assert.deepEqual(result.animations.rune, metadata(source.buffer).animations.rune, "existing custom animation is preserved");

  // 5. Compact / mobile resize (< 860 pt) switches cleanly without reloading the app.
  await page.setViewportSize({ width: 390, height: 844 });
  await waitFor(page, f => f.compact === true && f.viewport, "compact mobile layout on resize");
  await shot(page, "token-compact-390");
  await page.setViewportSize({ width: 1440, height: 900 });
  await waitFor(page, f => f.compact === false && f.viewport, "desktop layout restored on resize");
  await canvasClick(page, vx + vw * 0.5, vy + vh * 0.5);
}

/** Real mobile touch E2E at 390×844 (`hasTouch: true`) on titan-cui 0.4.0+. */
export async function tunerTouch(page) {
  // Capture clean pt-BR mobile screenshot first (dirty === false avoids beforeunload on subsequent goto).
  await open(page, "/pt-br/tokens/?sample=kenney");
  const ptLoaded = await waitFor(
    page,
    f => f.compact === true && f.raw === false && f.lang === "pt-BR" && f.handle && f.viewport,
    "pt-BR mobile kenney loaded",
    30000,
  );
  assert.equal(ptLoaded.dirty, false, "pt-BR mobile sample opens clean");
  await shot(page, "phase-b-token-mobile-pt");

  // Also check zoomed narrow mobile viewport (320×690) in pt-BR: clean Exportar, pill clear of head.
  await page.setViewportSize({ width: 320, height: 690 });
  await waitFor(page, f => f.compact === true && f.viewport && f.viewport[2] <= 322, "zoomed 320x690 mobile pt-BR");
  await frames(page, 4);
  await shot(page, "phase-b-token-mobile-pt-zoomed");
  await page.setViewportSize({ width: 390, height: 844 });
  await waitFor(page, f => f.compact === true && f.viewport && f.viewport[2] >= 388, "restored 390x844 mobile pt-BR");

  // Real idle playback, idle turntable, and mobile fullscreen stage on multi-frame duster (22x8).
  await open(page, "/pt-br/tokens/?sample=duster");
  const duster = await waitFor(
    page,
    f => f.compact === true && f.raw === false && f.cols === 22 && f.rows === 8 && f.viewport,
    "pt-BR mobile duster loaded",
    30000,
  );
  const dBox = await canvasOf(page).boundingBox();
  const [dvx, dvy, dvw, dvh] = duster.viewport;

  // Mobile fullscreen stage button (top-right of stage) expands stage height and collapses back.
  await canvasClick(page, dvx + dvw - 26, dvy + 26);
  const fsFacts = await waitFor(
    page,
    f => f.fullscreen === true && f.viewport && f.viewport[3] > dvh + 200,
    "mobile fullscreen stage must expand stage height",
  );
  await shot(page, "phase-b-token-mobile-fullscreen");
  await canvasClick(page, fsFacts.viewport[0] + fsFacts.viewport[2] - 26, fsFacts.viewport[1] + 26);
  await waitFor(
    page,
    f => f.fullscreen === false && f.viewport && f.viewport[3] <= dvh + 10,
    "mobile fullscreen stage must collapse back",
  );

  // Idle playback (without touching the UI!) must advance multi-frame animation autonomously.
  const playBtnY = dvy + dvh + 26;
  await canvasClick(page, 78, playBtnY);
  const fStart = (await facts(page)).frame;
  const fNext = await waitFor(
    page,
    f => f.frame !== fStart,
    "animation playback must advance autonomously while idle",
    3000,
  );
  assert.notEqual(fNext.frame, fStart, "idle playback advanced frame");
  await canvasClick(page, 78, playBtnY);

  // Non-looping animation (duster jump: 4 frames @ 10fps, loop:false) plays once and flips playing -> false autonomously.
  await canvasClick(page, 126, 618);
  await waitFor(
    page,
    f => f.playing === true,
    "clicking non-looping jump chip starts playback",
    2000,
  );
  const jumpDone = await waitFor(
    page,
    f => f.frame === 3 && f.playing === false,
    "non-looping jump must stop at last frame and revert Play/Pause button to Play while idle",
    3000,
  );
  assert.equal(jumpDone.playing, false, "non-looping jump reverted play state to false");

  // Idle turntable (without touching the UI!) must rotate facing autonomously.
  const facingStart = (await facts(page)).facing;
  await canvasClick(page, 360, playBtnY);
  const fTurn = await waitFor(
    page,
    f => f.facing !== facingStart,
    "turntable must rotate facing autonomously while idle",
    3000,
  );
  assert.notEqual(fTurn.facing, facingStart, "idle turntable rotated facing");
  await canvasClick(page, 360, playBtnY);

  // Full-screen 2D single-row Clip Range Editor opens from "Editar…", shows all 22 frames, and Discard exits cleanly.
  await canvasClick(page, 348, 576);
  await waitFor(page, f => f.clipEditor === true, "mobile Clip Editor must open");
  await frames(page, 3);
  await shot(page, "phase-b-clip-editor-mobile-pt");
  await canvasClick(page, 95, 814);
  await waitFor(page, f => f.clipEditor === false && f.dirty === false, "Discard exits Clip Editor cleanly");

  // Fast scale preset on 22x8 4224x1792 duster must update immediately (zero atlas repack).
  const tScale0 = Date.now();
  await canvasClick(page, 190, 488);
  const scaled = await waitFor(
    page,
    f => Math.abs(f.scale - 1.25) < 0.02,
    "1.25x scale preset must apply cleanly on 22x8 duster",
    3000,
  );
  const scaleMs = Date.now() - tScale0;
  assert.ok(scaleMs < 1000, `scale preset on 22x8 sheet must not repack slowly (${scaleMs}ms)`);
  assert.equal(scaled.dirty, true);
  // Undo back to clean before navigating to next sample.
  await canvasClick(page, dvx + dvw - 74, dvy + 26);
  await waitFor(page, f => f.dirty === false, "undo restored clean duster before next navigation");
  void dBox;

  // Load English mobile Token Editor with kenney sample.
  await open(page, "/tokens/?sample=kenney");
  const loaded = await waitFor(
    page,
    f => f.compact === true && f.raw === false && f.handle && f.viewport,
    "en mobile kenney loaded",
    30000,
  );
  assert.equal(loaded.dirty, false, "en mobile sample opens clean");
  await shot(page, "phase-b-token-mobile-en");

  const box = await canvasOf(page).boundingBox();
  const [vx, vy, vw, vh] = loaded.viewport;
  const cdp = await page.context().newCDPSession(page);
  try {
    // Test 1: Real vertical touch-scroll on controls panel (`token.controls.scroll`).
    const controlsTop = Math.min(430, Math.round(vy + vh + 58));
    const controlsRect = [4, controlsTop, Math.round(box.width) - 4, Math.round(box.height) - 8];
    const beforeScroll = await shot(page);
    await touchSwipe(cdp, box.x + 195, box.y + 760, box.x + 195, box.y + 440, 10);
    await frames(page, 6);
    const afterScroll = await shot(page);
    const scrolledPx = changedPixels(beforeScroll, afterScroll, controlsRect);
    assert.ok(scrolledPx > 1500, `controls panel touch-scroll must visibly scroll (changed=${scrolledPx})`);
    const afterScrollFacts = await facts(page);
    assert.equal(afterScrollFacts.revision, loaded.revision, "touch scroll must not mutate revision");
    assert.deepEqual(afterScrollFacts.anchor, loaded.anchor, "touch scroll must not mutate anchor");
    assert.equal(afterScrollFacts.dirty, false, "touch scroll must leave sheet clean");

    // Test 2: Stage 1-finger touch swipe OUTSIDE amber foot handle must not mutate sheet.
    const [hx, hy] = afterScrollFacts.handle;
    const awayX = Math.abs((vx + 30) - hx) > 50 ? vx + 30 : vx + vw - 30;
    const awayY0 = Math.max(vy + 24, Math.min(vy + 60, vy + vh - 130));
    const awayY1 = Math.min(vy + vh - 16, awayY0 + 120);
    await touchSwipe(cdp, box.x + awayX, box.y + awayY0, box.x + awayX, box.y + awayY1, 8);
    await frames(page, 4);
    const afterStageSwipe = await facts(page);
    assert.equal(afterStageSwipe.revision, loaded.revision, "stage swipe outside handle must not mutate revision");
    assert.deepEqual(afterStageSwipe.anchor, loaded.anchor, "stage swipe outside handle must not mutate anchor");
    assert.equal(afterStageSwipe.dirty, false, "stage swipe outside handle must keep sheet clean");

    // Test 3: Stage 1-finger touch drag ON amber foot handle mutates anchor & revision.
    const [dhx, dhy] = afterStageSwipe.handle;
    const dragDx = (dhx + 32 < vx + vw - 8) ? 28 : -28;
    const dragDy = (dhy + 32 < vy + vh - 8) ? 28 : -28;
    await touchSwipe(cdp, box.x + dhx, box.y + dhy, box.x + dhx + dragDx, box.y + dhy + dragDy, 8);
    const afterHandle = await waitFor(
      page,
      f => f.revision > afterStageSwipe.revision,
      "touch drag on amber foot handle must commit anchor change",
    );
    assert.ok(
      afterHandle.anchor[0] !== afterStageSwipe.anchor[0] || afterHandle.anchor[1] !== afterStageSwipe.anchor[1],
      `anchor must move after handle drag: ${JSON.stringify(afterStageSwipe.anchor)} -> ${JSON.stringify(afterHandle.anchor)}`,
    );

    // Test 4: Stage 2-finger touch pinch (with staggered lift) zooms stage without mutating anchor/revision.
    const stageRect = [Math.round(vx) + 4, Math.round(vy) + 4, Math.round(vx + vw) - 4, Math.round(vy + vh) - 4];
    const beforePinch = await shot(page);
    const scx = box.x + vx + vw * 0.5;
    const scy = box.y + vy + vh * 0.5;
    await touchPinch(
      cdp,
      [scx - 36, scy - 16], [scx + 36, scy + 16],
      [scx - 96, scy - 44], [scx + 96, scy + 44],
      8,
    );
    await frames(page, 5);
    const afterPinchImg = await shot(page);
    const zoomedPx = changedPixels(beforePinch, afterPinchImg, stageRect);
    assert.ok(zoomedPx > 1500, `2-finger pinch must visibly zoom stage (changed=${zoomedPx})`);
    const afterPinch = await facts(page);
    assert.equal(afterPinch.revision, afterHandle.revision, "2-finger pinch must not mutate revision");
    assert.deepEqual(afterPinch.anchor, afterHandle.anchor, "2-finger pinch must not mutate anchor");
    await healthy(page);
  } finally {
    await cdp.detach().catch(() => {});
  }
}
