# Sci-Fi Dungeon — Subterranean Utilities Deck (`foundry-isomap` v2 Layout Specification)

**Map Name:** Sci-Fi Dungeon — Subterranean Utilities Deck (v2)  
**Target Engine:** `foundry-isomap` (`format: "foundry-isomap"`, `version: 2`, `v0.3.0+`)  
**Machine-Readable Blueprints:**
- [`grid-plan.json`](grid-plan.json) — complete v2 layout, bands, bevels, doors, features, links, lights, and merged walls
- [`tile-manifest.json`](tile-manifest.json) — 73 base sprites → 110 runtime definitions packed into 2 shared PNG sheets (`sheets/terrain.png`, `sheets/props.png`)
- [`v2-format-pitfalls.md`](../../../../.agent/skills/isomap-map-authoring/references/v2-format-pitfalls.md) — strict `version: 2` authoring & validation reference

**Overview:**
- 16 interconnected subterranean areas at `2 m / cell` (`76 × 54`, native `2×` HiDPI `256 × 128` projection), featuring a flooded swim-under lake (`-3 m`), a sunken red-lit cistern (`-5 m`), elevated `passUnder` industrial catwalks (`0 m`), octagonal/pentagonal beveled chambers, 10 GM-toggleable encounter features, 12 `twoSided` doors (3 `"secret"`), and 8 vertical `links[]`.

---

## 1. Grid Scale, Projection & Multi-Elevation Band Architecture

| Parameter | Value | v2 Upgrade |
|---|---|---|
| **Grid Dimensions** | **`76 × 54`** (`152m × 108m`, `2.0 m/cell`) | Identical coordinates & keyed area anchors as v1 (`#99` doorway fixes preserved 100%). |
| **Projection** | **`128 × 64`** (`1.0` cell elevation = `2.0m` = `64 px` lift) | Signed cell elevations from **`-2.5` (`-5m` Cistern 9)** up to **`+0.5` (`+1m` F3 Lift & Area 2)**. |
| **`maxStep`** | **`0.5` cells** (`1.0m`) | Automatic ground/stair/slope stepping (`<= 0.5`); broken catwalk lips over `-1.5` lake (`Δz = 1.5 > 0.5`) prevent accidental falls without blocking `JUMP`/`FLY`. |
| **Surface Bands** | **2 bands:** Band 1 `"base"` + Band 2 `"catwalk"` (`passUnder: true`) | True swim-under-catwalk Black Lake basin (`897` wall-aware connected `~` water cells), zero Band-2-over-Band-1 painter's-order clipping! |
| **Shared Tilesheets** | `sheets/terrain.png`, `sheets/props.png` (`<= 2048×2048` each) | 73 unique base sprites → 101 runtime keys (zero-pixel `flipX` & `anchorShift` aliases, post-`flipX` anchors); `1536×1152` `q=16` **5-level deep mip atlas**. |

### Why Band 1 (`"base"`) + Band 2 (`"catwalk"`) Splits Exactly Here (Zero Painter's-Order Clipping!)

In `foundry-isomap` v2, the renderer paints **all of Band 1 (`"base"`) completely before Band 2 (`"catwalk"`)**. If an elevated catwalk cell on Band 2 sat immediately behind (`-x` or `-y`) a same-level solid room wall or door on Band 1 (such as Area 5→3 `pod_bay_west`, Area 5→6 `control_tower`, or Area 1→2 entrance), Band 2's catwalk deck and girder skirt would paint *over* Band 1's walls and door frames.

Floor 4 v2 eliminates **100% of Band-2-over-Band-1 clipping** by placing the suspended catwalks and their directly `-x`-adjacent eastern/lake upper chambers (`Areas 2, 3, 6`, Area 7 upper ledge) together on Band 2 (`"catwalk"`), while keeping the entire continuous Black Lake, islets, sunken caverns, and all north/west chambers strictly on Band 1 (`"base"`):

| Band | `surface` | Elevation Range | Included Areas & Features |
|---:|---|---:|---|
| **1** | `"base"` | **`-2.5` to `+0.5`** | **Black Lake `~` (`-1.5`)** continuous underneath Areas `1, 5, 7, 15`; **5 Rock Islets `x` (`-1.0`)**; **Area 1 F3 Lift & North Hall (`+0.5 → +0.25 → 0.0`)**; **Area 2→3 Dry Chasm Pit `_` (`-0.5`)**; **Area 4 Sparky's Den & Water Inlet (`-0.5 → -1.0 → -1.5`)**; **Area 7 South Ramp (`-0.35 → -1.5`)**; **Area 8 Pump Control (`-1.5` bay, `-1.0` west platform)**; **Area 9 Cistern Octagon (`-2.5`) + sloped pipes (`-1.5 → -2.5`) + overhanging north lip (`0.0`)**; **Areas 10, 11, 12, 14 (`0.0`)**; **Area 15→16 Scaffolding Stairs (`-0.35 → -1.0`)**; **Area 13 Surveillance Octagon & Area 16 Final Lift (`-1.0`)**. |
| **2** | `"catwalk"` (`passUnder: true`) | **`-0.25` to `+0.5`** | **Area 1 Viewing Platform (`0.0`) & Sloped `1→2` Bridge (`0.0 → +0.25 → +0.5`)** over `-1.5` lake; **Area 2 Server Room (`+0.5`)** & **deployable `bridge_gap_2_3` (`+0.25`)**; **Area 3 Pentagonal Pod Bay (`0.0`) & SE Cave Throat (`0.0 → -0.25`)**; **Area 5 Harvester Banks A/B/C & NW Spur (`0.0`)** over `-1.5` lake; **Area 6 Circular Control Tower (`0.0`)** over submerged foundation; **Area 7 Catwalk + `bridge_gap_7` + upper cliff ledge (`0.0`)**; **Area 15 Surveillance Platform + `winch_ferry_5_15` (`0.0`)** over `-1.5` lake. |

**Verified Band Seams (Every Transition Checked):**
1. `Area 1 Hall (48..50, 14)[base, 0.0] ↔ Viewing Platform (48..50, 15)[catwalk, 0.0]`: Band 2 is `+y` (in front), `Δz = 0.0`.
2. `Area 11 (15, 15)[base, 0.0] ↔ Area 15 (16, 15)[catwalk, 0.0]` (`surveillance_exit`): Band 2 is `+x` (in front), `Δz = 0.0`, gated by cross-band door.
3. `Area 14 (20, 13)[base, 0.0] ↔ Area 15 (20, 14)[catwalk, 0.0]` (`secret_vent_15`): Band 2 is `+y` (in front), `Δz = 0.0`, gated by cross-band secret door.
4. `Area 15 Stairs (25..26, 10)[base, -0.35] ↔ Area 15 Platform (25..26, 11)[catwalk, 0.0]`: Band 2 is `+y` (in front), `Δz = 0.35 <= 0.5`.
5. `Area 3 SE Throat (69..72, 43)[catwalk, -0.25] ↔ Area 4 Cave (69..72, 44)[base, -0.5]`: `Δz = 0.25 <= 0.5`, verified `0 px` wall overlap.
6. `Area 7 Ledge (15..16, 39)[catwalk, 0.0] ↔ Area 7 Ramp (15..16, 40)[base, -0.35]`: `Δz = 0.35 <= 0.5`, verified `0 px` wall overlap.
7. `Area 1→2`, `Area 5→3 (pod_bay_west)`, `Area 5→6 (control_tower)`: **Same band (`"catwalk"`)** → native depth sorting, zero girder/door clipping!
8. **Strict Stacking Invariant:** Across all `2,087` cells and every reachable feature truth combination, `elev_base < elev_catwalk` strictly (`-1.5 < 0.0` over lake, `-0.5 < +0.25` at `bridge_gap_2_3`, `.` void under solid Band-2 chambers).

---

## 2. Composite 76×54 Two-Band ASCII Map

Legend: ` ` void (`.`) · `~` Black Lake (`-1.5` base water) · `.` base dry floor (`#`) · `x` base prop/islet/bevel · `_` Area 2→3 dry chasm (`-0.5`) · `1..7, F` Band 2 `"catwalk"` deck (`#`) · `X` Band 2 prop/cryopod/coil/bevel (`x`) · `=` feature-gated deployable modular bridge / cable winch ferry.

```text
     0         1         2         3         4         5         6         7     
     0123456789012345678901234567890123456789012345678901234567890123456789012345
y=02                                x....x                                       
y=03                               x.x.x..x          ...                         
y=04                               ........          ...                         
y=05                        .....  ......x.         .....                        
y=06                        ...............         .....                        
y=07                        .............x.          ...                         
y=08                          ..   x......    ~      ...                         
y=09         .x.              ..    x....   ~~~~     ...                         
y=10     .................    ..     ~~~~~~~xxxxxx   ...                         
y=11     .............   .   XFFX~~~~~~~~~~~xxxxxx~  ...                         
y=12     .........x..    .   FFFF~~~~~~~~~~~xxxxxx~~ ...                         
y=13     .x..........    .FFFFFFFF~~~~~~~~~~xxxxxx~~ ...                         
y=14     ............~~FFFFFF~~~~FFF~~~~~~~xxxxxxx~~ ...  ~ 111                  
y=15     .x..........FFFFFF~~~~~~~~FF~~~~~~~xxxxxx~~111111~11111~22X22X22X22     
y=16     .........x..FFF~~~~~~~~~~~~FF=x~~~~~xxxx~~~111111111~11122222222222     
y=17     .....x......~~~~~~~~xxx~~~~~~==~~~~~~~~~~~~11111111~~~1122222222222     
y=18     ............~~~~~~~~xxx~~~~~~~==~~~~~~~~~~~111111~~~~~~~22XX222XX22     
y=19       ..         ~~~~~~~~~~~~~~~~~~=55~~~~~~~~~111111~~~~~~~22222222222     
y=20      ....        ~~~~~~~~~~~~~~~~~~~5555~~~~~~~111111~~~~~~~22222222222     
y=21      ....        ~~~~~~~~~~~~~~~~~~~~~555~~~~~~~~~~~~~~~~~~~      22        
y=22      ..          ~~~~~~~~~~XXXXXXXX~~~~~555~~~~~~~~~~xx~~~~~      22        
y=23      ..          ~~~~~77555555555555555~~555~~~~~~~~xxxx~~~       22        
y=24      ..         ~~~~~777555555555555555~~~~555~~~~~~xxxx~~       x==x       
y=25      ..        ~~~~~777~555XXXXXXXX5555~~~~~555~~~~~~xx~~        x==x       
y=26      ..         xxx77~~~55~~~~~~~~~~X55X~~~~~~55~~~~~~~~~       33333       
y=27      ..         xx==~~~~55~~~~~~~~~~X55X~~~~~~~55~~~~~~~~  X333333333X      
y=28      ..         ~77~~~~~55~~~~~~~~~~X55X~~~~~~~~55~~~~~~  XX3333333333X     
y=29       ..        77~ ~~~~55~~X666X~~~X55X~~~~~~~~~55~~~~~ X3333333333333X    
y=30       ..        77~   ~~55~X666XXX~~X55X~~~~~~~~~555~~~ X333333333333333    
y=31      x.....x   77      ~5556666666~~X55X~~~~~~~~~555~~~33333333333333X33    
y=32     x.......x  77       55~6666666~~X55X~~~~~~~~~55555533333333333333333    
y=33     .........  77        ~~6666666~~X55X~5XXXXXXX555~~~33333333333333333    
y=34     ....x....  77         ~X66666 ~~~555555555555555~~~33333333XX3333333    
y=35     .........  77          ~X666 ~~~~555555555555555~~~3X333333XX3333333    
y=36     .........  77              ~~~~~~55555XXXXXXX555~~~X3333333333333333    
y=37     x.......   77                  ~~~~~~~~~~~~~~~~~~~  X333333333333333    
y=38      ......    77                      ~~~~~~~~~~~~~~    X33333333333333    
y=39     .. ..      77                       ~xx~~             X333333333X333    
y=40    ..  ..      ..                       ~~~~~              X333333333333    
y=41    .   ..      ..                       ~~~~                X3X333333333    
y=42    .   ..      ..                        ...                 X33333333333   
y=43    .    .      ..                        ...                         3333   
y=44    .   .............         .......     ...                         .....  
y=45    .................        ...........  ...                         .....  
y=46        ..........................................                    .....  
y=47        .............. .........x...........................       ........  
y=48        ....x..x..xx.      ................................................  
y=49        .............      ...............................................   
y=50        .............       ..............................................   
y=51                                                           .........         
```

---

## 3. Vertical `links[]` Table (8 Explicit Bidirectional Connections)

Every link obeys strict v2 cardinal/same-cell geometry (`|dx| + |dy| <= 1`) and overrides `maxStep = 0.5`:

| # | `from` | `to` | Elevation Δ | Visual Marker & Gameplay Purpose |
|---:|---|---|---:|---|
| 1 | `[6, 31, "base"]` | `[6, 30, "base"]` | `-2.5 ↔ 0.0` (`5m`) | Area 9 Cistern shaft ladder / 500kg chain hoist (west ascent onto north rim lip) |
| 2 | `[7, 31, "base"]` | `[7, 30, "base"]` | `-2.5 ↔ 0.0` (`5m`) | Area 9 Cistern shaft ladder / 500kg chain hoist (east ascent onto north rim lip) |
| 3 | `[48, 20, "base"]` | `[48, 20, "catwalk"]` | `-1.5 ↔ 0.0` (`3m`) | `prop_pylon_ladder` — Area 1 Viewing Platform SW pylon climb from Black Lake |
| 4 | `[49, 36, "base"]` | `[49, 36, "catwalk"]` | `-1.5 ↔ 0.0` (`3m`) | `prop_pylon_ladder` — Area 5 Harvester Bank A east pylon climb (Preserved / swimmer access) |
| 5 | `[38, 35, "base"]` | `[38, 35, "catwalk"]` | `-1.5 ↔ 0.0` (`3m`) | `prop_pylon_ladder` — Area 5 Harvester Bank B south pylon climb |
| 6 | `[25, 25, "base"]` | `[25, 25, "catwalk"]` | `-1.5 ↔ 0.0` (`3m`) | `prop_pylon_ladder` — Area 5 Harvester Bank C western junction pylon climb |
| 7 | `[17, 28, "base"]` | `[17, 28, "catwalk"]` | `-1.5 ↔ 0.0` (`3m`) | `prop_pylon_ladder` — Area 7 south broken pylon climb (right beside L12's boulder!) |
| 8 | `[31, 15, "base"]` | `[31, 15, "catwalk"]` | `-1.5 ↔ 0.0` (`3m`) | `prop_pylon_ladder` — Area 15 SE broken spur pylon climb |

---

## 4. Diagonal Geometry Deployment (`wall-custom` & `wall-nw/ne/se/sw`)

Floor 4 v2 replaces v1's stair-stepped circular/pentagonal walls and diagonal catwalk railings with **50 full-cell `wall-custom` pieces** (vertex-exact joins to orthogonal walls!) and **8 midpoint cavern bevels (`wall-nw/ne/se/sw`)**:

| Location | Primitive | Exact Cells & Tiles | Sight / Move |
|---|---|---|---|
| **Area 3 Pentagonal Pod Bay** | `wall-custom` `L→R` & `T→B` | NW `L→R`: `(56,30),(57,29),(58,28),(59,27)` (`wall_bulkhead_diag_LR_back`); NE `T→B`: `(69,27),(70,28),(71,29)` (`_TB_right`); SW `T→B`: `(55,36)..(61,42)` (`_TB_left` `flipX`!). | `move: true, sight: true` (`catwalk`) |
| **Area 6 Circular Control Tower** | `wall-custom` octagon (`8` diagonals) | NW `L→R`: `(27,30),(28,29)` (`wall_window_diag_LR_back`); NE `T→B`: `(32,29),(33,30)` (`wall_window_diag_TB_right`); SE `L→R` front (no protruding exterior floor!): `(33,34),(32,35)` (`wall_bulkhead_diag_LR_front`); SW `T→B`: `(28,35),(27,34)` (`wall_bulkhead_diag_TB_left`). | NW/NE glass: `move: true, sight: false`; SE/SW bulkhead: `move: true, sight: true` (`twoSided: true`) |
| **Area 9 Circular Cistern** | `wall-custom` octagon (`7` diagonals) | NW `L→R`: `(4,32),(5,31)` (`wall_cavern_diag_LR_back`); NE `T→B`: `(11,31),(12,32)` (`_TB_right`); SE `L→R` front (no exterior floor): `(12,37),(11,38)` (`_LR_front`); SW `T→B`: `(4,37)` (`_TB_left`). | `move: true, sight: true` (`base`, `-2.5`) |
| **Area 13 Circular Surveillance Center** | `wall-custom` octagon (`8` diagonals) | NW `L→R`: `(30,3),(31,2)`; NE `T→B`: `(36,2),(37,3)`; SE `L→R` front (no exterior floor): `(37,8),(36,9)`; SW `T→B`: `(31,9),(30,8)` (`wall_bulkhead_diag_*`). | `move: true, sight: true` (`base`, `-1.0`) |
| **Area 4 Organic Cavern Corners** | `wall-nw/ne/se/sw` midpoint bevels (`8`) | `(26,46),(29,44)` `wall-nw`; `(39,45),(73,44)` `wall-ne`; `(40,50),(72,50),(66,51)` `wall-se`; `(58,51)` `wall-sw` (`flipX`!) (`wall_cavern_bevel_*`). | `move: true, sight: true` (`base`) |
| **Diagonal Catwalk Railings** | `wall-custom` `L→R` & outer-hull `T→B` (`13`) | Area `1→2` & `15` elbows: `(53,16),(54,15),(55,14),(21,13)` (`catwalk_railing_LR`); Area `5` NW spur outer NE hull `(50,28)..(46,24)` (`catwalk_railing_TB`) & outer SW hull `(48,30)..(45,27)` (`catwalk_railing_TB_left` `flipX`!). | **`move: "walk", sight: false, surface: "catwalk"`** (swimmers pass under; `FLY`/`JUMP` vault over!) |

*(Optional Wave 3 visual polish note for `@map-builder`: `T→B` cells on Areas 3, 6, 9, 13 currently use full floor diamonds so interior corners stay 100% solid; adding a 6-line `clipHalf(L|R)` diamond-mask alias in `compile_isomap_v2.py` for `floor_podbay_grate`, `floor_catwalk_solid`, `floor_industrial_tile`, and `floor_cistern_wet` trims the small exterior `T→B` triangles with zero new Nano Banana art.)*

---

## 5. Terrain, Merged Walls (`422` total / `259` sight) & Multi-Cell Props

- **Band 1 `"base"` `cells[]` (`4,104` total):** `700` dry `#` · `903` Black Lake `~` (`+8` A* walk bias, zero swim penalty) · `99` occupied `x` · `4` Area 2→3 dry chasm `_` · `2,398` void `.`.
- **Band 2 `"catwalk"` deck:** `600` dry `#` · `86` occupied `x` · `12` feature-gated bridge/ferry `#` tiles.
- **Merged `walls[]` (`422` segments — 25% fewer sight walls than v1's 348!):**
  - `222` base solid rock/bulkhead/island (`move: true, sight: true, surface: "base"`)
  - `32` base lake-shoreline barriers beneath catwalks (`move: true, sight: false, surface: "base"` — keeps swimmers in lake without blocking catwalk movement or sightlines!)
  - `33` catwalk enclosed room bulkheads (`move: true, sight: true, surface: "catwalk"`)
  - `4` Area 3 central boulder sight box (`62.65..64.35, 33.65..35.35`, `move: false, sight: true, surface: "catwalk"`)
  - `4` Area 6 merged panoramic glass windows (`move: true, sight: false, surface: "catwalk"`)
  - `127` band-scoped low catwalk guardrails (`move: "walk", sight: false, surface: "catwalk"`)
- **Multi-Cell `footprint`, `twoSided`, `lightOffset`, & Emissive Props:**
  - **Area 3 Central 4m Boulder:** `(63, 34)` `prop_boulder_2x2` (zero-cost `anchorShift(0,-32)` alias of `prop_boulder_large`), **`footprint: [2, 2]`** — outward face light probes prevent self-shadowing against its `[62.65..64.35, 33.65..35.35]` sight box!
  - **Area 8 Massive Water Pump:** `(17, 48)` `prop_water_pump_2x1` (zero-cost `anchorShift(-32,-16)` alias of `prop_water_pump`), **`footprint: [2, 1]`**.
  - **Tight Corridor Props (`lightOffset: [0, 0]`):** All levers, intercom posts, jumpsuit cases, door-trap spar, armory racks, rhodium cabinet, clearance switch, cage rail, control consoles, and 6 pylon ladders sample light inside their own cell rather than probing across adjacent front walls.
  - **Two-Sided Interior Partitions (`twoSided: true`):** All 12 doors and all shared interior walls between adjacent rooms sample live LOS on both faces.
  - **Emissive Props (`emissive: 0.35..0.85`):** Area 2 server racks (`0.55`), Area 3 closed cryopods (`0.35`), Area 5 coils (`0.45`) & levers (`0.50`), Area 6 consoles (`0.65`), Area 8 overflow panel (`0.65`), Area 12 rhodium cabinet (`0.80`), Area 13 crescent monitors (`0.75`) & red clearance switch (`0.85`).

---

## 6. Interactive Doors (12 Doors — 3 `"secret"`, All `twoSided: true`, 12/12 Verified Clean)

| Door ID | `(x, y)` | Kind | Surface & Elev | Initial State | `blockMove` / `blockSight` | Gameplay Role |
|---|---|---|---|---|---|---|
| `f3_lift` | `(49, 5)` | `wall-s` | `base`, `+0.5` | `"open"` | `true / true` | Area 1 incoming Floor 3 lift (`2.5m / 500kg`) |
| `pod_bay_west` | `(55, 32)` | `wall-e` | `catwalk`, `0.0` | `"locked"` | `true / true` | Area `3 ↔ 5` locked `2.5m` industrial door (`#99` smoothed NW wall) |
| `crevice_4_8` | `(20, 46)` | `wall-e` | `base`, `-1.5` | **`"secret"`** | `true / false` | Area `4 ↔ 8` `0.8m` mud-choked squeeze; blocks sight while secret, leaks Area 8 fluorescent light once revealed (`secret → closed`)! |
| `control_tower` | `(27, 31)` | `wall-e` | `catwalk`, `0.0` | `"closed"` | `true / true` | Area `5 ↔ 6` unlocked watchroom door (`#99` direct `(26,31)` approach) |
| `pump_overflow_pipe` | `(7, 45)` | `wall-e` | `base`, `-1.5` | `"locked"` | `true / true` | Area `8 → 9` locked `2m` circular overflow pipe hydraulic hatch |
| `pump_cargo_cover` | `(8, 44)` | `wall-s` | `base`, `-1.5` | `"locked"` | `true / true` | Area `8 → 9` bolted `2.5m` cargo service cover (`#99` 1-cell separation) |
| `storage_trap_door` | `(6, 19)` | `wall-s` | `base`, `0.0` | `"closed"` | `true / true` | Area `10 → 11` bloodied trapped Equipment Storage door |
| `surveillance_exit` | `(16, 15)` | `wall-e` | `catwalk`, `0.0` | `"locked"` | `true / true` | Area `11 ↔ 15` cross-band locked `2.5m` Surveillance exit |
| `secret_vent_11` | `(16, 10)` | `wall-e` | `base`, `0.0` | **`"secret"`** | `true / true` | Area `11 → 14` disguised loose NE wall vent (`#99` inline fix) |
| `secret_vent_15` | `(20, 14)` | `wall-s` | `catwalk`, `0.0` | **`"secret"`** | `true / true` | Area `14 → 15` cross-band latched exhaust grate over catwalk |
| `surveillance_center` | `(30, 6)` | `wall-e` | `base`, `-1.0` | `"open"` | `true / true` | Area `16 ↔ 13` Circular Surveillance Center doorway |
| `final_lift` | `(25, 6)` | `wall-e` | `base`, `-1.0` | `"locked"` | `true / true` | Area `16` Final Lift hatch (unlocked by Area 13 Red Clearance Switch) |

---

## 7. Toggleable `features` (10), `cellOverrides` (1) & Additive/Unlit Overlays

| Feature ID | `active` | `gmOnly` | Label | Controlled Layers, Props, Lights & Terrain |
|---|---|---|---|---|
| `harvester_bank_a` | `true` | `false` | `Harvester Bank A (SE)` | 14 `additive`+`unlit` Bank A cyan arcs (`alpha: 0.92`) + Bank A flickering cyan light + 91 `additive`+`unlit` underwater lake caustics (`alpha: 0.45`) |
| `harvester_bank_b` | `true` | `false` | `Harvester Bank B (Center)` | 16 `additive`+`unlit` Bank B cyan arcs (`alpha: 0.92`) + Bank B flickering cyan light + 89 underwater lake caustics |
| `harvester_bank_c` | `true` | `false` | `Harvester Bank C (NW)` | 16 `additive`+`unlit` Bank C cyan arcs (`alpha: 0.92`) + Bank C flickering cyan light + 87 underwater lake caustics |
| `podbay_lasers` | `true` | `false` | `Pod Bay Laser Interlock` | 79 `additive`+`unlit` green laser placements (`35` NE + `44` NW across 6 unbroken wall-to-wall beam lines, 8 glowing crossings, cleanly split by the `2×2` central boulder; `alpha: 0.90`) + 2 steady `halo: false` emerald laser wash lights |
| `cryopods_open` | `false` | `true` | `Cryopods Vented / Open` | Swaps all 5 Area 3 cryopods (`prop_cryopod_closed` `invertFeature` → `prop_cryopod_open`) + flashing amber containment-breach klaxon |
| `bridge_gap_2_3` | `false` | `true` | `Modular Bridge (Area 2 -> 3)` | Deploys 4 `floor_modular_grating_bridge` tiles at `(66..67, 24..25)` (`catwalk`, `+0.25`) over `_` pit (`-0.5`), hides base rubble marker |
| `bridge_gap_7` | `false` | `true` | `Modular Bridge (Area 7 Gap)` | Deploys 2 `floor_modular_grating_bridge` tiles at `(18..19, 27)` (`catwalk`, `0.0`) across Area 7's 4m gap over Black Lake |
| `winch_ferry_5_15` | `false` | `true` | `Cable Winch Ferry (Area 5 <-> 15)` | Deploys 6 `floor_modular_grating_bridge` tiles `(33,16)..(35,19)` (`catwalk`, `0.0`) + suspended `prop_winch_cable_ferry` at `(34, 17)` across the 10m gap |
| `door_trap_10_sprung` | `false` | `true` | `Area 10 Door Trap Sprung` | Swaps `(6, 20)` `prop_door_trap_spar` → `prop_door_trap_spar_sprung` + **`cellOverrides`** flips `(7, 20)` on `"base"` from `#` → `x` |
| `emergency_blackout` | `false` | `true` | `Emergency Power Blackout` | Cuts 9 facility overhead lights (`invertFeature: true`) and activates 6 flickering crimson battery-backup strobes across Areas `1, 2, 6, 8, 11, 15` |

---

## 8. Dynamic Lighting Table (29 Lights → Full `16` Soft-Shadow Samples/Light)

Under `v2`'s 640-polygon adaptive budget (`clamp(640 // 29, 4, 16) = 16`), all 29 point lights receive the **maximum 16 soft-shadow samples per light**. Minimum verified clearance to all 259 sight walls is **`0.754` cells** (`>> 0.35` guard). Steady lamps/fluorescents/monitors/lasers explicitly disable flicker (`flicker: false`), and ambient/laser/CRT fills disable floating orb billboards (`halo: false`).

| # | Zone / Purpose | `(x, y)` | Surface / Elev | `height` | Linear RGB | `radius` | `flicker` / `halo` (`haloRadius`) | Feature Gate |
|---:|---|---|---|---:|---|---:|---|---|
| 1 | Area 1 F3 Lift | `(49.0, 3.8)` | `base`, `+0.5` | `42` | `[1.00, 0.44, 0.10]` | `4.5` | `false` / `true (0.9)` | Always |
| 2 | Area 1 Viewing Platform | `(49.5, 17.5)` | `catwalk`, `0.0` | `42` | `[1.00, 0.46, 0.12]` | `6.5` | `false` / `true (1.0)` | `!emergency_blackout` |
| 3 | Area 2 Server Racks West | `(63.0, 17.0)` | `catwalk`, `+0.5` | `38` | `[0.22, 0.62, 0.85]` | `5.5` | `false` / `false` | Always |
| 4 | Area 2 Server Lamp East | `(68.0, 17.0)` | `catwalk`, `+0.5` | `38` | `[0.85, 0.48, 0.16]` | `5.0` | `false` / `true (0.9)` | `!emergency_blackout` |
| 5 | Area 3 Green Lasers NW | `(61.5, 31.5)` | `catwalk`, `0.0` | `28` | `[0.06, 0.96, 0.18]` | `6.5` | `false` / `false` | `podbay_lasers` |
| 6 | Area 3 Green Lasers SE | `(65.5, 37.5)` | `catwalk`, `0.0` | `28` | `[0.06, 0.96, 0.18]` | `6.5` | `false` / `false` | `podbay_lasers` |
| 7 | Area 3 Cryopod Breach Klaxon | `(63.0, 31.0)` | `catwalk`, `0.0` | `44` | `[1.00, 0.35, 0.04]` | `7.0` | `true` / `true (1.35)` | `cryopods_open` |
| 8 | Area 4 Sparky's Den | `(33.0, 47.0)` | `base`, `-1.0` | `34` | `[0.68, 0.34, 0.10]` | `5.5` | `true` / `true (0.85)` | Always |
| 9 | Area 4 Crevice Spill | `(22.3, 46.5)` | `base`, `-1.25` | `20` | `[0.55, 0.78, 0.95]` | `3.0` | `false` / `false` | Always |
| 10 | Area 5 Harvester Bank A | `(45.0, 34.5)` | `catwalk`, `0.0` | `32` | `[0.04, 0.72, 1.00]` | `7.5` | `true` / `true (1.25)` | `harvester_bank_a` |
| 11 | Area 5 Harvester Bank B | `(37.5, 29.5)` | `catwalk`, `0.0` | `32` | `[0.04, 0.72, 1.00]` | `7.5` | `true` / `true (1.25)` | `harvester_bank_b` |
| 12 | Area 5 Harvester Bank C | `(30.5, 23.5)` | `catwalk`, `0.0` | `32` | `[0.04, 0.72, 1.00]` | `7.5` | `true` / `true (1.25)` | `harvester_bank_c` |
| 13 | Area 6 Control Tower | `(30.0, 32.0)` | `catwalk`, `0.0` | `42` | `[1.00, 0.48, 0.12]` | `5.5` | `false` / `true (0.95)` | `!emergency_blackout` |
| 14 | Area 7 Spent Rock Trap | `(15.8, 32.5)` | `catwalk`, `0.0` | `38` | `[0.85, 0.40, 0.12]` | `5.0` | `true` / `true (0.9)` | `!emergency_blackout` |
| 15 | Area 8 Pump Bay East | `(16.0, 46.5)` | `base`, `-1.5` | `48` | `[0.70, 0.88, 1.00]` | `6.5` | `false` / `false` | `!emergency_blackout` |
| 16 | Area 8 Control Deck West | `(10.0, 46.5)` | `base`, `-1.5` | `48` | `[0.70, 0.88, 1.00]` | `5.5` | `false` / `false` | `!emergency_blackout` |
| 17 | Area 9 Cistern Red Bulb | `(8.0, 33.5)` | `base`, `-2.5` | `96` | `[0.92, 0.04, 0.02]` | `5.5` | `true` / `true (1.1)` | Always |
| 18 | Area 10 Door Trap Lamp | `(6.5, 20.5)` | `base`, `0.0` | `40` | `[0.92, 0.36, 0.10]` | `4.5` | `true` / `true (0.85)` | `!emergency_blackout` |
| 19 | Area 11 Storage Worklamp | `(10.0, 14.5)` | `base`, `0.0` | `44` | `[0.95, 0.48, 0.14]` | `6.5` | `false` / `true (1.0)` | `!emergency_blackout` |
| 20 | Area 12 Rhodium Spotlight | `(9.0, 10.4)` | `base`, `0.0` | `30` | `[1.00, 0.92, 0.68]` | `3.5` | `false` / `true (0.75)` | Always |
| 21 | Area 13 CRT Monitor Glow | `(33.5, 6.0)` | `base`, `-1.0` | `40` | `[0.16, 0.62, 0.98]` | `6.5` | `false` / `false` | Always |
| 22 | Area 15 Surveillance Flood | `(25.5, 12.2)` | `catwalk`, `0.0` | `42` | `[1.00, 0.48, 0.12]` | `6.0` | `false` / `true (1.0)` | `!emergency_blackout` |
| 23 | Area 16 Floor 5 Shimmer | `(25.8, 6.2)` | `base`, `-1.0` | `26` | `[0.10, 0.32, 1.00]` | `4.2` | `false` / `true (1.1)` | Always |
| 24–29 | Emergency Blackout Strobes (Areas `1, 2, 6, 8, 11, 15`) | `(49.5,17.5)`, `(65.5,17.5)`, `(30.0,32.0)`, `(13.0,46.5)`, `(10.0,14.5)`, `(25.5,12.2)` | Matches room surface/elev | `40–46` | `[0.95, 0.06, 0.04]` | `4.8–5.5` | `true` / `true (1.15)` | `emergency_blackout` |

---

## 9. Preflight Validation Summary (Verified Against `.agent/skills/isomap-map-authoring/scripts/compile_isomap_v2.py`)

Tested end-to-end against `.agent/skills/isomap-map-authoring/scripts/compile_isomap_v2.py`'s strict 11-rule `v2-format-pitfalls.md` validator (with reused v1 raw tiles + placeholder fallback for the 18 pending Wave 2 tiles):

- **Strict v2 Schema & Binary ZIP/PNG Checks:** **PASS (`0` errors, `0` warnings)** · ZIP size `~1.05 MiB` · 2 shared PNG sheets (`sheets/terrain.png`, `sheets/props.png`) · `73` unique atlas slots · estimated v2 mip atlas **`1536×1152` (`q=16`, full 5 mip levels)**.
- **Exhaustive Multi-Band Stacking:** **PASS** across all `2,087` checked cells & every reachable feature truth assignment.
- **Doors & Occlusion:** **12 / 12 PASS** (zero structure overlap, zero front-wall occlusion, zero transverse wall blocking).
- **Multi-Band Wall-Aware Dry BFS:** **19 / 19 keyed dry routes PASS** + all 3 bridge/ferry feature toggles verified (`bridge_gap_2_3`: dist `22`; `bridge_gap_7`: dist `13`; `winch_ferry_5_15`: dist `50`).
- **Wall-Aware Swim-Under-Catwalk BFS:** **7 / 7 targets PASS** (`897` continuous connected Black Lake water cells spanning beneath Viewing Platform 1, Harvester Banks A/B/C, Area 7 gap, Area 15 SE spur, and Area 4 Northern Water Inlet).
- **Asset Coverage:** **18 / 18 new v2 base tiles actively referenced** (`0` unused); **18 / 18 wireframe guides & 55 / 55 v1 raw tiles verified on disk**.
