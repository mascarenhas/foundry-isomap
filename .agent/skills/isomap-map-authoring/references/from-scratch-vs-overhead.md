# Map Architecture Guide: Overhead Conversion (Mode A) vs. From-Scratch Design (Mode B)

This guide covers how to turn either an existing overhead map (**Mode A**) or a pure textual
room key with rough room sizes and connections (**Mode B**) into a clean, playable, visually
seamless `foundry-isomap` **Map Format v2** blueprint (`grid-plan.json`, `tile-manifest.json`,
`layout-spec.md`) in **any tabletop RPG genre**.

---

## 1. Choosing Mode A vs. Mode B

| Aspect | Mode A — Overhead Map Conversion | Mode B — From-Scratch Keyed Design |
|---|---|---|
| **Inputs** | Existing overhead/VTT image or schematic + room key (optional GM marker map). | Textual room key + rough dimensions/shapes, elevation relationships, exits, traps, and hazards. |
| **Grid Sizing** | Measure pixels-per-cell directly from the reference image (`img_w / px_per_cell`, `img_h / px_per_cell`) + 1-cell solid void margin on all 4 sides. | Sum room footprints + corridor/vista buffers along a clean `70–140` cell canvas (or smaller `30–60` for compact encounters); keep `<= 200×200`. |
| **Primary Risk** | AI-reskin drift or schematic/key contradictions (hallucinated bridges, missing doors, wrong marker numbers). | Over-cramped rooms, accidental dead-ends, or diagonal sightlines blocked by unaligned rooms. |
| **Source of Truth** | **The room key overrides image quirks** whenever the visual reference disagrees on exits, gaps, or secrets. | **Playable spatial affordances** (token footprint fit, flanking lanes, sightlines, and encounter beats). |

Many real adventures blend both (for example, converting a rough napkin sketch via Mode A while
expanding individual chambers or adding hidden passages via Mode B).

---

## 2. Mode A — Converting an Existing Overhead Map

1. **Calibrate Combat Grid Scale First (`1 cell = 5 ft` or `1.5–2 m`):**
   - Measure the reference grid pitch AND check the room key's real-world square size (`5 ft`, `2 m`, or **`10 ft` OSR/Dungeondraft scale**).
   - **Never translate a `10 ft/square` (or `3–4 m/square`) overhead map 1:1 into isomap cells.** Every `foundry-isomap` cell is sized for a `1×1` Medium humanoid token (`5 ft` / `1.5–2 m`) and human-scale furniture/doors. A literal 1:1 translation of a `10 ft/sq` map crushes a `20×20 ft` guardhouse into `2×2` cells (barely fitting 4 tokens instead of 9–16), fills `30×20 ft` huts with two pieces of furniture, makes `2×2` Large creatures `20×20 ft`, and forces unnecessary half-cell wall snaps.
   - When the source map is `10 ft/square`, **subdivide 2×** (`1 source square = 2 × 2 isomap cells` at `5 ft/cell`; e.g., a `38×18` Dungeondraft `10 ft` map becomes `78×38` with a 1-cell border, comfortably under the `200×200` hard cap). Verify key distances against the room key: a `30 ft` hall spans `6` cells, a `20 ft` canal spans `4` cells, and a `10 ft` gate spans `2` cells.
   - **What scales `×2` vs. stays `1×` when subdividing a `10 ft/sq` source to `5 ft/cell`:**

     | Element | Action at `5 ft/cell` (`--subdivide 2`) | Why |
     |---|---|---|
     | Grid `(cols, rows)`, room interiors, corridors, canals, chasms, bridges, terraces | **Scale `×2`** | Real footage (`20×20 ft` = `4×4` cells, `30×20 ft` = `6×4` cells); Dungeondraft `0.5`-square walls land on exact integer cell edges. |
     | `lights[].{x, y, radius}` and `optics.bright` | **Scale `×2`** | Radii are measured in cells (`30 ft` torch = `6` cells, not `3`); wall clearance also doubles naturally. |
     | Genuinely oversized landmarks (`28 ft` glider, huge sacred tree, `20 ft` ritual circle, `10×10 ft` recessed pit) | **Scale via `derivedScaledProps` or split pieces** (`2×2`, `3×3`, `4×2`, etc.) | Standard `calibrate_base_tile` fits on a `512×512` `2×` canvas (max `256 px` at `1×`; anything larger triggers a calibration clipping warning). Use `tile-manifest.json`'s `derivedScaledProps` (`targetWidth1x`, `bottomInset1x`, `footprintOffsetY1x`, plus explicit `studio.tileDefaults`) to scale upright landmarks straight from `1024×1024` raw art, split large flat decals (`>256 px` `1×`) into seamless quadrants, and derive multi-cell pit edges (NW corner / N-wall / W-wall / flat floor) so interior walls do not cut across the pit. For exact registered placement inside the `512` canvas, pair explicit `expected1xSize`/`expected1xAnchor` with manifest `overrides: {"scale": 1.0, "dx": ...}`. |
     | Single doorways (`door_*`), human furniture & props (cots, chairs, tables, chests, cauldrons, braziers, torches, crates, pillars, shrubs) | **Keep `1×` (`1×1` cell = `5×5 ft`)** | Sprites are already human-proportioned; rooms gain realistic furniture spacing and walking lanes. Use a 2-cell opening (double-leaf pair or wide archway) for keyed `10 ft` gates. |
     | Vertical `elevation`, `maxStep`, wall heights (`176 px` ≈ 9 ft), rim skirts (`96 px` ≈ 5–6 ft) | **Keep `1×`** | Vertical elevation units are relative to human sprite height, not horizontal square width; existing wall/cliff/skirt sprites fit flush with zero gaps. |

   - Add a **1-cell solid void (`.`) border** around the entire map (`x = 0`, `x = cols-1`, `y = 0`, `y = rows-1`) so outer perimeter walls, overhangs, and camera bounds never clip.
2. **Audit Source Discrepancies Before Placing a Single Cell:**
   - Cross-check the player map, GM map, and text key side-by-side. List every discrepancy explicitly in `layout-spec.md` (e.g., missing secret passages concealed on the player map, decorative bridges that shouldn't exist, wrong lift/stair orientation, or missing keyed props).
   - **If the source is a Dungeondraft / Universal VTT export (`.dd2vtt`, `.uvtt`, `.df2vtt`), extract instead of measuring** (see "Extracting a `.dd2vtt` export" below).
3. **Orient for Maximum Isometric Readability:**
   - In `foundry-isomap`, ground `(x, y)` projects to `screen_x = (x - y) * half_w`, `screen_y = (x + y) * half_h`:
     - **`-y` (Map North, `S` edge)** = **upper-right back wall** (always faces the camera unobstructed).
     - **`-x` (Map West, `E` edge)** = **upper-left back wall** (always faces the camera unobstructed).
     - **`+y` (Map South, `N` edge)** = **lower-left front wall** (cutaway-fades when tokens walk behind it).
     - **`+x` (Map East, `W` edge)** = **lower-right front wall** (cutaway-fades when tokens walk behind it).
   - Standard `(x = East, y = South)` works naturally whenever showcase fixtures (altars, thrones, display cases, monitor banks, shop counters, boss arenas) line the northern/western back walls. If rotating `90°` puts far more showcase details on back walls (`-x`, `-y`), decide that **before** authoring coordinates.

### Extracting a `.dd2vtt` export (`scripts/extract_dd2vtt.py`)

A Universal VTT file is JSON with the overhead image (base64) plus the geometry the map maker already drew: `resolution` (`map_size` in grid squares, `pixels_per_grid`), `line_of_sight` polylines, `portals` (doors), `lights`, and `environment`. Reuse it rather than re-deriving walls from pixels.

```bash
# For 5 ft/sq (or 2 m/sq) source exports:
python3 .agent/skills/isomap-map-authoring/scripts/extract_dd2vtt.py maps/keep.dd2vtt \
  --out-dir <map-dir>/design/dd2vtt --overlay            # add --image to also dump the embedded PNG

# For 10 ft/sq (or 3-4 m/sq) source exports — ALWAYS subdivide 2x for 5 ft/cell combat scale:
python3 .agent/skills/isomap-map-authoring/scripts/extract_dd2vtt.py maps/keep_10ft.dd2vtt \
  --subdivide 2 --out-dir <map-dir>/design/dd2vtt --overlay
```

| Output | Use |
|---|---|
| `<stem>.overlay.png` | The overhead image under the **isomap** cell grid with cell indices on all four sides, walls in red (magenta when off a cell edge), portals in green, lights in yellow with their radius. Read this first: it is how you assign keyed areas to cells. |
| `<stem>.ascii.txt` | Edge map (`\|` `-` walls, `%` portals, `*` lights) and a one-character-per-cell region map; enclosed rooms get letters, open ground connected to the border is `.`. |
| `<stem>.cells.json` | Grid sizes, subdivision factor, the wall-phase vote, every wall, portal, and light in cell space with its source coordinates, enclosed regions with bounding boxes, and a `v2` block (`walls` merged collinearly, `doors` with `kind` / `x` / `y` / `a` / `b`, `lights` in linear RGB with `optics.intensity`). |

**Coordinate contract.** Universal VTT measures from the image's top-left corner, so square `(i, j)` spans `[i, i+1]`. An isomap cell is centred on integers and spans `±0.5`. With `--subdivide s` (`s = 1` for `5 ft/sq`, `s = 2` for `10 ft/sq`):

```text
iso = (dd − origin) * s + margin − 0.5 + shift        cell = floor((dd − origin) * s + shift) + margin
```

`--margin` (default `1`) is the void ring. `--subdivide` scales cols, rows, walls, portals, light positions, and light radii together. `--shift` moves the lattice by a fraction of a cell per axis.

**Why `--subdivide 2` and `--shift` matter.** Dungeondraft snaps to half-grid (`0.5` squares). On a `10 ft/sq` map, `--subdivide 2` turns every `0.5`-square wall directly into an exact integer cell edge (`0.5 * 2 = 1.0`), eliminating nearly all half-cell snaps while restoring true `5 ft` combat spacing. For `5 ft/sq` maps (`--subdivide 1`) where buildings still sit on half-squares, `--shift auto` (default) votes per axis by wall length and picks `0` or `0.5` so most walls land on edges. The JSON records `subdivide`, `alignment.wallPhaseVotes`, the on-edge fraction, and every wall and portal still off an edge.


Deciding what to do with off-edge geometry:

- **All buildings share one phase** → use the voted shift; everything aligns. Done.
- **Mixed phases** (common: some huts on the grid, some on the half-grid) → keep the voted shift and **snap each off-phase building by half a cell** toward the side that keeps its interior cell count and its door on a walkable cell. Record every snap in `layout-spec.md`. Half a cell is 2.5 ft at 5 ft per cell; nobody at the table can see it, and the alternative is wall art that floats beside its collision.
- **Quarter-grid or diagonal segments** (terrain edges, cliffs, a line down the middle of a two-panel image) → these are usually not buildings. Decide what each one means from the key: a cliff becomes an elevation change plus a `move: true, sight: false` barrier; a panel divider becomes void between two areas; a diagonal becomes `wall-custom` spans or `x` cells.
- **Portals** arrive with a v2 `kind` (`wall-e` for a vertical opening, `wall-s` for a horizontal one, `wall-custom` otherwise), a host `cell`, and `alongOffset` (how far the opening's centre is from the cell centre). Centre each door on its host cell edge (`alongOffset` → `0`) and rebuild the jambs with the `POST = 0.22` rule in §6. A portal wider than one cell becomes a double door or an open archway.
- **Lights** convert sRGB hex to linear RGB and `range` to `radius`. Universal VTT maps are usually exported with baked lighting, so treat the list as *where the designer wanted light*, then re-budget to 30 or fewer and move each one at least `0.5` cells clear of sight walls (`>= 0.75` ideal where practical; compiler hard error `< 0.30`).

The extractor gives geometry, not meaning. Elevation, water, pits, which regions are roofed, and what is a secret door all still come from the room key (**the key overrides the image**).

---

## 3. Mode B — Designing From Scratch From a Room Key & Rough Geometry

When starting only from a textual adventure key (e.g., *"1. Guardhouse 6×8m, south iron gate,
east spiral stairs down 3m to flooded cistern; 2. Flooded Crypt 14×10m with raised stone
walkway 2m above murky water..."*):

### Step 1: Build a Topology & Elevation Graph
List every keyed area as a node `{ id, name, rough_size_cells, shape, elevation_cells, band, light_mood }` and every connection as a typed edge:
- **Open passage / arch / stair / slope** (step `<= maxStep`)
- **Axis-aligned door** (`open`, `closed`, `locked`, or `secret`)
- **Vertical link** (ladder, rope, hoist, climbable pillar — requires `links[]`)
- **Traversable gap** (`4 m` jumpable break, `10 m` chasm/ferry, or dry `_` pit)
- **Sight-only opening** (window, portcullis, balcony overlook, open water vista — `move: true/"walk", sight: false`)

### Step 2: Apply Tabletop Tactical Sizing Benchmarks
- **Standard corridors:** `2` cells wide (`3–4 m` / `10 ft`) allow two `1×1` characters to pass or fight abreast; `3` cells allow flanking around cover.
- **Deliberate `1`-cell bottlenecks:** Reserve `1`-cell passages for air vents, crevices, narrow catwalks, and ledges — they naturally block `2×2` Large creatures while admitting `1×1` humanoids!
- **Combat chambers:** Aim for at least `6×6` cells for skirmishes, `8×8` to `12×12` for set-piece fights with central cover (`2×2` boulder/pillar/altar) and flanking loops.
- **Large (`2×2`) creature lairs:** Give at least `5×5` unobstructed `#` cells around any `2×2` token's spawn so it can maneuver without wedging into corners.
- **Circular / Octagonal / Pentagonal rooms:** Minimum radius **`3.0–4.5` cells** (`7×7` to `9×9` bounding box) gives crisp diagonal flanks with room for interior props and doorways.
- **Jaquaysing / Loops:** Prefer at least two routes between major zones (e.g., main guarded bridge + secret vent or swim-under waterway) so players' scouting and creative verticality pay off.

### Step 3: Macro Placement & Sightline Choreography
- Place the map's **central vista** (a subterranean lake, courtyard, canyon, atrium, or nave) dead-center so players glimpse distant objectives, hazards, and broken shortcuts across open space.
- Place tall, dramatic showcase rooms on the **upper back rim (`-x`, `-y`)** and foreground approach rooms/caves on **`+x`, `+y`**.
- Separate rooms that should **not** share sightlines by solid void (`.`) or sight-blocking terrain islands (at least `3–4` cells wide so dynamic light radii don't bleed through thin walls).

### Step 4: Validate with a Full ASCII Semantic Blueprint First
Before emitting JSON walls or layers, print a full `cols × rows` ASCII map showing every area ID, water `~`, void `.`, occupied prop `x`, open pit `_`, upper deck, and deployable bridge `=`. Visually check every single connection, gap width, and room proportion on the ASCII map — fixing a geometry mistake here takes 10 seconds instead of 20 minutes after placing lights and props.

---

## 4. Multi-Elevation & `passUnder` Band Architecture

### 4.1 Signed Elevation Ladder
In Map Format v2, `elevation` is a signed float in **cells** (`liftPx = elevation * tileHeight`). Pick clean, readable multiples of `0.25` or `0.5`:
- Deep shaft / crypt / cistern: **`-2.5`** (`-5 m` at `2 m/cell`)
- Sunken river / moat / lake / street level: **`-1.5`** (`-3 m`)
- Lower ledges / islets / sunken chambers: **`-1.0`** (`-2 m`)
- Main ground floor & suspended catwalks / bridges: **`0.0`** (`0 m`)
- Raised dais / upper terrace / mezzanine: **`+0.5`** (`+1 m`) or **`+1.5`** (`+3 m` if stacked over a `0.0` floor)

### 4.2 Eliminating Band-1 vs. Band-2 Painter's-Order Clipping (CRITICAL!)
`foundry-isomap` renders **all of Band 1 (`"base"`) completely before painting Band 2 (`passUnder` deck)**. That means any Band 2 sprite painted on cell `(x, y)` draws **on top of** any Band 1 wall, door, floor, or token whose screen pixels overlap it.

Because isometric depth grows toward `+x` (down-right) and `+y` (down-left):
- **Band 2 cleanly meets Band 1 with ZERO clipping** whenever Band 2 lies to the **`+x` (SE)** or **`+y` (SW)** of Band 1, OR whenever Band 1 lies far below Band 2 (e.g., a `-1.5` lake shoreline wall rising `88 px` at `1×` still tops out `8 px` below a `0.0` catwalk!).
- **Band 2 CLIPS Band 1** whenever a Band 2 catwalk approaches a **same-elevation (or higher) Band 1 enclosed room from `-x` (NW) or `-y` (NE)** — the catwalk's deck and girder skirt will paint directly over the room's back wall and doorway!
- **The Clean Architectural Fix:** Move any upper-tier enclosed room that connects directly to the `+x` or `+y` side of a Band 2 catwalk onto **Band 2** as well (leaving `.` void underneath it on Band 1 `"base"` so no phantom lower floor exists). Now the catwalk, the doorway, the room walls, and tokens on both sides share Band 2 and depth-sort **100% natively**, while Band 1 still owns the entire continuous lower basin (lake/river/alley/crypt) and all rooms to the north/west (`-x`, `-y`)!

### 4.3 Smooth Slopes, Broken Gaps & Shoreline Barriers
- **Slopes & ramps:** On flat floor tiles (no underside girder skirt), keep step increments to **`<= 0.25` cells** (`0.0 → -0.25 → -0.5`) so consecutive diamonds overlap smoothly without thin dark vertical slits. On skirted catwalks or stair tiles, steps up to `0.35–0.5` (`<= maxStep`) look solid.
- **Broken gaps over water (`~`) — Pattern A:** **Omit** the Band 2 deck tiles at the open gap cells so clicks pass cleanly to the `"base"` water below (`MOVE_JUMP` leaps across via lower `~`; `MOVE_FLY` crosses; `MOVE_WALK` is stopped by `Δz > maxStep`). Gate deployable bridge tiles (`floor: true, terrain: "#"`) directly with `"feature": "<bridge_id>"`. Never place `terrain: "_"` on a deck over `~` water (it intercepts clicks intended for swimmers below).
- **Dry chasms (no water underneath) — Pattern B:** Author `"_"` on Band 1 `"base"` (e.g., at `-0.5`, flanked by `"x"` rubble/cliff edges so walkers cannot sidestep it), and either deploy a feature-gated Band 2 bridge tile (`elevation: +0.25`, strictly `> -0.5`) OR flip Band 1 `_ → #` via `cellOverrides` + feature-gated base bridge tiles.
- **Under-deck shoreline barriers:** Where a Band 1 water basin ends underneath an overhead Band 2 bridge or room, emit the water-edge boundary wall with **`"surface": "base", "move": true, "sight": false`** (and omit tall opaque wall sprites across the crossing) so swimmers stay inside the water without blocking movement or sightlines on the bridge above.
- **Vertical `links[]`:** Every link must connect **the same cell across bands** (`[x, y, "base"] ↔ [x, y, "catwalk"]`) or **cardinal neighbors** (`|dx| + |dy| <= 1`). Always place a clear visual cue at every link endpoint (ladder, climbable pylon, hoist, rope, or hatch).

---

## 5. Non-Orthogonal Geometry: Octagons, Pentagons & Organic Caverns

### 5.1 Full-Cell `wall-custom` vs. Midpoint Bevels (`wall-nw/ne/se/sw`)
- **Full-cell `wall-custom` diagonals** span exact diamond corner-to-corner grid vertices (`(x±0.5, y±0.5)`):
  - **Horizontal `L → R`:** `span: [[x-0.5, y+0.5], [x+0.5, y-0.5]]` (`128 px` horizontal at `1×`; `256 px` at `2×`).
  - **Vertical edge-on `T → B`:** `span: [[x-0.5, y-0.5], [x+0.5, y+0.5]]` (`64 px` vertical at `1×`; `128 px` at `2×`; right-side and left-side faces are exact `flipX` mirror pairs!).
  - **Why use them for architectural rooms:** They join orthogonal `wall-s/e/n/w` walls and doors at **exact shared vertices with zero half-edge gaps**.
- **Midpoint bevels (`wall-nw`, `wall-ne`, `wall-se`, `wall-sw`)** span edge midpoint to edge midpoint (`64 px` H / `32 px` V at `1×`; `wall-ne` ↔ `wall-sw` is an exact `flipX` mirror pair). Because their endpoints sit at midpoints rather than corners, use them for **organic cavern corner chamfers** (backed by sealed outer corner walls so zero light leaks) or alternating `nw`+`se` diagonal chains.

### 5.2 Water-Tight Octagon & Polygon Construction Recipe
To build a clean circular/octagonal tower, rotunda, cistern, or pentagonal hall with zero stair-steps and zero light leaks:
1. Mark each diagonal perimeter cell with its mode (`LR_back`, `TB_right`, `LR_front`, `TB_left`) and set its terrain to `"x"` (so tokens stay cleanly inside the diagonal wall).
2. Instruct your orthogonal perimeter wall generator to **skip the 2 exterior edges replaced by each diagonal cell**:
   - `LR_back` (NW): replaces `S` and `E`
   - `TB_right` (NE): replaces `S` and `W`
   - `LR_front` (SE front cutaway): replaces `N` and `W`
   - `TB_left` (SW): replaces `N` and `E`
3. **Zero protruding exterior floor triangles:**
   - On **`LR_back`**: full floor diamonds work directly because the `88 px` back wall completely hides the upper exterior triangle (`L→T→R`).
   - On **`LR_front`**: omit the ground tile on the `LR_front` cell itself (keep the `wall-custom` upright and diagonal wall segment, and skip orthogonal walls on the interior side of that cell) so no exterior floor triangle pokes out in front of the cutaway wall!
   - On **`TB_right` / `TB_left`**: use zero-new-art `clipHalf(L)` / `clipHalf(R)` diamond-masked floor aliases (supported by `compile_isomap_v2.py`) so the interior half-diamond is 100% solid while the exterior half is cleanly transparent!
4. **Diagonal catwalk railings (`1→2`, diagonal spurs):** Place `catwalk_railing_LR` on `L→R` elbow cells and place `catwalk_railing_TB` / `catwalk_railing_TB_left` on the **outer-hull adjacent cells** outside a `T→B` diagonal walkway so railings hug the outer diamond hull without ever slicing across walkable floor tiles!
5. **Merge collinear walls:** After generating perimeter, diagonal, window, and railing segments, merge contiguous collinear segments sharing `(move, sight, surface, feature, invertFeature)` — this typically cuts total `walls[]` and sight-wall counts by 40–55%, keeping visibility polygons and soft shadows blazingly fast.

---

## 6. Doorway, Chokepoint & Sightline Hygiene

Keep every interactive door **axis-aligned (`wall-s` or `wall-e`)** with:
- Flanking door jamb wall segments of length **`POST = 0.22`** cells (open span `±0.28` around cell center — never overlapping the door's `a→b` segment!).
- Walkable `#` terrain on both sides of the threshold.
- **`twoSided: true`**, `cutaway: true`, and explicit **`surface`** + **`elevation`** matching the door's band.

### Five Doorway Bugs to Guard Against Automatically
1. **Same-edge structure overlap:** Never emit a wall or railing sprite on the same physical edge as a door on the same surface.
2. **Same-cell front-wall occlusion:** On an `E`-edge door at `(x, y)`, never place a `wall-n` or `corner-n` on `(x, y)`; on an `S`-edge door, never place a `wall-w` or `corner-n` on `(x, y)`. For cramped cave squeezes, add a 1-cell vestibule cell beside the door so the front wall shifts away cleanly.
3. **Adjacent perpendicular door collision:** Keep perpendicular doors (e.g., an `E` hatch and an `S` hatch in the same corner) separated by at least `1` full cell so their open leaves never overlap visually.
4. **Void-notch stair-steps beside doorways:** Fill awkward 1-cell void indentations immediately adjacent to a doorway wall so stray `wall-n`/`wall-w` pieces never protrude in front of the door.
5. **Cross-band door scoping:** When a door separates Band 1 (`"base"`) from Band 2 (`"catwalk"`) at equal elevation (where Band 2 is in front at `+x`/`+y`), place the door on `surface: "catwalk"` — `foundry-isomap`'s cross-band step check enforces walls and doors on **both** bands while leaving swimmers beneath on Band 1 unobstructed!

### Secret Doors & Multi-Cell Cover
- **Secret doors (`state: "secret"`):** Block **both** movement and sight while unrevealed. Once the GM reveals the door (`secret → closed`), authored `blockMove` and `blockSight` apply — setting `blockSight: false` on a secret grate or mud-choked crevice immediately lets light from the adjacent room spill in on discovery before players open it!
- **Multi-cell props (`footprint: [w, h]`):** Pair `x` terrain cells + a `footprint: [w, h]` prop (centered via a zero-cost `anchorShift` alias if using a 1-cell base sprite, or a native multi-cell sprite) + an optional sight-blocking box inset `~0.15` cells inside the footprint (`move: false, sight: true`) so large boulders, pillars, or statues split combat LOS without self-shadowing!
- **Tight corridor props:** Add `"lightOffset": [0, 0]` to levers, sconces, racks, switches, and displays near front walls so their light probe samples inside the room instead of leaking across the front wall into darkness.

---

## 7. Encounter `features`, Continuous Overlays & Lighting Design

- **High-impact GM toggles (`features`):** Favor clear, meaningful tabletop switches:
  - *Hazard banks* (energy arcs, fire jets, magic wards): toggle `floor: false, blend: "additive", unlit: true` decals + matching flickering lights + secondary reflections (e.g., underwater caustics!) together.
  - *State-swapped props* (closed/open stasis pods, armed/sprung traps, intact/shattered altars): pair two uprights on the same cell with `"feature": "<id>", "invertFeature": true` and `"feature": "<id>"`, optionally adding `cellOverrides` if the triggered state turns a walkable `#` tile into rubble `x`.
  - *Deployable bridges & ferries:* gate `passUnder` deck tiles (`floor: true, terrain: "#"`) + optional winch/plank prop with `"feature": "<id>"` so dry pathfinding immediately routes across when activated.
  - *Scene-wide lighting shifts* (emergency blackout, ritual eclipse, alarm): gate standard lights with `"invertFeature": true` and backup/alarm lights with `"feature": "<id>"`.
- **Continuous wall-to-wall additive beams / barriers:** Place consecutive overlay cells along the sprite's beam axis (constant `x` for NE↔SW beams, constant `y` for NW↔SE beams), layer **both** orientations on intersection cells for bright additive crossings, and stop beams cleanly against solid central obstacles (pillars, boulders) while keeping doorway thresholds and switches unobstructed.
- **Lighting discipline:** Keep total authored lights **`<= 30`** for maximum **16 soft-shadow samples/light** at default `Medium` quality (`480`-poly budget; up to `40` lights at `High` `640`-poly), maintain **`>= 0.5` cells** (`>= 0.75` ideal where practical; compiler hard error `< 0.30`) clearance from every `sight: true` wall, set `flicker: false` on steady fixtures (eliminating unintended wobble and idle frame wakeups), and set `halo: false` on ambient fills, laser washes, and screen glows.
- **Shape light instead of adding lights (`optics`, `v0.4.0+`):** one hearth with `"optics": { "bright": 2 }` reads better than three overlapping fills; a `60–120°` cone (`angle` + `direction`, `0` toward `+y`) makes a window shaft, a lantern slit, or a searchlight from a single light. See [`switches-optics-tilesets-and-mcp.md`](switches-optics-tilesets-and-mcp.md) §2.
- **In-world GM switches (`switches[]`, `v0.3.4+`):** give every table-facing toggle a physical control on the map: a winch for the bridge, a lever for the portcullis feature, a loose stone that reveals a `"secret"` door. Place the switch on the walkable cell where the prop stands, never under an upper deck and never on a door's cell, and keep it off any support its own feature removes. The **Map Features** dialog still works as the fallback for scene-wide states (alarm, eclipse) that have no single control.

---

## 8. Optional GM Table Cheat Sheet Pattern

For multi-band or feature-rich adventure maps, create a companion `<Adventure>_Isomap_Cheatsheet.md` beside the room key containing:
1. **Scene & Controls Quick Reference:** Scene name, `.isomap.webp` path, grid/elevation scale, **Surface** bar (`Top`/`Base`/deck) workflow, **Map Features** & **Secret Door** controls, and movement mode differences (`walk`/`swim`/`jump`/`fly`).
2. **Toggleable `features` Table:** Exact UI label, feature ID, default state, `gmOnly` flag, visual/mechanical effect, and adventure-key triggers.
3. **Interactive Doors & `"secret"` Doors Table:** Door ID, `(x, y)`, surface/elevation, initial state, unlock/counterplay notes.
4. **Elevation Tiers & Vertical `links[]` Table:** Exact coordinates for every ladder/hoist/climb link and swim-under ambush workflow.
5. **Placed Token Roster & Fast Live Runbook:** Exact starting `(x, y)` and surface band for PCs, hidden ambushes, and roaming NPCs, plus 4–6 bulleted live-play sequences (optionally illustrated with clean UI-free live scene screenshots!).
