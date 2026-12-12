---
name: isomap-map-authoring
description: >-
  Guides end-to-end authoring of isometric map bundles (Map Format v2, .zip) and
  custom 2:1 isometric tilesets for foundry-isomap (Foundry VTT V14), supporting
  both overhead map conversion and designing locations from scratch from a room
  key and rough geometry in any genre.
---

# Isometric Map & Tileset Authoring (`foundry-isomap` v2)

Use this skill to design, illustrate, compile, validate, and deploy a `foundry-isomap`
**Map Format v2** (`"version": 2`, Foundry VTT V14 `v0.3.0+`) isometric map bundle (`.zip`)
for **any genre** (fantasy dungeon, sci-fi facility, cyberpunk street, gothic manor, cavern,
wilderness, or modern compound).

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
| [`scripts/make_tile_guides.py`](scripts/make_tile_guides.py) | **Phase 3:** Generates canonical `512×512` RGBA `2:1` wireframe guides for floors, orthogonal walls, corners, doors, props, midpoint bevels, full-cell diagonals, and railings. |
| [`scripts/generate_assets_gemini.py`](scripts/generate_assets_gemini.py) | **Phase 4:** Batch image-generation CLI (reads `GEMINI_API_KEY` from `.env`/environment without logging secrets; supports `--manifest`, `--only`, `--force`, `--workers`, and RGBA corner-alpha checks). |
| [`scripts/compile_isomap_v2.py`](scripts/compile_isomap_v2.py) | **Phase 5:** Shared-tilesheet packer (`--scale 1\|2`), strict 11-rule v2 validator (`--validate-only`), door-occlusion & multi-band BFS verifier, and offline multi-band preview compositor (`--preview`). |

---

## End-to-End 7-Phase Workflow

### Phase 1 — Choose Scale, Resolution & Surface Band Topology
Read [`references/from-scratch-vs-overhead.md`](references/from-scratch-vs-overhead.md) (§1–4) and [`references/v2-format-pitfalls.md`](references/v2-format-pitfalls.md).
1. **Grid scale:** Choose cell scale matching the RPG system (`5 ft` / `1.5 m` or `2 m` per cell) and keep `cols, rows <= 200` with a **1-cell solid void (`.`) perimeter margin** on all 4 sides.
2. **Projection resolution:** Prefer **native `2×` HiDPI (`tileWidth: 256, tileHeight: 128`)** when generating `1024×1024` tiles — single-pass downsample to the `512×512` canonical authoring space preserves full crisp detail and matches `tile_size ~256` token spritesheets at 1:1 texel density. Use `1×` (`128×64`, `--scale 1`) only for tiny retro pixel sets.
3. **Band split (`"base"` vs `passUnder: true` decks):**
   - Put lower terrain (water `~`, sunken shafts, under-bridge passages, caves) on Band 1 (`"base"`).
   - Put elevated walk-over bridges/catwalks/balconies on Band 2+ (`passUnder: true`, authored lowest-to-highest, max 4 total bands).
   - **Painter's-order rule:** Because Band 1 renders completely before Band 2, never leave a Band 2 deck cell directly `-x` (NW) or `-y` (NE) behind a same-elevation Band 1 wall or door — move that connected upper room onto Band 2 (over `.` void on `"base"`) so doors and walls depth-sort natively with zero clipping.

### Phase 2 — Author the Blueprint (`design/`)
Create three files inside your map workspace's `design/` directory:
1. **`layout-spec.md`** — Human-readable elevation tiers, ASCII semantic map, room-by-room table, door/feature/link tables, and lighting zones.
2. **`grid-plan.json`** — Machine-readable v2 blueprint containing `cells[]` (strictly `'.'`, `'#'`, `'x'`, `'~'`, `'_'`), `maxStep` (default `0.5`), `features` (using `"active"`, never `"default"`), `cellOverrides`, cardinal/same-cell `links[]`, band-ordered `layers[]`, collinear-merged `walls[]`, `twoSided: true` `doors[]` (including `"secret"` doors where concealed), and point `lights[]` (target `<= 30` lights for full 16 soft-shadow samples/light at default `Medium` `480`-poly budget, or `<= 40` at `High` `640`-poly; every light `>= 0.35` cells — ideally `>= 0.5` — clear of all sight walls).
3. **`tile-manifest.json`** — Lean catalog of unique base sprites partitioned cleanly into `terrain-arch` and `props-overlays` buckets, maximizing zero-pixel `flipX`, `anchorShift`, and `clipHalf` runtime aliases.

### Phase 3 — Generate Canonical `512×512` Wireframe Guides
Run the bundled guide generator to produce crisp, text-free `512×512` RGBA wireframe templates (`GROUND = (256, 352)`, `WALL_H = 176 px`, exact cardinal midpoints for `wall-nw/ne/se/sw` and diamond vertices for `wall-custom` `L→R`/`T→B`):

```bash
python3 .agent/skills/isomap-map-authoring/scripts/make_tile_guides.py --out-dir <map-dir>/guides
```

Inspect `_guides_contact_sheet.png` before writing art prompts.

### Phase 4 — Style Bible, Prompt Manifests & Asset Generation
Read [`references/art-direction-and-prompting.md`](references/art-direction-and-prompting.md).
1. Write `design/art-style-guide.md` locking palette, material roughness, neutral top-down diffuse lighting (mandatory for `flipX` symmetry and dynamic in-engine lighting), and strict `2:1` isometric projection.
2. Author JSON prompt manifests referencing each tile's canonical guide (`guide_path`) plus `1–2` approved sibling tiles (`style_refs`) for material cohesion.
3. Generate base PNGs into `raw_tiles/{terrain,props}/<id>.png` (either via interactive image generation or `scripts/generate_assets_gemini.py --manifest <prompts.json>`).
4. **Mandatory visual & alpha QC:** Inspect raw contact sheets on a dark checkerboard. Confirm transparent corners (`alpha == 0`), zero guide lines leaked into the art, exact baseline alignment on bevels/walls, true translucency on glass/windows, and clean `0px`-aligned silhouettes on state-swap prop pairs (e.g., closed vs open pod/chest/trap).

### Phase 5 — Compile, Strictly Validate & Offline-Preview
Compile shared tilesheets (`sheets/terrain.png`, `sheets/props.png`, each `<= 4096×2048` and `ZIP_STORED`), pack `<slug>.zip`, and run the strict 11-rule validator + multi-band BFS + offline multi-band compositor:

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

### Phase 6 — Deploy & Verify Live in Foundry VTT V14 (`v0.3.0+`)
1. Copy `<map-dir>/build/<slug>.zip` into Foundry's `Data/maps/<slug>.zip`.
2. Create or edit a Square-grid Scene, set the Level's **Background Image** to `#maps/<slug>.zip` (Foundry's virtual `#` prefix), and save — `foundry-isomap` auto-resizes the Scene to `cols × rows`.
3. Verify live: hardware WebGL2 load & FPS, all doors (`open`/`closed`/`locked` + GM reveal/re-conceal on `"secret"` doors), **Surface** selector (`Top` / `Base` / deck) & swim-under occlusion, vertical `links[]`, **Map Features** toggles (and `cellOverrides`), dynamic token lights & GM Global Light (`v0.3.1+`), and **Reset Fog of War** before play.
4. Remember `v0.3.0+` caches packed atlases in browser OPFS keyed by exact fetched bytes; if serving behind a caching proxy/CDN after replacing a `.zip`, perform a hard reload (`Ctrl+Shift+R`).

### Phase 7 — Optional GM Table Cheat Sheet
For complex multi-band or feature-heavy adventure maps, write a concise companion Markdown cheat sheet (see [`references/from-scratch-vs-overhead.md`](references/from-scratch-vs-overhead.md) §8) summarizing Surface bar usage, every `feature` toggle, every door & `"secret"` reveal, every vertical `link`, placed token coordinates, and optional UI-cropped live scene excerpts.

---

## Non-Negotiable v2 Invariants (Quick Preflight)

- **Strict schema:** `"format": "foundry-isomap"`, `"version": 2`, strict JSON booleans/integers, finite numbers `|v| <= 1e6`, safe ASCII IDs `^[A-Za-z0-9_-]{1,64}$` (no JS/Foundry reserved names; `"base"` never used as a `passUnder` deck name).
- **`2×` HiDPI scaling (`256×128`):** Scale `tiles.<name>.{rect, anchor}` and `lights[].height` by `×2`; **NEVER double `lights[].haloRadius`**, `lights[].radius`, `elevation`, `maxStep`, `offset`, `lightOffset`, `span`, `sortLine`, `depth`, or `footprint` (all auto-scaled or cell-space!).
- **Post-`flipX` tile anchors:** When `tiles.<name>.flipX` is `true`, author `anchor = [rect_w - ax, ay]` (the loader does not auto-mirror definition anchors; placement-level `flipX` XORs and auto-mirrors once).
- **Monotonic stacking:** On every `(x, y)` and every reachable feature truth assignment, overlapping bands satisfy `elev_lower + 1e-4 < elev_upper`, with at most 1 active support per deck band (`terrain` valid ONLY on `passUnder` deck supports, never on `"base"` or `floor: false`).
- **Materials & gates:** Never combine `unlit` and `emissive` on the same object; never set `invertFeature` without `feature`; `features.<id>` uses `"active"` (never `"default"`).
- **Geometry & lights:** Non-degenerate `walls[]`, `doors[]`, `span`, `sortLine`; `footprint: [w, h]` only on `prop`/`pillar` inside bounds; `links[]` strictly cardinal or same-cell (`|dx| + |dy| <= 1`); `lights[].shape` omitted or `"point"` only (`"segment"` rejected); every light `>= 0.35` cells clear of all `sight: true` walls.
