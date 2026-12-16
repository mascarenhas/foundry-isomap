---
name: isomap-map-authoring
description: >-
  Guides end-to-end authoring of isometric map bundles (Map Format v2, .isomap.webp) and
  custom 2:1 isometric tilesets for foundry-isomap (Foundry VTT V14), supporting
  both overhead map conversion (including Dungeondraft / Universal VTT .dd2vtt
  extraction) and designing locations from scratch from a room key and rough
  geometry in any genre. Covers GM switches, directional light optics,
  self-describing tileset WebPs, Nano Banana 3 tile generation, and headless
  verification with isomap-editor --mcp.
---

# Isometric Map & Tileset Authoring (`foundry-isomap` v2)

Use this skill to design, illustrate, compile, validate, and deploy a `foundry-isomap`
**Map Format v2** (`"version": 2`, Foundry VTT V14, module `v0.6.0+`) isometric map
bundle (`.isomap.webp`) for **any genre** (fantasy dungeon, sci-fi facility, cyberpunk street, gothic
manor, cavern, wilderness, or modern compound).

Module additions this skill covers beyond the base v2 format: in-world GM `switches[]` and
`Alt` + click doors (`v0.3.4`), `lights[].optics` and the Map Editor with its MCP server
(`v0.4.0`), and self-describing tilesets with `studio.tileDefaults` (`v0.5.0`), now emitted as WebP (`v0.6.0`).

It supports two authoring modes using the same deterministic pipeline:
- **Mode A — Overhead Map Conversion:** Decompose an existing overhead VTT map or schematic
  plus a room key into a faithful multi-elevation `2:1` isometric bundle.
- **Mode B — From-Scratch Keyed Design:** Build a playable isometric map directly from a
  textual room key, rough room sizes, elevation notes, exits, and encounter hazards with no
  pre-existing overhead image.

For a complete, reproducible CC0 1.0 reference build (grid plan, tile manifest, guides,
73 generated raw tiles, compiled `2×` HiDPI bundle, and token roster), see
[`../../../examples/scifi-dungeon/`](../../../examples/scifi-dungeon/).

---

## Progressive-Disclosure Index

Read the focused reference doc for the phase you are executing:

| File | When to Read |
|---|---|
| [`references/from-scratch-vs-overhead.md`](references/from-scratch-vs-overhead.md) | **Phase 1–2:** Mode A vs Mode B planning, cell scale, elevation & `passUnder` band architecture, octagon/pentagon/cavern beveling, doorway hygiene, encounter `features`, and GM cheat-sheet structure. |
| [`references/v2-format-pitfalls.md`](references/v2-format-pitfalls.md) | **Phase 2 & 5:** Strict `version: 2` parser rules, `2×` HiDPI scaling (`lights[].height ×2` vs `haloRadius ×1`), post-`flipX` anchors, stacked support invariants, diagonal spans, quality-scaled lighting budgets (`256/480/640`), and `v0.3.1` runtime behavior. |
| [`references/art-direction-and-prompting.md`](references/art-direction-and-prompting.md) | **Phase 3–4:** Writing a genre style bible, `512×512` canonical guide discipline, single-pass `1024→2×` Lanczos calibration, `±10px near_guide` lock, `0px`-pop state swaps, `clipHalf` floor trims, seamless additive curtains, and alpha/visual QC. |
| [`references/nano-banana-3-generation.md`](references/nano-banana-3-generation.md) | **Phase 4:** The exact `generate_image --model google/gemini-nano-banana-3` request contract, the shared job manifest, transparency wording, prompt fields, waves, and fixes. |
| [`references/switches-optics-tilesets-and-mcp.md`](references/switches-optics-tilesets-and-mcp.md) | **Phase 2, 5 & 6:** `switches[]` (Rule 10d), `lights[].optics`, `tileset` blocks → `studio.tileDefaults` + `ISOT` tileset v2 sheets, ground painter's order `(x + y, y, x)`, and verification with `isomap-editor --mcp`. |
| [`scripts/extract_dd2vtt.py`](scripts/extract_dd2vtt.py) | **Phase 1 (Mode A):** Parses a Dungeondraft / Universal VTT export (`resolution`, `line_of_sight`, `portals`, `lights`) into cell-space JSON, ASCII grid overlays, and a labelled overlay PNG; votes the half-cell lattice shift that puts walls on cell edges. |
| [`scripts/make_tile_guides.py`](scripts/make_tile_guides.py) | **Phase 3:** Generates canonical `512×512` RGBA `2:1` wireframe guides for floors, orthogonal walls, corners, doors, props, midpoint bevels, full-cell diagonals, and railings. |
| [`scripts/generate_assets_gemini.py`](scripts/generate_assets_gemini.py) | **Phase 4 (fallback):** Standalone Nano Banana 3 batch runner for when no harness `generate_image` tool exists (reads `GEMINI_API_KEY` from `.env`/environment without logging secrets). Reads the same `jobs` manifest; `--dry-run` validates one offline. |
| [`scripts/compile_isomap_v2.py`](scripts/compile_isomap_v2.py) | **Phase 5:** Shared-tilesheet packer (`--scale 1\|2`), strict 11-rule v2 validator (`--validate-only`) including switches, optics, `studio`, and embedded tileset chunks, door-occlusion & multi-band BFS verifier, painter's-order sort, self-describing sheet writer, and offline multi-band preview compositor (`--preview`). |
| [`scripts/verify_mcp.py`](scripts/verify_mcp.py) | **Phase 5–6:** Drives `isomap-editor --mcp` (`map_open`, `map_validate`, `map_preview`, `map_capture`, `map_tileset`) to validate and capture a bundle or a single tileset WebP with the real engine. |

---

## End-to-End 7-Phase Workflow

### Phase 1 — Choose Scale, Resolution & Surface Band Topology
Read [`references/from-scratch-vs-overhead.md`](references/from-scratch-vs-overhead.md) (§1–4) and [`references/v2-format-pitfalls.md`](references/v2-format-pitfalls.md).
1. **Combat grid scale (`1 cell = 5 ft` or `1.5–2 m`):** Every `foundry-isomap` cell is the tactical footprint of one `1×1` Medium humanoid token (`5 ft` / `1.5–2 m`). **NEVER translate a `10 ft/square` (or `3–4 m/square`) overhead map or `.dd2vtt` 1:1 into isomap cells** — doing so cramps 20×20 ft rooms into 2×2 closets, makes human props/tokens 10 ft wide, turns `2×2` Large monsters into 20×20 ft giants, and puts Dungeondraft half-grid walls off-edge. Always verify the room key's grid scale first; for `10 ft/square` sources, subdivide **2×** (`--subdivide 2`) so each source square becomes `2 × 2` combat cells (`5 ft/cell`), keeping total `cols, rows <= 200` with a **1-cell solid void (`.`) perimeter margin** on all 4 sides.
2. **Projection resolution:** Prefer **native `2×` HiDPI (`tileWidth: 256, tileHeight: 128`)** when generating `1024×1024` tiles — single-pass downsample to the `512×512` canonical authoring space preserves full crisp detail and matches `tile_size ~256` token spritesheets at 1:1 texel density. Use `1×` (`128×64`, `--scale 1`) only for tiny retro pixel sets.
3. **Mode A from a `.dd2vtt` / `.uvtt` export:** check the room key's square size, then run the extractor (with `--subdivide 2` for `10 ft/sq` maps) and read its overlay before fixing the grid:
   ```bash
   python3 .agent/skills/isomap-map-authoring/scripts/extract_dd2vtt.py <map>.dd2vtt --subdivide 2 --out-dir <map-dir>/design/dd2vtt --overlay
   ```
   It applies `iso = (dd − origin) * s + margin − 0.5 + shift`, scales light radii by `s`, turns Dungeondraft `0.5`-square walls into exact integer cell edges at `s = 2`, reports any remaining off-edge walls/portals, and emits ready-to-paste v2 `walls`, `doors`, and `lights` (see [`references/from-scratch-vs-overhead.md`](references/from-scratch-vs-overhead.md) §2).
4. **Band split (`"base"` vs `passUnder: true` decks):**
   - Put lower terrain (water `~`, sunken shafts, under-bridge passages, caves) on Band 1 (`"base"`).
   - Put elevated walk-over bridges/catwalks/balconies on Band 2+ (`passUnder: true`, authored lowest-to-highest, max 4 total bands).
   - **Painter's-order rule:** Because Band 1 renders completely before Band 2, never leave a Band 2 deck cell directly `-x` (NW) or `-y` (NE) behind a same-elevation Band 1 wall or door — move that connected upper room onto Band 2 (over `.` void on `"base"`) so doors and walls depth-sort natively with zero clipping.

### Phase 2 — Author the Blueprint (`design/`)
Create three files inside your map workspace's `design/` directory:
1. **`layout-spec.md`** — Human-readable elevation tiers, ASCII semantic map, room-by-room table, door/feature/link tables, and lighting zones.
2. **`grid-plan.json`** — Machine-readable v2 blueprint containing `cells[]` (strictly `'.'`, `'#'`, `'x'`, `'~'`, `'_'`), `maxStep` (default `0.5`), `features` (using `"active"`, never `"default"`), in-world GM `switches[]` (one per lever, winch, or concealed-door trigger), `cellOverrides`, cardinal/same-cell `links[]`, band-ordered `layers[]`, collinear-merged `walls[]`, `twoSided: true` `doors[]` (including `"secret"` doors where concealed), and point `lights[]` with optional `optics` (`bright`, `intensity`, `angle`, `direction`) for hearths, windows, and beams (target `<= 30` lights for full 16 soft-shadow samples/light at default `Medium` `480`-poly budget, or `<= 40` at `High` `640`-poly; keep every light `>= 0.5` cells clear of all sight walls — `>= 0.75` ideal where practical; compiler hard error `< 0.30`).
3. **`tile-manifest.json`** — Lean catalog of unique base sprites partitioned cleanly into `terrain-arch` and `props-overlays` buckets, maximizing zero-pixel `flipX`, `anchorShift`, and `clipHalf` runtime aliases. Give each base tile a `tileset` block with at least `label: { "en", "pt-BR" }` and `tags`; add `lights`, `toggle`, or explicit `wall` / `door` / `prop` fields where the inferred semantics are not what the Map Editor palette should offer. Keep each door's closed and open leaf on the same `sheet`.

### Phase 3 — Generate Canonical `512×512` Wireframe Guides
Run the bundled guide generator to produce crisp, text-free `512×512` RGBA wireframe templates (`GROUND = (256, 352)`, `WALL_H = 176 px`, exact cardinal midpoints for `wall-nw/ne/se/sw` and diamond vertices for `wall-custom` `L→R`/`T→B`):

```bash
python3 .agent/skills/isomap-map-authoring/scripts/make_tile_guides.py --out-dir <map-dir>/guides
```

Inspect `_guides_contact_sheet.png` before writing art prompts.

### Phase 4 — Style Bible, Prompt Manifests & Asset Generation
Read [`references/art-direction-and-prompting.md`](references/art-direction-and-prompting.md).
1. Write `design/art-style-guide.md` locking palette, material roughness, neutral top-down diffuse lighting (mandatory for `flipX` symmetry and dynamic in-engine lighting), and strict `2:1` isometric projection.
2. Read [`references/nano-banana-3-generation.md`](references/nano-banana-3-generation.md) and author `jobs` prompt manifests: one `generate_image` request per tile, with the tile's canonical guide as `Image 1` and `1–2` approved sibling tiles as style inputs.
3. Generate base PNGs into `raw_tiles/{terrain,props}/<id>.png` with **Nano Banana 3**: `generate_image --model google/gemini-nano-banana-3 --image-size 1024x1024 ...` in a harness that has the tool (pass `image_size` **or** `aspect_ratio`, never both), or `scripts/generate_assets_gemini.py --manifest <jobs.json>` with `GEMINI_API_KEY`. Write "isolated on a transparent background, no cast shadow"; never name a background colour or a checkerboard.
4. **Mandatory visual & alpha QC:** Inspect raw contact sheets on a dark checkerboard. Confirm transparent corners (`alpha == 0`), zero guide lines leaked into the art, exact baseline alignment on bevels/walls, true translucency on glass/windows, and clean `0px`-aligned silhouettes on state-swap prop pairs (e.g., closed vs open pod/chest/trap). Raw transparent pixels carry grey RGB; the compiler zeroes it, so never resample raw tiles with another tool first.

### Phase 5 — Compile, Strictly Validate & Offline-Preview
Compile shared tilesheets (`sheets/terrain.webp`, `sheets/props.webp`, each `<= 4096×2048`), pack `<slug>.isomap.webp`, and run the strict 11-rule validator + multi-band BFS + offline multi-band compositor:

```bash
python3 .agent/skills/isomap-map-authoring/scripts/compile_isomap_v2.py \
  --plan <map-dir>/design/grid-plan.json \
  --manifest <map-dir>/design/tile-manifest.json \
  --raw-dir <map-dir>/raw_tiles \
  --out-dir <map-dir>/build \
  --name <slug> \
  --scale 2 \
  --preview
```

Use `--partial-fallback` during early design iteration to test geometry and multi-band pathfinding with placeholder sprites before art arrives. Do **not** proceed until validation reports **`0` errors, `0` warnings**, all doors pass occlusion/reachability checks, all feature bridges unlock routes when toggled ON, and offline `Top` + `Base` + feature-toggle preview strips pass visual inspection.

The compiler also sorts every non-additive ground layer into painter's order `(x + y, y, x)`, copies `switches[]`, and writes self-describing tileset metadata (`studio.tileDefaults` + `studio.palette` in `map.json`, an `ISOT` tileset v2 chunk in each `sheets/*.webp`). Standalone sheets are byte-identical to the nested `ISOF` entries. Read its `[tileset]` notes: they list door pairs split across sheets and tiles still missing a `pt-BR` label.

Requires Python 3.10+, Pillow with WebP support, and `isomap-convert`. Lookup order is `$ISOMAP_CONVERT`, `isomap-convert` on `PATH`, then `<repo>/build/studio/native/isomap-convert`. If absent, run `make studio-native` or `make studio-install`. PNG sheets and the ZIP used by the converter live in a private per-run temporary directory, removed even on failure. `--keep-intermediate` preserves it and prints its path. Unrelated output files and any existing `<out>/.intermediate` directory are untouched. Raw art, QC sheets, and preview/capture images stay PNG.

Use `scripts/isomap_webp.py extract <slug>.isomap.webp <dir>` for verbatim sheets, `validate <slug>.isomap.webp --sheets-dir <dir>` to check the container and extracted bytes, and `meta <sheet>.webp` to read embedded metadata. `--validate-only` also accepts legacy `.zip` bundles.

Then verify with the real engine (see [`references/switches-optics-tilesets-and-mcp.md`](references/switches-optics-tilesets-and-mcp.md) §5):

```bash
python3 .agent/skills/isomap-map-authoring/scripts/verify_mcp.py map <map-dir>/build/<slug>.isomap.webp --strict \
  --capture <map-dir>/build/qc/full.png --region <x>,<y>,<w>,<h>:<map-dir>/build/qc/<area>.png --overlays switches,doors,lights
python3 .agent/skills/isomap-map-authoring/scripts/verify_mcp.py tileset <map-dir>/build/sheets/terrain.webp
```

`map_validate` must return no issues (no `painter_order`, `covered_switch`, `no_support`, or `light_budget`), and every keyed area must look right in a `map_capture` region, once fully lit and once with `--no-global-light`.

Prove movement with the engine, not by reading the plan: `--walk 'X,Y>X,Y'` routes a test token and must succeed, `--walk '!X,Y>X,Y'` must be blocked. Run one for every keyed route, every door, every `links[]` entry (a link skips the step limit, never a wall), and every feature that opens or closes a path (`--feature id=true --walk ...`); add `#2` for each 2×2 creature's route. Use `--viewer X,Y --mode sight` to check that areas separated only by void are also separated by a sight wall.

### Phase 6 — Deploy & Verify Live in Foundry VTT V14 (`v0.3.0+`)
1. Copy `<map-dir>/build/<slug>.isomap.webp` into Foundry's `Data/maps/<slug>.isomap.webp`.
2. Create or edit a Square-grid Scene, set the Level's **Background Image** to `#maps/<slug>.isomap.webp` (Foundry's virtual `#` prefix), and save — `foundry-isomap` auto-resizes the Scene to `cols × rows`.
3. Verify live: hardware WebGL2 load & FPS, all doors (`open`/`closed`/`locked` + GM reveal/re-conceal on `"secret"` doors; `Alt` + left-click opens and closes, `Alt` + right-click locks as GM), every GM switch (hold `Alt` to show markers, `Alt` + left-click to use), **Surface** selector (`Top` / `Base` / deck) & swim-under occlusion, vertical `links[]`, **Map Features** toggles (and `cellOverrides`), directional `optics` cones (all clients on `v0.4.0+`), dynamic token lights & GM Global Light (`v0.3.1+`), and **Reset Fog of War** before play.
4. Remember `v0.3.0+` caches packed atlases in browser OPFS keyed by exact fetched bytes; if serving behind a caching proxy/CDN after replacing a `.isomap.webp`, perform a hard reload (`Ctrl+Shift+R`).

### Phase 7 — Optional GM Table Cheat Sheet
For complex multi-band or feature-heavy adventure maps, write a concise companion Markdown cheat sheet (see [`references/from-scratch-vs-overhead.md`](references/from-scratch-vs-overhead.md) §8) summarizing Surface bar usage, every `feature` toggle, every GM switch (cell, target, default), every door & `"secret"` reveal, every vertical `link`, placed token coordinates, and optional UI-cropped live scene excerpts (`map_capture` regions work well).

---

## Non-Negotiable v2 Invariants (Quick Preflight)

- **Combat cell scale (`5 ft` / `1.5–2 m` per cell):** Always match 1 cell = 1 `1×1` Medium token; subdivide `10 ft/sq` overhead/VTT sources with `--subdivide 2` (`lights[].radius` and `optics.bright` scale with cell count; human furniture, single doorways, and vertical elevations stay `1×`).
- **Strict schema:** `"format": "foundry-isomap"`, `"version": 2`, strict JSON booleans/integers, finite numbers `|v| <= 1e6`, safe ASCII IDs `^[A-Za-z0-9_-]{1,64}$` (no JS/Foundry reserved names; `"base"` never used as a `passUnder` deck name).

- **`2×` HiDPI scaling (`256×128`):** Scale `tiles.<name>.{rect, anchor}` and `lights[].height` by `×2`; **NEVER double `lights[].haloRadius`**, `lights[].radius`, `elevation`, `maxStep`, `offset`, `lightOffset`, `span`, `sortLine`, `depth`, or `footprint` (all auto-scaled or cell-space!).
- **Post-`flipX` tile anchors:** When `tiles.<name>.flipX` is `true`, author `anchor = [rect_w - ax, ay]` (the loader does not auto-mirror definition anchors; placement-level `flipX` XORs and auto-mirrors once).
- **Monotonic stacking:** On every `(x, y)` and every reachable feature truth assignment, overlapping bands satisfy `elev_lower + 1e-4 < elev_upper`, with at most 1 active support per deck band (`terrain` valid ONLY on `passUnder` deck supports, never on `"base"` or `floor: false`).
- **Materials & gates:** Never combine `unlit` and `emissive` on the same object; never set `invertFeature` without `feature`; `features.<id>` uses `"active"` (never `"default"`).
- **Geometry & lights:** Non-degenerate `walls[]`, `doors[]`, `span`, `sortLine`; `footprint: [w, h]` only on `prop`/`pillar` inside bounds; `links[]` strictly cardinal or same-cell (`|dx| + |dy| <= 1`); `lights[].shape` omitted or `"point"` only (`"segment"` rejected); every light authored `>= 0.5` cells clear of all `sight: true` walls (`>= 0.75` ideal where practical; compiler hard error `< 0.30`); `lights[].optics` uses only `bright` (`0..radius`), `intensity` (`0..16`), `angle` (`(0, 360]`), `direction` (degrees, `0` toward `+y`).
- **Switches (Rule 10d):** At most `256`; safe unique `id`; unique `(surface, x, y)`; support `#`, `x`, or `~`; not covered by an upper deck; not on a door's cell; exactly one of `feature` or `secretDoor` (a door authored `"secret"`).
- **Self-describing sheets:** Every `sheets/*.webp` carries one `ISOT` tileset v2 chunk matching `studio.tileDefaults`; door pairs share a sheet; labels carry `en` and `pt-BR`.
- **Painter's order & alpha:** Non-additive ground layers are in `(x + y, y, x)` order; authored PNG sheets have zero RGB under `alpha == 0` before WebP conversion.
- **Upright ties:** Walls and props on one cell share depth `x + y` and are drawn in file order. Keep a room's walls and furniture in one upright layer (the compiler orders it back walls, props, front walls) and clear every `upright draw-order fault` warning, or furniture floats over the building's outside wall.
