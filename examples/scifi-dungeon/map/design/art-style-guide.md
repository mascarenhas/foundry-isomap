# Sci-Fi Dungeon — Utilities Deck — Art Style Guide & Tileset Production Contract

**Visual Reference:** the overhead concept reference (gritty subterranean industrial sci-fi), cross-checked against `overhead reference schematic` and `the dungeon room key`.
**Tile Catalog:** [`tile-manifest.json`](tile-manifest.json) — **55 base generated tiles** (`29` Group A `terrain-arch` + `26` Group B `props-overlays`) producing **76 runtime PNG tiles** via deterministic horizontal flips and front-edge anchor shifts.

---

## 1. Visual Direction & Atmosphere

Sci-Fi Dungeon — Utilities Deck (*Utilities*) is a **humid, decaying heavy-industrial subterranean hydro-electric cavern**:
- **World Tone:** Gritty hard sci-fi (*Alien* / *Event Horizon* / *Stars Without Number* industrial mining infrastructure) reclaimed by mineral dampness, warm ozone mist, creeping rust, and eerie pretech energy. **Never cartoon, never clean plastic sci-fi, never high-fantasy stone blocks.**
- **Material Cohesion:**
  - **Rock:** Fractured dark wet slate with damp specular edges and deep crevices — never bright warm sandstone.
  - **Steel:** Heavy riveted iron-oxide rusted Corporate corporate steel with chipped dark gunmetal primer, weathered bolt heads, oil streaks, and faded yellow-black industrial safety striping.
  - **Water:** Pitch obsidian-teal subterranean lake water — thick, oily, reflective, catching subtle electric cyan ripples around Area 5.
  - **Storytelling Grit:** Condensation on frosted glass, scorched cable trays, dried rust-brown bloodstains, bent rebar at sheared catwalk breaks, loose duct fasteners.

---

## 2. Sampled Color Palette (Direct from the overhead concept reference)

All base tiles MUST harmonize with these sampled sRGB ranges:

| Material / Zone | Shadow / Dark | Midtone (Primary Albedo) | Highlight / Accent | Notes |
|---|---|---|---|---|
| **Black Lake Water** | `#020b0a` | `#071111` | `#111d1b` | Deep obsidian-teal; subtle ripple highlights |
| **Lake Cyan Caustics** | `#061913` | `#204942` | `#458a87` → `#69b1af` | Around Area 5 Harvester Banks |
| **Cavern Wet Slate Rock** | `#191613` | `#332e29` | `#4f4841` → `#625a50` | Cool-neutral damp stone; dark seams `#070a09` |
| **Rusted Riveted Steel** | `#271b10` | `#593a27` | `#9d6744` → `#c68355` | Over dark gunmetal iron `#2b3136` |
| **Industrial Utility Floor** | `#261e17` | `#4b3a2e` | `#614e40` → `#725d4d` | Pod Bay concrete, Storage, Pump floor |
| **Sparky's Muddy Cave** | `#19110a` | `#3f291b` | `#5a3d2b` → `#714f38` | Wet clay mud + olive-gray fiberglass `#5c5842` |
| **Cistern Wet Concrete** | `#100f0a` | `#26211a` | `#48372a` | Slick damp concrete shaft floor |
| **Server Room Metal** | `#121414` | `#242726` | `#424847` | Accented by cyan `#4bc8e8` & amber `#e89c38` LEDs |
| **Harvester Cyan Arcs** | `#1b6878` | `#52d8f0` | `#dffefe` (white-hot core) | High-value bright paint; paired with cyan lights |
| **Pod Bay Green Lasers** | `#147a32` | `#2eff6b` | `#c4ffd6` (hot center) | Crisp waist-high beams; paired with green lights |
| **Sodium Work Lamps** | — | `#f5a852` | `#ffe0a8` | Warm amber accents on industrial fixtures |
| **Pump Fluorescents** | — | `#b8dcf0` | `#edf8ff` | Harsh cool-white industrial glare |
| **Cistern Red Bulb / Red Switch** | `#6e0c0a` | `#e8281c` | `#ff8278` | Area 9 crown bulb & Area 13 clearance lever |

---

## 3. Critical Engine Lighting & Albedo Discipline (`foundry-isomap`)

`foundry-isomap` has **no normal maps, no unlit/emissive shader pass, and no additive tile blending** — every map tile is multiplied in linear space by an 8-bit `[0, 1]` dynamic lightmap. Follow these four rules strictly:

1. **Avoid Pitch-Black Baked Shadows on Diffuse Tiles:** Paint floors, rock walls, and steel bulkheads at **balanced mid-value diffuse albedo** (brighter than their final moody appearance in the overhead concept reference by ~15–25%) so dynamic Foundry point lights illuminate them richly instead of crushing them to black.
2. **Neutral Top-Down Directional Shading (Flip-Safe!):** Many wall, door, railing, coil, and overlay tiles are horizontally flipped (`flipX`) to generate opposite isometric directions (`_S ↔ _E`, `_N ↔ _W`, `_EW ↔ _NS`). Use **centered top-down ambient occlusion and neutral overhead rim lighting** — NEVER strong left-only or right-only sunlight!
3. **High-Value Paint for Glowing Elements:** Because there is no emissive shader, glowing elements (`overlay_cyan_arc_*`, `overlay_laser_grid_*`, `prop_monitor_crescent_*`, `prop_server_rack`, `prop_rhodium_cabinet`, `prop_clearance_switch`) MUST be painted at **high sRGB luminance (85–100% brightness cores)** with soft translucent outer halos so the matching linear-RGB dynamic lights sitting directly on them make them genuinely pop.
4. **Painted 3D Catwalk Depth (Elevation = 0 Workaround):** Because all layers render at `elevation: 0`, `floor_catwalk_grate`, `floor_catwalk_solid`, and `floor_catwalk_broken` MUST include a **dark rusted I-beam girder skirt and short vertical steel pylon stubs hanging ~24–28px (at `1×`, i.e., `48–56px` at `2×`) beneath the lower-left and lower-right diamond edges**. This makes catwalks unambiguously float 3m above the Layer 0 Black Lake!

---

## 4. Technical Geometry, Canonical Canvas & Anchor Contract

All art targets **`tileWidth: 128, tileHeight: 64`** (`half_w = 64, half_h = 32`, exact `2:1` orthographic isometric projection, `26.565°` dimetric edges).

### Canonical Authoring Slot (`2×` Scale = `512 × 512` px RGBA)
Author every tile (individually or inside a `4×4` `2048×2048` Nano Banana sheet) inside a fixed **`512 × 512` transparent canvas** with ground center at **`(GROUND_X, GROUND_Y) = (256, 352)`**:

```text
           (0, 0) ────────────────────────── (512, 0)
             │            288 px headroom            │
             │        (walls ~176px, hoist ~240px)   │
             │               (256, 288)              │
             │                 /    \                │
             │       E edge   /      \   S edge      │
             │     (x-0.5)   /        \  (y-0.5)     │
             │   (128, 352) ◄  (256,   ► (384, 352)  │
             │               \  352)  /              │
             │       N edge   \      /   W edge      │
             │     (y+0.5)     \    /    (x+0.5)     │
             │               (256, 416)              │
             │       96 px underside skirt/pylons    │
           (0, 512) ──────────────────────── (512, 512)
```

### Mandatory Post-Process & Slicing Pipeline (Builder Contract)
1. **Background Removal:** Pure transparent alpha `(0, 0, 0, 0)` outside tile silhouette; clean matte edges (no white/black halo fringing!).
2. **Tight-Crop & `0.5×` Lanczos Downsample (matching `tools/make_sample_map.titan`):**
   - Compute opaque bounding box `(x0, y0, x1, y1)`; round `x0, y0` down to even and `x1, y1` up to even.
   - Crop and resize by `0.5` with `Image.LANCZOS`.
   - Zero RGB channels wherever `alpha == 0` (`(0, 0, 0, 0)`).
   - Compute `1×` anchor: `anchor = [(256 - x0) * 0.5, (352 - y0) * 0.5]`.
3. **Deterministic Derived Variants (No Extra AI Generations Needed!):**
   - `flipX` (e.g., `wall_bulkhead_S → _E`, `door_bulkhead_closed_S → _E`, `prop_harvester_coil_EW → _NS`): flip the `512×512` canvas horizontally before cropping (or use `anchor_flip = [width_1x - ax, ay]`).
   - `anchorShift(+64, -32)` (`wall_window_S → _N`, `catwalk_railing_S → _N`) and `flipX + anchorShift(-64, -32)` (`→ _W`): shifts the symmetric thin glass/guardrail frame cleanly from back diamond edges to front diamond edges.
4. **ZIP Packaging:** Emit one **8-bit non-interlaced straight-alpha RGBA PNG** per runtime key at `tiles/<id>.png` stored uncompressed (`ZIP_STORED`). Total 76 tiles pack comfortably into a single **`~2048×2048`** texture atlas (well within the `8192×8192` engine cap).

---

## 5. Mandatory AI-Reskin Fixes (Do Not Copy Source Errors!)

the overhead concept reference is an awesome atmospheric reference, but its AI reskin blurred or omitted several keyed gameplay landmarks. Artists MUST restore these faithfully:
1. **Area 2 Jumpsuit Display Cases (`prop_jumpsuit_case`):** Restore **3 distinct tall illuminated glass display cases** holding bullet-shredded bloodstained mining jumpsuits (the reskin melted them into generic dark consoles).
2. **Area 3 Emerald Green Laser Grid (`overlay_laser_grid_NE/NW`):** Restore **vivid, unmistakable emerald-green crisscrossing waist-high laser beams** cutting through steam (the reskin muted them into faint brown floor lines).
3. **Area 6 Observation Window (`wall_window_S`):** Make the armored watchroom glass **genuinely translucent (~35% alpha)** with condensation streaks around the mullions so tokens and players clearly read it as a see-through observation window onto Harvester Banks A/B/C.
4. **Area 14 Concealed Vent (`door_secret_vent_closed_S`):** Closed state MUST blend visually with `wall_bulkhead_S` (just a subtle dirty sheet-metal louver panel with unscrewed corner bolts) so players inspecting Area 11 don't get an instant bright neon spoiler.
5. **Area 12 Rhodium Cabinet (`prop_rhodium_cabinet`):** Clearly show BOTH the gleaming fist-sized silver rhodium nugget inside illuminated glass AND the tiny yellow respiratory-hazard gas canister tucked beneath the plinth.

---

## 6. Parallel Artist Work Split (`55` Base Tiles Total)

Both artists share the exact `512×512` canvas, palette, neutral top-down lighting, and crisp `2:1` isometric edges. Zero file or tile overlap between Group A and Group B!

### Group A — `terrain-arch` (29 Base Generated Tiles → 46 Runtime Keys)
- **Water & Cistern Floors (`4`):** `floor_lake_deep`, `floor_lake_caustic`, `floor_lake_shore`, `floor_cistern_wet`
- **Catwalk & Room Floors (`7`):** `floor_catwalk_grate` *(with underside I-beam/pylon skirt)*, `floor_catwalk_solid` *(with girder rim)*, `floor_catwalk_broken` *(sheared grating + rebar)*, `floor_industrial_tile`, `floor_podbay_grate`, `floor_cavern_mud`, `floor_vent_duct`
- **Cavern Rock Architecture (`4` → `6` runtime):** `wall_cavern_rock_S` *(+`_E`)*, `wall_cavern_rock_N` *(+`_W`)*, `wall_cavern_corner_S`, `wall_cavern_overhang`
- **Industrial Bulkheads, Windows, Railings & Stairs (`8` → `17` runtime):** `wall_bulkhead_S` *(+`_E`)*, `wall_bulkhead_N` *(+`_W`)*, `wall_bulkhead_corner_S`, `wall_bulkhead_corner_N`, `wall_bulkhead_column`, `wall_window_S` *(+`_E`, `_N`, `_W`)*, `catwalk_railing_S` *(+`_E`, `_N`, `_W`)*, `stairs_industrial_S` *(+`_E`)*
- **Interactive Door Pairs (`6` → `12` runtime):** `door_bulkhead_{closed,open}_S` *(+`_E`)*, `door_pipe_hatch_{closed,open}_E` *(+`_S`)*, `door_secret_vent_{closed,open}_S` *(+`_E`)*

### Group B — `props-overlays` (26 Base Generated Tiles → 30 Runtime Keys)
- **Energy & Story Overlays (`4` → `6` runtime, Layer 2 ground):** `overlay_laser_grid_NE` *(+`_NW`)*, `overlay_cyan_arc_EW` *(+`_NS`)*, `prop_dead_mercs`, `overlay_blood_decal`
- **Area 1–4 Props (`7`):** `prop_lift_platform`, `prop_intercom_anchor`, `prop_server_rack`, `prop_jumpsuit_case`, `prop_cryopod_closed`, `prop_boulder_large`, `prop_sparky_nest`
- **Area 5–10 Machinery & Traps (`7` → `8` runtime):** `prop_harvester_coil_EW` *(+`_NS`)*, `prop_deadman_lever`, `prop_control_console`, `prop_water_pump`, `prop_valve_pipes`, `prop_cistern_ladder_hoist`, `prop_door_trap_spar`
- **Area 11–16 Loot, Panopticon & Cavern Props (`8` → `9` runtime):** `prop_rifle_rack`, `prop_cargo_rigging_crates`, `prop_rhodium_cabinet`, `prop_monitor_crescent_S` *(+`_E`)*, `prop_clearance_switch`, `prop_iron_cage`, `prop_cage_rail`, `prop_stalagmite_rubble`

---

## 7. Asset QC Checklist (Before Slicing into `.zip`)

- [ ] Exact `2:1` isometric floor diamond alignment (no perspective convergence / vanishing points; parallel edges!).
- [ ] Floor diamonds tile cleanly edge-to-edge with zero 1px dark hairline gaps at `128×64`.
- [ ] All walls and doors align seamlessly along `S` (`y-0.5`) / `E` (`x-0.5`) / `N` (`y+0.5`) / `W` (`x+0.5`) edges with matching heights (`~88px` at `1×`).
- [ ] Zero baked directional side-lighting so `flipX` pairs match seamlessly at corners.
- [ ] Catwalk tiles visibly extend `~24–28px` downward with steel girder skirts/pylons beneath the diamond; glass windows and iron cages have clean semi-transparent/open interiors.
- [ ] Straight-alpha 8-bit non-interlaced RGBA PNGs, RGB zeroed on transparent pixels, no stray matte fringe.
