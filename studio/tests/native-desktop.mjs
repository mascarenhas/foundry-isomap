// Exercise the desktop executable as a user would. Keep the viewport lookup
// explicit: a crop of the chrome alone must not satisfy any of the assertions.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { diamond, v2Bundle } from "../../tests/lib/bundle.mjs";
import { decode, difference, mean, luma } from "../../tests/lib/png.mjs";
import { connect } from "./mcp.mjs";

const studio = path.resolve(process.env.STUDIO_BIN || "build/studio/native/isomap-editor");
const frame = { x: 268, y: 94, width: 852, height: 774 };
const cx = frame.x + frame.width / 2, cy = frame.y + frame.height / 2;
const large = 32 * 1024 * 1024;
const get = file => decode(fs.readFileSync(file));

function crop(im, box = frame) {
  const { x, y, width, height } = box;
  assert(x >= 0 && y >= 0 && x + width <= im.width && y + height <= im.height, "invalid desktop crop");
  const pixels = Buffer.alloc(width * height * 4);
  for (let i = 0; i < height; ++i) {
    const first = 4 * ((i + y) * im.width + x);
    im.pixels.copy(pixels, 4 * width * i, first, first + 4 * width);
  }
  return { pixels, width, height };
}

function screen(root, name, args) {
  const out = path.join(root, `${name}.png`);
  const env = { ...process.env, CUI_BACKEND: "headless", CUI_SCREENSHOT: out, CUI_SCREENSHOT_FRAMES: "10" };
  delete env.DISPLAY; delete env.WAYLAND_DISPLAY; delete env.CUI_RENDERER;
  const p = spawnSync(studio, args, { cwd: root, timeout: 30000, encoding: "utf8", env });
  assert.equal(p.status, 0, `${name}: ${p.error ?? p.signal ?? p.status} ${p.stdout}\n${p.stderr}`);
  const im = get(out);
  assert.deepEqual([im.width, im.height], [1440,900]);
  return crop(im);
}

async function headless(root) {
  const map = screen(root, "editor", ["--editor", "library.zip", "--token", "hero.png"]);
  const tuner = screen(root, "sheet", ["--tuner", "hero.png"]);
  const c = await connect(root);
  try {
    const view = { width: frame.width, height: frame.height };
    const grab = async name => {
      const response = await c.tool(name, { view });
      assert(!response.isError, response.content[0].text);
      return decode(Buffer.from(response.content[1].data, "base64"));
    };
    await c.call("map_open", { path: "library.zip" });
    const empty = await grab("map_capture");
    await c.call("token_import", { files: ["hero.png"] });
    const state = await c.call("token_edit", { ops: [
      {op: "add", id: "preview", value: { x: 5, y: 5, rotation: 270, sheet: "hero" }}
    ] });
    assert.deepEqual(state.visible, ["preview"]);
    const party = await grab("map_capture");
    await c.call("sheet_open", { id: "hero" });
    const still = await grab("sheet_capture");
    // Compare only pixels where the real selected frame changed the control map.
    // The overall similarity alone would miss an absent actor in a fit overview.
    let marks = 0, matched = 0;
    for (let i = 0; i < party.pixels.length; i += 4) {
      let signal = 0, delta = 0;
      for (let j = 0; j < 3; ++j) {
        signal += Math.abs(party.pixels[i+j] - empty.pixels[i+j]);
        delta += Math.abs(party.pixels[i+j] - map.pixels[i+j]);
      }
      if (signal > 35) { marks++; if (delta < 25) matched++; }
    }
    assert(marks > 35 && matched / marks > 0.8, `missing Kenney figure (${matched}/${marks} changed pixels)`);
    const cropDelta = (a,b) => difference(a,b,4,4,a.width-4,a.height-4);
    const mapDelta = cropDelta(map,party), sheetDelta = cropDelta(tuner,still);
    assert(mapDelta < 3, `software CUI map differs from identical MCP view by ${mapDelta}`);
    assert(sheetDelta < 3, `software CUI Tuner differs from MCP by ${sheetDelta}`);
    const pose = [frame.width / 2, frame.height * 0.64 - 36];
    assert(luma(mean(still, ...pose)) > 25 && luma(mean(tuner, ...pose)) > 25, "real Tuner sprite required");
    console.log(`Desktop software CUI parity: map Δ${mapDelta.toFixed(3)}, sheet Δ${sheetDelta.toFixed(3)}, figure ${matched}/${marks}`);
  } finally { await c.close(); }
}

const xd = (...args) => execFileSync("xdotool", args.map(String), { encoding: "utf8", timeout: 3500 }).trim();
const snap = id => decode(execFileSync("magick", ["import", "-window", id, "-depth", "8", "PNG32:-"],
  { timeout: 5000, maxBuffer: large }));

// A visible, private X11 workspace. This child is spawned only via xvfb-run.
async function interactive(root) {
  assert(process.env.DISPLAY, "Xvfb display missing");
  const app = spawn(studio, ["--editor", "brush.zip"], { cwd: root, stdio: ["ignore", "inherit", "inherit"] });
  const done = once(app, "close");
  let id;
  try {
    const until = async (desc, check, timeout = 8000) => {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        assert.equal(app.exitCode, null, `Studio exited before ${desc}`);
        const result = check();
        if (result) return result;
        await pause(85);
      }
      throw Error(`Timed out waiting for ${desc}`);
    };
    id = await until("Studio window", () => {
      const p = spawnSync("xdotool", ["search", "--onlyvisible", "--name", "Editor|Studio|Isometric"], {encoding:"utf8"});
      return p.status === 0 && p.stdout.trim().split("\n")[0];
    }, 18000);
    xd("windowfocus", "--sync", id);
    // XTest's default key duration can be shorter than one native CUI frame.
    // Keep modifiers down across the key edge, as a real chord would.
    const key = async name => {
      const keys = name.split("+");
      for (const k of keys) { xd("keydown",k); await pause(50); }
      for (const k of keys.reverse()) { xd("keyup",k); await pause(35); }
      await pause(110);
    };
    const move = (x, y) => xd("mousemove", "--window", id, x, y);
    const click = async (x, y) => {
      move(x, y); await pause(80);
      xd("mousedown",1); await pause(80); xd("mouseup",1); await pause(135);
    };
    const pick = async (keyName, file) => {
      await key(keyName);
      // No click: reopening a path field must focus it each time. Otherwise
      // the first "p" can change the tool instead of entering the filename.
      xd("type", "--clearmodifiers", "--delay", 35, path.join(root, file));
      await pause(160);
      await key("Return");
    };
    const viewport = () => crop(snap(id));
    // Cyan floor with exactly one unpainted center. No test-only UI data is consulted.
    const stone = ([r,g,b]) => b > 120 && g > 90 && r < 85;
    const center = im => mean(im, frame.width / 2, frame.height / 2, 6);
    const initial = await until("initial floor", () => {
      const image = viewport();
      return stone(mean(image,frame.width/2+90,frame.height/2)) && !stone(center(image)) && image;
    });
    move(cx,cy); xd("click", "--repeat", 3, "--delay", 90, 4);
    await pause(350);
    const zoomed = viewport();
    assert(difference(initial,zoomed)>3,"wheel zoom must change map pixels");
    move(cx,cy); xd("mousedown",2);
    try { for(let n=1;n<=8;n++){ move(cx+n*14,cy+n*6); await pause(38); } }
    finally { xd("mouseup",2); }
    await pause(180);
    assert(difference(zoomed,viewport())>3,"middle drag must pan the real map");
    await key("f");
    await until("Fit restores center",()=>!stone(center(viewport())));
    await key("b"); await click(cx,cy); move(160,70);
    await until("painted center",()=>stone(center(viewport())));
    await key("ctrl+z");
    await until("undo center",()=>!stone(center(viewport())));
    await key("ctrl+y");
    await until("redo center",()=>stone(center(viewport())));
    await key("i");
    // Painting already selected (4,4). Pick (6,2), watching the coordinate
    // values rather than the whole, mostly static, inspector background.
    const inspector = {x:1130,y:199,width:298,height:32};
    const before = crop(snap(id),inspector);
    await click(cx+178,cy);
    assert(difference(before,crop(snap(id),inspector))>0.2,"inspector did not respond to a picked cell");
    await key("ctrl+2");
    await until("Tuner mode",()=>/Tuner/.test(xd("getwindowname",id)));
    await pick("ctrl+shift+o", "hero.png");
    await until("Tuner art",()=>luma(mean(viewport(),frame.width/2,frame.height*0.64-36))>25);
    await key("ctrl+1");
    await until("Editor mode",()=>/Editor/.test(xd("getwindowname",id)) && stone(center(viewport())));
    await pick("ctrl+shift+s", "painted.zip");
    await until("new ZIP export",()=>fs.existsSync(path.join(root,"painted.zip")));
    await pick("ctrl+shift+o", "brush.zip");
    await until("original open",()=>!stone(center(viewport())));
    await pick("ctrl+shift+o", "painted.zip");
    await until("painted ZIP re-opened",()=>stone(center(viewport())));
    xd("windowsize","--sync",id,920,690);
    await until("responsive resize",()=>{ const image=snap(id); return image.width===920 && image.height===690; });
    await key("ctrl+q");
    const killer=setTimeout(()=>app.kill("SIGKILL"),5000);
    try { const [code,signal]=await done; assert.equal(code,0,`Studio close: ${signal}`); }
    finally { clearTimeout(killer); }
    console.log("Desktop Xvfb: zoom, pan, brush, undo, redo, inspector, Tuner, native path export/re-open, resize and exit passed");
  } catch (error) {
    if (id && app.exitCode === null && !app.signalCode) {
      fs.mkdirSync("build/verify", {recursive:true});
      fs.writeFileSync("build/verify/native-failure.png", execFileSync("magick", ["import", "-window", id, "-depth", "8", "PNG32:-"],
        { timeout: 5000, maxBuffer: large }));
    }
    throw error;
  } finally {
    if (app.exitCode === null && !app.signalCode) { app.kill("SIGKILL"); await done; }
  }
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "studio-x11-"));
  try {
    fs.copyFileSync("module/maps/arcane-library.zip",path.join(root,"library.zip"));
    fs.copyFileSync("module/tokens/kenney-adventurer.png",path.join(root,"hero.png"));
    const tiles=Array.from({length:81},(_,i)=>({tile:"cyan",x:i%9,y:Math.floor(i/9)})).filter(p=>p.x!==4||p.y!==4);
    fs.writeFileSync(path.join(root,"brush.zip"),v2Bundle({name:"Brush smoke",cols:9,rows:9,
      tiles:{cyan:diamond([24,204,240,255])},layers:[{kind:"ground",name:"Floor",tiles}],
      extra:{studio:{version:1,preview:{globalLight:true}}}}));
    await headless(root);
    const p=spawnSync("xvfb-run",["-a","-s","-screen 0 1680x1080x24 -noreset","env","CUI_BACKEND=x11","CUI_RENDERER=opengl",
      process.execPath,import.meta.filename,"--x11",root], {timeout:75000,stdio:"inherit"});
    assert.equal(p.status,0,`private X11 test exited ${p.error ?? p.signal ?? p.status}`);
    const c=await connect(root);
    try {
      await c.call("map_open",{path:"painted.zip"});
      const picked=await c.call("map_pick",{x:4,y:4,layer:0});
      assert.equal(picked.placements[0].value.tile,"cyan");
    } finally { await c.close(); }
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
}

if(process.argv[2]==="--x11") await interactive(process.argv[3]);
else await main();
