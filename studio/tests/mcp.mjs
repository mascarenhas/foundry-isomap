// An external client. No runtime imports or application internals: this also runs
// against an installed binary, and is shared with the browser interchange checks.
import assert from "node:assert/strict";
import { once } from "node:events";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { diamond, mapBundle, panelPng, png, v2Bundle } from "../../tests/lib/bundle.mjs";
import { at, count, decode, difference, luma, mean } from "../../tests/lib/png.mjs";
import { stackedDungeonFixture, switchFixture } from "../../tests/lib/v2-fixtures.mjs";
import { changed as changedChunks, chunks, entries, meta, pixels as pixelChunks } from "./riff.mjs";
import crypto from "node:crypto";

const names = ["map_open", "map_new", "map_tileset", "map_bake", "map_inspect", "map_edit", "map_pick",
  "map_validate", "map_export", "tileset_export", "token_import", "token_edit", "map_preview", "map_capture", "sheet_open",
  "sheet_detect", "sheet_inspect", "sheet_edit", "sheet_validate", "sheet_preview", "sheet_capture",
  "sheet_export", "history", "session"];
const init = version => ({ protocolVersion: version, clientInfo: { name: "Studio interchange", version: "1" }, capabilities: {} });
const notification = (method, params) => JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n";
const packet = (id, method, params) => JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";

export async function connect(root, { software = false, version = "2025-11-25", subcommand = "--mcp" } = {}) {
  const env = { ...process.env };
  for (const key of ["DISPLAY", "WAYLAND_DISPLAY", "CUI_BACKEND", "CUI_SCREENSHOT", "CUI_SCREENSHOT_FRAMES"]) delete env[key];
  if (software) env.LIBGL_ALWAYS_SOFTWARE = "1";
  const bin = process.env.STUDIO_BIN || "build/studio/native/isomap-editor";
  const child = spawn(path.resolve(bin), [subcommand, "--root", root], { env, stdio: "pipe" });
  const exited = once(child, "close");
  let log = "", counter = 0;
  const ids = new Set();
  child.stderr.setEncoding("utf8").on("data", chunk => { log = (log + chunk).slice(-8192); });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
  const limited = async promise => {
    const timer = setTimeout(() => child.kill("SIGKILL"), 45000);
    try { return await promise; } finally { clearTimeout(timer); }
  };
  const write = async line => {
    if (!child.stdin.write(line)) await limited(once(child.stdin, "drain"));
  };
  const read = async id => {
    const line = await limited(lines.next());
    assert(!line.done, `MCP closed while waiting for ${id}: ${log}`);
    const reply = JSON.parse(line.value);
    assert.equal(reply.jsonrpc, "2.0");
    assert.equal(reply.id, id);
    assert.notEqual(!!reply.result, !!reply.error);
    return reply;
  };
  const request = async (method, params) => {
    const id = ++counter;
    await write(packet(id, method, params));
    const response = await read(id);
    assert(!response.error, `${method}: ${JSON.stringify(response.error)}`);
    return response.result;
  };
  const tool = async (name, args = {}) => {
    const reply = await request("tools/call", { name, arguments: args });
    assert.equal(reply.content[0]?.type, "text");
    if (!reply.isError) ids.add(name);
    return reply;
  };
  const call = async (name, args) => {
    const reply = await tool(name, args);
    assert(!reply.isError, `${name}: ${reply.content[0].text}`);
    return JSON.parse(reply.content[0].text);
  };
  const close = async () => {
    child.stdin.end();
    const [code, signal] = await limited(exited);
    assert.equal(code, 0, `MCP exit ${signal}: ${log}`);
    assert((await lines.next()).done, "unexpected stdout after last response");
  };
  try {
    const line = packet("hello", "initialize", init(version));
    await write(line.slice(0, 20));
    await write(line.slice(20, -1) + "\r\n" + notification("notifications/initialized"));
    const { result } = await read("hello");
    const negotiated = ["2025-06-18", "2025-03-26"].includes(version) ? version : "2025-11-25";
    assert.equal(result.protocolVersion, negotiated);
    assert.equal(result.capabilities.tools.listChanged, false);
    assert.equal(result.serverInfo.name, "isomap-editor");
    assert.equal(result.serverInfo.version, "0.6.0");
  } catch (error) { child.kill(); throw error; }
  return { write, read, request, tool, call, close, ids, pid: child.pid };
}

async function refuse(c, name, args) {
  const reply = await c.tool(name, args);
  assert.equal(reply.isError, true, `${name} accepted ${JSON.stringify(args)}`);
  const data = JSON.parse(reply.content[0].text);
  assert(data.issues.some(i => i.severity === "error" && i.code && i.message));
  return data;
}

async function wire(c) {
  const { tools } = await c.request("tools/list", {});
  assert.deepEqual(tools.map(t => t.name), names);
  for (const { name, description, inputSchema: schema } of tools) {
    assert(description && schema.type === "object" && schema.properties && schema.additionalProperties === false, name);
    for (const key of schema.required) assert(key in schema.properties, `${name}.${key}`);
  }
  const edits = tools.find(t => t.name === "map_edit").inputSchema.properties.ops.items.oneOf;
  const opNames = new Set(edits.flatMap(op => op.properties.op.enum));
  for (const requiredOp of ["paint_semantic", "toggle_place", "toggle_update", "move_selection",
    "clone_selection", "flip_selection", "set_surface_elevation", "delete_selection",
    "override_owned", "reset_owned", "detach_light", "feature_crud", "normalize_layer_order"]) {
    assert(opNames.has(requiredOp), `missing semantic map_edit op: ${requiredOp}`);
  }
  for (const requiredOp of ["elevate", "move_placement", "clear_cells"]) {
    assert(opNames.has(requiredOp), `missing UX-overhaul map_edit op: ${requiredOp}`);
  }
  const tokenOps = tools.find(t => t.name === "token_edit").inputSchema.properties.ops.items.oneOf;
  assert(tokenOps.some(op => op.properties.op.enum.includes("spawn")), "token_edit spawn op");
  const sections = tools.find(t => t.name === "map_inspect").inputSchema.properties.section.enum;
  for (const section of ["landing", "resizeImpact"]) assert(sections.includes(section), `map_inspect ${section}`);
  assert(!opNames.has("upgrade"), "legacy v1 upgrade op removed from map_edit");
  assert(!JSON.stringify(edits).includes("wallHeight"));
  await c.write("\n\r\n \t \r\n" + packet("after-blank", "ping"));
  assert.deepEqual((await c.read("after-blank")).result, {}, "empty and whitespace-only lines have no response");
  await c.write("{oops}\n{}\n" + packet(40, "no/method") + packet("unknown", "tools/call", { name: "unknown" }));
  for (const [id, code] of [[null, -32700], [null, -32600], [40, -32601], ["unknown", -32602]]) {
    assert.equal((await c.read(id)).error.code, code);
  }
  await c.write(packet(41, "tools/call", { name: "map_new", arguments: { cols: 4, rows: 4 } }) +
    notification("notifications/cancelled", { requestId: 41 }) + packet(42, "ping"));
  assert.equal((await c.read(41)).error.code, -32800);
  assert.deepEqual((await c.read(42)).result, {});
  assert.equal((await c.call("session")).map, "");
  const rss = () => Number(fs.readFileSync(`/proc/${c.pid}/status`, "utf8").match(/^VmRSS:\s*(\d+)/m)[1]);
  const block = Buffer.alloc(65536, 120);
  for (let i = 0; i < 96; i++) await c.write(block);
  assert.equal((await c.read(null)).error.code, -32700, "framing rejects before the delimiter");
  const baseline = rss();
  for (let i = 0; i < 1024; i++) await c.write(block);
  const growth = rss() - baseline;
  assert(growth < 32768, `MCP resident memory grew by ${growth} KiB while draining 64 MiB`);
  await c.write("\n" + packet("recovered", "ping"));
  assert.deepEqual((await c.read("recovered")).result, {});
  console.log(`MCP framing: 70 MiB oversize drain, RSS growth ${growth} KiB`);
}

function fixtures(root) {
  const put = (name, data) => fs.writeFileSync(path.join(root, name), data);
  const copy = (name, from) => fs.copyFileSync(from, path.join(root, name));
  copy("library.isomap.webp", "module/maps/arcane-library.isomap.webp");
  copy("kenney.webp", "module/tokens/kenney-adventurer.webp");
  copy("mine.isomap.webp", "examples/scifi-dungeon/map/build/scifi-dungeon.isomap.webp");
  // Legacy inputs stay readable: Studio converts their pixels to WebP once, on open/import.
  copy("library.zip", "tests/fixtures/legacy/arcane-library.zip");
  copy("kenney.png", "tests/fixtures/legacy/kenney-adventurer.png");
  copy("v1.isomap.webp", "tests/fixtures/legacy/v1-synthetic.isomap.webp");
  put("switch.zip", switchFixture());
  put("stack.zip", stackedDungeonFixture());
  // Legacy v1 bundle (with an unsafe door id) for v1_unsupported + --upgrade-v1 CLI verification.
  put("legacy_v1.zip", mapBundle({
    name: "Legacy V1", cols: 4, rows: 4,
    tiles: { stone: diamond([120, 120, 120, 255]) },
    floor: [{ tile: "stone", x: 1, y: 1 }, { tile: "stone", x: 2, y: 1 }],
    doors: [{ id: "old/door", x: 2, y: 1, a: [1.5, 0.5], b: [2.5, 0.5], kind: "wall-s",
      state: "closed", tiles: { open: "stone", closed: "stone" } }]
  }));
  // Self-describing v2 tileset PNG for semantic paint/toggle/switch/light MCP ops.
  const semMeta = {
    format: "foundry-isomap-tileset", version: 2, tileWidth: 128, tileHeight: 64,
    tiles: [
      { name: "floor_stone", category: "floor", rect: [0, 0, 128, 64], anchor: [64, 32], terrain: "#", floor: true },
      { name: "wall_s", category: "wall", rect: [0, 0, 128, 64], anchor: [64, 32],
        wall: { side: "s", move: true, sight: true, cutaway: true, twoSided: false } },
      { name: "win_s", category: "wall", rect: [0, 0, 128, 64], anchor: [64, 32],
        wall: { side: "s", move: true, sight: false, cutaway: true, twoSided: false } },
      { name: "door_closed", category: "door", rect: [0, 0, 128, 64], anchor: [64, 32],
        door: { pair: "door_open", side: "s", defaultState: "closed", move: true, sight: true, cutaway: true } },
      { name: "door_open", category: "door", role: "openLeaf", rect: [0, 0, 128, 64], anchor: [64, 32] },
      { name: "candle", category: "prop", rect: [0, 0, 128, 64], anchor: [64, 32],
        prop: { piece: "prop", footprint: [1, 1], cutaway: false },
        lights: [{ offset: [0, 0], height: 32, radius: 4.5, color: [1, 0.7, 0.3], flicker: true, halo: true, haloRadius: 0.9 }] },
      { name: "lever_off", category: "prop", rect: [0, 0, 128, 64], anchor: [64, 32],
        wall: { side: "s", move: false, sight: false, cutaway: false },
        toggle: {
          off: "lever_off", on: "lever_on", defaultState: "off",
          offState: { move: true, sight: false, geometry: "wall" },
          onState: { move: false, sight: false }
        } },
      { name: "lever_on", category: "prop", role: "toggleOn", rect: [0, 0, 128, 64], anchor: [64, 32] }
    ]
  };
  put("semset.png", png(128, 64, () => [110, 115, 125, 255], { "isomap.tileset": JSON.stringify(semMeta) }));
  const tiles = { format: "foundry-isomap-tileset", version: 1, tileWidth: 128, tileHeight: 64,
    grid: { frame: [128, 64] }, tiles: [{ name: "stone", cell: [0, 0], kind: "ground", anchor: [64,32] }] };
  put("sheet.png", png(128, 64, () => [120,100,90,255], { "isomap.tileset": JSON.stringify(tiles) }));
  // v1 metadata naming its own file: the exported WebP must carry v2 ISOT without any `image`.
  put("old.png", png(128, 64, () => [90,120,100,255], { "isomap.tileset": JSON.stringify({ ...tiles, image: "old.png" }) }));
  put("stone.png", diamond([100,105,110,255]));
  put("grate.png", diamond([50,140,130,255]));
  put("rect.json", JSON.stringify({ ...tiles, grid: undefined, tiles: [{ name: "ice", rect: [0,0,128,64], anchor:[64,32] }] }));
  put("loose.json", JSON.stringify({ ...tiles, grid: undefined,
    tiles: ["stone", "grate"].map(name => ({ name, image: `${name}.png`, anchor:[64,32] })) }));
  // Source alpha, gutters, and body colours are deliberately independent of the Studio codec.
  const stripe = (x, y) => {
    const col = Math.floor((x-1)/34), row = Math.floor((y-1)/50);
    const u = (x-1)%34, v = (y-1)%50;
    if (u < 6 || v < 6 || u >= 26 || v >= 43) return [23,49,91,0];
    return col ? [0,255,56,255] : row ? [53,105,255,255] : [248,7,27,255];
  };
  put("raw.png", png(68,100,stripe,{credit:"CC0 sample 2026"}));
  const floor = Array.from({length:63}, (_,i) => ({tile:"stone", x:i%9, y:Math.floor(i/9)}));
  const bundle = {name:"MCP light rig", cols:9, rows:7,
    tiles: {stone:diamond([160,160,160,255]), wall:{png:panelPng(116,168,[15,75,180,255]),anchor:[58,148]},
      closed:{png:panelPng(66,98,[124,79,20,255]),anchor:[33,88]},open:{png:panelPng(20,86,[77,67,35,255]),anchor:[10,74]}},
    layers:[{name:"slab",kind:"ground",tiles:floor},
      {name:"facade",kind:"upright",tiles:[{x:3,y:4,kind:"prop",cutaway:true,tile:"wall"}]}],
    walls:[{a:[4.5,-0.5],b:[4.5,2.5],move:true,sight:true},{a:[4.5,3.5],b:[4.5,6.5],move:true,sight:true}],
    doors:[{id:"split",x:5,y:3,a:[4.5,2.5],b:[4.5,3.5],kind:"wall-e",state:"closed",tiles:{open:"open",closed:"closed"}}],
    features:{lamp:{active:true}},lights:[{x:1,y:1,color:[0.95,0.5,0.2],radius:3,flicker:false,halo:false,feature:"lamp",
      optics:{intensity:1.8,bright:1,angle:360,direction:0}}]};
  put("rig.zip",v2Bundle(bundle));
  put("repair.zip",v2Bundle({...bundle,layers:[{name:"bad",kind:"ground",tiles:[{tile:"missing",x:1,y:1}]}]}));
}

async function negative(c, root, outer) {
  fs.writeFileSync(path.join(outer, "secret.zip"), "outside");
  fs.mkdirSync(path.join(root, ".private"));
  fs.mkdirSync(path.join(root, "exports"));
  fs.symlinkSync("../secret.zip", path.join(root,"alias.zip"));
  fs.symlinkSync("..", path.join(root,"dirlink"));
  fs.symlinkSync("library.zip", path.join(root,"inside.zip"));
  fs.symlinkSync("../secret.zip", path.join(root,"alias.isomap.webp"));
  fs.symlinkSync("library.isomap.webp", path.join(root,"inside.isomap.webp"));
  execFileSync("mkfifo", [path.join(root,"pipe.zip")]);
  fs.closeSync(fs.openSync(path.join(root,"big.zip"),"w"));
  fs.truncateSync(path.join(root,"big.zip"),64*1024*1024+1);
  const before = fs.readdirSync(root, {recursive:true}).sort();
  for (const filename of ["../secret.zip", path.join(root,"library.zip"), "alias.zip", "inside.zip", "dirlink/secret.zip",
    ".private/x.zip", "pipe.zip", "exports", "big.zip", "library.zip\0suffix"]) {
    await refuse(c,"map_open",{path:filename,discardDirty:true});
  }
  await c.call("map_new",{cols:8,rows:6,name:"Unsaved"});
  // Studio saves WebP only: a map is always .isomap.webp, never .zip, .png or a plain .webp.
  for (const out of ["../other.isomap.webp","/absolute.isomap.webp","invalid.bin","misleading.png","plain.webp","legacy.zip",
    "dirlink/esc.isomap.webp",".private/state.isomap.webp","alias.isomap.webp","inside.isomap.webp",
    "unknown/sub.isomap.webp"]) await refuse(c,"map_export",{out,overwrite:true});
  await refuse(c,"map_export",{out:"library.isomap.webp"});
  for (const out of ["sheet.isomap.webp","sheet.png","sheet.zip"]) await refuse(c,"tileset_export",{out,overwrite:true});
  for (const out of ["sheet.isomap.webp","sheet.png"]) await refuse(c,"sheet_export",{out,overwrite:true});
  assert.equal((await c.call("session")).mapDirty,true);
  assert.deepEqual(fs.readdirSync(root,{recursive:true}).sort(),before);
  assert.deepEqual(fs.readdirSync(outer).sort(),["data","secret.zip"]);
  assert.equal(fs.readFileSync(path.join(outer,"secret.zip"),"utf8"),"outside");
  await refuse(c,"map_capture",{inline:false});
  await refuse(c,"map_capture",{view:{width:2048,height:2048}});
  await refuse(c,"map_capture",{view:{width:4096,height:4096},out:"huge.png",inline:false});
  await refuse(c,"map_capture",{view:{width:63,height:76}});
  await refuse(c,"map_edit",{ops:[{op:"wallHeight",id:"x"}]});
  await refuse(c,"map_edit",{ops:[{op:"upgrade"}]});
  await refuse(c,"map_edit",{ops:[{op:"erase",layer:0,at:[1,1],typo:true}]});
  await refuse(c,"map_edit",{ops:[{op:"elevate",surface:"base",at:[1,1],delta:0.5,value:1,scope:"cell"}]});
  await refuse(c,"map_edit",{ops:[{op:"clear_cells",surface:"base",scope:"deck",at:[1,1]}]});
  await refuse(c,"map_edit",{ops:[{op:"reorder",collection:"layers",index:0,to:1,swap:1}]});
  await refuse(c,"map_new",{cols:2,rows:2,discardDirty:1});
  assert.equal((await c.call("map_inspect")).name,"Unsaved");
  assert(!fs.readFileSync(`/proc/${c.pid}/maps`,"utf8").includes("/libEGL.so"),"bad arguments or non-rendering calls initialized EGL");
}

async function capture(c, name, args, root) {
  const raw = await c.tool(name,args);
  assert(!raw.isError,`${name}: ${raw.content[0].text}`);
  const report = JSON.parse(raw.content[0].text);
  assert.equal(raw.content.length,args.inline === false ? 1 : 2);
  const disk = args.out && fs.readFileSync(path.join(root,args.out));
  let bytes = disk;
  if (args.inline !== false) {
    assert.equal(raw.content[1].type,"image");
    assert.equal(raw.content[1].mimeType,"image/png");
    bytes = Buffer.from(raw.content[1].data,"base64");
    assert.equal(bytes.toString("base64"),raw.content[1].data);
    if (disk) assert(disk.equals(bytes),"saved and inline PNGs differ");
  }
  const image = decode(bytes);
  assert.deepEqual([image.width,image.height,bytes.length],[report.width,report.height,report.bytes]);
  return image;
}

async function editAndBake(c, root) {
  const {call} = c;
  // The v2 Arcane Library sample opens cleanly with studio.owned parents.
  await refuse(c,"map_open",{path:"library.isomap.webp"});
  const lib = await call("map_open",{path:"library.isomap.webp",discardDirty:true});
  assert.deepEqual([lib.version,lib.walls,lib.doors,lib.lights,lib.dirty],[2,101,4,8,false]);
  assert(lib.owned > 0, `expected v2 arcane-library studio.owned > 0, got ${lib.owned}`);
  // An unchanged map re-exports byte for byte (only ISOM is ever rewritten).
  const same = await call("map_export",{out:"exports/library-same.isomap.webp"});
  assert.equal(same.spliced,true);
  const libraryBytes = fs.readFileSync(path.join(root,"library.isomap.webp"));
  const sameBytes = fs.readFileSync(path.join(root,same.out));
  assert.deepEqual(changedChunks(libraryBytes,sameBytes).filter(f => f !== "ISOM"),[],"re-export keeps every non-manifest chunk");
  assert.equal(same.sha256,crypto.createHash("sha256").update(sameBytes).digest("hex"));
  assert.equal(same.bytes,sameBytes.length);
  await call("map_open",{path:same.out});
  assert(fs.readFileSync(path.join(root,(await call("map_export",{out:"exports/library-again.isomap.webp"})).out)).equals(sameBytes),
    "an unchanged reopened map re-exports byte-identically");
  // Pixels are encoded only where they enter Studio: quality on a WebP input is refused.
  await refuse(c,"map_open",{path:"library.isomap.webp",quality:80,discardDirty:true});

  // A legacy v2 .zip converts its pixels to WebP once on open (dirty, empty history), exactly like
  // isomap-convert produced the committed sample: every nested sheet and the cover are identical.
  const legacy = await call("map_open",{path:"library.zip",discardDirty:true});
  assert.deepEqual([legacy.version,legacy.dirty],[2,true]);
  assert(legacy.issues.some(i => i.code === "legacy_converted"));
  const noUndo = await refuse(c,"history",{target:"map",op:"undo"});
  assert(noUndo.issues.some(i => i.code === "history_range"),"the conversion is not an undoable edit");
  const assets = (await call("map_inspect",{section:"assets"})).items.map(a => a.id);
  assert(assets.every(name => !String(name).endsWith(".png")),`converted entries are WebP: ${assets}`);
  const fromZip = await call("map_export",{out:"exports/library-from-zip.isomap.webp"});
  assert.equal(fromZip.spliced,true,"the converted bundle is the splice donor");
  const converted = fs.readFileSync(path.join(root,fromZip.out));
  assert.deepEqual(changedChunks(libraryBytes,converted).filter(f => f !== "ISOM"),[]);
  assert.equal((await call("session")).mapDirty,false);

  // Legacy v1 bundles (.zip and .isomap.webp) are rejected with v1_unsupported; only the explicit
  // --upgrade-v1 tool writes v2, as .isomap.webp, listing every renamed door.
  for (const v1 of ["legacy_v1.zip","v1.isomap.webp"]) {
    const v1Err = await refuse(c,"map_open",{path:v1,discardDirty:true});
    assert(v1Err.issues.some(i => i.code === "v1_unsupported"), `expected v1_unsupported, got ${JSON.stringify(v1Err.issues)}`);
  }
  const bin = path.resolve(process.env.STUDIO_BIN || "build/studio/native/isomap-editor");
  const report = execFileSync(bin, ["--upgrade-v1", "--rename", "old/door=main_door",
    path.join(root, "legacy_v1.zip"), path.join(root, "exports/upgraded_v2.isomap.webp")], { encoding: "utf8" });
  assert.match(report,/Renamed door old\/door -> main_door/);
  assert.match(report,/door at its map default/);
  const up = await call("map_open",{path:"exports/upgraded_v2.isomap.webp",discardDirty:true});
  assert.deepEqual([up.version,up.doors,up.dirty],[2,1,false]);
  execFileSync(bin, ["--upgrade-v1", path.join(root, "v1.isomap.webp"), path.join(root, "exports/v1-upgraded.isomap.webp")]);
  const v1Up = fs.readFileSync(path.join(root,"exports/v1-upgraded.isomap.webp"));
  assert.equal(meta(v1Up,"ISOM").version,2);
  assert.deepEqual(entries(v1Up),entries(fs.readFileSync(path.join(root,"v1.isomap.webp"))),"upgrade keeps every entry");
  assert.deepEqual([(await call("map_open",{path:"exports/v1-upgraded.isomap.webp"})).version],[2]);
  assert.throws(() => execFileSync(bin, ["--upgrade-v1", path.join(root, "legacy_v1.zip"),
    path.join(root, "exports/upgraded.zip")], { stdio: "pipe" }), error => error.status === 2);
  assert(!fs.existsSync(path.join(root,"exports/upgraded.zip")));

  // Sci-Fi Dungeon v2: 13 in-world GM switches + open-time free-wall adoption (not dirty).
  const mine = await call("map_open",{path:"mine.isomap.webp",discardDirty:true});
  assert.deepEqual([mine.cols,mine.rows,mine.tiles,mine.lights,mine.switches,mine.dirty],[76,54,110,29,13,false]);
  assert(mine.owned > 0, `expected open-time free-wall adoption on mine.zip, got owned=${mine.owned}`);
  assert.equal((await call("map_inspect",{section:"assets"})).total,2);
  const mineSwitch = await call("map_preview",{switch:"lever_harvester_a"});
  assert.equal(mineSwitch.features.harvester_bank_a, false, "mine switch toggles harvester_bank_a");
  assert.equal((await call("map_preview",{reset:true})).features.harvester_bank_a, true);

  // tileset_export: a multi-sheet map needs `sheet`; the export is the nested WebP with its ISOT
  // and never saves the map.
  const mineBytes = fs.readFileSync(path.join(root,"mine.isomap.webp"));
  const pick = await refuse(c,"tileset_export",{out:"exports/terrain.webp"});
  assert(pick.issues.some(i => i.message.includes("sheets/terrain.webp") && i.message.includes("sheets/props.webp")),
    `the sheet error lists the candidates: ${JSON.stringify(pick.issues)}`);
  await refuse(c,"tileset_export",{out:"exports/terrain.webp",sheet:"sheets/missing.webp"});
  const terrain = await call("tileset_export",{out:"exports/terrain.webp",sheet:"sheets/terrain.webp"});
  const terrainBytes = fs.readFileSync(path.join(root,terrain.out));
  const nested = entries(mineBytes)["sheets/terrain.webp"];
  assert(pixelChunks(terrainBytes).equals(pixelChunks(nested)),"tileset_export never re-encodes pixels");
  assert.equal(meta(terrainBytes,"ISOT").version,2);
  assert.equal(meta(terrainBytes,"ISOM"),undefined);
  assert.equal(terrain.sha256,crypto.createHash("sha256").update(terrainBytes).digest("hex"));
  assert.equal((await call("session")).mapDirty,false);

  // Semantic authoring ops: paint_semantic, toggle_place/update, feature_crud, delete_selection, normalize_layer_order.
  const sem = await call("map_tileset",{png:"semset.png",grid:{cols:6,rows:5},discardDirty:true});
  assert(sem.tiles >= 7);
  await call("map_edit",{ops:[
    {op:"paint_semantic",tile:"floor_stone",rect:[0,0,6,5]},
    {op:"paint_semantic",tile:"wall_s",at:[2,2]},
    {op:"paint_semantic",tile:"win_s",at:[2,2]},
    {op:"paint_semantic",tile:"candle",at:[1,1]},
    {op:"feature_crud",action:"create",id:"gate_power",label:"Gate Power",active:false},
    {op:"toggle_place",tile:"lever_off",at:[3,2],feature:"gate_power",switch:true}
  ]});
  const ownedPage = await call("map_inspect",{section:"owned"});
  const togglesPage = await call("map_inspect",{section:"toggles"});
  assert.equal(togglesPage.total, 1);
  const tid = togglesPage.items[0].id;
  const winEntry = ownedPage.items.find(item => item.tile === "win_s");
  assert(winEntry, "overpainting wall_s with win_s replaces cleanly with one owned parent");
  const midSummary = await call("map_inspect");
  assert.deepEqual([midSummary.walls, midSummary.lights, midSummary.switches], [2, 1, 1]);
  await call("map_edit",{ops:[
    {op:"toggle_update",id:tid,active:true},
    {op:"delete_selection",ids:[winEntry.id]}
  ]});
  const featsPage = await call("map_inspect",{section:"features"});
  assert.equal(featsPage.items.find(f => f.id === "gate_power").active, true, "toggle_update edits features[id].active");
  assert.equal((await call("map_inspect")).walls, 1, "delete_selection cascaded owned window wall");
  // Deliberately prepend (5,4) at index 0 ahead of (0,0), confirm painter_order warning, and repair via normalize_layer_order.
  await call("map_edit",{ops:[{op:"add",collection:"placements",layer:0,index:0,value:{x:5,y:4,tile:"floor_stone"}}]});
  const preNorm = await call("map_validate",{});
  assert(preNorm.issues.some(i => i.code === "painter_order"), "expected painter_order warning on inverted ground layer");
  await call("map_edit",{ops:[{op:"normalize_layer_order",layer:0}]});
  const postNorm = await call("map_validate",{});
  assert(!(postNorm.issues || []).some(i => i.code === "painter_order"), "normalize_layer_order clears painter_order");

  await call("map_open",{path:"mine.isomap.webp",discardDirty:true});
  await refuse(c,"map_open",{path:"repair.zip"});
  assert.equal((await call("map_inspect")).name,mine.name);
  const repaired = await call("map_open",{path:"repair.zip",repair:[{op:"update",collection:"placements",layer:0,index:0,set:{tile:"stone"}}]});
  assert(repaired.dirty);
  const grid = {cols:6,rows:5};
  // A v1-metadata PNG naming itself: imported once (encoded to WebP at q90 here), exported as a
  // renamed standalone tileset with v2 ISOT and no `image`, then re-imported verbatim.
  await call("map_tileset",{png:"old.png",grid,quality:90,discardDirty:true});
  const renamed = await call("tileset_export",{out:"exports/renamed.webp"});
  const renamedBytes = fs.readFileSync(path.join(root,renamed.out));
  const renamedMeta = meta(renamedBytes,"ISOT");
  assert.equal(renamedMeta.version,2);
  assert(!JSON.stringify(renamedMeta).includes('"image"'),`no image field: ${JSON.stringify(renamedMeta)}`);
  await refuse(c,"map_tileset",{png:"exports/renamed.webp",grid,quality:50,discardDirty:true});
  assert.equal((await call("map_tileset",{png:"exports/renamed.webp",grid,discardDirty:true})).tiles,1);
  const stored = entries((await (async () => {
    await call("map_export",{out:"exports/renamed-map.isomap.webp"});
    return fs.readFileSync(path.join(root,"exports/renamed-map.isomap.webp"));
  })()));
  assert(Object.values(stored).some(body => body.equals(renamedBytes)),"a WebP tileset import is stored verbatim");
  await call("map_tileset",{png:"sheet.png",grid,discardDirty:true});
  const tile = await call("map_tileset",{png:"stone.png",metadata:"rect.json",target:"append"});
  assert.equal(tile.tiles,2);
  const baked = await call("map_bake",{files:["grate.png","stone.png"],metadata:"loose.json",grid,discardDirty:true});
  assert.equal(baked.tiles,2);
  const changed = await call("map_edit",{ifRevision:baked.revision,ops:[
    {op:"rect",layer:0,rect:[0,0,6,5],tile:"stone"},{op:"paint",at:[2,3],layer:0,tile:"grate",replace:true},
    {op:"terrain",rect:[4,0,1,4],value:"x"}]});
  const picked = async () => call("map_pick",{x:2,y:3,layer:0});
  assert.equal((await picked()).placements.at(-1).value.tile,"grate");
  await refuse(c,"map_edit",{ifRevision:baked.revision,ops:[{op:"resize",cols:3,rows:3,crop:true}]});
  await refuse(c,"map_edit",{ops:[{op:"erase",layer:0,at:[2,3]},{op:"paint",layer:0,at:[7,7],tile:"stone"}]});
  assert.equal((await call("map_inspect")).revision,changed.revision);
  await call("history",{target:"map",op:"undo"});
  assert.equal((await picked()).placements.length,0);
  await call("history",{target:"map",op:"redo"});
  assert.equal((await picked()).placements.at(-1).value.tile,"grate");
  await call("map_validate",{from:{x:1,y:1,surface:"base"}});
  const save = await call("map_export",{out:"exports/baked.isomap.webp"});
  assert.equal(save.bytes,fs.statSync(path.join(root,save.out)).size);
  assert.equal(save.spliced,false,"a new map has no donor bundle");
  assert.equal((await call("session")).mapDirty,false);
  const baked1 = fs.readFileSync(path.join(root,save.out));
  assert(Object.keys(entries(baked1)).every(name => name.endsWith(".webp")),"bake pages are WebP");
  await call("map_open",{path:save.out});
  assert.equal((await picked()).placements.at(-1).value.tile,"grate");
  const again = await call("map_export",{out:"exports/again.isomap.webp"});
  assert.equal(again.spliced,true);
  assert(baked1.equals(fs.readFileSync(path.join(root,again.out))),"re-export of an unchanged map is byte-identical");
  // A map-only edit rewrites ISOM and nothing else.
  await call("map_edit",{ops:[{op:"terrain",rect:[0,0,1,1],value:"x"}]});
  const edited = await call("map_export",{out:"exports/edited.isomap.webp"});
  assert.equal(edited.spliced,true);
  assert.deepEqual(changedChunks(baked1,fs.readFileSync(path.join(root,edited.out))),["ISOM"]);
  await call("map_open",{path:"switch.zip",discardDirty:true});
  const lever = await call("map_preview",{switch:"lever"});
  assert.equal(lever.features.lift,true);
  assert.equal((await call("map_preview",{switch:"panel"})).doors.vent,"closed");
  assert.equal((await call("map_preview",{reset:true})).doors.vent,"secret");
  await call("map_open",{path:"stack.zip",discardDirty:true});
  await call("token_edit",{ops:[{op:"add",id:"climber",value:{x:7,y:5,surface:"base",action:"swim"}}]});
  const step = await call("token_edit",{ops:[{op:"traverse",id:"climber",surface:"catwalk",action:"walk"}]});
  assert.equal(step.routes.length,1);
  const arrived = await call("map_preview",{advanceSeconds:3});
  assert.equal(arrived.supports[0].surface,"catwalk");
  const top = await capture(c,"map_capture",{view:{width:420,height:260,plane:"top"},region:[6,4,5,5]},root);
  const lower = await capture(c,"map_capture",{view:{width:420,height:260,plane:"base"},region:[6,4,5,5]},root);
  assert(difference(top,lower)>2,"plane crop needs to show actual deck art");
}

// The enriched flagship sample: deck / layer accounting, explicit tile defaults, the shared landing
// resolver, the cell stack, whole-cell elevation, sandbox spawn and a cropped resize.
async function scifi(c) {
  const {call} = c;
  const page = {limit:200};
  const opened = await call("map_open",{path:"mine.isomap.webp",discardDirty:true});
  assert.deepEqual([opened.cols,opened.rows,opened.dirty],[76,54,false]);

  const surfaces = (await call("map_inspect",{section:"surfaces",...page})).items;
  const deck = id => surfaces.find(row => row.id === id);
  const usage = row => [row.layers,row.tiles,row.objects,row.doors,row.foreign];
  assert.deepEqual(surfaces.map(row => row.id),["base","catwalk"]);
  assert.deepEqual(usage(deck("base")),[20,1980,562,8,0],"base usage by effective deck");
  assert.deepEqual(usage(deck("catwalk")),[10,824,437,4,0],"catwalk usage by effective deck");
  assert.deepEqual([deck("catwalk").elevation,deck("catwalk").definingLayer],[0,19]);

  const layers = await call("map_inspect",{section:"layers",summary:true,...page});
  assert.equal(layers.total,30);
  const kinds = {};
  for (const row of layers.items) kinds[row.kind] = (kinds[row.kind] ?? 0) + 1;
  assert.deepEqual(kinds,{floor:19,decal:2,effects:7,objects:2});

  // D-4: every tile carries an explicit (curated) default; the charter's 13 misfiled tiles are not floors.
  const defaults = await call("map_inspect",{section:"tileDefaults",...page});
  assert.deepEqual([defaults.total,defaults.items.length],[110,110]);
  assert(defaults.items.every(row => row.inferred !== true),"scifi tile defaults are explicit");
  const byName = Object.fromEntries(defaults.items.map(row => [row.id,row]));
  for (const name of ["overlay_laser_grid_NW","prop_dead_mercs","prop_water_pump","stairs_industrial_E",
    "stairs_industrial_S","wall_bulkhead_column","wall_bulkhead_corner_N","wall_bulkhead_corner_S",
    "wall_cavern_corner_S","wall_cavern_overhang","wall_window_E","wall_window_N","wall_window_diag_TB_left"]) {
    const row = byName[name];
    assert(row && !(row.category === "floor" && row.floor !== false),`${name} must not classify as a floor`);
  }

  // The stairs trick: a decal over a floor, listed top to bottom; one elevate moves both.
  const stack = async (x,y) => (await call("map_pick",{x,y,surface:"base"})).stack;
  const stairs = await stack(49,13);
  assert.deepEqual(stairs.map(e => [e.tile,e.role]),[["stairs_industrial_S","decal"],["floor_catwalk_grate","support"]]);
  assert.deepEqual(stairs.map(e => e.elevation),[0.25,0.25]);
  const raised = await call("map_edit",{ops:[{op:"elevate",surface:"base",at:[49,13],delta:0.5,scope:"cell"}]});
  assert.equal(raised.report.length,1);
  assert.deepEqual((await stack(49,13)).map(e => [e.tile,e.elevation]),
    [["stairs_industrial_S",0.75],["floor_catwalk_grate",0.75]]);
  await call("history",{target:"map",op:"undo"});
  assert.deepEqual((await stack(49,13)).map(e => e.elevation),[0.25,0.25]);

  // An id-less placement addressed by {layer, index}: the op mints its studioId and reports the clone.
  const objects = (await call("map_inspect",{section:"placements",layer:28,...page})).items;
  const index = objects.findIndex(p => p.studioId === undefined);
  assert(index >= 0,"scifi has placements without studio ids");
  const prop = objects[index];
  const cloned = await call("map_edit",{ops:[{op:"clone_selection",refs:[{layer:28,index}],dx:prop.x > 0 ? -1 : 1,dy:0}]});
  const [{refs:minted,created}] = cloned.report;
  assert.equal(minted.length,1);
  assert.equal(created.length,1);
  assert.notEqual(created[0],minted[0]);
  await call("history",{target:"map",op:"undo"});

  // map_inspect landing is the resolver paint_semantic uses: preview, paint, compare, undo.
  const before = await call("map_inspect");
  const land = async (query,x,y) => {
    const landing = await call("map_inspect",{section:"landing",surface:"base",x,y,...query});
    assert.equal(landing.code,"",`${query.tile} at (${x},${y}) lands: ${JSON.stringify(landing)}`);
    await call("map_edit",{ops:[{op:"paint_semantic",surface:"base",at:[x,y],...query}]});
    const placed = (await stack(x,y)).find(e => e.tile === query.tile);
    assert(placed,`${query.tile} painted at (${x},${y})`);
    assert.deepEqual([placed.layer,placed.elevation],[landing.layer,landing.elevation],
      `${query.tile} landed where map_inspect landing said`);
    return landing;
  };
  const voidFloor = await land({tile:"floor_industrial_tile",elevation:0,snap:false},4,2);
  assert.deepEqual([voidFloor.layer,voidFloor.elevation,voidFloor.replaces],[12,0,0],"void floor at 0 → base_ground_0p0");
  const voidWall = await land({tile:"wall_cavern_rock_N",elevation:0,snap:true},4,2);
  assert.equal(voidWall.elevation,0,"wall in the void snaps to the floor just painted at z 0");
  assert.equal((await call("map_inspect")).walls,before.walls + 1,"a painted wall tile is a real wall");
  const lake = await land({tile:"floor_catwalk_grate",elevation:0,snap:true},41,9);
  assert.deepEqual([lake.elevation,lake.source],[-1.5,"floor"],"snap lands on the lake floor");
  await call("history",{target:"map",op:"undo",count:3});
  assert.equal((await call("map_inspect")).walls,before.walls);

  // Test Sight: spawn on the nearest standable cell; a second spawn relocates instead of duplicating.
  const spawned = await call("token_edit",{ops:[{op:"spawn",id:"preview",near:[38,27],surface:"top",value:{rotation:270}}]});
  assert.equal(spawned.spawned.length,1);
  const [cell] = spawned.spawned;
  assert.equal(cell.id,"preview");
  assert(["base","catwalk"].includes(cell.surface));
  const again = await call("token_edit",{ops:[{op:"spawn",id:"preview",near:[38,27],surface:"top"}]});
  assert.deepEqual(again.supports.map(s => s.id),["preview"]);
  const sight = await call("map_preview",{view:{mode:"sight",viewer:"preview"}});
  assert(sight.visible.includes("preview"));
  await call("map_preview",{view:{mode:"gm"}});
  await call("token_edit",{ops:[{op:"remove",id:"preview"}]});

  // Resize: exact shrink impact, a cropped map that validates, and undo back to 76 × 54.
  const impact = await call("map_inspect",{section:"resizeImpact",cols:60,rows:40});
  assert.deepEqual([impact.cols,impact.rows],[60,40]);
  assert(impact.tiles > 0 && impact.walls > 0,`shrink impact counts art and walls: ${JSON.stringify(impact)}`);
  await call("map_edit",{ops:[{op:"resize",cols:60,rows:40,crop:true}]});
  const cropped = await call("map_validate",{});
  assert(!(cropped.issues || []).some(i => i.severity === "error"),`cropped map validates: ${JSON.stringify(cropped.issues)}`);
  await call("history",{target:"map",op:"undo"});
  const back = await call("map_inspect");
  assert.deepEqual([back.cols,back.rows,back.walls],[76,54,before.walls]);
  await call("session",{reset:"map",discardDirty:true});
  console.log("MCP scifi: deck/layer usage, 110 explicit tile defaults, (49,13) stack + elevate, landing == paint, spawn, resize impact");
}

async function sheets(c, root) {
  const {call} = c;
  await call("sheet_open",{path:"kenney.webp"});
  assert.equal((await call("sheet_inspect",{section:"animations"})).run.count,10);
  assert.equal((await call("session")).sheetDirty,false);
  await refuse(c,"sheet_open",{path:"kenney.webp",quality:70,discardDirty:true});
  // A legacy PNG sheet converts once on open (dirty) with the same pixels as the committed sample.
  const legacy = await call("sheet_open",{path:"kenney.png",discardDirty:true});
  assert.equal(legacy.dirty,true);
  assert.equal((await call("sheet_inspect",{section:"animations"})).run.count,10);
  await call("sheet_export",{out:"exports/kenney-from-png.webp"});
  const fromPng = fs.readFileSync(path.join(root,"exports/kenney-from-png.webp"));
  assert(pixelChunks(fromPng).equals(pixelChunks(fs.readFileSync(path.join(root,"kenney.webp")))),
    "legacy PNG conversion matches isomap-convert pixels");
  assert.equal((await call("session")).sheetDirty,false);
  const raw = await call("sheet_open",{path:"raw.png"});
  assert.equal(raw.raw,true);
  assert((await call("sheet_detect",{candidateCount:3})).candidates.length>0);
  await refuse(c,"sheet_export",{out:"unsliced.webp"});
  const patch={frame:[32,48],frameGrid:{cols:2,rows:2,margin:[1,1],gap:[2,2]},anchor:[16,42],
    tile_size:128,facings:["se","nw"],animations:{idle:{start:0,count:2,fps:6,loop:true}}};
  const changed = await call("sheet_edit",{patch});
  assert.equal(changed.raw,false);
  await refuse(c,"sheet_edit",{patch:{frame:[100,500]}});
  assert.deepEqual((await call("sheet_inspect",{section:"metadata"})).anchor,[16,42]);
  await call("sheet_validate",{tileWidth:128});
  const view={width:384,height:240,guides:false,background:"black",zoom:2,facing:"se",frame:0};
  const preview = await call("sheet_preview",{view});
  assert.deepEqual(preview.anchor,[16,42]);
  const pose = opts=>capture(c,"sheet_capture",{view:opts},root);
  const a=await pose({}), b=await pose({frame:1}), contact=await pose({contact:true,zoom:1});
  const splat=await pose({condition:"splat",frame:0});
  assert(difference(a,splat)>1,"procedural bloodsplat condition renders distinct art");
  assert(at(a,192,115)[0]>210 && at(b,192,115)[1]>210,"scrubbing swaps the real sprite");
  const red=([r,g,b])=>r>200&&g<40&&b<60;
  const blue=([r,g,b])=>b>200&&g<140&&r<90;
  assert(count(contact,0,0,192,240,red)>400 && count(contact,192,0,384,240,blue)>400,"contact sheet must show both authored rows");
  await call("sheet_edit",{offset:[7,0]});
  const moved=await pose({});
  assert(red(at(a,175,106)) && !red(at(moved,175,106)) && red(at(moved,220,106)),"anchor offset projects 14 px to the right");
  await refuse(c,"sheet_export",{out:"kenney.webp",registerAs:"phantom"});
  const pending=await call("session");
  assert(pending.sheetDirty && !pending.library.includes("phantom"));
  await call("sheet_export",{out:"tuned.webp",registerAs:"red"});
  const tuned = fs.readFileSync(path.join(root,"tuned.webp"));
  assert.equal(meta(tuned,"ISOS").anchor[0],9);
  assert.equal((await call("session")).sheetDirty,false);
  assert.deepEqual((await call("sheet_open",{id:"red"})).anchor,[9,42]);
  assert.deepEqual((await call("sheet_open",{path:"tuned.webp"})).gap,[2,2]);
  // Re-export is byte-identical; a metadata edit rewrites ISOS only, never the pixels.
  await call("sheet_export",{out:"exports/tuned-again.webp"});
  assert(tuned.equals(fs.readFileSync(path.join(root,"exports/tuned-again.webp"))));
  await call("sheet_edit",{offset:[1,0]});
  await call("sheet_export",{out:"exports/tuned-moved.webp"});
  assert.deepEqual(changedChunks(tuned,fs.readFileSync(path.join(root,"exports/tuned-moved.webp"))),["ISOS"]);
  assert(chunks(tuned).every(c => c.fourcc !== "ISOM" && c.fourcc !== "ISOT"));
  await call("sheet_open",{path:"tuned.webp"});
}

async function pixels(c, root) {
  const {call}=c;
  await call("map_open",{path:"rig.zip",discardDirty:true});
  const view={width:768,height:512,fit:false,center:[4,3],zoom:1,mode:"gm",darkness:1,flicker:false};
  const camera=await call("map_preview",{view});
  assert.deepEqual(camera.camera,[64,224,1]);
  const render=(opts={},extra={})=>capture(c,"map_capture",{view:opts,...extra},root);
  const lit=await render({}, {out:"exports/shot.png"});
  await call("map_preview",{features:{lamp:false}});
  const dark=await render();
  // Cell (1,1) -> (320,96), clear of the deliberately oversized facade.
  const on=luma(mean(lit,320,96)),off=luma(mean(dark,320,96));
  assert(on>off+55,`feature must toggle real lamp radiance (on=${on}, off=${off})`);
  const marker=await render({overlays:["lights","grid","doors"]});
  assert(difference(dark,marker)>0.5,"authoring guides not rendered");
  await call("map_preview",{view:{globalLight:true},features:{lamp:true}});
  await call("token_import",{files:["kenney.webp","kenney.png"],names:["hero","legacy-hero"]});
  await call("token_edit",{ops:[
    {op:"add",id:"eye",value:{x:2,y:3,sheet:"hero",selected:true,sight:{range:10,angle:360}}},
    {op:"add",id:"other",value:{x:6,y:3,sheet:"red"}}]});
  const gm=await render({cutaway:false});
  const eyeX=256,eyeY=192;
  const cut=await render({cutaway:true});
  assert(difference(gm,cut,eyeX-48,eyeY-76,eyeX+48,eyeY+38)>2,"cutaway must expose selected test-token art");
  // The tuned sheet has an anchor displaced to x=9, so body lies at x=509..529, y=284..320.
  assert(at(gm,519,302)[0]>210,"the tuned sheet is visible at the projected cell");
  const closed=await call("map_preview",{view:{mode:"sight",viewer:"eye"},explore:true});
  assert.deepEqual(closed.visible,["eye"]);
  assert(closed.polygon.length>3);
  const blind=await render();
  assert(luma(mean(blind,519,302))<4,"the opposing token cannot shine through closed door");
  const open=await call("map_preview",{doors:{split:"open"}});
  assert(open.visible.includes("other"));
  const revealed=await render();
  assert(at(revealed,519,302)[0]>210,"opening door updates rendered LOS as well as the report");
  assert.equal((await call("map_inspect",{section:"preview"})).mode,"sight");
  await render({mode:"gm",width:1800,height:1200,fit:true},{inline:false,out:"exports/large.png"});
  assert.equal((await call("map_inspect",{section:"preview"})).mode,"sight","capture cannot alter editor view");
}

async function main() {
  const outer=fs.mkdtempSync(path.join(os.tmpdir(),"studio-mcp-"));
  const root=path.join(outer,"data");
  fs.mkdirSync(root);
  try {
    fixtures(root);
    const c=await connect(root);
    try {
      await wire(c);
      await negative(c,root,outer);
      await editAndBake(c,root);
      await scifi(c);
      await sheets(c,root);
      await pixels(c,root);
      assert.deepEqual([...c.ids].sort(),names.slice().sort());
      console.log("MCP all 24 tools passed; WebP-only saves (byte-identical re-export, ISOM/ISOS-only splices), "
        + "legacy .zip/.png converted once, tileset_export selector, v1 rejection + --upgrade-v1, semantic ops, "
        + "switches, IO confinement and PNG captures verified");
    } finally { await c.close(); }
    fs.unlinkSync(path.join(root,"exports/shot.png"));
    fs.unlinkSync(path.join(root,"exports/large.png"));
    const soft=await connect(root,{software:true,version:"2025-06-18"});
    try {
      await soft.call("sheet_open",{path:"tuned.webp"});
      await soft.call("sheet_export",{out:"soft.webp",registerAs:"red"});
      await pixels(soft,root);
      console.log("MCP Mesa software repeat passed");
    } finally { await soft.close(); }
    for (const version of ["2025-03-26","unknown"]) {
      const negotiated=await connect(root,{version});
      await negotiated.close();
    }
    const bare=await connect(root,{subcommand:"mcp"});
    try {
      assert.deepEqual(await bare.request("ping",{}),{});
    } finally { await bare.close(); }
  } finally { fs.rmSync(outer,{recursive:true,force:true}); }
}

if (import.meta.main) await main();
