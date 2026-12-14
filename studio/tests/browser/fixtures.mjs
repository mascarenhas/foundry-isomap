import { diamond, panelPng, png, v2Bundle, zip } from "../../../tests/lib/bundle.mjs";
import { file } from "./driver.mjs";

const stone = [110, 115, 121, 255], red = [230, 48, 32, 255], blue = [32, 96, 240, 255];
const cells = (cols, rows, tile) => Array.from({ length: rows * cols }, (_, i) => ({ tile, x: i % cols, y: Math.floor(i / cols) }));

export function room() {
  return file("Crossing.zip", v2Bundle({
    name: "Crossing", cols: 12, rows: 10,
    tiles: { ground: diamond(stone), high: diamond(red), canal: diamond(blue), wall: { png: panelPng(90, 108, [80, 160, 80, 255]), anchor: [45, 99] },
      shut: { png: panelPng(58, 66, [244, 140, 24, 255]), anchor: [29, 58] },
      pass: { png: panelPng(14, 66, [244, 140, 24, 255]), anchor: [7, 58] } },
    layers: [
      { name: "Stone", kind: "ground", tiles: cells(12, 10, "ground").filter(({ x, y }) => y !== 7 || x < 6 || x > 9) },
      { name: "Canal", kind: "ground", elevation: -0.5, tiles: [6, 7, 8, 9].map(x => ({ x, y: 7, tile: "canal" })) },
      { name: "Bridge", kind: "ground", elevation: 1, passUnder: true, surface: "deck", feature: "up",
        tiles: [6, 7, 8].map(x => ({ x, y: 7, tile: "high" })) },
      { name: "Wall art", kind: "upright", tiles: [{ tile: "wall", kind: "wall-s", x: 3, y: 5 }] },
    ],
    features: { up: { active: false } },
    doors: [{ id: "hatch", x: 8, y: 3, a: [7.5, 2.5], b: [7.5, 3.5], state: "secret", kind: "wall-e",
      tiles: { closed: "shut", open: "pass" } }],
    links: [{ from: [6, 7, "base"], to: [6, 7, "deck"], feature: "up" }],
    walls: [{ a: [5.5, -0.5], b: [5.5, 9.5], move: true, sight: true }],
    lights: [{ x: 2, y: 2, radius: 2, color: [1, 0.15, 0.12], flicker: false, halo: false,
      optics: { intensity: 1.25, angle: 110, direction: 0 } }],
    extra: { switches: [{ id: "lever", x: 3, y: 7, feature: "up" }, { id: "button", x: 4, y: 7, secretDoor: "hatch" }] },
  }));
}

export function legacyV1Map() {
  const floor = diamond(stone);
  const manifest = {
    format: "foundry-isomap", version: 1, name: "Legacy V1",
    grid: { cols: 4, rows: 4, cells: ["....", ".##.", ".##.", "...."] },
    projection: { tileWidth: 128, tileHeight: 64 },
    tiles: { floor: { image: "tiles/floor.png", anchor: [64, 32] } },
    layers: [{ name: "Floor", kind: "ground", tiles: [{ tile: "floor", x: 1, y: 1 }, { tile: "floor", x: 2, y: 1 }] }],
    walls: [], doors: [], lights: [],
  };
  return file("legacy-v1.zip", zip({
    "map.json": Buffer.from(JSON.stringify(manifest)),
    "tiles/floor.png": floor,
  }));
}

export function tileset(embedded, version = 2) {
  const meta = {
    format: "foundry-isomap-tileset",
    version,
    image: "two.png",
    tileWidth: 128,
    tileHeight: 64,
    tiles: ["brick", "wave"].map((name, i) => ({
      name,
      kind: "ground",
      category: "floor",
      terrain: name === "wave" ? "~" : "#",
      anchor: [64, 32],
      ...(embedded ? { cell: [i, 0] } : { rect: [i * 130, 0, 128, 64] }),
    })),
  };
  if (embedded) meta.grid = { frame: [128, 64], gap: [2, 0] };
  const json = JSON.stringify(meta);
  const image = png(258, 64, (x, y) => {
    const r = Math.abs((x % 130) + 0.5 - 64) / 64 + Math.abs(y + 0.5 - 32) / 32;
    return r <= 1 ? (x < 130 ? red : blue) : [0, 0, 0, 0];
  }, embedded ? { "isomap.tileset": json } : null);
  const files = [file("two.png", image)];
  if (!embedded) files.push(file("catalog.json", Buffer.from(json)));
  return files;
}

export function loose() {
  return [file("wave.png", diamond(blue)), file("brick.png", diamond(red))];
}

// Non-divisor widths/heights disambiguate the original pitch from tight frames.
export function strip(tagged) {
  const meta = {
    frame: [32, 48], anchor: [16, 48], tile_size: 72, facings: ["sw", "se", "nw", "ne"],
    frameGrid: { cols: 3, rows: 4, margin: [3, 4], gap: [5, 3] },
    animations: { idle: { start: 0, count: 3, fps: 6, loop: true }, rune: { start: 1, count: 2, fps: 4 } },
  };
  const data = { Credit: "Unchanged raw art" };
  if (tagged) data.isomap = JSON.stringify(meta);
  return file(tagged ? "rune.png" : "Loose hero.png", png(113, 211, (x, y) => {
    x -= 3; y -= 4;
    if (x < 0 || y < 0 || x >= 106 || y >= 201 || x % 37 >= 32 || y % 51 >= 48) return [100, 190, 230, 0];
    const color = [red, blue, [45, 210, 86, 255]][Math.floor(x / 37)];
    return [color[0], color[1] + 10 * Math.floor(y / 51), color[2], x % 37 === 0 ? 80 : 255];
  }, data));
}
