# Sci-Fi Dungeon — Complete CC0 1.0 `foundry-isomap` v2 Example

A complete, reproducible **CC0 1.0 Universal (Public Domain)** reference project demonstrating both `.agent/skills/isomap-map-authoring` and `.agent/skills/isomap-token-spritesheets` for **`foundry-isomap` v0.3.0+ (Map Format v2, Foundry VTT V14)**.

Everything in this directory — raw `1024×1024` tiles, canonical `512×512` geometry guides, 5 directional color-coded Preston Blair `4×2` gait guides, raw multi-facing character animation strips, design blueprints, prompt manifests, and final compiled map + token bundles — is dedicated to the public domain under [`LICENSE`](./LICENSE).

---

## What's Inside

```text
examples/scifi-dungeon/
├── LICENSE                         # CC0 1.0 Universal legal text
├── README.md                       # This guide & exact rebuild commands
├── map/
│   ├── design/
│   │   ├── art-style-guide.md      # Palette, lighting & 2:1 projection style bible
│   │   ├── layout-spec.md          # 16-area elevation, door, feature & lighting blueprint
│   │   ├── grid-plan.json          # Full v2 blueprint (76×54, 2 bands, 10 features, 12 doors, 8 links, 29 lights)
│   │   ├── tile-manifest.json      # 73 base tiles -> 110 runtime aliases (flipX, anchorShift, clipHalf, seamless curtains)
│   │   ├── tileset-defaults.json   # Curated tileset-v2 semantics + en/pt-BR labels for all 110 tiles (Map Editor palette)
│   │   └── prompts/                # Reusable Nano Banana 3 prompt manifests
│   ├── guides/                     # 24 canonical 512×512 RGBA 2:1 wireframe guides + contact sheet
│   ├── raw_tiles/
│   │   ├── terrain/                # 43 generated 1024×1024 RGBA floor, wall, bevel, glass & railing tiles
│   │   └── props/                  # 30 generated 1024×1024 RGBA doors, props, machinery & overlays
│   └── build/
│       ├── scifi-dungeon.zip       # Ready-to-load 2x HiDPI (256×128) v2 map bundle (~4.9 MB)
│       ├── map.json                # Compiled v2 map document
│       ├── sheets/                 # Packed shared RGBA tilesheets (terrain.png, props.png)
│       ├── tilesheet_labeled.png   # Labeled runtime tile & anchor QC sheet
│       └── preview_*.png           # Offline multi-band & feature-toggle verification composites
└── tokens/
    ├── design/
    │   ├── roster.json             # 7-character compiler roster (3 PCs + 3 bipedal NPCs + 1 2×2 quadruped)
    │   ├── character-briefs.json   # Design silhouettes, palettes & 8-frame idle choreography
    │   └── prompts/                # Reusable 8-frame idle & 8-frame Preston Blair run prompt manifests
    ├── guides/                     # Turnaround, 4×2 idle, 3×2 jump/status & 5 directional Preston Blair gait guides
    ├── raw/
    │   ├── _hero_poses/            # Isolated single-facing hero poses (zero mid-strip facing flips)
    │   ├── duster/                 # 8-facing PC raw strips (5 base facings × idle/run/jump_status + turnarounds)
    │   ├── wraith/                 # 8-facing PC raw strips
    │   ├── doc/                    # 8-facing PC raw strips
    │   ├── preserved/              # 4-facing bipedal NPC raw strips
    │   ├── preserved_mercenary/    # 4-facing armored bipedal NPC raw strips
    │   ├── smoca/                  # 4-facing maintenance android NPC raw strips
    │   └── sparky/                 # 4-facing 2×2 quadruped beast raw strips
    └── build/
        ├── duster.png              # 4224×1792 (22×8, 8-dir, tEXt isomap, ts=246)
        ├── wraith.png              # 4224×1792 (22×8, 8-dir, tEXt isomap, ts=259)
        ├── doc.png                 # 4224×1792 (22×8, 8-dir, tEXt isomap, ts=249)
        ├── preserved.png           # 3072×896  (16×4, 4-dir, tEXt isomap, ts=278)
        ├── preserved_mercenary.png # 3072×896  (16×4, 4-dir, tEXt isomap, ts=237)
        ├── smoca.png               # 3072×896  (16×4, 4-dir, tEXt isomap, ts=267)
        ├── sparky.png              # 3136×672  (14×4, 4-dir, 2×2 quadruped, ts=256)
        ├── all_spritesheets_qc.png # Combined dark-checkerboard visual QC overview
        └── scale_lineup.png        # Proportional tabletop scale lineup
```

---

## Map Highlights (`map/build/scifi-dungeon.zip`)

- **Grid & Projection:** `76 × 54` (`2 m` / cell), native **`2×` HiDPI (`256 × 128`)** packed into `2` shared sheets (`sheets/terrain.png`, `sheets/props.png`, `79` unique atlas slots / `110` runtime tile definitions, 5-level mip atlas `3072 × 1600`).
- **Multi-Elevation & Swim-Under (`passUnder: true`):**
  - Band 1 (`"base"`): Continuous flooded subterranean lake (`-1.5` = `-3 m`), sunken red-lit cistern (`-2.5` = `-5 m`), perimeter caverns, beast den, pump room, storage, and surveillance wing (`0.0`).
  - Band 2 (`"catwalk"`): Elevated industrial catwalks, viewing platform, pentagonal pod bay, circular translucent-glass control tower, and harvester banks (`0.0`) passing **directly over** the flooded lake so aquatic threats swim beneath catwalks unseen until revealed via the Surface bar.
- **10 GM-Toggleable `features`:**
  - `harvester_bank_a`, `harvester_bank_b`, `harvester_bank_c` (default `ON`): Toggle three electrified hydro-harvester arc hazards & cyan lighting.
  - `podbay_lasers` (default `ON`): Seamless wall-to-wall 3-tier additive emerald laser curtains across Area 3, cleanly interrupted by the central `2×2` boulder.
  - `cryopods_open` (default `OFF`): `0 px`-pop swap of all 5 cryopods from sealed glowing blue to vented open amber.
  - `bridge_gap_2_3`, `bridge_gap_7` (default `OFF`): Deployable modular steel grating bridges over broken catwalk gaps.
  - `winch_ferry_5_15` (default `OFF`): Deployable suspended cable-ferry bridging the `10 m` north chasm.
  - `door_trap_10_sprung` (default `OFF`): Drops a jagged steel beam blocking cell `(7, 20)` via `cellOverrides`.
  - `emergency_blackout` (default `OFF`): Kills main overhead facility lights and switches to flickering crimson backup strobes.
- **12 Doors (all `twoSided: true`, 3 `"secret"`):** Bulkhead airlocks, circular pipe hatches, and 3 secret access vents/crevices (`crevice_4_8`, `secret_vent_11`, `secret_vent_15`).
- **8 Vertical `links[]`:** 2 hoist/ladder links between the `-5 m` Cistern and upper hallway plus 6 pylon ladders connecting the `-3 m` lake to elevated `catwalk` decks.

---

## Token Roster (`tokens/build/*.png`)

All 7 tokens embed uncompressed PNG **`tEXt` `isomap`** metadata, pass strict `sheetfit.MAX_OUTPUT_PIXELS <= 8,388,608` at `256 × 128`, preserve detached VFX islands (`keep_thresh = 0.003`), and pass automated half-cycle leg-alternation verification (`check_gait.py`):

| Slug | Role & Tier | Layout | Frame & Anchor | `tile_size` | Animations |
|---|---|---|---|---|---|
| `duster` | Trench-coated vanguard (`pc_full`, 8-dir) | `22×8` (`4224×1792`) | `192×224`, `[96, 184]` | `246` | `idle 8@6fps`, `run 8@12fps`, `jump 4@10fps`, `prone 1`, `unconscious 1` |
| `wraith` | Hooded stealth blade (`pc_full`, 8-dir) | `22×8` (`4224×1792`) | `192×224`, `[96, 184]` | `259` | `idle 8@6fps`, `run 8@12fps`, `jump 4@10fps`, `prone 1`, `unconscious 1` |
| `doc` | Tactical rifle medic (`pc_full`, 8-dir) | `22×8` (`4224×1792`) | `192×224`, `[96, 184]` | `249` | `idle 8@6fps`, `run 8@12fps`, `jump 4@10fps`, `prone 1`, `unconscious 1` |
| `preserved` | Waterlogged miner (`npc_simple`, 4-dir) | `16×4` (`3072×896`) | `192×224`, `[96, 184]` | `278` | `idle 8@6fps`, `run 8@12fps` |
| `preserved_mercenary` | Armored maul trooper (`npc_simple`, 4-dir) | `16×4` (`3072×896`) | `192×224`, `[96, 184]` | `237` | `idle 8@6fps`, `run 8@12fps` |
| `smoca` | Retro maintenance android (`npc_simple`, 4-dir) | `16×4` (`3072×896`) | `192×224`, `[96, 184]` | `267` | `idle 8@6fps`, `run 8@12fps` |
| `sparky` | Giant 3-eyed beast (`2×2` quadruped, 4-dir) | `14×4` (`3136×672`) | `224×168`, `[112, 128]` | `256` | `idle 8@6fps`, `run 6@12fps` (bounding gallop; 1-cell `tile_size` auto-scales `×2`) |

---

## Exact Rebuild Commands (Run from Repository Root)

Requires **Python 3.10+** and **Pillow** (`pip install pillow`).

### 1. Rebuild Map Guides, `2×` HiDPI Bundle & Validation Previews

```sh
# Regenerate all 24 canonical 512x512 wireframe tile guides
python3 .agent/skills/isomap-map-authoring/scripts/make_tile_guides.py \
  --out-dir examples/scifi-dungeon/map/guides

# Compile, pack shared sheets, validate (11 rules + 19 dry routes + 3 bridges + 7 swim-under targets) & render previews
python3 .agent/skills/isomap-map-authoring/scripts/compile_isomap_v2.py \
  --plan examples/scifi-dungeon/map/design/grid-plan.json \
  --manifest examples/scifi-dungeon/map/design/tile-manifest.json \
  --raw-dir examples/scifi-dungeon/map/raw_tiles \
  --out-dir examples/scifi-dungeon/map/build \
  --name scifi-dungeon \
  --scale 2 \
  --preview

# Standalone bundle validation check
python3 .agent/skills/isomap-map-authoring/scripts/compile_isomap_v2.py \
  --validate-only examples/scifi-dungeon/map/build/scifi-dungeon.zip \
  --plan examples/scifi-dungeon/map/design/grid-plan.json
```

### 1b. Make the Bundle Self-Describing for the Map Editor

```sh
# Write the curated tile semantics into map.json (studio.palette / studio.tileDefaults) and embed a
# matching isomap.tileset tEXt chunk in sheets/terrain.png and sheets/props.png (pixels untouched)
make scifi-studio
```

Run it after every step 1 compile. It is idempotent (rerunning reproduces the same bytes) and changes
nothing the Foundry runtime reads: `studio` is editor-only metadata and the sheet pixels stay identical.

### 2. Rebuild Sprite Guides, All 7 Token Spritesheets & Gait Audit

```sh
# Regenerate all turnaround, 4x2 idle, 3x2 jump/status & 5 directional Preston Blair gait guides
python3 .agent/skills/isomap-token-spritesheets/scripts/make_sprite_guides.py \
  --out-dir examples/scifi-dungeon/tokens/guides

# Compile, embed tEXt isomap metadata, enforce resample <= 8.39M & gait alternation, render QC & scale lineup
python3 .agent/skills/isomap-token-spritesheets/scripts/compile_spritesheets.py \
  --roster examples/scifi-dungeon/tokens/design/roster.json \
  --raw-dir examples/scifi-dungeon/tokens/raw \
  --out-dir examples/scifi-dungeon/tokens/build

# Run standalone gait-alternation auditor across all 7 compiled tokens
python3 .agent/skills/isomap-token-spritesheets/scripts/check_gait.py \
  examples/scifi-dungeon/tokens/build/
```

---

## Loading in Foundry VTT V14 (`foundry-isomap v0.3.0+`)

1. Copy `examples/scifi-dungeon/map/build/scifi-dungeon.zip` to `<foundry-data>/Data/maps/scifi-dungeon.zip`.
2. Copy `examples/scifi-dungeon/tokens/build/{duster,wraith,doc,preserved,preserved_mercenary,smoca,sparky}.png` to `<foundry-data>/Data/tokens/isomap/`.
3. Create a Square-grid Scene, set its Level **Background Image** to `#maps/scifi-dungeon.zip`, and save.
4. On each Actor's Prototype Token, set `flags["foundry-isomap"].spritesheet` to `"tokens/isomap/<slug>.png"` (e.g., `"tokens/isomap/duster.png"`). For `sparky`, set token dimensions to `2 × 2`.
