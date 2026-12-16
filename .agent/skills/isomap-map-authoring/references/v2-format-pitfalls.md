# Foundry-Isomap `version: 2` Format Reference & Authoring Pitfalls (`v0.3.0`–`v0.6.0`)

Code-verified technical contract for authoring strict `version: 2` isometric map bundles for `foundry-isomap` (`v0.3.0` through `v0.6.0`, Foundry VTT V14). Unlike `version: 1`'s lenient defaults, `version: 2` fails fast on schema, bounds, type, or surface-stacking errors.

The map schema version stays `2` across these releases. `switches[]` (`v0.3.4`), `lights[].optics` (`v0.4.0`), and the `studio` block with self-describing tilesets (`v0.5.0`), now carried in WebP (`v0.6.0`) are optional additions; [`switches-optics-tilesets-and-mcp.md`](switches-optics-tilesets-and-mcp.md) covers them in depth and this file lists the traps.

---

## 1. WebP Bundles, Shared Tilesheets, and Atlas Limits

| Asset | Supported / Rule | Hard Limit |
|---|---|---|
| `.isomap.webp` bundle | RIFF/WEBP cover + `ISOM` manifest + named `ISOF` entries | **64 MiB** whole file; **16 MiB** manifest; **64 MiB** per entry; **256 MiB** total decoded entries; **4,096** entries |
| Sheet / tile WebPs | Complete standalone WebP files stored verbatim in `ISOF` | **8,192 × 8,192** px max per side; **16,777,216** total pixels per image |
| Map grid | `grid: { cols, rows }` integers | `1..200` per side; `projection.tileWidth >= 8`, `tileHeight >= 4` |
| GPU map atlas (`pack_map`) | Unique `(image, normalized rect)` slots + 3 fallback sprites | `<= min(GPU max_texture_size, 8,192)` px per side (target `<= 4,096 × 4,096` for universal WebGL2 compatibility) |
| OPFS map cache (`v0.3.0+`) | Premultiplied RGBA8 base slots (raw or transparent-zero RLE) | **16 MiB** per cached map entry (`24 MiB` map partition) |

- **Sheet sizing tip:** A single `4096 × 4096` image hits the exact `16,777,216` px cap. Keep packed tilesheets under **`<= 4096 × 2048`** (`8.39M` px) and split into logical sheets such as `sheets/terrain.webp` and `sheets/props.webp`. The compiler stages PNG/ZIP intermediates privately, runs `isomap-convert --verify`, and extracts final sheets verbatim.
- **Deep mipmaps (v2):** `pack_map` builds up to **5 mip levels** (`1×` down to `0.0625×`) aligned to `q = 16 px` grid/gutters, automatically falling back to `q = 8` (4 levels) → `q = 4` (3 levels) only if needed to fit the GPU texture limit. Tight-crop every sprite sub-rect to opaque bounds so `q = 16` fits cleanly inside `4096 × 4096`.
- **Slot deduplication:** Every unique image path is decoded **once** per bundle. Multiple `tiles.<name>` entries sharing the same `(image, normalized rect)` share **one physical GPU atlas slot** (omitting `rect` normalizes to `[0, 0, img_w, img_h]`).
- **Embedded metadata (`v0.6.0`):** `ISOT` holds a UTF-8 `foundry-isomap-tileset` v2 manifest, at most **4 MiB** decoded, with no self-`image` fields. Token sheets use `ISOS` instead. Do not strip application chunks. Legacy PNG `tEXt`/`iTXt` tilesets and ZIP bundles remain readable, but new outputs are WebP.
- **Straight alpha, zeroed:** Every pixel with `alpha == 0` must have RGB `(0, 0, 0)`. AI image models return grey RGB under transparent pixels; resampling or mip generation drags it into edges as a pale fringe. The compiler zeroes it on load and on PNG pack before conversion. Lossy WebP decoding may reconstruct invisible RGB under zero alpha; this does not indicate contaminated input.

---

## 2. Native `2×` HiDPI (`256×128`) vs `1×` (`128×64`) Unit Scaling

Authoring at **`256×128`** natively matches `2×` (`tile_size: 256`) token spritesheets at 1:1 texel density with zero extra lightmap VRAM (ground lightmaps scale by `cols × rows`, independent of `tileWidth`/`tileHeight`) and zero Foundry Scene dimension changes (`scene.width = cols * grid.size`).

**CRITICAL — Which `map.json` fields scale `×2` vs stay `×1`:**

| Field | Engine Unit | `256×128` (`2×`) Action | Common Mistake |
|---|---|---|---|
| `projection.{tileWidth, tileHeight}` | Iso-px | **Scale `×2`** (`256, 128`) | — |
| `tiles.<name>.rect` `[x, y, w, h]` | Sheet px | **Scale `×2`** (crop natively from high-res art) | Downscaling to `1×` then upscaling |
| `tiles.<name>.anchor` `[ax, ay]` | Rect px (post-`flipX`!) | **Scale `×2`** (and double any manual anchor-shift offsets) | Forgetting to double anchor-shift constants |
| **`lights[].height`** | **RAW iso-px above `lift`** | **MUST scale `×2`!** (`yshift = lift + height`) | Leaving `1×` values (halos sink half-way down) |
| **`lights[].haloRadius`** | **Unitless multiplier** | **KEEP `×1`! DO NOT DOUBLE!** Engine auto-multiplies by `half_w / 64.0` (`2.0` at `256×128`) | Doubling `haloRadius` makes halos **`4×`** too large! |
| `lights[].{x, y, radius}` | Grid cells | **KEEP `×1`** | — |
| `elevation` (layers, tiles, doors, lights) | Signed grid cells | **KEEP `×1`** (`liftPx = elevation * tileHeight` auto-doubles) | Doubling `elevation` makes ceilings twice as tall |
| `maxStep`, `offset`, `lightOffset`, `span`, `sortLine`, `depth`, `footprint`, `walls[]`, `doors[].{a,b}`, `links[]`, `cellOverrides[]` | Grid cells | **KEEP `×1`** | Scaling cell-space coordinates |

All v2 runtime interactions (v2 door hover sampling, secret-door markers, deck occlusion bins, `EDGE = 0.1` cell wall light probes, token/bloodsplat scaling) adapt automatically to `half_w` and `half_h`.

> **Do not confuse `2×` HiDPI (`256×128`) with `2×` grid subdivision (`10 ft/sq → 5 ft/cell`).** `2×` HiDPI raises pixel density per cell without changing `cols`/`rows`, so `lights[].radius` stays `×1`. By contrast, converting a `10 ft/sq` overhead map or `.dd2vtt` to `5 ft/cell` combat scale (`extract_dd2vtt.py --subdivide 2`) **doubles `cols` and `rows`**, so `lights[].radius` and `optics.bright` MUST also scale `×2` (both are measured in cells), while vertical `elevation`, wall heights, and single-cell human props stay `1×`.

---

## 3. The Post-`flipX` `anchor` Trap & Placement Transforms

### Tile definitions (`tiles.<name>`)
```json
"wall_e": { "image": "sheets/terrain.webp", "rect": [0, 0, 170, 264], "anchor": [37.0, 243.0] },
"wall_s": { "image": "sheets/terrain.webp", "rect": [0, 0, 170, 264], "anchor": [133.0, 243.0], "flipX": true }
```
- **`anchor` on a tile definition is in the FINAL displayed rectangle (POST-`flipX`)!** The loader does **NOT** auto-mirror `tiles.<name>.anchor` when `tiles.<name>.flipX` is `true`.
- If the unflipped `rect` has width `W` and anchor `[ax, ay]`, a mirrored alias (`"flipX": true`) sharing that `rect` **must** author `"anchor": [W - ax, ay]` (e.g., `170 - 37 = 133`).

### Placement transforms (ground tiles, upright tiles, and door leaves)
- **`flipX`** (boolean, default `false`): **XORs** with `tiles.<name>.flipX` AND **automatically mirrors** the logical tile anchor (`ax → rect_w - ax`) once for that placement.
- **`offset`** (`[dx, dy]`, default `[0, 0]`): visual shift in **fractional ground cells** before projection (not pixels). Shifts the drawn sprite, shifts authored `span` / `sortLine` by `(+dx, +dy)`, and shifts default `depth` by `+ dx + dy`. Does **not** move logical cell coordinates, walkable supports, `walls[]`, or `doors[]`.

---

## 4. Multi-Elevation, Stacked `passUnder` Decks, `maxStep`, `links[]`, and Gaps

### Projection & signed elevation
```text
screen_x = (x - y) * tileWidth / 2
screen_y = (x + y) * tileHeight / 2 - elevation * tileHeight
```
`elevation` is a signed float in cells (e.g., on a `2 m/cell` map: `-2.5` = `-5 m` deep cistern, `-1.5` = `-3 m` sunken lake/chasm, `0.0` = main rooms, `+0.5` = `+1 m` raised dais).

### Stacked surface band invariants
1. **Band cap:** At most **4 bands** total: band `1` is always `"base"`, bands `2..4` are `passUnder` decks.
2. **Reserved name:** `"base"` cannot be used as `surface` on a `passUnder: true` layer (default deck name if omitted is `"deck"`).
3. **Vertical ordering:** Band ordinals are assigned in **first-seen authored layer order** among `passUnder: true` ground layers that define at least one `floor: true` tile. **Always author lower decks before higher decks in `layers[]`!**
4. **`floor: false` decals:** Flat visual overlays (ripples, caustics, scorch marks, laser beams, grates) that do not create or modify walkable support. May target `"base"` or any declared deck without setting `passUnder: true`. Conversely, `floor: true` on a deck **requires** `passUnder: true` on the layer.
5. **`terrain` field on ground layers/placements:** Valid values `"#"`, `"x"`, `"~"`, `"_"` (never `"."`). Allowed **ONLY** on `passUnder` deck support layers/placements (`band >= 2 && floor == true`); rejected on `"base"` or `floor: false`.
6. **Strict monotonic stacking (`validate_v2_surfaces`):** Exhaustively checked across all reachable feature truth combinations per cell:
   - At most **1 active `floor: true` support** per `(deck_band, x, y)` (mutually exclusive `feature` / `invertFeature` pairs are allowed).
   - At every `(x, y)` where multiple active bands overlap, elevations must be **strictly increasing**: `elev_lower + 1e-4 < elev_upper`.
   - **Bare base cell trap:** Any non-`.` cell in `cells` is ALWAYS active on `"base"` — and if it has no active `"base"` ground tile, its elevation defaults to **`0.0`**. Therefore, every `"base"` cell underneath a `0.0`-elevation deck must either be `.` void OR carry an active `"base"` ground tile with `elevation < 0` (e.g., water at `-1.5` or sunken pit at `-0.5`)!

### Zero-overlap room ↔ deck seam pattern
To connect a suspended bridge/catwalk deck seamlessly to main rooms at `elevation: 0.0` over a `-1.5` sunken lake/chasm:
- Place `"catwalk"` (`passUnder: true`, `elevation: 0.0`) strictly over `-1.5` lake cells (or `.` void), **never overlapping `0.0` `"base"` room cells** (which would fail `0.0 < 0.0`).
- End `"catwalk"` at the cardinal neighbor of the `"base"` room cell. Because `|0.0 - 0.0| = 0 <= maxStep (0.5)` and one band starts/ends at that boundary, walkers step seamlessly across `"base" ↔ "catwalk"`, while broken deck edges over the `-1.5` lake (`Δz = 1.5 > maxStep`) prevent accidental falls!

### Band scoping on walls, doors, lights, and uprights
- **`walls[]`:** Optional `"surface"` restricts **movement** blocking to that band only (e.g., `"surface": "catwalk", "move": "walk", "sight": false` keeps walkers on the bridge while swimmers pass freely underneath!). **`sight: true` ALWAYS projects across the entire Level regardless of `surface`.**
- **`doors[]`:** Optional `"surface"` (default `"base"`) and `"elevation"` (default `0.0`). Movement blocking is band-scoped; sight blocking is Level-wide. Always specify both `"surface"` and `"elevation"` on deck doors.
- **`lights[]`:** Optional `"surface"` (default `"base"`) and `"elevation"` (default `0.0`, lifts halo base). Ground lightmap is Level-wide XY; halo hides when **View Surface** hides that band.
- **`upright` layers/placements:** Sorted, drawn, and cutaway-faded strictly within their `"surface"` band (`base` draws completely before upper decks paint over it).

### `maxStep`, `links[]`, and deck gap behavior
- **`maxStep`** (top-level number, default `0.5` cells, `>= 0`): max automatic vertical step between adjacent cells. Automatic cross-band steps are cardinal-only (`|dx|+|dy| == 1`) and require a band boundary.
- **`links[]`:** Explicit bidirectional vertical connections (`{ "from": [x, y, "surface"], "to": [x, y, "surface"], "feature"?, "invertFeature"? }`; 2-element `[x, y]` defaults to `"base"`):
  - **Same-cell or cardinal neighbors ONLY (`|dx| + |dy| <= 1`)**; diagonal links and identical `(x, y, band)` endpoints are rejected.
  - Overrides `maxStep` only — still respects active supports, footprint standing, terrain legality, and walls/doors on both bands.
- **Deck gaps over `~` water or `_` pits:**
  - **Over swimmable `~` water (recommended):** **Omit** deck tiles in the open gap. Clicks reach the water below cleanly; `NORMAL`/`SEMI_GHOST` cannot fall (`Δz > maxStep`); `MOVE_JUMP` leaps across via lower non-void `~` fallback; `MOVE_FLY` crosses via height-ignoring cross-band step; `MOVE_SWIM` passes underneath. For a toggleable bridge, gate the bridge's `floor: true, terrain: "#"` deck tiles directly with `"feature"` (note: deck `cellOverrides` cannot create missing deck cells!).
  - **Over a dry chasm with no water below:** Put `_` (open drop) in `cells` on `"base"` (with a lower base elevation if a deck bridges over it, or use base `cellOverrides` flipping `_ → #` when bridged).
  - **Never use `.` (void)** in any gap tokens should `JUMP` or `FLY` across — `.` hard-blocks both!

### Terrain matrix (`cells` in v2 rejects any character outside these 5)

| Char | Meaning | Walk | Semi-Ghost | Swim | Fly | Jump | Blink |
|---|---|---|---|---|---|---|---|
| `#` | Walkable floor | Yes | Anchor | Yes | Full footprint | Land | Anchor |
| `x` | Occupied obstacle | No | Yes | No | Yes | Cross only | Yes |
| `~` | Water / hazard | Yes (`+8` A* penalty) | Yes (`+8` A* penalty) | Yes (normal) | Yes (normal) | Cross & land | Yes |
| `_` | Open drop / pit | No | No | No | Cross & hover | Cross only | Cross only |
| `.` | Void / outside map | No | No | No | No | No | Cross only |

---

## 5. Diagonal Bevels (`wall-nw/ne/se/sw`), `wall-custom`, and `flipX` Mirror Pairs

Bevel shorthand kinds use **standard grid cardinal edge midpoints**—`N=(x, y-0.5)`, `E=(x+0.5, y)`, `S=(x, y+0.5)`, `W=(x-0.5, y)`—independent of Kenney's orthogonal `S/E/N/W` edge suffixes:

| Kind | Ground Span (`A → B`) | `1×` (`128×64`) Screen Span | `2×` (`256×128`) Screen Span | Orientation & Mirror Pair |
|---|---|---|---|---|
| `wall-nw` | `(x-0.5, y) → (x, y-0.5)` (`W→N`) | `(-32, -16) → (+32, -16)` | `(-64, -32) → (+64, -32)` | **Pure horizontal (`0°`)**, back wall. Self-symmetric. |
| `wall-se` | `(x+0.5, y) → (x, y+0.5)` (`E→S`) | `(+32, +16) → (-32, +16)` | `(+64, +32) → (-64, +32)` | **Pure horizontal (`0°`)**, front wall. Back-wall linkers reuse `wall-nw` `rect` with `anchor_y - tileHeight/2`! |
| `wall-ne` | `(x, y-0.5) → (x+0.5, y)` (`N→E`) | `(+32, -16) → (+32, +16)` | `(+64, -32) → (+64, +32)` | **Pure vertical edge-on (`90°`)**, right side (`dx == dy` tie falls back to `depth`). |
| `wall-sw` | `(x, y+0.5) → (x-0.5, y)` (`S→W`) | `(-32, +16) → (-32, -16)` | `(-64, +32) → (-64, -32)` | **Zero-cost `flipX: true` mirror of `wall-ne`** (`anchor = [W - ax, ay]`). |

- **Midpoint bevels vs full-cell `wall-custom`:**
  - Midpoint bevels span half a cell diagonal (`0.5√2` cells) — ideal for single-cell organic corner chamfers (chaining them alternates `nw`/`se` or `ne`/`sw` across interior + exterior cells).
  - For **long straight 45° walls, octagonal/pentagonal rooms, and clean joins to orthogonal corners with zero exterior void tiles**, use **`wall-custom`** full-cell corner-to-corner spans:
    - Horizontal `L → R`: `span: [[x - 0.5, y + 0.5], [x + 0.5, y - 0.5]]` (`128 px` @ `1×`, `256 px` @ `2×`).
    - Vertical edge-on `T → B`: `span: [[x - 0.5, y - 0.5], [x + 0.5, y + 0.5]]` (`64 px` V @ `1×`, `128 px` V @ `2×`); left side is a zero-cost `flipX: true` mirror of right side!
- **Reminder:** Neither bevel `kind` nor `wall-custom`'s `span` creates collision or sight walls — **always emit matching `walls[]` segments!** (Diagonal `walls[]` split cleanly against crossings.)

---

## 6. Two-Sided Partitions, Multi-Cell `footprint`, and `lightOffset`

- **`twoSided: true`** (uprights & doors, default `false`): Probes light on both `±normal` sides and chooses a single whole RGB sample where live LOS strictly outranks remembered-only fog. Enable on **every interior partition wall and interior door** between playable rooms so they never turn black when viewed from the back room.
- **`footprint: [w, h]`** (ONLY valid on `kind: "prop"` or `kind: "pillar"`): Positive integers from top-left `(x, y)` within grid bounds (`x + w <= cols`, `y + h <= rows`). Splits front sorting across both near edges and probes `0.1` cells outside each near face so enclosed large obstacles (boulders, machinery, statues) never self-shadow. Does not generate `x` cells or `walls[]`.
- **`sortLine: [[ax, ay], [bx, by]]`:** Overrides sorting boundary (shifted by `offset`, supersedes `footprint`) without changing default lighting baseline.
- **`lightOffset: [ox, oy]`:** Explicit cell-space probe shift; `[0, 0]` truly means zero shift (distinct from omitted legacy `[0.45, 0.45]` on props). Set `[0, 0]` on props standing flush beside a front wall so they probe inside their own room instead of across the wall.

---

### Upright draw order: pieces on one cell tie

Upright pieces are drawn in a stable sort by `(band, depth)`. Without `depth`, `span` or a multi-cell `footprint`, **every** piece on cell `(x, y)` has depth `x + y`: the wall on a back edge (`wall-s`, `wall-e`, `corner-s`), the prop standing on the cell, and the wall on a front edge (`wall-n`, `wall-w`, `corner-n`). They tie, and file order decides. Doors are appended after all layers, so a door is drawn last among its ties.

| Symptom in a capture | Cause | Fix |
|---|---|---|
| Furniture floats halfway up the outside of a building, or pokes through its front wall | The prop is listed after the front wall of its own cell | The compiler orders each upright layer back pieces, then props, then front pieces. Keep a room's walls and its furniture in **one** upright layer |
| Same, but walls and props are in different layers | Layer order breaks the tie the wrong way | Put the front walls in the later layer, or give them `"depth": x + y + 0.5` |
| A prop or smoke plume on a doorway cell is cut off by the door behind it | A back-edge door is drawn after everything else on its cell | Give the door `"depth": x + y - 0.5`, or keep the threshold cell clear |

`--validate-only` replays the sort and reports each case as an `upright draw-order fault` warning (`stats.uprightDrawOrderFaults`). A prop with its own `depth`, `sortLine`, `offset` or multi-cell `footprint` is taken as placed on purpose and is not judged. A hidden prop is correct: the wall in front of it fades when a selected token walks behind it (`cutaway: true`).

## 7. Materials, Per-Light Controls, and `v0.3.1` Lighting Notes

### Materials (ground & upright layers/placements, door leaves)
- **`unlit`** (bool) vs **`emissive`** (float `0..1`): `unlit: true` sets `emissive = 1.0`, `false` sets `0.0`. **NEVER specify both `unlit` and `emissive` on the same JSON object!** (A placement may override its layer's `unlit` with `emissive`, or vice versa.)
- **`blend`:** `"normal"` or `"additive"` (`ONE + ONE` premultiplied; never occludes tokens or writes stencil masks — ideal for lasers, energy arcs, holograms, glowing caustics).
- **`alpha`** (`0..1`), **`tint`** (`[r, g, b]` linear `0..1`): Placement values override layer values.
- **Fog privacy invariant:** Under Token Vision (`MODE_SIGHT`), `unlit`, `emissive`, and `"additive"` tiles are strictly masked by live `LOS` — they never leak through unseen or remembered fog.

### Per-light controls, soft-shadow budgets, and `v0.3.1` token lights
- **`flicker`** (bool, default `true`): Set **`false`** on all steady industrial/magical/laser lights (avoids unwanted flame wobble and avoids idle GPU wakeups when no active light flickers).
- **`halo`** (bool, default `true`): Set **`false`** on fill lights and strip-light rows.
- **`haloRadius`** (float `> 0`, default `1.0`): Scales halo billboard size only (auto-scaled by `half_w / 64.0` — never double for `2×`!).
- **`shape`:** Omitted or `"point"` only (`"segment"` is **rejected** — build laser/neon strips with steady `halo: false` point lights plus `"blend": "additive"` overlays).
- **Wall clearance (`LIGHT_SIZE = 0.28` cells):** Map lights are disc-sampled with radius `0.28` cells. Keep every map light at least **`>= 0.5` cells** (`>= 0.75` ideal where practical; compiler hard error `< 0.30`) away from sight-blocking walls and closed doors so penumbra disc samples never poke across a wall and leak light into an adjacent closed room!
- **Quality-scaled v2 soft-shadow budgets (`lighting.titan`):** `clamp(budget // max(1, authoredLights), 4, 16)`:
  - **Low (`budget = 256`):** 16 samples up to `16` lights (`8` at `32`).
  - **Medium — default (`budget = 480`):** full **16 samples up to `30` lights** (`12` at `40`).
  - **High (`budget = 640`):** full **16 samples up to `40` lights** (`12` at `53`).
  - **Target `<= 30` map lights** for max 16-sample penumbra softness even at default Medium quality (`<= 40` at High).
- **`v0.3.1` Dynamic Token Lights & GM Global Light:** `v0.3.1` renders `TokenDocument#light` (radius, soft shadows, directional cones, linear tint, darkness thresholds, fog exploration) and adds a client-local GM **Global Light** top-bar toggle (full illumination without mutating Scene darkness or Fog). Because tokens can now carry real dynamic torches/flashlights, resist over-lighting dark areas with excessive static map lights.
- **`v0.4.0` map-light `optics`:** `"optics": { "bright": 0..radius, "intensity": 0..16, "angle": (0, 360], "direction": degrees }`, all optional.
  - **`direction` is in grid coordinates, not screen angles:** `0` toward `+y` (screen down-left), `90` toward `−x` (up-left), `180` toward `−y` (up-right), `270` toward `+x` (down-right).
  - **There is no `rotation` or `attenuation` key.** Unknown keys are silently ignored by the engine, so a misspelt cone renders as a 360° light. The compiler warns on them.
  - `bright > radius`, `intensity > 16`, and `angle <= 0` are parse errors. `intensity: 0` is legal and turns the light off, halo included.
  - `optics` is never scaled for `2×`; only `height` is. A `0.3.4` client ignores `optics` entirely.
  - The Map Editor warns (`light_budget`) above `64` active lights; the soft-shadow budget still wants `<= 30`.

---

## 8. Secret Doors, `features`, and `cellOverrides`

- **Secret doors (`doors[].state: "secret"`):** While `"secret"`, renders `tiles.closed` (wall-blending art), hides all player hover/cursor/tooltip/listing affordances, and **ALWAYS blocks both movement and sight regardless of `blockMove`/`blockSight`**. Once a GM reveals it (`secret → closed`), authored `blockMove`/`blockSight` take effect (e.g., a concealed grate with `blockSight: false` admits light/vision once revealed). Only doors authored with initial `"state": "secret"` can be re-concealed.
- **Toggleable `features`:**
  ```json
  "features": {
    "bridge_north": { "active": false, "gmOnly": true, "label": "Extendable North Bridge" }
  }
  ```
  - **Key trap:** Initial state key is **`"active"`** (bool, default `true`), **NOT `"default"`**! Optional `"gmOnly"` (default `true`; all mutations still require GM) and plain-text `"label"`.
  - Any layer, placement, wall, door, light, link, or `cellOverrides` entry accepts `"feature"` and optional `"invertFeature": true` (requires `"feature"` on the same object). Layer gate and placement gate combine by logical **AND**.
- **`cellOverrides`:** Applied in declaration order (last active wins per `(surface, x, y)`). `"base"` allows `.#x~_`; decks allow `#x~_` only and **only modify cells where an active deck support already exists**.
- **In-world GM `switches[]` (`v0.3.4+`):**
  ```json
  "switches": [
    { "id": "winch", "x": 10, "y": 6, "feature": "bridge_north" },
    { "id": "ventPanel", "x": 8, "y": 5, "surface": "catwalk", "secretDoor": "vent" }
  ]
  ```
  - **`feature` on a switch is its target, not a gate.** A switch has no `invertFeature` and is never hidden by a feature.
  - **Exactly one target:** `feature` or `secretDoor`. `secretDoor` must name a door whose authored `state` is `"secret"`; a door that is merely `"locked"` is rejected.
  - **One switch per `(surface, x, y)`**, at most `256`, safe unique `id`. The id namespace is separate from doors, but reuse confuses the GM dialog; keep them distinct.
  - **Support must be possible:** `#`, `x`, or `~` on that surface (on a deck: a `floor: true` deck tile). Void and pits fail at load.
  - **Covered or colliding switches load but cannot be used:** a switch under an active upper deck needs the GM to select the lower plane, and a switch on a door's cell steals that door's `Alt` + left-click. The compiler rejects both.
  - A switch adds no art. Without a prop on the cell the GM has to hold `Alt` to find it.

---

## 9. Authoring Metadata (`studio`), Self-Describing Sheets & Painter's Order (`v0.5.0`)

- **`studio` is ignored by Foundry and read by the Map Editor.** `studio.version` is the settings schema (`2`), not the map version. A bundle without `studio` plays identically.
- **`studio.palette` keys must be defined tiles.** The editor's validator raises an error for a palette entry that names an unknown tile. `studio.tileDefaults` values must be objects in tileset v2 vocabulary (`category`, `floor`, `terrain`, `wall`, `door`, `prop`, `lights`, `toggle`, `label`, `tags`, `role`).
- **Runtime `tiles.<name>` stays lean:** only `image`, `rect`, `anchor`, `flipX`. Semantics never go there.
- **Door pairs and toggles resolve inside one tileset.** A closed leaf whose `pair` is on another sheet fails tileset import.
- **Tileset light `height` is in sheet pixels** at the tileset's own `tileWidth`; author at `1×` in `tile-manifest.json` and let the compiler scale it, exactly like plan lights.
- **Painter's order is file order.** Ground flats sort stably by `(band, floor before decal, lift)` and keep file order on ties. Keep every non-additive ground layer in `(x + y, y, x)` order (the compiler does) or the editor reports `painter_order`. Hand-editing a compiled `map.json` and appending tiles at the end of a layer reintroduces it.
- **Opening a bundle in the Map Editor adopts wall art onto its collision** when one wall placement's ground edge matches exactly one free `walls[]` segment within `1e-4` cells on the same surface and elevation. Merged collinear walls that span several cells are left free, which is fine.

---

## 10. Strict `version: 2` Preflight Validation Checklist

Validate all 11 rules in your map compiler before emitting the `.isomap.webp`:

1. **Top-level:** `format == "foundry-isomap"`, `version == 2` (exact int), `1 <= cols, rows <= 200`, `tileWidth >= 8`, `tileHeight >= 4`, finite `maxStep >= 0`, all numbers finite with `|v| <= 1e6`.
2. **Safe ASCII IDs:** Every `doors[].id`, `features` key, and `surface` name matches `^[A-Za-z0-9_-]{1,64}$`, excludes JS reserved names (`__proto__`, `prototype`, `constructor`, `toString`, `valueOf`, `hasOwnProperty`, `isPrototypeOf`, `propertyIsEnumerable`, `toLocaleString`, `__defineGetter__`, `__defineSetter__`, `__lookupGetter__`, `__lookupSetter__`) and Foundry V14 operators (`_del`, `_replace`, `ForcedDeletion`, `ForcedReplacement`), never uses `"base"` as a `passUnder` deck name, and has no duplicate `doors[].id`.
3. **Strict JSON types:** Exact JSON booleans (not `0`/`1`) and exact integers for `cols`, `rows`, `x`, `y`, `rect[]`, `footprint[]`.
4. **Tiles & images:** Every `tiles.<name>.image` names an image entry in the bundle, `<= 8192×8192` & `<= 16,777,216` px; every `rect` fits inside the sheet with `w >= 1, h >= 1`; every `tiles.<name>.anchor` is post-`flipX`.
5. **Cells & terrain:** `len(cells) == rows`, every row `len == cols`, every char strictly in `.#x~_`; `terrain` set only on deck supports (`band >= 2 && floor == true`) and strictly in `#x~_`.
6. **Bands & stacking:** `<= 4` total bands; lower decks authored before higher decks; `floor: true` on decks only inside `passUnder: true` layers; exhaustively across all reachable feature truth combinations per cell, `<= 1` active support per deck band and strict `elev_lower + 1e-4 < elev_upper` across overlapping active bands.
7. **Segments & footprints:** Every `wall-custom` upright has explicit `span`; every `walls[]`, `doors[]`, `span`, and `sortLine` segment has `len^2 > 1e-12`; `footprint: [w, h]` only on `prop`/`pillar` with `w >= 1, h >= 1, x+w <= cols, y+h <= rows`.
8. **Materials:** Never both `unlit` and `emissive` on the same JSON object; `blend` in `{"normal", "additive"}`; `alpha`, `emissive`, `tint[i]` in `[0, 1]`.
9. **Lights:** `radius > 0`, `haloRadius > 0`, `color[i] >= 0`, `shape` omitted or `"point"`, sight-wall clearance authored `>= 0.5` cells (`>= 0.75` ideal where practical; compiler hard error `< 0.30`, and `height` scaled `×2` on `256×128` maps while `haloRadius` stays `×1`); `optics` limited to `bright` (`0..radius`), `intensity` (`0..16`), `angle` (`(0, 360]`), `direction` (finite degrees).
10. **Features, overrides, links & switches:**
    - **10a Features:** No `invertFeature` without `feature`; all `feature` and `surface` references declared.
    - **10b `cellOverrides`:** In-bounds cell, declared surface, terrain legal for that surface.
    - **10c `links[]`:** Distinct in-bounds `(x, y, band)` endpoints with `|fx - tx| + |fy - ty| <= 1`.
    - **10d `switches[]`:** `<= 256`; safe unique `id`; integer in-grid cell; declared `surface`; unique `(surface, x, y)`; exactly one of `feature` (declared) or `secretDoor` (authored `"secret"`); possible support (`#`, `x`, `~`); no active upper deck over the cell; no door on the cell.
    - **Upright ties:** no `upright draw-order fault` warning: on every cell, back pieces are drawn before props and props before front pieces (see §6).
11. **Authoring metadata & sheets:** `studio.palette` keys are defined tiles; `studio.tileDefaults` and every embedded `ISOT` chunk use valid tileset v2 vocabulary with resolvable door pairs and toggles and each `rect` inside its sheet; non-additive ground layers have zero painter-order inversions; authored PNG sheets have zero RGB under `alpha == 0` before WebP conversion.
