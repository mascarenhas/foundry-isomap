// Headless Chromium (the pinned chrome-headless-shell) through playwright-core, and helpers to
// join the scratch Foundry world as a given user.
import { chromium } from "playwright-core";
import { port } from "./foundry-data.mjs";

export const base = `http://localhost:${port}`;

/**
 * Environment per kind of WebGL2, both through ANGLE on EGL: "hardware" (this machine's GPU) or
 * "software" (Mesa's llvmpipe CPU rasterizer). Chrome 159 can pick the GPU's Vulkan driver even
 * with its SwiftShader or --disable-gpu flags, so those don't select a CPU rasterizer.
 */
const WEBGL_ARGS = ["--enable-gpu", "--use-angle=gl-egl", "--ignore-gpu-blocklist"];
const WEBGL_ENV = { hardware: {}, software: { LIBGL_ALWAYS_SOFTWARE: "1" } };

/**
 * Takes WebGL2 away from a page (evaluate it there). Only after Foundry has loaded: without
 * WebGL2 neither its join page nor its game page starts.
 */
export function withoutWebGL2() {
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    return type === "webgl2" ? null : getContext.call(this, type, ...rest);
  };
  delete globalThis.WebGL2RenderingContext;
}

export async function launch({ webgl = process.env.ISOMAP_TEST_WEBGL ?? "hardware" } = {}) {
  const executablePath = process.env.TITAN_CHROME;
  if (!executablePath) throw new Error("TITAN_CHROME is not set (source .wip-providers/env.sh)");
  return chromium.launch({ executablePath, headless: true, args: WEBGL_ARGS, env: { ...process.env, ...WEBGL_ENV[webgl] } });
}

/** Opens a page in its own context (own cookies: its own Foundry session) and joins as `user`. */
export async function join(browser, user, { viewport = { width: 1440, height: 900 }, deviceScaleFactor = 1, init } = {}) {
  const context = await browser.newContext({ viewport, deviceScaleFactor });
  const page = await context.newPage();
  const log = [];
  // ISOMAP_TEST_LOG=1 echoes the page's errors and the module's messages.
  const echo = line => {
    log.push(line);
    if (process.env.ISOMAP_TEST_LOG && /foundry-isomap|error/i.test(line)) console.log(`     ${user}: ${line}`);
  };
  page.on("console", m => echo(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", e => echo(`[pageerror] ${e.stack ?? e}`));
  if (init) await page.addInitScript(init);
  // A user who just left stays unavailable on the join page for a moment.
  for (let attempt = 0; ; attempt++) {
    await page.goto(`${base}/join`);
    await page.waitForSelector('select[name="userId"]');
    const free = await page.evaluate(name => [...document.querySelectorAll('select[name="userId"] option')]
      .some(o => o.textContent.trim() === name && !o.disabled), user);
    if (free) break;
    if (attempt === 20) throw new Error(`the user ${user} is not available on the join page`);
    await page.waitForTimeout(1000);
  }
  await page.selectOption('select[name="userId"]', { label: user });
  await Promise.all([
    page.waitForURL(`${base}/game`),
    page.click('button[name="join"]'),
  ]);
  await page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60000 });
  return { context, page, log };
}
