---
name: isomap-token-spritesheets
description: >-
  Creates animated isometric token spritesheets for foundry-isomap (Foundry VTT V14)
  from character reference art and personality or lore notes across any tabletop genre.
  Use when authoring 8-facing hero/PC tokens, 4-facing NPC tokens, or multi-cell
  quadruped and large creature spritesheets with Preston Blair color-coded gait
  templates, expressive lore-driven idle loops, embedded WebP ISOS metadata,
  automated gait-alternation QC, Nano Banana 3 generation, and headless
  verification with isomap-editor --mcp.
---

# Isometric Token Spritesheets (`foundry-isomap`)

Author, animate, validate, and deploy multi-facing isometric token spritesheets for **`foundry-isomap`** (module `v0.6.0+`) across any tabletop genre (fantasy, sci-fi, cyberpunk, gothic, modern, or wilderness). Each compiled token is a single **WebP** carrying an **`ISOS`** JSON metadata chunk that automatically rescales cleanly across `128×64` and `256×128` isometric maps. Raw art, guides, QC sheets, and captures stay PNG; legacy token PNGs remain readable.

## References and Bundled Scripts

Read reference files on demand; run every script with `--help` to inspect options before invoking.

| Resource | Purpose |
|---|---|
| [Spritesheet Contract & Sizing](./references/spritesheet-contract-and-sizing.md) | `ISOS` JSON schema, `frameGrid` (`v0.4.0`), `teleport` forward-then-reverse playback and `loop: false`, `facings` orders & `flipX` mirrors, `v0.3.1` frame-0 picking & angular pose cycling, `tile_size` scaling, `sheetfit.MAX_OUTPUT_PIXELS <= 8,388,608` guardrail, Token Editor and MCP verification, and Foundry Actor snapshot safety. |
| [Gait & Animation Playbook](./references/gait-and-animation-playbook.md) | Character brief extraction, single-facing hero-pose locks, 8-frame lore-driven idles, Preston Blair color-coded stick-figure gait guides, prompt anti-patterns, detached VFX thresholds, and visual QC criteria. |
| [Nano Banana 3 Generation](./references/nano-banana-3-generation.md) | The exact `generate_image --model google/gemini-nano-banana-3` request contract, the shared job manifest, one-facing-per-call hero poses from portraits, strip wording, transparency rules, and fixes. |
| [Engine Format Spec](../../../doc/spritesheet-format.md) | Authoritative `foundry-isomap` WebP/JSON specification and Foundry V14 status/movement playback priority. |
| [make_sprite_guides.py](./scripts/make_sprite_guides.py) | Generates canonical transparent RGBA turnaround guides, `4×2` idle guides (humanoid & quadruped), `3×2` jump/status guides, and the **5 directional color-coded Preston Blair `4×2` gait guides** (`SW`, `NW`, `W`, `S`, `N`). |
| [generate_assets_gemini.py](./scripts/generate_assets_gemini.py) | Standalone Nano Banana 3 batch runner for when no harness `generate_image` tool exists, reading `GEMINI_API_KEY` from environment/`.env` (never print or log credentials). Reads the same `jobs` manifest; `--dry-run` validates one offline. |
| [check_gait.py](./scripts/check_gait.py) | Standalone gait and hygiene auditor measuring half-cycle `leg_IoU`, `shin_IoU`, `rgb_diff`, foot drift (`dy1`), and cross-cell bleed on raw PNG strips or compiled WebPs. |
| [compile_spritesheets.py](./scripts/compile_spritesheets.py) | Roster-driven compiler that zeroes RGB under `alpha == 0` on every raw strip before any slicing or resize, slices grids, normalizes per-facing height, mirrors derived facings, preserves detached VFX (`keep_thresh=0.003`), embeds `ISOS` metadata, checks `resample` caps & gait alternation, and renders QC sheets. |
| [verify_mcp.py](./scripts/verify_mcp.py) | Drives `isomap-editor --mcp` (`sheet_open`, `sheet_validate`, `sheet_inspect`, `sheet_capture`) to preflight and capture a compiled sheet with the real engine. |
| [CC0 Sci-Fi Dungeon Token Example](../../../examples/scifi-dungeon/tokens/) | Complete reproducible CC0 1.0 token workspace (`duster`, `wraith`, `doc` 8-facing PCs + 4 NPCs including a `2×2` quadruped). |

---

## Token Tiers and Grid Layouts

Select a tier per character before generating guides or prompts. See [Spritesheet Contract & Sizing](./references/spritesheet-contract-and-sizing.md) for exact `tile_size` and pixel-budget math.

| Tier | Token Size | Authored Base Facings → Final Rows | Columns & Animations (`2×` HiDPI frame) |
|---|---|---|---|
| **Full Hero / PC** | `1×1` | `5` (`sw`, `nw`, `s`, `w`, `n`) → **`8` rows** (`se=flipX(sw)`, `e=flipX(w)`, `ne=flipX(nw)`) | **`22×8`** (`200×236` for 5-ft humans `~192 px` or `192×224` for smaller builds, `tile_size: 256` native): `idle` `8f @ 6 fps`, `run` `8f @ 12 fps`, `jump` `4f @ 10 fps (loop: false)`, `prone` `1f`, `unconscious` `1f`. |
| **Simplified Bipedal NPC** | `1×1` | `2` (`sw`, `nw`) → **`4` rows** (`["sw", "se", "nw", "ne"]`) | **`16×4`** (`240×288` for 5-ft humans `~172–192 px`, `192×224` for halflings `~128–138 px`, `288×320`–`336×384` for tall 7–8 ft warriors `~256–320 px`, all at `tile_size: 256` native): `idle` `8f @ 6 fps`, `run` `8f @ 12 fps`. |
| **Quadruped / Large Beast** | `1×1` or `2×2`+ | `2` (`sw`, `nw`) → **`4` rows** (`["sw", "se", "nw", "ne"]`) | **`14×4`** (`256×192` or `224×168`, `tile_size: 256` native): `idle` `8f @ 6 fps`, `run` `6f @ 12 fps` bounding gallop. |

> **Critical rules:**
> - **Never author a `"dead"` animation** — `foundry-isomap` renders its integrated animated ground bloodsplat for defeated tokens.
> - **Multi-cell (`2×2`+) creatures MUST be authored at 1-cell `tile_size`** (e.g., `256` for `2×` HiDPI or `128` for `1×`), because the engine automatically multiplies drawn size by `max(token.width, token.height)`. Authoring a `2×2` creature at double `frame` dimensions without keeping `1`-cell `tile_size` produces a `4×4` giant!

---

## End-to-End Workflow

### 1. Build the Character Briefs and Roster
Inspect existing character portraits, character sheets, and campaign/session notes (see [Gait & Animation Playbook §1](./references/gait-and-animation-playbook.md#1-character-brief-extraction-and-lore-research)):
- Record canonical silhouette, armor/clothing palette, exact equipped weapons (resolving stale portrait contradictions), and a concrete **8-frame personality idle beat** grounded in how the character actually behaves in play.
- Keep bipedal walkers standing on their feet (no chairs/desks baked in) and keep beast jaws/paws free of stationary den props so locomotion reads cleanly anywhere.
- Write `design/character-briefs.json` and `design/roster.json` (modeled on `examples/scifi-dungeon/tokens/design/`).

### 2. Generate Canonical Wireframe & Gait Guides
Generate all layout and Preston Blair gait guides into `guides/`:
```sh
python3 .agent/skills/isomap-token-spritesheets/scripts/make_sprite_guides.py --out-dir <project>/guides
```
Verify the 5 directional stick-figure guides (`guide_run_4x2_{sw,nw,w,s,n}.png`) visually: **BRIGHT CYAN** = Left leg/arm (Top Row `F1..F4` lead), **BRIGHT ORANGE** = Right leg/arm (Bottom Row `F5..F8` lead), **MAGENTA** = torso/head bounce & facing arrow.

### 3. Stage 1 — Turnarounds & Single-Facing Hero Poses
Read [Nano Banana 3 Generation](./references/nano-banana-3-generation.md) first. With `google/gemini-nano-banana-3`, generate **one facing per call** straight from the canon portrait (`--image-size 1024x1024`, portrait as `Image 1`) and skip the multi-panel turnaround; with other models, generate `2:1` (`16:9` API aspect) `SW`/`NW` turnarounds (plus optional `S`/`W`/`N` 3-panel cardinal turnarounds for 8-facing PCs) and slice them. Either way use **neutral centered top-down diffuse lighting** and **balanced mid-value diffuse albedo** (`+15–25%` brighter than moody portraits so dark gear never crushes to flat ink under Foundry dynamic lighting).
- Visually inspect every turnaround on a dark checkerboard (`corners_a == [0,0,0,0]`, zero matte halo, exact `2:1` isometric `~26.5°` pitch, zero guide lines).
- **Extract isolated single-facing hero poses** (one clean pose PNG per facing) before Stage 2. Never pass a multi-angle turnaround or front-facing portrait into a `NW`/`N`/`W` action strip prompt — conflicting angles cause mid-strip facing flips!

### 4. Stage 2 — Action Strips (Idles, Preston Blair Runs, Jump/Status)
Author prompt manifests with **at most 3 references per strip** (matching guide + single-facing hero pose + same-facing secondary ref — **never** reference an old broken run strip!). Follow [Gait & Animation Playbook §4–§6](./references/gait-and-animation-playbook.md) strictly:
- **8-frame `idle` (`4×2`, `16:9`):** Keep `F1` (`idle` frame 0) a clean, centered, upright rest pose solidly planted on `anchor` (`foundry-isomap` `v0.3.1` samples frame 0 for stationary pointer picking), keep feet steady (`dy1 <= 6px`), and choreograph a bold 3-act character beat (`F1–F2` breath → `F3–F5` signature flourish/power surge/gesture → `F6–F8` seamless return to `F1`).
- **8-frame bipedal `run` (`4×2`, `16:9`):** Trace the stick-figure's cyan/orange legs and vertical bounce in `guide_run_4x2_<dir>.png`, override empty pumping fists with a steady combat-sprint weapon carry across **all 8/8 cells** (especially `F4` and `F8`), and lock uniform costume colors so guide cyan/orange never leaks onto sleeves or armor.
- **6-frame quadruped `run` (`3×2`, `3:2`):** Use a full reach → gather → coiled → drive → stretch → land gallop sequence inside `guide_grid_quadruped_3x2_run.png`.
- **Jump & status (`3×2`, `3:2`, PCs):** Top row `crouch → takeoff → airborne apex`; bottom row `land → alert conscious prone (weapon ready, optics lit) → limp collapsed unconscious (weapon dropped, optics dim)`.
- Generate with **Nano Banana 3**: `generate_image --model google/gemini-nano-banana-3` in a harness that has the tool (`--aspect-ratio 16:9` for `4×2` strips, `--image-size 1536x1024` for `3×2` strips; pass one of the two, **never both**), one `--input '{"path":"/abs/ref.png"}'` per reference, with every input named `Image 1`, `Image 2`, ... in `--subject`. Write "isolated on a transparent background, no cast shadows, no ground"; never name a background colour or a checkerboard. Without the tool, run the same `jobs` manifest through:
  ```sh
  python3 .agent/skills/isomap-token-spritesheets/scripts/generate_assets_gemini.py --manifest <jobs.json>
  ```

### 5. Visual and Automated Gait QC (Gate Before Compile)
Before compiling, inspect dark-checkerboard labeled grids for **every strip** and run automated gait/bleed checks:
```sh
python3 .agent/skills/isomap-token-spritesheets/scripts/check_gait.py <raw_or_compiled_path>
```
Reject and targeted-reroll any strip with:
- Mid-cycle facing flips or face visible on `NW`/`N` rear rows.
- Duplicated half-cycle legs / one-legged hop (`leg_IoU >= 0.70` or same lead leg on Top & Bottom rows).
- Vanishing/teleporting weapons on `F3–F5` (`W` profile) or `F4`/`F8` (`Flight`).
- Leaked cyan/orange/magenta stick-figure limbs, armor color leaks, opaque corners, or cross-cell bleed (`bleed_px > 0`).

### 6. Compile, Validate Caps, and Inspect Scale Lineup
Compile all sheets and enforce WebP framing, `ISOS` metadata, gait-alternation, and `resample` caps:
```sh
python3 .agent/skills/isomap-token-spritesheets/scripts/compile_spritesheets.py \
  --roster <project>/design/roster.json \
  --raw-dir <project>/raw \
  --out-dir <project>/build \
  --lossless
```
Pass `--lossless` (or set `"lossless": true` in `roster.json`) for token spritesheets so narrow faces and weapons avoid lossy 4:2:0 chroma softening while still staying ~25–30% smaller than PNG. Compile directly at **`tile_size: 256` native** so raw strips are downscaled cleanly rather than upscaled at runtime. Requires Python 3.10+, Pillow with WebP support, and `isomap-convert`. Lookup order: `$ISOMAP_CONVERT`, `isomap-convert` on `PATH`, then `<repo>/build/studio/native/isomap-convert`. Run `make studio-native` or `make studio-install` if missing. PNG intermediates live in a private per-run temporary directory, removed even on failure; `--keep-intermediate` keeps it and prints its path. Unrelated output files and any existing `<out>/.intermediate` directory are untouched. The compiler always produces `build/<id>.webp`; `--deploy-dir` only copies those WebPs to another directory. Read their metadata with `scripts/isomap_webp.py meta <sheet>.webp`.

Confirm:
- `0` errors across WebP validation, `ISOS` read-back, hard gait-alternation checks, and `sheetfit.MAX_OUTPUT_PIXELS <= 8,388,608` at the target map's `tileWidth` (for `22×8` PCs on `256×128` maps, keep `tile_size >= 246`).
- Detached VFX islands (thrown blades, sparks, magical embers, water drops) survived cleanly (`keep_thresh=0.003`).
- **State the layout; never let it be guessed.** Without flags the compiler picks 4 or 8 facings from which strip files exist and 4/8 idle and 6/8 run frames from each strip's aspect ratio, so a missing cardinal strip silently turns a PC into a 4-row sheet, and a `--placeholder` run proves nothing about an 8-facing layout. Pin it in `roster.json` per character with `"idle_frames": 8`, `"run_frames": 8` (quadrupeds keep their 6-frame run) and, on `pc_full` entries, `"pc_8dir": true`; set `"quadruped": true` for every landscape-frame creature. The CLI flags `--idle-frames 8 --run-frames 8 --pc-8dir` do the same for a whole run and win over the roster. Confirm `cols × rows` in the build report (`22 × 8`, `16 × 4`, `14 × 4`).
- Visually inspect the generated QC strips and proportional scale lineup (`all_spritesheets_qc.png` / `scale_lineup.png`).
- Verify each sheet with the real engine and capture a multi-facing contact strip on its footprint diamond:
  ```sh
  python3 .agent/skills/isomap-token-spritesheets/scripts/verify_mcp.py sheet <project>/build/<slug>.webp \
    --tile-width 256 --footprint 1 --capture <project>/build/qc/<slug>_contact.png
  python3 .agent/skills/isomap-token-spritesheets/scripts/verify_mcp.py sheet <project>/build/<slug>.webp \
    --footprint 2 --animation run --facing sw --frame 3 --capture <project>/build/qc/<slug>_run_sw_3.png
  ```
  `sheet_validate` must return no issues, `clamped` must be `false`, feet must stand on the diamond centre in all four (or eight) facings, and a `2×2` creature must fill its `--footprint 2` diamond without overflowing it.

### 7. Deploy to Foundry VTT V14
1. Copy final `<slug>.webp` files to `<foundrydata>/Data/tokens/isomap/<slug>.webp`.
2. Set each Actor's **`prototypeToken.flags["foundry-isomap"].spritesheet`** (and any already-placed `TokenDocument`'s `flags["foundry-isomap"].spritesheet`) to the Data-relative path `"tokens/isomap/<slug>.webp"` (no leading `#` or `/`).
3. When updating an existing WebP in place (even changing frame counts or `fps`), **no Actor flag edit is needed** — `foundry-isomap` reads animation descriptors straight from its `ISOS` chunk. Hard-reload (`Ctrl+Shift+R`) if serving behind a caching proxy.
4. Before running automated live verification against a real campaign World, follow [Spritesheet Contract & Sizing §5](./references/spritesheet-contract-and-sizing.md#5-foundry-vtt-wiring-cache-revalidation-and-live-test-safety) (dedicated `active: false` test Scene + World Actor `toObject()` snapshot/restore to guard against system HP auto-roll hooks).

---

## Final Ship Gate Checklist

- [ ] Every facing row plays with **zero** mid-cycle facing flips and **zero** weapon flicker across all frames.
- [ ] Every bipedal `run` strip passes `check_gait.py` true L/R leg alternation (no one-legged hops).
- [ ] Every `idle` strip starts on a clean, centered, upright `F1` rest pose on `anchor` (`v0.3.1` picking stability), keeps feet planted (`dy1 <= 6px`), shows unmistakable character motion at game zoom, and closes `F8→F1` smoothly.
- [ ] Raw PNGs have zero RGB under `alpha == 0` before conversion; final WebPs preserve alpha losslessly, pass `sheetfit.MAX_OUTPUT_PIXELS <= 8,388,608` at target map scale, and pack within `4096×4096`.
- [ ] Every sheet opens in `isomap-editor --mcp` (`sheet_open` + `sheet_validate`) with no issues and its contact-strip capture shows grounded feet in every facing.
- [ ] Layouts are tight (no margins or gaps), so no `frameGrid` is needed; any authored `teleport` clip sets `"loop": false`.
- [ ] Multi-cell (`2×2`+) creatures use `1`-cell `tile_size` so they render at true tabletop scale alongside `1×1` humanoids.
