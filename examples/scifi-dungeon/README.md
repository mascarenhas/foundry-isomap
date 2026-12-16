# Sci-Fi Dungeon — Complete CC0 1.0 `foundry-isomap` v2 Example

A complete, reproducible **CC0 1.0 Universal (Public Domain)** reference project demonstrating both `.agent/skills/isomap-map-authoring` and `.agent/skills/isomap-token-spritesheets` for **`foundry-isomap` v0.6.0 (RFC 9649 WebP containers, Map Format v2, Foundry VTT V14)**.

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
│       ├── scifi-dungeon.isomap.webp # Committed 2x HiDPI (256×128) v2 WebP map bundle (~1.0 MB)
│       ├── map.json                  # (gitignored rebuild output) Compiled v2 map document
│       ├── sheets/                   # (gitignored rebuild output) Standalone WebP tilesheets extracted in Step 1
│       ├── tilesheet_labeled.png     # (gitignored rebuild output) Labeled runtime tile & anchor QC sheet
│       └── preview_*.png             # (gitignored rebuild output) Offline multi-band & feature-toggle composites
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
        ├── duster.webp              # 4224×1792 (22×8, 8-dir, ISOS metadata, ts=246)
        ├── wraith.webp              # 4224×1792 (22×8, 8-dir, ISOS metadata, ts=259)
        ├── doc.webp                 # 4224×1792 (22×8, 8-dir, ISOS metadata, ts=249)
        ├── preserved.webp           # 3072×896  (16×4, 4-dir, ISOS metadata, ts=278)
        ├── preserved_mercenary.webp # 3072×896  (16×4, 4-dir, ISOS metadata, ts=237)
        ├── smoca.webp               # 3072×896  (16×4, 4-dir, ISOS metadata, ts=267)
        ├── sparky.webp              # 3136×672  (14×4, 4-dir, 2×2 quadruped, ts=256)
        ├── all_spritesheets_qc.png  # Combined dark-checkerboard visual QC overview
        └── scale_lineup.png         # Proportional tabletop scale lineup
```

---

## Map Highlights (`map/build/scifi-dungeon.isomap.webp`)

- **Grid & Projection:** `76 × 54` (`2 m` / cell), native **`2×` HiDPI (`256 × 128`)** packed into `2` shared WebP sheets (`sheets/terrain.webp`, `sheets/props.webp`, `79` unique atlas slots / `110` runtime tile definitions, 5-level mip atlas `3072 × 1600`, ~79% smaller than the legacy PNG ZIP with lossless alpha).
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

## Token Roster (`tokens/build/*.webp`)

All 7 tokens are RFC 9649 Extended WebP spritesheets (lossy q90 + lossless alpha, ~69% smaller combined than PNG) embedding **`ISOS`** metadata, passing strict `sheetfit.MAX_OUTPUT_PIXELS <= 8,388,608` at `256 × 128`, preserving detached VFX islands (`keep_thresh = 0.003`), and passing automated half-cycle leg-alternation verification (`check_gait.py`):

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

Requires **Python 3.10+**, **Pillow** (`pip install pillow`), and `isomap-convert` (built via `make studio-native` or installed via `make studio-install`).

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

# Standalone bundle validation check (accepts .isomap.webp or legacy .zip)
python3 .agent/skills/isomap-map-authoring/scripts/compile_isomap_v2.py \
  --validate-only examples/scifi-dungeon/map/build/scifi-dungeon.isomap.webp \
  --plan examples/scifi-dungeon/map/design/grid-plan.json
```

Step 1 extracts standalone `build/sheets/{terrain,props}.webp` verbatim from the compiled bundle's
nested `ISOF` entries so they match Step 1's nested sheets byte for byte.

### 1b. Make the Bundle Self-Describing for the Map Editor

```sh
# Write the curated tile semantics into map.json (studio.palette / studio.tileDefaults) and splice a
# matching v2 ISOT chunk into nested sheets/terrain.webp and sheets/props.webp (zero re-encoding)
make scifi-studio
```

Run it after every step 1 compile. It is idempotent (rerunning reproduces the same bytes) and changes
nothing the Foundry runtime reads: `studio` is editor-only metadata and the sheet pixel bitstreams stay
byte-identical. Note that `tools/attach_tile_defaults` updates only the nested `ISOF` sheets inside
`scifi-dungeon.isomap.webp` and does not modify the standalone `build/sheets/` files written in Step 1.

### 2. Rebuild Sprite Guides, All 7 Token Spritesheets & Gait Audit

```sh
# Regenerate all turnaround, 4x2 idle, 3x2 jump/status & 5 directional Preston Blair gait guides
python3 .agent/skills/isomap-token-spritesheets/scripts/make_sprite_guides.py \
  --out-dir examples/scifi-dungeon/tokens/guides

# Compile, convert via isomap-convert --verify into WebP with ISOS metadata, enforce resample <= 8.39M & gait alternation, render QC & scale lineup
python3 .agent/skills/isomap-token-spritesheets/scripts/compile_spritesheets.py \
  --roster examples/scifi-dungeon/tokens/design/roster.json \
  --raw-dir examples/scifi-dungeon/tokens/raw \
  --out-dir examples/scifi-dungeon/tokens/build

# Run standalone gait-alternation auditor across all 7 compiled tokens
python3 .agent/skills/isomap-token-spritesheets/scripts/check_gait.py \
  examples/scifi-dungeon/tokens/build/
```

---

## Loading in Foundry VTT V14 (`foundry-isomap v0.6.0+`)

1. Copy (or upload directly through Foundry's FilePicker) `examples/scifi-dungeon/map/build/scifi-dungeon.isomap.webp` to `<foundry-data>/Data/maps/scifi-dungeon.isomap.webp`.
2. Copy or upload `examples/scifi-dungeon/tokens/build/{duster,wraith,doc,preserved,preserved_mercenary,smoca,sparky}.webp` to `<foundry-data>/Data/tokens/isomap/`.
3. Create a Square-grid Scene, set its Level **Background Image** to `#maps/scifi-dungeon.isomap.webp`, and save.
4. On each Actor's Prototype Token, set `flags["foundry-isomap"].spritesheet` to `"tokens/isomap/<slug>.webp"` (e.g., `"tokens/isomap/duster.webp"`). For `sparky`, set token dimensions to `2 × 2`.
