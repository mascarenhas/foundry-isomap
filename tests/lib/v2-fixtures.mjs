// Composable synthetic v2 map bundle fixtures for Issue #2 (v0.3.0) acceptance tests.
// Every fixture is generated cleanly in memory (zero external/licensed assets) using bundle.mjs.
import zlib from "node:zlib";
import { diamond, diamondSized, panelPng, png, rectPng, v2Bundle } from "./bundle.mjs";

/** Fast solid-color RGBA PNG builder (copies one scanline instead of invoking a callback per pixel). */
function fastSolidPng(width, height, color, cornerAlphaDelta = 0) {
  const stride = width * 4 + 1;
  const row = Buffer.alloc(stride);
  for (let x = 0; x < width; x++) row.set(color, 1 + x * 4);
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) row.copy(raw, y * stride);
  if (cornerAlphaDelta) raw[4] = Math.max(0, Math.min(255, color[3] - cornerAlphaDelta));
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A uniformly lit floor, a pillar detour, a raised ledge and a sealed dark-to-the-viewer room. */
export function presenceFixture() {
  const cols = 18, rows = 14;
  const floor = Array.from({ length: cols * rows }, (_, i) => ({ x: i % cols, y: Math.floor(i / cols), tile: "floor" }));
  return v2Bundle({
    name: "Presence controls", cols, rows,
    cells: makeCells(cols, rows, (x, y) => {
      if (x >= 6 && x <= 9 && (y === 4 || y === 2)) return "_";
      return x === 6 && y === 6 ? "x" : "#";
    }),
    tiles: {
      floor: { png: diamond([92, 92, 92, 255]), anchor: [64, 32] },
      deck: { png: diamond([146, 139, 130, 255]), anchor: [64, 32] },
    },
    layers: [
      { name: "floor", kind: "ground", tiles: floor },
      { name: "deck", kind: "ground", passUnder: true, surface: "deck", elevation: 1,
        tiles: [6, 7, 8, 9].map(x => ({ x, y: 4, tile: "deck" })) },
    ],
    walls: [
      { a: [11.5, -0.5], b: [11.5, rows - 0.5], move: true, sight: true },
      // Only (8,11) is dark among the four cells touching (7.5,10.5).
      { a: [7.8, 10.8], b: [8.2, 10.8], move: false, sight: true },
      { a: [8.2, 10.8], b: [8.2, 11.2], move: false, sight: true },
      { a: [8.2, 11.2], b: [7.8, 11.2], move: false, sight: true },
      { a: [7.8, 11.2], b: [7.8, 10.8], move: false, sight: true },
    ],
  });
}

/** A switch, token and door can share (4, 4). The panel is mounted on an optional deck. */
export function switchFixture() {
  const cols = 12, rows = 10;
  const stone = diamond([102, 101, 99, 255]);
  const deck = diamond([160, 116, 60, 255]);
  const tokens = Array.from({ length: cols * rows }, (_, i) => ({ tile: "stone", x: i % cols, y: Math.floor(i / cols) }));
  const door = (id, x, state) => ({
    id, x, y: 4, kind: "wall-e", state, tiles: { closed: "closed", open: "open" },
    a: [x - 0.5, 3.65], b: [x - 0.5, 4.35],
  });
  return v2Bundle({
    name: "Switch controls", cols, rows,
    tiles: {
      stone: { png: stone, anchor: [64, 32] },
      deck: { png: deck, anchor: [64, 32] },
      closed: { png: panelPng(68, 70, [180, 100, 32, 255]), anchor: [34, 60] },
      open: { png: panelPng(14, 70, [80, 60, 30, 255]), anchor: [7, 60] },
    },
    layers: [
      { name: "floor", kind: "ground", tiles: tokens },
      { name: "gallery", kind: "ground", passUnder: true, surface: "deck", elevation: 1,
        feature: "lift", tiles: [{ x: 8, y: 6, tile: "deck" }] },
    ],
    features: { lift: { active: false, gmOnly: false }, bank: { active: false } },
    doors: [door("gate", 4, "closed"), door("vent", 8, "secret")],
    extra: { switches: [
      { id: "lever", x: 4, y: 4, feature: "lift" },
      { id: "floorLever", x: 3, y: 6, feature: "bank" },
      { id: "panel", x: 8, y: 6, surface: "deck", secretDoor: "vent" },
    ] },
  });
}

/** Builds an ASCII cell grid (`rows` strings of length `cols`) using a fill function `(x, y) => char`. */
function makeCells(cols, rows, cellAt) {
  const out = [];
  for (let y = 0; y < rows; y++) {
    let line = "";
    for (let x = 0; x < cols; x++) line += cellAt(x, y);
    out.push(line);
  }
  return out;
}

/**
 * Acceptance Matrix 1, 4, 7 — Multi-elevation stacked dungeon (`16 x 14`, `2 m/cell` friendly):
 * - Signed negative lake `~` (`z = -1.5`), deep cistern (`z = -2.5`) behind `z = 0` rim,
 *   raised dais (`z = +0.5`) behind tall foreground wall, `maxStep: 0.5` stepping stairs.
 * - Level `z = 0` water canal (`~`) vs longer dry north detour for water-cost vs swim routing.
 * - `passUnder: true` deck `"catwalk"` (`z = +1.5`) with hole at `(8, 6)` and 3-cell pylon ladder
 *   `links[]` at `(7, 5)` (`base` -1.5 <-> `catwalk` +1.5 = 6 m at 2 m/cell), plus 3rd band
 *   `"upperWalk"` (`z = +2.5`) at `(10..11, 5)` and elevated door `"catwalkDoor"` (`z = 1.5`).
 * - Open pit drops `_` at `(11, 6..7)`, `floor: false` decal (over dry cell and over `_` pit),
 *   low railing (`move: "walk", sight: false`) vs high wall (`move: true, sight: true`).
 * - Secret door (`blockMove: true, blockSight: false`), all 4 closed-door blocker combinations,
 *   elevated door, feature-gated door, and toggleable `features` (`bridgeSwitch` gmOnly:true,
 *   `bankPublic` gmOnly:false) swapping bridge `cellOverrides`, inverse sprites, walls, and lights.
 */
export function stackedDungeonFixture() {
  const cols = 16;
  const rows = 14;
  const cells = makeCells(cols, rows, (x, y) => {
    if (x === 0 || y === 0 || x === cols - 1 || y === rows - 1) return ".";
    // Shallow z=0 water canal at y=3, x=5..8 (north dry detour runs along y=1, x=4..9).
    if (y === 3 && x >= 5 && x <= 8) return "~";
    // Separator prop wall at y=2, x=5..8 so north dry route must detour around (4,1)..(9,1).
    if (y === 2 && x >= 5 && x <= 8) return "x";
    // Sunken water lake (z=-1.5) at x=7..10, y=5..7.
    if (x >= 7 && x <= 10 && y >= 5 && y <= 7) return "~";
    // Open pit drop (_) at x=11, y=6..7 ((11,6) bridged when feature `bridgeSwitch` is enabled).
    if (x === 11 && (y === 6 || y === 7)) return "_";
    return "#";
  });

  const floorTiles = [];
  const stepMinus05 = [];
  const stepMinus10 = [];
  const lakeTiles = [];
  const stepMinus20 = [];
  const cisternTiles = [];
  const daisTiles = [];
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 1; x < cols - 1; x++) {
      const ch = cells[y][x];
      if (ch === "." || ch === "_") continue;
      if (x === 2 && y === 4) {
        daisTiles.push({ x, y, tile: "dais" });
      } else if ((x === 5 && (y === 5 || y === 8)) || (x === 11 && y === 5)) {
        stepMinus05.push({ x, y, tile: "step" });
      } else if ((x === 6 && (y === 5 || y === 8)) || (x === 10 && y === 8)) {
        stepMinus10.push({ x, y, tile: "step" });
      } else if (x >= 7 && x <= 10 && y >= 5 && y <= 7) {
        lakeTiles.push({ x, y, tile: "water" });
      } else if (x === 7 && y === 9) {
        lakeTiles.push({ x, y, tile: "step" });
      } else if (x === 8 && y === 9) {
        stepMinus20.push({ x, y, tile: "step" });
      } else if ((x === 9 || x === 10) && (y === 9 || y === 10)) {
        cisternTiles.push({ x, y, tile: "cistern" });
      } else if (ch === "~") {
        floorTiles.push({ x, y, tile: "water" });
      } else {
        floorTiles.push({ x, y, tile: "stone" });
      }
    }
  }

  // Catwalk passUnder deck (z=+1.5) over x=6..11, y=5..7 with an explicit viewing hole at (8, 6).
  const catwalkTiles = [];
  for (let y = 5; y <= 7; y++) {
    for (let x = 6; x <= 11; x++) {
      if (x === 8 && y === 6) continue;
      catwalkTiles.push({ x, y, tile: "catwalk", terrain: "#" });
    }
  }
  // Third band (`upperWalk`, z=+2.5) stacked cleanly over `catwalk` at (10,5) and (11,5).
  const upperWalkTiles = [
    { x: 10, y: 5, tile: "upperDeck", terrain: "#" },
    { x: 11, y: 5, tile: "upperDeck", terrain: "#" },
  ];

  return v2Bundle({
    name: "Stacked Dungeon V2",
    cols,
    rows,
    maxStep: 0.5,
    tiles: {
      stone: { png: diamondSized(128, 64, [118, 114, 108, 255], [90, 86, 80, 255]), anchor: [64, 32] },
      water: { png: diamondSized(128, 64, [40, 115, 195, 255], [25, 85, 160, 255]), anchor: [64, 32] },
      step: { png: diamondSized(128, 64, [135, 125, 105, 255], [95, 85, 70, 255]), anchor: [64, 32] },
      dais: { png: diamondSized(128, 64, [175, 155, 115, 255], [130, 110, 80, 255]), anchor: [64, 32] },
      cistern: { png: diamondSized(128, 64, [75, 95, 110, 255], [50, 70, 85, 255]), anchor: [64, 32] },
      catwalk: { png: diamondSized(128, 64, [160, 120, 70, 255], [110, 78, 42, 255]), anchor: [64, 32] },
      upperDeck: { png: diamondSized(128, 64, [195, 175, 95, 255], [140, 120, 55, 255]), anchor: [64, 32] },
      bridge: { png: diamondSized(128, 64, [60, 210, 120, 255], [35, 155, 85, 255]), anchor: [64, 32] },
      decal: { png: rectPng(48, 24, [40, 210, 255, 220], 4), anchor: [24, 12] },
      tallWall: { png: panelPng(72, 168, [130, 125, 120, 255], { capColor: [170, 165, 160, 255] }), anchor: [36, 152] },
      rail: { png: panelPng(68, 44, [180, 140, 70, 255], { capColor: [220, 180, 95, 255] }), anchor: [34, 36] },
      rimWall: { png: panelPng(72, 148, [105, 110, 120, 255], { capColor: [145, 150, 160, 255] }), anchor: [36, 132] },
      doorClosed: { png: panelPng(68, 108, [145, 92, 48, 255], { capColor: [185, 130, 70, 255] }), anchor: [34, 96] },
      doorOpen: { png: panelPng(24, 108, [145, 92, 48, 255], { marginX: 2 }), anchor: [12, 96] },
      secretWall: { png: panelPng(68, 108, [130, 125, 120, 255], { capColor: [170, 165, 160, 255] }), anchor: [34, 96] },
      consoleOff: { png: panelPng(44, 64, [215, 45, 45, 255]), anchor: [22, 56] },
      consoleOn: { png: panelPng(44, 64, [40, 225, 90, 255]), anchor: [22, 56] },
    },
    cells,
    features: {
      bridgeSwitch: { active: false, gmOnly: true, label: "Retractable Bridge" },
      bankPublic: { active: true, gmOnly: false, label: "Public Bank" },
    },
    cellOverrides: [
      { x: 11, y: 6, terrain: "#", feature: "bridgeSwitch" },
      { x: 13, y: 4, terrain: "x", feature: "bankPublic" },
    ],
    links: [
      { from: [7, 5, "base"], to: [7, 5, "catwalk"] },
    ],
    layers: [
      { name: "cistern", kind: "ground", elevation: -2.5, tiles: cisternTiles },
      { name: "step-20", kind: "ground", elevation: -2.0, tiles: stepMinus20 },
      { name: "lake", kind: "ground", elevation: -1.5, tiles: lakeTiles },
      { name: "step-10", kind: "ground", elevation: -1.0, tiles: stepMinus10 },
      { name: "step-05", kind: "ground", elevation: -0.5, tiles: stepMinus05 },
      { name: "floor", kind: "ground", elevation: 0, tiles: floorTiles },
      { name: "dais", kind: "ground", elevation: 0.5, tiles: daisTiles },
      // Decorative ground decals (`floor: false`): draw art without creating walkable support on `_` pit.
      {
        name: "decals",
        kind: "ground",
        elevation: 0,
        floor: false,
        tiles: [
          { x: 2, y: 2, tile: "decal" },
          { x: 11, y: 7, tile: "decal" },
        ],
      },
      // Feature-gated retractable bridge floor tile over pit (11, 6).
      {
        name: "bridgeFloor",
        kind: "ground",
        elevation: 0,
        feature: "bridgeSwitch",
        tiles: [{ x: 11, y: 6, tile: "bridge" }],
      },
      // Lower passUnder deck first (`catwalk`, z=+1.5), then higher deck (`upperWalk`, z=+2.5).
      { name: "catwalk", kind: "ground", passUnder: true, surface: "catwalk", elevation: 1.5, tiles: catwalkTiles },
      { name: "upperWalk", kind: "ground", passUnder: true, surface: "upperWalk", elevation: 2.5, tiles: upperWalkTiles },
      // Base uprights: tall foreground wall in front of +0.5 dais, rim in front of -2.5 cistern,
      // low railing visual, and feature-swapped console sprites.
      {
        name: "baseUprights",
        kind: "upright",
        elevation: 0,
        tiles: [
          { x: 3, y: 5, kind: "wall-n", tile: "tallWall", cutaway: false },
          { x: 11, y: 12, kind: "wall-n", tile: "rimWall", cutaway: false },
          { x: 3, y: 7, kind: "wall-w", tile: "rail", cutaway: false },
          { x: 3, y: 8, kind: "wall-w", tile: "rail", cutaway: false },
          { x: 3, y: 10, kind: "wall-w", tile: "tallWall", cutaway: false },
          { x: 13, y: 3, kind: "prop", tile: "consoleOff", feature: "bridgeSwitch", invertFeature: true },
          { x: 13, y: 3, kind: "prop", tile: "consoleOn", feature: "bridgeSwitch" },
        ],
      },
      // Catwalk uprights (`surface: "catwalk"`, `cutaway: true`): base swimmer selection must never fade these.
      {
        name: "catwalkWalls",
        kind: "upright",
        surface: "catwalk",
        elevation: 1.5,
        tiles: [
          { x: 7, y: 6, kind: "wall-n", tile: "tallWall", cutaway: true },
          { x: 8, y: 5, kind: "wall-w", tile: "rail", cutaway: true },
        ],
      },
    ],
    walls: [
      // Low railing (`move: "walk", sight: false`): blocks walk & semi-ghost, passes fly & legal jump.
      { a: [3.5, 6.5], b: [3.5, 8.5], move: "walk", sight: false },
      // Contrasting high wall (`move: true, sight: true`).
      { a: [3.5, 9.5], b: [3.5, 10.5], move: true, sight: true },
      // Separator walls north and south of water canal so dry walk cannot cut diagonally across y=4 in 25 ft.
      { a: [4.5, 2.5], b: [8.5, 2.5], move: true, sight: false },
      { a: [4.5, 3.5], b: [8.5, 3.5], move: true, sight: false },
      // Feature-gated barrier that drops when `bridgeSwitch` activates (`invertFeature: true`).
      { a: [12.5, 5.5], b: [12.5, 6.5], move: true, sight: true, feature: "bridgeSwitch", invertFeature: true },
      // Partition along x=11.5 separating doors on east chamber.
      { a: [11.5, 3.5], b: [11.5, 3.72], move: true, sight: true },
      { a: [11.5, 4.28], b: [11.5, 4.5], move: true, sight: true },
      // Isolated 1-row booths for the 4 blocker-combo doors (`ironDoor` y=8, `grateDoor` y=9, `curtainDoor` y=10, `archDoor` y=11).
      { a: [11.5, 7.5], b: [11.5, 7.72], move: true, sight: true },
      { a: [11.5, 8.28], b: [11.5, 8.72], move: true, sight: true },
      { a: [11.5, 9.28], b: [11.5, 9.72], move: true, sight: true },
      { a: [11.5, 10.28], b: [11.5, 10.72], move: true, sight: true },
      { a: [11.5, 11.28], b: [11.5, 11.5], move: true, sight: true },
      { a: [11.5, 7.5], b: [15.0, 7.5], move: true, sight: true },
      { a: [11.5, 8.5], b: [15.0, 8.5], move: true, sight: true },
      { a: [11.5, 9.5], b: [15.0, 9.5], move: true, sight: true },
      { a: [11.5, 10.5], b: [15.0, 10.5], move: true, sight: true },
      { a: [11.5, 11.5], b: [15.0, 11.5], move: true, sight: true },
      // Catwalk-only railing wall scoped to `surface: "catwalk"`.
      { a: [6.5, 7.5], b: [9.5, 7.5], move: "walk", sight: false, surface: "catwalk" },
    ],
    doors: [
      {
        id: "secretDoor", x: 12, y: 4, kind: "wall-e", a: [11.5, 3.72], b: [11.5, 4.28],
        state: "secret", blockMove: true, blockSight: false,
        tiles: { closed: "secretWall", open: "doorOpen" }, cutaway: true,
      },
      {
        id: "ironDoor", x: 12, y: 8, kind: "wall-e", a: [11.5, 7.72], b: [11.5, 8.28],
        state: "closed", blockMove: true, blockSight: true,
        tiles: { closed: "doorClosed", open: "doorOpen" }, cutaway: true,
      },
      {
        id: "grateDoor", x: 12, y: 9, kind: "wall-e", a: [11.5, 8.72], b: [11.5, 9.28],
        state: "closed", blockMove: true, blockSight: false,
        tiles: { closed: "doorClosed", open: "doorOpen" }, cutaway: true,
      },
      {
        id: "curtainDoor", x: 12, y: 10, kind: "wall-e", a: [11.5, 9.72], b: [11.5, 10.28],
        state: "closed", blockMove: false, blockSight: true,
        tiles: { closed: "doorClosed", open: "doorOpen" }, cutaway: true,
      },
      {
        id: "archDoor", x: 12, y: 11, kind: "wall-e", a: [11.5, 10.72], b: [11.5, 11.28],
        state: "closed", blockMove: false, blockSight: false,
        tiles: { closed: "doorClosed", open: "doorOpen" }, cutaway: true,
      },
      {
        id: "catwalkDoor", x: 9, y: 5, kind: "wall-w", surface: "catwalk", elevation: 1.5,
        a: [9.5, 4.72], b: [9.5, 5.28], state: "closed", blockMove: true, blockSight: true,
        tiles: { closed: "doorClosed", open: "doorOpen" }, cutaway: true,
      },
      {
        id: "featureDoor", x: 13, y: 6, kind: "wall-n", feature: "bridgeSwitch",
        a: [12.72, 5.5], b: [13.28, 5.5], state: "closed", blockMove: true, blockSight: true,
        tiles: { closed: "doorClosed", open: "doorOpen" }, cutaway: true,
      },
    ],
    lights: [
      { x: 2.5, y: 4.5, height: 36, color: [1.0, 0.85, 0.65], radius: 6.0, flicker: false, halo: true },
      { x: 8.5, y: 6.0, height: 40, elevation: 1.5, surface: "catwalk", color: [0.95, 0.78, 0.55], radius: 5.5, flicker: false, halo: true },
      { x: 11.0, y: 6.0, height: 32, color: [0.25, 1.0, 0.45], radius: 4.5, flicker: false, halo: true, feature: "bridgeSwitch" },
    ],
  });
}

/**
 * Acceptance Matrix 2, 6 — Non-orthogonal bevels, custom spans (both endpoint orders + edge-on
 * `dx == dy`), `twoSided: true` partition between contrasting colored rooms, diagonal door,
 * `2x2` boulder with `footprint`/`sortLine`/`lightOffset`, and zero-offset corridor prop.
 */
export function geometryAndPropsFixture() {
  const cols = 14;
  const rows = 14;
  const cells = makeCells(cols, rows, (x, y) => {
    if (x === 0 || y === 0 || x === cols - 1 || y === rows - 1) return ".";
    if ((x === 3 || x === 4) && (y === 10 || y === 11)) return "x";
    return "#";
  });

  const floor = [];
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 1; x < cols - 1; x++) floor.push({ x, y, tile: "floor" });
  }

  return v2Bundle({
    name: "Geometry and Props V2",
    cols,
    rows,
    tiles: {
      floor: { png: diamond([120, 120, 124, 255]), anchor: [64, 32] },
      bevelWall: { png: panelPng(76, 108, [160, 155, 145, 255], { capColor: [200, 195, 185, 255] }), anchor: [38, 92] },
      partition: { png: panelPng(72, 112, [220, 220, 220, 255]), anchor: [36, 96] },
      diagClosed: { png: panelPng(72, 108, [170, 110, 60, 255], { capColor: [215, 160, 95, 255] }), anchor: [36, 92] },
      diagOpen: { png: panelPng(24, 108, [170, 110, 60, 255], { marginX: 2 }), anchor: [12, 92] },
      boulder: { png: panelPng(168, 128, [180, 175, 165, 255], { marginX: 10, topPad: 8, bottomPad: 8 }), anchor: [84, 96] },
      corridorProp: { png: panelPng(48, 84, [195, 190, 175, 255]), anchor: [24, 72] },
      sortCyan: { png: panelPng(72, 112, [20, 225, 240, 255]), anchor: [36, 96] },
    },
    cells,
    layers: [
      { name: "floor", kind: "ground", elevation: 0, tiles: floor },
      {
        name: "geometry",
        kind: "upright",
        elevation: 0,
        tiles: [
          // All 4 diagonal bevel shorthand kinds forming a tilted room.
          { x: 3, y: 3, kind: "wall-nw", tile: "bevelWall", cutaway: true },
          { x: 5, y: 3, kind: "wall-ne", tile: "bevelWall", cutaway: true },
          { x: 5, y: 5, kind: "wall-se", tile: "bevelWall", cutaway: true },
          { x: 3, y: 5, kind: "wall-sw", tile: "bevelWall", cutaway: true },
          // Custom NW bevel in both forward (A->B) and reversed (B->A) endpoint orders.
          { x: 3, y: 8, kind: "wall-custom", span: [[2.5, 8.0], [3.0, 7.5]], tile: "bevelWall", cutaway: true },
          { x: 7, y: 8, kind: "wall-custom", span: [[7.0, 7.5], [6.5, 8.0]], tile: "bevelWall", cutaway: true },
          // Edge-on wall (dx == dy, vanishing projected width) -> midpoint probe & depth fallback.
          { x: 10, y: 10, kind: "wall-custom", span: [[9.5, 9.5], [10.5, 10.5]], tile: "bevelWall", depth: 20.0, cutaway: false },
          // Two-sided interior partition (`twoSided: true`) + adjacent one-sided control wall.
          { x: 7, y: 4, kind: "wall-e", tile: "partition", twoSided: true, cutaway: false },
          { x: 7, y: 5, kind: "wall-e", tile: "partition", twoSided: false, cutaway: false },
          // 2x2 boulder (`footprint: [2, 2]`) lit outside its own sight box.
          { x: 3, y: 10, kind: "prop", tile: "boulder", footprint: [2, 2], cutaway: false },
          // Contrasting explicit `sortLine` controls on identical cyan panels (cutaway: false):
          // (9,11) sorts strictly IN FRONT of a token at (9,11); (11,11) sorts strictly BEHIND a token at (11,11).
          { x: 9, y: 11, kind: "prop", tile: "sortCyan", sortLine: [[8.5, 11.45], [10.5, 11.45]], cutaway: false },
          { x: 11, y: 11, kind: "prop", tile: "sortCyan", sortLine: [[10.5, 10.55], [12.5, 10.55]], cutaway: false },
          // Zero-offset corridor prop (`lightOffset: [0, 0]` stays on dark west side of wall x=11.5)
          // vs shifted-offset twin (`lightOffset: [0.8, 0.0]` probes bright east side of wall x=11.5).
          { x: 11, y: 5, kind: "prop", tile: "corridorProp", lightOffset: [0, 0], cutaway: false },
          { x: 11, y: 6, kind: "prop", tile: "corridorProp", lightOffset: [0.8, 0.0], cutaway: false },
        ],
      },
    ],
    walls: [
      // Full sight+move partition separating red west room from blue east room.
      { a: [6.5, 2.5], b: [6.5, 6.5], move: true, sight: true },
      // Sight+move box enclosing the 2x2 boulder at (3..4, 10..11).
      { a: [2.5, 9.5], b: [4.5, 9.5], move: true, sight: true },
      { a: [4.5, 9.5], b: [4.5, 11.5], move: true, sight: true },
      { a: [4.5, 11.5], b: [2.5, 11.5], move: true, sight: true },
      { a: [2.5, 11.5], b: [2.5, 9.5], move: true, sight: true },
      // Full sight+move wall separating dark west corridor props (11,5..6) from east lamp (12.2, 5.5).
      { a: [11.5, 3.5], b: [11.5, 7.5], move: true, sight: true },
    ],
    doors: [
      {
        id: "diagDoor", x: 4, y: 4, kind: "wall-nw", a: [3.5, 4.0], b: [4.0, 3.5],
        state: "closed", blockMove: true, blockSight: true, twoSided: true, cutaway: true,
        tiles: { closed: "diagClosed", open: "diagOpen" },
      },
    ],
    lights: [
      // Red light west of two-sided partition, blue light east of partition.
      { x: 5.0, y: 4.0, height: 36, color: [1.0, 0.15, 0.15], radius: 4.5, flicker: false, halo: false },
      { x: 9.0, y: 4.0, height: 36, color: [0.15, 0.3, 1.0], radius: 4.5, flicker: false, halo: false },
      // Light illuminating the 2x2 boulder from outside its sight box.
      { x: 6.0, y: 11.0, height: 36, color: [1.0, 0.95, 0.85], radius: 5.0, flicker: false, halo: false },
      // East-side lamp behind wall x=11.5 to contrast lightOffset:[0,0] (dark) vs [0.8,0] (bright).
      { x: 12.2, y: 5.5, height: 36, color: [1.0, 0.95, 0.85], radius: 3.0, flicker: false, halo: false },
    ],
  });
}

/**
 * Acceptance Matrix 3 — Emissive, `unlit`, premultiplied `additive` strips (half-alpha & tinted,
 * occluded by normal wall, negative controls behind sight wall & in BLANK), and per-light
 * `flicker` / `halo` / `haloRadius` controls.
 */
export function emissiveAndLightsFixture() {
  const cols = 14;
  const rows = 12;
  const cells = makeCells(cols, rows, (x, y) => (x === 0 || y === 0 || x === cols - 1 || y === rows - 1 ? "." : "#"));
  const floor = [];
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 1; x < cols - 1; x++) floor.push({ x, y, tile: "midFloor" });
  }

  return v2Bundle({
    name: "Emissive and Lights V2",
    cols,
    rows,
    features: {
      flickerTorch: { active: true, gmOnly: true, label: "Flickering Torch" },
    },
    tiles: {
      midFloor: { png: diamond([128, 128, 128, 255]), anchor: [64, 32] },
      beacon: { png: panelPng(48, 72, [220, 220, 220, 255]), anchor: [24, 60] },
      strip: { png: rectPng(72, 48, [255, 255, 255, 255], 4), anchor: [36, 40] },
      stripMid: { png: rectPng(72, 48, [180, 180, 180, 255], 4), anchor: [36, 40] },
      blockerWall: { png: panelPng(76, 120, [75, 75, 80, 255]), anchor: [38, 108] },
    },
    cells,
    layers: [
      { name: "floor", kind: "ground", elevation: 0, tiles: floor },
      // Layer-level `emissive: 0.8` overridden explicitly to `0` / `unlit: false` on placements.
      {
        name: "emissiveOverrides",
        kind: "upright",
        elevation: 0,
        emissive: 0.8,
        tiles: [
          { x: 2, y: 6, kind: "prop", tile: "beacon", emissive: 0 },
          { x: 2, y: 7, kind: "prop", tile: "beacon", unlit: false },
          { x: 3, y: 6, kind: "prop", tile: "beacon", emissive: 0.5 },
        ],
      },
      {
        name: "materials",
        kind: "upright",
        elevation: 0,
        tiles: [
          // Ordinary unlit-false control prop in dark west room.
          { x: 2, y: 4, kind: "prop", tile: "beacon" },
          // Unlit full-brightness beacon in dark west room.
          { x: 4, y: 4, kind: "prop", tile: "beacon", unlit: true },
          // Half-alpha additive white strip (brightens by ~half without dimming underlying gray).
          { x: 5, y: 4, kind: "prop", tile: "strip", blend: "additive", unlit: true, alpha: 0.5 },
          // Matched non-saturating additive pair (`alpha: 0.5` vs `alpha: 1.0`, sRGB 180) on unobstructed cells (4,8) & (4,7)
          // (keeping (4,6) clear because blockerWall at (5,7) projects directly over (4,6)!).
          { x: 4, y: 8, kind: "prop", tile: "stripMid", blend: "additive", unlit: true, alpha: 0.5 },
          { x: 4, y: 7, kind: "prop", tile: "stripMid", blend: "additive", unlit: true, alpha: 1.0 },
          // Tinted additive green strip, occluded in front by normal opaque wall at (5, 7).
          { x: 5, y: 6, kind: "prop", tile: "strip", blend: "additive", unlit: true, alpha: 0.75, tint: [0.2, 0.9, 0.3] },
          { x: 5, y: 7, kind: "wall-n", tile: "blockerWall", cutaway: false },
          // Negative controls behind closed sight wall (x = 6.5) in east room.
          { x: 9, y: 5, kind: "prop", tile: "beacon", unlit: true },
          { x: 9, y: 7, kind: "prop", tile: "strip", blend: "additive", unlit: true, alpha: 0.8, tint: [1.0, 0.3, 0.9] },
        ],
      },
    ],
    walls: [
      { a: [6.5, 0.5], b: [6.5, 11.5], move: true, sight: true },
    ],
    lights: [
      // Steady light with default halo (radius 1.0).
      { x: 8.0, y: 3.0, height: 36, color: [1.0, 0.9, 0.7], radius: 3.5, flicker: false, halo: true, haloRadius: 1.0 },
      // Steady light without halo (illuminates floor, zero glow billboard).
      { x: 11.0, y: 3.0, height: 36, color: [0.7, 0.9, 1.0], radius: 3.5, flicker: false, halo: false },
      // Steady light with 2.5x halo radius (larger halo billboard, same light reach).
      { x: 8.0, y: 8.0, height: 36, color: [1.0, 0.8, 0.5], radius: 3.5, flicker: false, halo: true, haloRadius: 2.5 },
      // Flickering neighbor (toggleable via `flickerTorch` feature).
      { x: 11.0, y: 8.0, height: 36, color: [1.0, 0.55, 0.25], radius: 3.5, flicker: true, halo: true, haloRadius: 1.0, feature: "flickerTorch" },
    ],
  });
}

/** Builds the padded asymmetric `200 x 120` shared tilesheet PNG with adjacent red/green rects. */
function buildSharedSheetPng() {
  return png(200, 120, (x, y) => {
    // Rect A [4, 4, 64, 64]: asymmetric left-heavy solid red L-pillar (x in 4..32 full height, 33..67 bottom strip).
    if (x >= 4 && x < 68 && y >= 4 && y < 68) {
      const lx = x - 4;
      const ly = y - 4;
      if (lx < 28 || ly >= 46) return [240, 25, 25, 255];
      return [0, 0, 0, 0];
    }
    // Rect B [68, 4, 64, 64]: directly adjacent contrasting solid green block (0 px source gap from Rect A!).
    if (x >= 68 && x < 132 && y >= 4 && y < 68) {
      return [25, 235, 45, 255];
    }
    // Rect C [4, 72, 64, 44]: door closed (warm amber).
    if (x >= 4 && x < 68 && y >= 72 && y < 116) {
      return [220, 145, 40, 255];
    }
    // Rect D [68, 72, 64, 44]: door open (bright cyan strip on left half).
    if (x >= 68 && x < 92 && y >= 72 && y < 116) {
      return [30, 220, 235, 255];
    }
    return [0, 0, 0, 0];
  });
}

/**
 * Acceptance Matrix 5 — Shared padded asymmetric tilesheet with adjacent contrasting red/green
 * rects, logical aliases, anchor shifts, XOR `flipX`, whole-image rect normalization, fractional
 * ground `offset`, layer/placement `alpha` & `tint`, and door alternate tiles.
 * Pass `{ extraAliases: true }` to add 4 extra aliases referencing the same physical rects.
 */
export function sharedTilesheetFixture({ extraAliases = false } = {}) {
  const cols = 10;
  const rows = 10;
  const cells = makeCells(cols, rows, (x, y) => (x === 0 || y === 0 || x === cols - 1 || y === rows - 1 ? "." : "#"));
  const floor = [];
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 1; x < cols - 1; x++) {
      floor.push({ x, y, tile: (x + y) % 2 === 0 ? "fullFloor" : "fullFloorRectAlias" });
    }
  }

  const sheetPng = buildSharedSheetPng();
  const floorPng = diamond([120, 120, 126, 255]);
  const tiles = {
    fullFloor: { image: "tiles/floor.png", anchor: [64, 32] },
    // Whole-image rect [0, 0, 128, 64] normalizes to the same physical slot as `fullFloor`.
    fullFloorRectAlias: { image: "tiles/floor.png", rect: [0, 0, 128, 64], anchor: [64, 32] },
    redBase: { image: "sheets/atlas.png", rect: [4, 4, 64, 64], anchor: [20, 56] },
    redAlias: { image: "sheets/atlas.png", rect: [4, 4, 64, 64], anchor: [44, 56] },
    redFlippedDef: { image: "sheets/atlas.png", rect: [4, 4, 64, 64], flipX: true, anchor: [44, 56] },
    greenTile: { image: "sheets/atlas.png", rect: [68, 4, 64, 64], anchor: [32, 56] },
    doorClosed: { image: "sheets/atlas.png", rect: [4, 72, 64, 44], anchor: [32, 40] },
    doorOpen: { image: "sheets/atlas.png", rect: [68, 72, 64, 44], anchor: [12, 40] },
  };
  if (extraAliases) {
    tiles.redAlias2 = { image: "sheets/atlas.png", rect: [4, 4, 64, 64], anchor: [16, 56] };
    tiles.redAlias3 = { image: "sheets/atlas.png", rect: [4, 4, 64, 64], flipX: true, anchor: [48, 56] };
    tiles.greenAlias2 = { image: "sheets/atlas.png", rect: [68, 4, 64, 64], anchor: [28, 56] };
    tiles.doorClosedAlias = { image: "sheets/atlas.png", rect: [4, 72, 64, 44], flipX: true, anchor: [32, 40] };
  }

  return v2Bundle({
    name: extraAliases ? "Shared Tilesheet V2 (Extra Aliases)" : "Shared Tilesheet V2",
    cols,
    rows,
    images: {
      "sheets/atlas.png": sheetPng,
      "tiles/floor.png": floorPng,
    },
    tiles,
    cells,
    layers: [
      { name: "floor", kind: "ground", elevation: 0, tiles: floor },
      {
        name: "props",
        kind: "upright",
        elevation: 0,
        alpha: 0.85,
        tint: [1.0, 0.85, 0.85],
        tiles: [
          // Unflipped asymmetric red L-pillar.
          { x: 2, y: 3, kind: "prop", tile: "redBase", cutaway: true, alpha: 1.0, tint: [1, 1, 1] },
          // Placement-flipped (XOR -> flipped once, anchor mirrored once).
          { x: 4, y: 3, kind: "prop", tile: "redBase", flipX: true, cutaway: true, alpha: 1.0, tint: [1, 1, 1] },
          // Definition-flipped (`flipX: true`) with explicit mirrored anchor.
          { x: 6, y: 3, kind: "prop", tile: "redFlippedDef", cutaway: true, alpha: 1.0, tint: [1, 1, 1] },
          // Definition-flipped XOR placement-flipped -> unflipped!
          { x: 2, y: 6, kind: "prop", tile: "redFlippedDef", flipX: true, cutaway: true, alpha: 1.0, tint: [1, 1, 1] },
          // Adjacent contrasting green rect with fractional ground offset [0.25, -0.25].
          { x: 4, y: 6, kind: "prop", tile: "greenTile", offset: [0.25, -0.25], alpha: 1.0, tint: [1, 1, 1] },
          // Layer alpha/tint overridden at placement level.
          { x: 6, y: 6, kind: "prop", tile: "greenTile", alpha: 0.5, tint: [0.5, 1.0, 0.5] },
          // Anchor-shifted alias reusing the same physical slot.
          { x: 7, y: 5, kind: "prop", tile: "redAlias", alpha: 1.0, tint: [1, 1, 1] },
        ],
      },
    ],
    doors: [
      {
        id: "sheetDoor", x: 5, y: 5, kind: "wall-e", a: [4.5, 4.72], b: [4.5, 5.28],
        state: "closed", blockMove: true, blockSight: true, cutaway: true,
        tiles: { closed: "doorClosed", open: "doorOpen" },
      },
    ],
  });
}

/**
 * Acceptance Matrix 5 / Validation — Targeted malformed v2 bundles (injected as data to assert
 * strict parser/loader rejection with offending key/rect/layer context).
 */
export function malformedV2Fixtures() {
  const baseFloor = diamond([120, 120, 120, 255]);
  const sheetPng = buildSharedSheetPng();
  const base4x4 = Array.from({ length: 4 }, () => "####");
  const fill4x4 = [];
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) fill4x4.push({ x, y, tile: "floor" });
  }

  return {
    badRect: v2Bundle({
      name: "Malformed Bad Rect",
      cols: 4, rows: 4,
      images: { "sheets/atlas.png": sheetPng },
      tiles: {
        floor: { png: baseFloor, anchor: [64, 32] },
        oobTile: { image: "sheets/atlas.png", rect: [160, 4, 64, 64], anchor: [32, 32] },
      },
      cells: base4x4,
      layers: [
        { kind: "ground", elevation: 0, tiles: fill4x4 },
        { kind: "upright", elevation: 0, tiles: [{ x: 1, y: 1, kind: "prop", tile: "oobTile" }] },
      ],
    }),
    unknownFeature: v2Bundle({
      name: "Malformed Unknown Feature",
      cols: 4, rows: 4,
      tiles: { floor: { png: baseFloor, anchor: [64, 32] } },
      cells: base4x4,
      features: { known: { active: true } },
      layers: [{ kind: "ground", elevation: 0, feature: "missingFeature", tiles: fill4x4 }],
    }),
    invertWithoutFeature: v2Bundle({
      name: "Malformed Invert Without Feature",
      cols: 4, rows: 4,
      tiles: { floor: { png: baseFloor, anchor: [64, 32] } },
      cells: base4x4,
      layers: [{ kind: "ground", elevation: 0, tiles: [{ x: 1, y: 1, tile: "floor", invertFeature: true }] }],
    }),
    unlitAndEmissive: v2Bundle({
      name: "Malformed Unlit And Emissive",
      cols: 4, rows: 4,
      tiles: { floor: { png: baseFloor, anchor: [64, 32] } },
      cells: base4x4,
      layers: [{ kind: "ground", elevation: 0, tiles: [{ x: 1, y: 1, tile: "floor", unlit: true, emissive: 0.5 }] }],
    }),
    degenerateWall: v2Bundle({
      name: "Malformed Degenerate Wall",
      cols: 4, rows: 4,
      tiles: { floor: { png: baseFloor, anchor: [64, 32] } },
      cells: base4x4,
      layers: [{ kind: "ground", elevation: 0, tiles: fill4x4 }],
      walls: [{ a: [2, 2], b: [2, 2], move: true, sight: true }],
    }),
    duplicateDoorId: v2Bundle({
      name: "Malformed Duplicate Door ID",
      cols: 4, rows: 4,
      tiles: {
        floor: { png: baseFloor, anchor: [64, 32] },
        d: { png: panelPng(48, 80, [150, 90, 50, 255]), anchor: [24, 72] },
      },
      cells: base4x4,
      layers: [{ kind: "ground", elevation: 0, tiles: fill4x4 }],
      doors: [
        { id: "dup", x: 1, y: 1, kind: "wall-e", a: [0.5, 0.7], b: [0.5, 1.3], state: "closed", tiles: { closed: "d", open: "d" } },
        { id: "dup", x: 2, y: 2, kind: "wall-e", a: [1.5, 1.7], b: [1.5, 2.3], state: "closed", tiles: { closed: "d", open: "d" } },
      ],
    }),
    badVersion: v2Bundle({
      name: "Malformed Version 3",
      version: 3,
      cols: 4, rows: 4,
      tiles: { floor: { png: baseFloor, anchor: [64, 32] } },
      cells: base4x4,
      layers: [{ kind: "ground", elevation: 0, tiles: fill4x4 }],
    }),
    conflictingSupportHeights: v2Bundle({
      name: "Malformed Conflicting Deck Height",
      cols: 4, rows: 4,
      tiles: { floor: { png: baseFloor, anchor: [64, 32] } },
      cells: base4x4,
      layers: [
        { kind: "ground", elevation: 0, tiles: fill4x4 },
        { kind: "ground", passUnder: true, surface: "badDeck", elevation: 0, tiles: [{ x: 1, y: 1, tile: "floor" }] },
      ],
    }),
    // 8 local features (>6): feasible gated base elevation 1.5 conflicts with deck at 1.0 (#136 #7).
    sevenFeatureConflict: v2Bundle({
      name: "Malformed 8-Feature Base-vs-Deck Conflict",
      cols: 4, rows: 4,
      tiles: { floor: { png: baseFloor, anchor: [64, 32] } },
      cells: base4x4,
      features: {
        f0: { active: false }, f1: { active: false }, f2: { active: false }, f3: { active: false },
        f4: { active: false }, f5: { active: false }, f6: { active: false }, f7: { active: false },
      },
      layers: [
        { kind: "ground", elevation: 0, tiles: fill4x4 },
        { kind: "ground", elevation: 0.1, feature: "f0", tiles: [{ x: 2, y: 2, tile: "floor" }] },
        { kind: "ground", elevation: 0.2, feature: "f1", tiles: [{ x: 2, y: 2, tile: "floor" }] },
        { kind: "ground", elevation: 0.3, feature: "f2", tiles: [{ x: 2, y: 2, tile: "floor" }] },
        { kind: "ground", elevation: 0.4, feature: "f3", tiles: [{ x: 2, y: 2, tile: "floor" }] },
        { kind: "ground", elevation: 0.5, feature: "f4", tiles: [{ x: 2, y: 2, tile: "floor" }] },
        { kind: "ground", elevation: 0.6, feature: "f5", tiles: [{ x: 2, y: 2, tile: "floor" }] },
        { kind: "ground", elevation: 1.5, feature: "f6", tiles: [{ x: 2, y: 2, tile: "floor" }] },
        { kind: "ground", passUnder: true, surface: "badDeck8", elevation: 1.0, feature: "f7", tiles: [{ x: 2, y: 2, tile: "floor" }] },
      ],
    }),
    // Oversized tileWidth/tileHeight rejected at parse/load before ring_image allocates (#136 #7).
    oversizedTileDims: v2Bundle({
      name: "Malformed Oversized Tile Dims",
      cols: 4, rows: 4,
      tileWidth: 1000000,
      tileHeight: 500000,
      tiles: { floor: { png: baseFloor, anchor: [64, 32] } },
      cells: base4x4,
      layers: [{ kind: "ground", elevation: 0, tiles: fill4x4 }],
    }),
  };
}

/**
 * Acceptance Matrix 8 — Large-map lighting scale & incremental invalidation stress fixture:
 * `76 x 54` dungeon grid with ~448 wall segments, 12 doors (including localized west sight+move
 * doors, a move-only door `door_move_only`, and remote east doors), and `lightCount` (`22`, `40`,
 * or `53`) mixed lights grouped into localized west and remote steady east clusters.
 */
export function largeMapStressFixture({ lightCount = 40 } = {}) {
  const cols = 76;
  const rows = 54;
  const cells = makeCells(cols, rows, (x, y) => (x === 0 || y === 0 || x === cols - 1 || y === rows - 1 ? "." : "#"));
  const floor = [];
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 1; x < cols - 1; x++) floor.push({ x, y, tile: (x + y) % 2 === 0 ? "floorA" : "floorB" });
  }

  // Partition into a 7 x 5 grid of rooms (10 x 10 cells each) + interior pillar segments (~448 walls).
  const walls = [];
  const uprights = [];
  const roomW = 10;
  const roomH = 10;
  const doorSlots = new Set([
    "v:10:6", "v:10:16", "v:20:6", "v:20:26", "v:30:16", "v:30:36",
    "v:40:6", "v:40:26", "v:50:16", "v:50:36", "v:60:6", "v:60:26",
  ]);

  // Vertical room dividers (x = 10, 20, 30, 40, 50, 60 -> 6 dividers * ~50 segments = ~300 walls).
  for (let gx = roomW; gx <= 60; gx += roomW) {
    for (let y = 1; y < rows - 1; y++) {
      const key = `v:${gx}:${y}`;
      if (doorSlots.has(key)) continue;
      // Leave periodic open hallways so rooms stay connected while wall count stays near ~448.
      if (y % roomH === 5) continue;
      walls.push({ a: [gx - 0.5, y - 0.5], b: [gx - 0.5, y + 0.5], move: true, sight: true });
    }
  }
  // Horizontal room dividers (y = 10, 20, 30, 40 -> segmented every 2 cells with corridor gaps).
  for (let gy = roomH; gy <= 40; gy += roomH) {
    for (let x = 1; x < cols - 1; x += 2) {
      if (x % roomW === 5 || x % roomW === 6) continue;
      const x1 = Math.min(x + 2, cols - 1);
      walls.push({ a: [x - 0.5, gy - 0.5], b: [x1 - 0.5, gy - 0.5], move: true, sight: true });
    }
  }
  // Add small sight pillars in room corners until we reach ~448 walls total.
  for (let ry = 0; ry < 5 && walls.length < 448; ry++) {
    for (let rx = 0; rx < 7 && walls.length < 448; rx++) {
      const px = rx * roomW + 4;
      const py = ry * roomH + 4;
      walls.push({ a: [px - 0.4, py - 0.4], b: [px + 0.4, py - 0.4], move: true, sight: true });
      if (walls.length < 448) {
        walls.push({ a: [px + 0.4, py - 0.4], b: [px + 0.4, py + 0.4], move: true, sight: true });
      }
      uprights.push({ x: px, y: py, kind: "pillar", tile: "pillar", cutaway: false });
    }
  }

  // 12 doors: localized west sight+move doors, a move-only door, mid doors, and far-east doors.
  const doorSpecs = [
    ["door_west_0", 10, 6, true, true],
    ["door_west_1", 10, 16, true, true],
    ["door_move_only", 20, 6, true, false],
    ["door_mid_0", 20, 26, true, true],
    ["door_mid_1", 30, 16, true, true],
    ["door_mid_2", 30, 36, true, true],
    ["door_mid_3", 40, 6, true, true],
    ["door_mid_4", 40, 26, true, true],
    ["door_mid_5", 50, 16, true, true],
    ["door_mid_6", 50, 36, true, true],
    ["door_east_0", 60, 6, true, true],
    ["door_east_1", 60, 26, true, true],
  ];
  const doors = doorSpecs.map(([id, x, y, blockMove, blockSight]) => ({
    id, x, y, kind: "wall-e", a: [x - 0.5, y - 0.3], b: [x - 0.5, y + 0.3],
    state: "closed", blockMove, blockSight, cutaway: true,
    tiles: { closed: "doorClosed", open: "doorOpen" },
  }));

  // Mixed lights: 3 localized near `door_west_0` (x=10, y=6), 3 remote steady lights in far-east
  // rooms (x >= 63, completely outside west doors' radii), plus remaining distributed across rooms.
  const lights = [
    { x: 8.0, y: 6.0, height: 36, color: [1.0, 0.72, 0.38], radius: 5.5, flicker: false, halo: true },
    { x: 12.0, y: 6.0, height: 36, color: [1.0, 0.72, 0.38], radius: 5.5, flicker: false, halo: true },
    { x: 10.0, y: 8.5, height: 36, color: [0.95, 0.85, 0.55], radius: 5.0, flicker: true, halo: true },
    // Remote far-east steady cluster (byte-stable when west doors toggle).
    { x: 65.0, y: 6.0, height: 36, color: [0.55, 0.85, 1.0], radius: 5.5, flicker: false, halo: true },
    { x: 68.0, y: 26.0, height: 36, color: [0.55, 0.85, 1.0], radius: 5.5, flicker: false, halo: true },
    { x: 68.0, y: 44.0, height: 36, color: [0.55, 0.85, 1.0], radius: 5.5, flicker: false, halo: false },
  ];
  let idx = 0;
  for (let ry = 0; ry < 5 && lights.length < lightCount; ry++) {
    for (let rx = 0; rx < 7 && lights.length < lightCount; rx++) {
      for (const [ox, oy] of [[5, 5], [7, 8]]) {
        if (lights.length >= lightCount) break;
        const lx = rx * roomW + ox;
        const ly = ry * roomH + oy;
        if (lx < 14 && ly < 11) continue;
        if (lx > 62 && (ly < 10 || (ly > 22 && ly < 30) || ly > 40)) continue;
        lights.push({
          x: lx, y: ly, height: 36,
          color: idx % 2 === 0 ? [1.0, 0.75, 0.42] : [0.7, 0.85, 1.0],
          radius: 5.0,
          flicker: idx % 3 === 0,
          halo: idx % 4 !== 0,
        });
        idx++;
      }
    }
  }

  return v2Bundle({
    name: `Large Stress V2 (${lightCount} lights)`,
    cols,
    rows,
    tiles: {
      floorA: { png: diamond([116, 112, 108, 255]), anchor: [64, 32] },
      floorB: { png: diamond([108, 106, 102, 255]), anchor: [64, 32] },
      pillar: { png: panelPng(44, 88, [135, 130, 125, 255]), anchor: [22, 76] },
      doorClosed: { png: panelPng(64, 104, [155, 100, 50, 255]), anchor: [32, 92] },
      doorOpen: { png: panelPng(20, 104, [155, 100, 50, 255], { marginX: 2 }), anchor: [10, 92] },
    },
    cells,
    layers: [
      { name: "floor", kind: "ground", elevation: 0, tiles: floor },
      { name: "pillars", kind: "upright", elevation: 0, tiles: uprights },
    ],
    walls,
    doors,
    lights,
  });
}

/**
 * Acceptance Matrix 8 — Tall door hover/click calibration fixture (`256 x 128` projection by
 * default, or `128 x 64` for paired calibration). Door leaf extends well above its threshold so
 * upper-panel hits verify height-scaled door sampling and transformed alpha/bounds picking.
 */
export function tallDoorFixture({ tileWidth = 256, tileHeight = 128 } = {}) {
  const cols = 8;
  const rows = 8;
  const cells = makeCells(cols, rows, (x, y) => (x === 0 || y === 0 || x === cols - 1 || y === rows - 1 ? "." : "#"));
  const floor = [];
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 1; x < cols - 1; x++) floor.push({ x, y, tile: "floor" });
  }
  const scale = tileWidth / 128;
  const doorW = Math.round(72 * scale);
  const doorH = Math.round(160 * scale);
  const openW = Math.round(24 * scale);

  return v2Bundle({
    name: `Tall Door Calibration (${tileWidth}x${tileHeight})`,
    cols,
    rows,
    tileWidth,
    tileHeight,
    tiles: {
      floor: { png: diamondSized(tileWidth, tileHeight, [118, 116, 112, 255]), anchor: [tileWidth / 2, tileHeight / 2] },
      doorClosed: { png: panelPng(doorW, doorH, [185, 95, 45, 255], { capColor: [245, 195, 80, 255] }), anchor: [doorW / 2, doorH - Math.round(16 * scale)] },
      doorOpen: { png: panelPng(openW, doorH, [185, 95, 45, 255], { marginX: 2 }), anchor: [openW / 2, doorH - Math.round(16 * scale)] },
    },
    cells,
    layers: [{ name: "floor", kind: "ground", elevation: 0, tiles: floor }],
    walls: [
      { a: [3.5, 0.5], b: [3.5, 3.65], move: true, sight: true },
      { a: [3.5, 4.35], b: [3.5, 7.5], move: true, sight: true },
    ],
    doors: [
      {
        id: "tallDoor", x: 4, y: 4, kind: "wall-e", a: [3.5, 3.65], b: [3.5, 4.35],
        state: "closed", blockMove: true, blockSight: true, cutaway: true,
        tiles: { closed: "doorClosed", open: "doorOpen" },
      },
    ],
    lights: [
      { x: 2.5, y: 4.0, height: 48 * scale, color: [1.0, 0.9, 0.75], radius: 5.0, flicker: false, halo: false },
    ],
  });
}

/**
 * Acceptance Matrix 8 — Five-level deep-mip last-row contrast fixture (`q = 16` width & height
 * alignment). Packs sharply contrasting pure red/green/blue/yellow tiles across multiple shelf
 * rows so adjacent last-row slots test zero mip bleed at 1/8 and 1/16 zoom and context recovery.
 * Pass `{ compactFallback: true }` to pack many large tiles that trigger progressive `16 -> 8 -> 4`
 * fallback when approaching the 8192 atlas ceiling.
 */
export function deepMipContrastFixture({ compactFallback = false } = {}) {
  const cols = 10;
  const rows = 10;
  const cells = makeCells(cols, rows, (x, y) => (x === 0 || y === 0 || x === cols - 1 || y === rows - 1 ? "." : "#"));
  const palette = [
    [255, 0, 0, 255],
    [0, 255, 0, 255],
    [0, 60, 255, 255],
    [255, 255, 0, 255],
  ];
  const tiles = {};
  const floor = [];

  if (compactFallback) {
    // 15 distinct 2040x1960 tiles:
    // - At q=16 (5 levels): slot_w = align(2040,16)+16 = 2064 -> only 3/row -> 5 rows * 1984 = 9920 > 8192 (fails q=16).
    // - At q=8  (4 levels): slot_w = align(2040,8)+8 = 2048 -> 4/row -> 4 rows * 1968 = 7872 <= 8192,
    //   leaving 2048px on row 4 + 320px vertical margin for floor + 32 pawns + ring (fits cleanly!).
    const w = 2040;
    const h = 1960;
    for (let i = 0; i < 15; i++) {
      const c = palette[i % palette.length];
      tiles[`big_${i}`] = {
        png: fastSolidPng(w, h, c, i % 3),
        anchor: [w / 2, h / 2],
      };
    }
    tiles.floor = { png: diamond([120, 120, 120, 255]), anchor: [64, 32] };
    for (let y = 1; y < rows - 1; y++) {
      for (let x = 1; x < cols - 1; x++) floor.push({ x, y, tile: "floor" });
    }
    return v2Bundle({
      name: "Deep Mip Compact Fallback V2",
      cols, rows, tiles, cells,
      layers: [{ name: "floor", kind: "ground", elevation: 0, tiles: floor }],
    });
  }

  // 96x96 map with 256x128 grid (`min_zoom ≈ 0.058 <= 0.0625` at 1440x900) so fit view genuinely
  // samples mip level 5 (1/16) and +3 notches (~0.10 in (0.0625, 0.125]) samples mip level 4 (1/8)!
  // Zero-padded names (`swatch_00..swatch_35`) keep `model.titan`'s lexicographic sort deterministic:
  // - `swatch_00..swatch_31` (32 × 256x128) + `ring` (256x128) sort first (height 128).
  // - 32 built-in pawns (104x108) sort second (height 108), ending on Row 6 at x = 1408 on width 2048.
  // - `swatch_32..swatch_33` (256x96 filler) fill the remainder of Row 6 (x = 1408, 1680).
  // - `swatch_34` (pure red, 256x96) and `swatch_35` (pure green, 256x96) are shorter than pawns (96 < 108)
  //   and lexicographically last, so they land deterministically as the SOLE TWO SLOTS on the VERY LAST
  //   shelf row (y = 976, x = 0 & 272) against the bottom edge of the 2048 x 1088 (non-PoT) atlas!
  const deepCols = 96;
  const deepRows = 96;
  const deepCells = makeCells(deepCols, deepRows, (x, y) =>
    (x === 0 || y === 0 || x === deepCols - 1 || y === deepRows - 1 ? "." : "#"));
  const swatchPngs = palette.map(c => diamondSized(256, 128, c, c));
  const pad2 = n => String(n).padStart(2, "0");
  for (let i = 0; i < 32; i++) {
    tiles[`swatch_${pad2(i)}`] = { png: swatchPngs[i % swatchPngs.length], anchor: [128, 64] };
  }
  tiles.swatch_32 = { png: fastSolidPng(256, 96, [0, 0, 240, 255]), anchor: [128, 48] };
  tiles.swatch_33 = { png: fastSolidPng(256, 96, [240, 220, 0, 255]), anchor: [128, 48] };
  tiles.swatch_34 = { png: fastSolidPng(256, 96, [240, 0, 0, 255]), anchor: [128, 48] };
  tiles.swatch_35 = { png: fastSolidPng(256, 96, [0, 240, 0, 255]), anchor: [128, 48] };
  for (let y = 1; y < deepRows - 1; y++) {
    for (let x = 1; x < deepCols - 1; x++) {
      let tile;
      if (x >= 14 && x <= 31 && y >= 14 && y <= 31) tile = "swatch_34";
      else if (x >= 38 && x <= 55 && y >= 14 && y <= 31) tile = "swatch_35";
      else if (x === 2 && y === 2) tile = "swatch_32";
      else if (x === 3 && y === 2) tile = "swatch_33";
      else tile = `swatch_${pad2(((y - 1) * (deepCols - 2) + (x - 1)) % 32)}`;
      floor.push({ x, y, tile });
    }
  }
  return v2Bundle({
    name: "Deep Mip Contrast V2",
    cols: deepCols, rows: deepRows, tileWidth: 256, tileHeight: 128, tiles, cells: deepCells,
    layers: [{ name: "floor", kind: "ground", elevation: 0, tiles: floor }],
  });
}

/**
 * Acceptance Matrix V1 — Paired legacy `version: 1` regression fixture verifying:
 * - Unknown `~` and `_` bytes in `cells` stay void (not water/pit).
 * - Signed visual-only `elevation` (-1.0 / +1.0) renders without creating multi-band supports.
 * - Unknown v2-looking keys (`maxStep`, `passUnder`, `features`, `twoSided`, `unlit`, `flicker`,
 *   `halo`) are safely ignored when `version: 1`.
 */
export function legacyV1RegressionFixture() {
  const cols = 10;
  const rows = 10;
  const cells = makeCells(cols, rows, (x, y) => {
    if (x === 0 || y === 0 || x === cols - 1 || y === rows - 1) return ".";
    if (x === 5 && y === 4) return "~";
    if (x === 6 && y === 4) return "_";
    return "#";
  });
  const floor = [];
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 1; x < cols - 1; x++) {
      if (cells[y][x] === "#") floor.push({ x, y, tile: "stone" });
    }
  }

  return v2Bundle({
    name: "Legacy V1 Regression",
    version: 1,
    cols,
    rows,
    tiles: {
      stone: { png: diamond([125, 120, 115, 255]), anchor: [64, 32] },
      accent: { png: diamond([85, 140, 180, 255]), anchor: [64, 32] },
      wall: { png: panelPng(68, 108, [140, 130, 120, 255]), anchor: [34, 96] },
      doorClosed: { png: panelPng(68, 108, [155, 95, 50, 255]), anchor: [34, 96] },
      doorOpen: { png: panelPng(24, 108, [155, 95, 50, 255], { marginX: 2 }), anchor: [12, 96] },
    },
    cells,
    layers: [
      { name: "floor", kind: "ground", elevation: 0, tiles: floor },
      { name: "lowVisual", kind: "ground", elevation: -1.0, tiles: [{ x: 3, y: 3, tile: "accent" }] },
      { name: "highVisual", kind: "ground", passUnder: true, elevation: 1.0, tiles: [{ x: 3, y: 6, tile: "accent" }] },
      { name: "upright", kind: "upright", elevation: 0, tiles: [{ x: 4, y: 5, kind: "wall-e", tile: "wall", twoSided: true, unlit: true }] },
    ],
    doors: [
      {
        id: "legacyDoor", x: 7, y: 5, kind: "wall-e", a: [6.5, 4.72], b: [6.5, 5.28],
        state: "closed", blockMove: false, blockSight: false,
        tiles: { closed: "doorClosed", open: "doorOpen" },
      },
    ],
    lights: [
      { x: 3.0, y: 5.0, height: 36, color: [1.0, 0.8, 0.5], radius: 4.0, flicker: false, halo: false },
    ],
    extra: {
      maxStep: 0.5,
      features: { ignored: { active: false } },
      switches: [{ id: "ignored", x: 7, y: 5, feature: "nonexistent" }],
    },
  });
}

/**
 * Code Review R1 (#136 #1 & #2) — Stacked SIGHT security, thin-beam `deck_overlaps`, partial
 * overhang template occlusion, mid-preview toggleable deck, mixed-viewer under-deck isolation,
 * and hidden-to-visible animated walk fixture (`15 x 10`).
 */
export function stackedSightSecurityFixture() {
  const cols = 15;
  const rows = 10;
  const cells = makeCells(cols, rows, (x, y) =>
    (x === 0 || y === 0 || x === cols - 1 || y === rows - 1 ? "." : "#"));
  const floor = [];
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 1; x < cols - 1; x++) floor.push({ x, y, tile: "stone" });
  }

  // 2-px vertical opaque beam slightly off-center (x=67..68) in a 128x64 transparent tile:
  // slips between coarse 5..16 point samples AND misses the exact cell center, proving conservative `deck_overlaps`.
  const thinBeamPng = png(128, 64, (x, y) => (x >= 67 && x <= 68 && y >= 2 && y < 62 ? [230, 170, 50, 255] : [0, 0, 0, 0]));
  // Half-cell opaque overhang covering ONLY left half (x < 54) of the diamond, leaving cell center (64,32) transparent!
  const halfOverhangPng = png(128, 64, (x, y) => {
    const u = Math.abs(x - 63.5) / 64 + Math.abs(y - 31.5) / 32;
    return (u <= 1 && x < 54) ? [190, 115, 55, 255] : [0, 0, 0, 0];
  });
  // Code Review R2 (#183 #1): 2x2 opaque tab strictly inside the east diamond tip at local [122,124)x[31,33)
  // (relative [58,60)x[-1,1) from anchor [64,32]), outside the old 10-strip inscribed half-span (55.65px)!
  const tipTabPng = png(128, 64, (x, y) => (x >= 122 && x < 124 && y >= 31 && y < 33 ? [230, 170, 50, 255] : [0, 0, 0, 0]));

  // At elevation: 1.0 (lift = +64 px), upper tile (ux, uy) projects PIXEL-FOR-PIXEL over base cell (ux - 1, uy - 1):
  // - Solid opaque deck across (5..6, 5..7) covers base (5,5) both in XY and exact screen projection (6,6) -> (5,5)!
  // - Isolated `thinBeam` at upper (7, 3) aligns over base (6, 2) with zero solid neighbors.
  // - Isolated `halfOverhang` at upper (9, 3) aligns over base (8, 2) covering its west half while leaving center clear.
  // - Isolated `tipTab` at upper (8, 2) aligns over base (7, 1) with ONLY a 2x2 tab at local [122,124)x[31,33).
  // - Open ring around upper (9, 6) leaves base (8, 5) genuinely open through the deck (positive hole control).
  const deckTiles = [
    { x: 5, y: 4, tile: "solidDeck", terrain: "#" },
    { x: 5, y: 5, tile: "solidDeck", terrain: "#" },
    { x: 6, y: 5, tile: "solidDeck", terrain: "#" },
    { x: 5, y: 6, tile: "solidDeck", terrain: "#" },
    { x: 6, y: 6, tile: "solidDeck", terrain: "#" },
    { x: 5, y: 7, tile: "solidDeck", terrain: "#" },
    { x: 6, y: 7, tile: "solidDeck", terrain: "#" },
    { x: 7, y: 3, tile: "thinBeam", terrain: "#" },
    { x: 9, y: 3, tile: "halfOverhang", terrain: "#" },
    { x: 8, y: 2, tile: "tipTab", terrain: "#" },
    // Open hole ring around (9, 6) (no tile at (9, 6) -> base (8, 5) is uncovered through hole).
    { x: 8, y: 6, tile: "solidDeck", terrain: "#" },
    { x: 9, y: 5, tile: "solidDeck", terrain: "#" },
    { x: 9, y: 7, tile: "solidDeck", terrain: "#" },
  ];

  return v2Bundle({
    name: "Stacked Sight Security V2",
    cols, rows,
    tiles: {
      stone: { png: diamondSized(128, 64, [115, 115, 120, 255], [85, 85, 90, 255]), anchor: [64, 32] },
      solidDeck: { png: diamondSized(128, 64, [170, 125, 70, 255], [125, 85, 45, 255]), anchor: [64, 32] },
      thinBeam: { png: thinBeamPng, anchor: [64, 32] },
      halfOverhang: { png: halfOverhangPng, anchor: [64, 32] },
      tipTab: { png: tipTabPng, anchor: [64, 32] },
      doorClosed: { png: panelPng(68, 108, [145, 92, 48, 255]), anchor: [34, 96] },
      doorOpen: { png: panelPng(24, 108, [145, 92, 48, 255], { marginX: 2 }), anchor: [12, 96] },
    },
    cells,
    features: {
      upperDeckOn: { active: true, gmOnly: true, label: "Upper Deck" },
    },
    links: [
      { from: [5, 4, "base"], to: [5, 4, "upper"] },
    ],
    layers: [
      { name: "floor", kind: "ground", elevation: 0, tiles: floor },
      { name: "upper", kind: "ground", passUnder: true, surface: "upper", elevation: 1.0, feature: "upperDeckOn", tiles: deckTiles },
    ],
    walls: [
      // Full wall along x=3.5 separating west behind-wall room (x=1..3) from east room (x=4..9), with sightDoor at y=7.
      { a: [3.5, 0.5], b: [3.5, 6.72], move: true, sight: true },
      { a: [3.5, 7.28], b: [3.5, 9.5], move: true, sight: true },
      // Sight-only curtain along x=9.5 (move:false, sight:true) for hidden-to-visible animated walks from x=13 -> x=7!
      { a: [9.5, 0.5], b: [9.5, 9.5], move: false, sight: true },
    ],
    doors: [
      {
        id: "sightDoor", x: 4, y: 7, kind: "wall-e", a: [3.5, 6.72], b: [3.5, 7.28],
        state: "closed", blockMove: true, blockSight: true,
        tiles: { closed: "doorClosed", open: "doorOpen" }, cutaway: true,
      },
    ],
    lights: [
      { x: 6.5, y: 5.0, height: 36, color: [1.0, 0.92, 0.8], radius: 7.5, flicker: false, halo: false },
      { x: 7.0, y: 2.5, height: 36, color: [1.0, 0.92, 0.8], radius: 5.0, flicker: false, halo: false },
      { x: 2.0, y: 5.0, height: 36, color: [1.0, 0.92, 0.8], radius: 4.5, flicker: false, halo: false },
    ],
  });
}

/**
 * Code Review R1 (#136 #5 & #6 + #137) — Routing & surface-input edge cases (`10 x 8`):
 * - Isolated raised tile `"loft"` at `(7, 2)` (`z = +1.5`) over `.` void (testing empty-space click
 *   below isolated raised tile does NOT fabricate support).
 * - Feature-switched `# -> .` cell at `(3, 3)` with adjacent `#` `(3, 2)`, adjacent `.` `(4, 3)`
 *   leading to `#` `(5, 3)`, and a vertical link `[3, 3, "base"] <-> [3, 3, "loft"]` (testing
 *   first-step escape vs void-to-void block vs link-from-void rejection + initial unsupported warn).
 * - 2x2 diagonal-only pinch `(1, 5) <-> (2, 4)` with `'x'` props at `(1, 4)` and `(3, 6)` (all four
 *   orthogonal 2x2 steps blocked by `.` border or `'x'` props, while diagonal NE passes via single
 *   `'x'` corner relaxation — testing live `astar_surface` negative-cache invalidation across
 *   `DIAG_ILLEGAL` -> `DIAG_ALTERNATING_1` on the same Map).
 */
export function routingEdgeCasesFixture() {
  const cols = 10;
  const rows = 8;
  const cells = makeCells(cols, rows, (x, y) => {
    if (x === 0 || y === 0 || x === cols - 1 || y === rows - 1) return ".";
    if (x === 7 && y === 2) return "."; // Empty void under isolated raised loft tile!
    if (x === 4) return "."; // Full void chasm along x=4 separating switchable (3,3) from east floor (5,3)
    if ((x === 1 && y === 4) || (x === 3 && y === 6)) return "x"; // Blocks all 4 orthogonal steps of 2x2 at (1,5)
    return "#";
  });
  const floor = [];
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 1; x < cols - 1; x++) {
      if (cells[y][x] !== ".") floor.push({ x, y, tile: "stone" });
    }
  }
  return v2Bundle({
    name: "Routing Edge Cases V2",
    cols, rows,
    tiles: {
      stone: { png: diamondSized(128, 64, [120, 120, 125, 255], [90, 90, 95, 255]), anchor: [64, 32] },
      loft: { png: diamondSized(128, 64, [185, 145, 75, 255], [140, 100, 45, 255]), anchor: [64, 32] },
    },
    cells,
    features: {
      vanishFloor: { active: true, gmOnly: true, label: "Floor Support" },
    },
    cellOverrides: [
      { x: 3, y: 3, terrain: ".", feature: "vanishFloor", invertFeature: true },
    ],
    links: [
      { from: [3, 3, "base"], to: [3, 3, "loft"] },
    ],
    layers: [
      { name: "floor", kind: "ground", elevation: 0, tiles: floor },
      {
        name: "loft", kind: "ground", passUnder: true, surface: "loft", elevation: 1.5,
        tiles: [
          { x: 3, y: 3, tile: "loft", terrain: "#" },
          { x: 7, y: 2, tile: "loft", terrain: "#" },
        ],
      },
    ],
  });
}

/**
 * Code Review R1/R2 (#136 #4, #183 #3) — Legacy v1 bundle containing BOTH literal `"isomap:enc:vault"`
 * and `"vault"`, a dotted ID (`"a.b"`), a >128-char ID, and `"goodLegacyDoor"` in one policy,
 * verifying zero key collision on raw `flags.foundry-isomap.doors` plus `doorsEncoded` round-trip.
 */
export function legacyV1BadDoorIdFixture() {
  const cols = 10;
  const rows = 10;
  const cells = makeCells(cols, rows, (x, y) => (x === 0 || y === 0 || x === cols - 1 || y === rows - 1 ? "." : "#"));
  const floor = [];
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 1; x < cols - 1; x++) floor.push({ x, y, tile: "stone" });
  }
  return v2Bundle({
    name: "Legacy V1 Bad Door IDs",
    version: 1,
    cols, rows,
    tiles: {
      stone: { png: diamond([120, 120, 120, 255]), anchor: [64, 32] },
      doorClosed: { png: panelPng(68, 108, [155, 95, 50, 255]), anchor: [34, 96] },
      doorOpen: { png: panelPng(24, 108, [155, 95, 50, 255], { marginX: 2 }), anchor: [12, 96] },
    },
    cells,
    layers: [{ name: "floor", kind: "ground", elevation: 0, tiles: floor }],
    doors: [
      {
        id: "isomap:enc:vault", x: 3, y: 3, kind: "wall-e", a: [2.5, 2.72], b: [2.5, 3.28],
        state: "closed", tiles: { closed: "doorClosed", open: "doorOpen" },
      },
      {
        id: "vault", x: 5, y: 3, kind: "wall-e", a: [4.5, 2.72], b: [4.5, 3.28],
        state: "closed", tiles: { closed: "doorClosed", open: "doorOpen" },
      },
      {
        id: "a.b", x: 3, y: 6, kind: "wall-e", a: [2.5, 5.72], b: [2.5, 6.28],
        state: "closed", tiles: { closed: "doorClosed", open: "doorOpen" },
      },
      {
        id: "d".repeat(140), x: 5, y: 6, kind: "wall-e", a: [4.5, 5.72], b: [4.5, 6.28],
        state: "closed", tiles: { closed: "doorClosed", open: "doorOpen" },
      },
      {
        id: "goodLegacyDoor", x: 7, y: 5, kind: "wall-e", a: [6.5, 4.72], b: [6.5, 5.28],
        state: "closed", tiles: { closed: "doorClosed", open: "doorOpen" },
      },
    ],
  });
}

