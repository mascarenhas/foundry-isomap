// The map's view and picture through the real foundry-relay and the real Foundry REST API module,
// from a Gamemaster's own browser and from a headless session. This repository builds neither, so
// `make test` leaves this out (tests/lib/remote-tests.mjs covers this module's side):
//
//   make test-relay RELAY=.../build/foundry-relay REST_API=.../Data/modules/foundry-rest-api
//
// The pictures go to build/relay-test/.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { constants, publicEncrypt } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { join, launch } from "./lib/browser.mjs";
import { port as foundryPort, repo, worldId } from "./lib/foundry-data.mjs";
import { stageState, summary, test, viewScene, waitStage } from "./lib/harness.mjs";
import { count, decode } from "./lib/png.mjs";
import { ensureServer } from "./lib/server.mjs";
import { buildWorld, enableModule } from "./lib/world.mjs";

const [relayBinary, restApi] = process.argv.slice(2);
if (!relayBinary || !restApi) throw new Error("usage: node tests/relay.mjs RELAY_BINARY REST_API_MODULE_DIRECTORY");
const REST = "foundry-rest-api";
const KEY = "test-key", CODE = "ABC123", PORT = 33010;
const base = `http://127.0.0.1:${PORT}`;
const origin = `http://localhost:${foundryPort}`;
const out = path.join(repo, "build/relay-test");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "profiles"), { recursive: true });

async function call(method, route, body, headers = {}) {
  const response = await fetch(base + route, {
    method, headers: { "x-api-key": KEY, ...(body && { "content-type": "application/json" }), ...headers },
    body: body && JSON.stringify(body),
  });
  const type = response.headers.get("content-type");
  const reply = type.startsWith("application/json") ? await response.json() : Buffer.from(await response.arrayBuffer());
  return { status: response.status, type, reply, headers: response.headers };
}

/** Fetches /isomap/image, keeps it as `name`.png and checks that it shows a map. */
async function picture(name, width) {
  const { status, type, reply, headers } = await call("GET", "/isomap/image");
  assert.deepEqual([status, type], [200, "image/png"], JSON.stringify(reply).slice(0, 300));
  fs.writeFileSync(path.join(out, `${name}.png`), reply);
  const image = decode(reply);
  assert.deepEqual([image.width, Number(headers.get("x-image-width"))], [width, width]);
  assert.ok(count(image, 0, 0, image.width, image.height, ([r, g, b]) => r + g + b > 60) > 20000, "the map is in the picture");
  return reply;
}

// The shell may be set up for someone's real relay: none of that may reach this one.
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(RELAY|FOUNDRY)_/.test(name)));
const stopServer = await ensureServer({ modules: { [REST]: restApi } });
const relay = spawn(relayBinary, [], {
  cwd: out, stdio: ["ignore", "ignore", fs.openSync(path.join(out, "relay.log"), "w")],
  env: { ...environment, FOUNDRY_REST_API_KEY: KEY, FOUNDRY_PAIRING_CODE: CODE, RELAY_PORT: String(PORT),
    RELAY_PUBLIC_URL: `ws://127.0.0.1:${PORT}/relay`,
    RELAY_DATABASE: path.join(out, "relay.sqlite3"), RELAY_ALLOWED_ORIGINS: origin,
    RELAY_CHROME: process.env.TITAN_CHROME ?? "google-chrome", RELAY_BROWSER_PROFILES: path.join(out, "profiles") },
});
const browser = await launch();
let failures = 1;
try {
  const gm = await join(browser, "Gamemaster");
  const { page } = gm;
  const ready = async () => {
    await page.reload();
    await page.waitForFunction(() => globalThis.game?.ready === true);
  };
  if (await enableModule(page)) await ready();
  const ids = await buildWorld(page);
  await page.evaluate(async id => {
    const modules = foundry.utils.deepClone(game.settings.get("core", "moduleConfiguration"));
    await game.settings.set("core", "moduleConfiguration", { ...modules, [id]: true });
  }, REST);
  await ready();
  const { reply: pairing } = await call("POST", "/auth/pair",
    { code: CODE, worldId, worldTitle: "Isomap Test World", serverOrigin: origin });
  assert.equal(pairing.relayUrl, `ws://127.0.0.1:${PORT}/relay`, "the scratch world must only reach the scratch relay");
  await page.evaluate(async ({ id, token, clientId, relayUrl }) => {
    const set = (key, value) => game.settings.set(id, key, value);
    await set("wsRelayUrl", relayUrl);
    await set("pairedRelayUrl", relayUrl);
    await set("clientId", clientId);
    await set("connectionToken", token);
  }, { id: REST, ...pairing });
  await ready();
  await page.waitForFunction(id => game.modules.get(id).api.isRelayConnected(), REST, { timeout: 20000 });
  await waitStage(page, ids.iso);
  const uuid = name => `Scene.${ids.iso}.Token.${ids.tokens[name]}`;

  await test("a Gamemaster's own browser: select one Token, frame it, take the picture", async () => {
    const selected = await call("POST", "/select", { uuids: [uuid("Hero")], overwrite: true });
    assert.equal(selected.status, 200);
    await page.waitForTimeout(300);
    assert.equal((await stageState(page)).stats.controlled, 1, "only the Token that was asked for");

    const start = await call("GET", "/isomap/view");
    assert.equal(start.status, 200, JSON.stringify(start.reply));
    assert.deepEqual(start.reply.data.selected, [uuid("Hero")]);
    const cleared = await call("POST", "/isomap/view", { select: [], fit: true });
    assert.deepEqual(cleared.reply.data.selected, []);
    const whole = await picture("live-whole-map", 1440);
    const framed = await call("POST", "/isomap/view?zoom=1", { tokens: [uuid("Hero")] });
    assert.deepEqual([Math.round(framed.reply.data.cellX), Math.round(framed.reply.data.cellY), framed.reply.data.zoom], [5, 5, 1]);
    assert.ok(!whole.equals(await picture("live-framed-token", 1440)));
    const jpeg = await call("GET", "/isomap/image?format=jpeg&width=720");
    assert.deepEqual([jpeg.status, jpeg.type, jpeg.headers.get("x-image-width")], [200, "image/jpeg", "720"]);
    assert.equal((await call("GET", "/isomap/image?format=base64")).reply.mimeType, "image/png");
  });

  await test("refusals are immediate 400s, and an ordinary Scene is one", async () => {
    assert.equal((await call("POST", "/isomap/view", { tokens: ["nobody"] })).status, 400);
    await viewScene(page, ids.plain);
    const started = Date.now();
    const refused = await call("GET", "/isomap/image");
    assert.deepEqual([refused.status, refused.reply.error], [400, "The viewed Scene is not an isometric map."]);
    assert.ok(Date.now() - started < 2000);
  });
  await viewScene(page, ids.iso);
  await gm.context.close();

  await test("a headless session shows the same map", async () => {
    for (let i = 0; i < 40 && (await call("GET", "/clients")).reply[0].connected; i++) await new Promise(r => setTimeout(r, 250));
    // Foundry keeps a user who just left on the join page for a moment.
    await new Promise(r => setTimeout(r, 3000));
    const { reply: handshake } = await call("POST", "/session-handshake", undefined,
      { "x-foundry-url": origin, "x-username": "Gamemaster" });
    const encryptedPassword = publicEncrypt({ key: handshake.publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" },
      Buffer.from(JSON.stringify({ password: "", nonce: handshake.nonce }))).toString("base64");
    const session = await call("POST", "/start-session", { handshakeToken: handshake.token, encryptedPassword });
    assert.equal(session.status, 200, JSON.stringify(session.reply));
    try {
      const { reply } = await call("POST", "/isomap/view", { fit: true });
      assert.equal(reply.data?.sceneId, ids.iso, JSON.stringify(reply));
      assert.ok(reply.data.width >= 1366, `a full-size page (${reply.data.width})`);
      await picture("headless-whole-map", reply.data.width);
      const framed = await call("POST", "/isomap/view", { tokens: [uuid("Hero")], select: [uuid("Hero")] });
      assert.deepEqual(framed.reply.data.selected, [uuid("Hero")]);
      await picture("headless-framed-token", reply.data.width);
    } finally {
      await call("DELETE", `/end-session?sessionId=${session.reply.sessionId}`);
    }
  });
  failures = summary();
} finally {
  await browser.close();
  relay.kill();
  stopServer();
}
process.exit(failures ? 1 : 0);
