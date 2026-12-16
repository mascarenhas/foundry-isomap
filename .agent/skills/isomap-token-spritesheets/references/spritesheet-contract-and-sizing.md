# Foundry-Isomap Token Spritesheet Technical Contract & Sizing Guide (`v0.2.0`–`v0.6.0`)

Code-verified contract for authoring animated isometric token spritesheets for `foundry-isomap` (`v0.2.0`–`v0.6.0`, Foundry VTT V14). Applies to all genres, humanoid PCs/NPCs, and multi-cell creatures or quadrupeds.

Since `v0.3.1`: `frameGrid` for spaced sheets (`v0.4.0`), the standalone **Isomap Token Editor** and `isomap-editor --mcp` sheet tools (`v0.4.0`–`v0.6.0`), and `loop: false` honored on an authored `teleport` clip (`v0.5.0` fix).

---

## 1. WebP Container & Embedded `ISOS` Metadata Contract

A token spritesheet is a **single WebP** with one **`ISOS` chunk** containing UTF-8 JSON, at most **4 MiB** decoded. Its envelope is little-endian `<BBHI>`: format `1`, codec `0` (stored) or `1` (zlib), name length `0`, and exact decoded size, followed by the body. The converter uses q90 lossy RGB with lossless alpha by default. Legacy PNG `tEXt`/`iTXt` keyword `isomap` remains readable. Tilesets use a separate `ISOT` chunk. Raw art, guides, QC sheets, and captures stay PNG.

**Straight alpha, zeroed before encoding.** Every authored pixel with `alpha == 0` has RGB `(0, 0, 0)`. Image models return grey RGB under transparent pixels; the compiler zeroes it before slicing, resizing, and conversion. Lossy WebP decoding may reconstruct RGB under zero alpha, so pixel audits normalize that invisible RGB rather than treating it as authored contamination.

```json
{
  "frame": [192, 224],
  "anchor": [96.0, 184.0],
  "tile_size": 256,
  "facings": ["sw", "w", "nw", "n", "ne", "e", "se", "s"],
  "animations": {
    "idle":        { "start": 0,  "count": 8, "fps": 6,  "loop": true },
    "run":         { "start": 8,  "count": 8, "fps": 12, "loop": true },
    "jump":        { "start": 16, "count": 4, "fps": 10, "loop": false },
    "prone":       { "start": 20, "count": 1, "fps": 1,  "loop": false },
    "unconscious": { "start": 21, "count": 1, "fps": 1,  "loop": true }
  }
}
```

### Hard image & chunk limits
- **Image dimensions:** `<= 8,192 × 8,192` px per side and **`<= 16,777,216` total pixels** (`width * height`).
- **Frame grid:** `columns = floor(img_w / frame_w)`, `rows = floor(img_h / frame_h)`, **`columns * rows <= 4,096`** (`sheetfit.MAX_FRAMES`). No manual padding between cells is needed — the renderer slices each frame and packs it into a mipmapped GPU atlas with 4 px alignment and 4 px transparent gutters.
- **Spaced sheets (`frameGrid`, module `0.4.0+`):** A sheet with margins or gaps between cells declares `"frameGrid": { "cols": 4, "rows": 4, "margin": [left, top], "gap": [horizontal, vertical] }` next to `frame`. Frame `(column, row)` starts at `left + column × (frame_w + horizontal)`, `top + row × (frame_h + vertical)`; `anchor` stays relative to the frame. `cols × rows <= 4,096`, margins and gaps `<= 8,192`, and an invalid grid is an error, not a fallback. **Clients older than `0.4.0` cannot read it**, so `compile_spritesheets.py` always writes tight sheets and omits the field. Use `frameGrid` only to adopt third-party art without repacking it.
- **`anchor`:** `[ax, ay]` pixel inside each cell that sits on the token's ground center (between the character's planted feet). Defaults to `[frame_w / 2, frame_h]` if omitted/invalid.
- **Core vs. optional `animations`:**
  - `start` (`0 <= start < columns`), `count` (`1 <= count <= columns - start`), `fps` (any finite float `> 0`; defaults: `6.0` for `idle`, `12.0` for `run`/`fly`/`jump`/`teleport`/`swim`/`burrow`/`crawl`/`climb`, `6.0` for other keys), `loop` (bool; defaults: `false` for `jump` and `teleport`, `true` for others).
  - **Failure isolation trap:** If `frame`, `idle`, or `run` is malformed, the **entire spritesheet silently falls back to a single static image** (`[img_w / 2, img_h]`). Malformed optional entries (`jump`, `fly`, `teleport`, `stun`/`stunned`, `prone`, `unconscious`, custom Foundry status IDs) are skipped individually without breaking `idle`/`run`.
- **Playback priority (`v0.2.0+`):**
  1. Active teleport: `"teleport"` plays forward (`0 .. count − 1`) at the origin for `count / fps` seconds, the token moves, then the clip plays in reverse at the destination: one vanish strip gives both halves. Author it as vanish-only with `"loop": false` (the default for `teleport` and `jump`); the Token Editor previews the same forward-then-reverse ping-pong and stops on the final frame. Without a `teleport` clip the renderer uses a `0.22 s`-per-phase fade over the `idle` frame.
  2. Moving: `TokenDocument.movementAction` (`"fly"`, `"jump"`, `"swim"`, `"burrow"`, `"crawl"`, `"climb"`), falling back to `"run"`.
  3. Stationary: `"unconscious"` → `"prone"` → `"stun"` / `"stunned"` (symmetric fallback) → any matching active `actor.statuses` key → `"fly_idle"` / `"fly"` (when movement action is `"fly"`) → `"idle"`. Defeated/dead tokens render procedural animated ground bloodsplats.

---

## 2. Isometric Facing Axes, Mirroring, and `v0.3.1` Picking / Pose Cycling

### Projection & Foundry rotation convention
- **Isometric ground axes:** `+x` = screen down-right (`se`), `-x` = screen up-left (`nw`), `+y` = screen down-left (`sw`), `-y` = screen up-right (`ne`).
- **Foundry rotation (`0°`–`360°` clockwise):** `0° = sw` (`+y`), `45° = w`, `90° = nw` (`-x`), `135° = n`, `180° = ne` (`-y`), `225° = e`, `270° = se` (`+x`), `315° = s` (straight toward viewer).
- **Omitted facings** automatically borrow the nearest listed facing in `facings`.

### Standard sheet row layouts (minimize art via horizontal `flipX` mirroring)
- **8-Facing Hero / PC Sheet (5 authored base rows + 3 mirrored rows):**
  - Author base rows: `sw` (front 3/4 left), `w` (left profile), `nw` (back 3/4 left), `n` (pure back), `s` (pure front).
  - Generate mirrored rows cleanly by horizontal flip: `se = flipX(sw)`, `e = flipX(w)`, `ne = flipX(nw)`.
  - Recommended row order: `["sw", "w", "nw", "n", "ne", "e", "se", "s"]` (matches clockwise angular order).
- **4-Facing NPC / Creature Sheet (2 authored base rows + 2 mirrored rows):**
  - Author base rows: `sw` (front 3/4 left) and `nw` (back 3/4 left).
  - Generate mirrors: `se = flipX(sw)`, `ne = flipX(nw)`.
  - Recommended row order: `["sw", "se", "nw", "ne"]` (or clockwise `["sw", "nw", "ne", "se"]`).
- **Multi-cell / quadruped creatures (e.g., `2×2` hound, mount, mech):**
  - Use a wider landscape frame ratio such as `224 × 168` (anchor `[112, 128]`) so extended limbs, tails, or long bodies never clip at cell edges. Set `TokenDocument.width` / `height` (e.g., `2 × 2`) in Foundry — the renderer scales the spritesheet by `max(token.width, token.height)` automatically.

### `v0.3.1` engine behaviors that affect sprite authoring
1. **Rest-pose frame-0 picking stability (`v0.3.1`):** For pointer hover and click picking on stationary tokens, `v0.3.1` samples the sprite at **`idle` frame 0 (`F0`)** (plus the full occupied floor footprint diamond) so lively idle animations never cause hover flicker or missed clicks. **Always make `idle` Frame 0 (`start + 0`) a clean, centered, upright rest pose** solidly planted on `anchor`!
2. **Angular pose cycling (`v0.3.1`):** `Ctrl+ArrowLeft` / `Ctrl+ArrowRight` cycles through authored facings in **angular order** (45° for 8-facing sheets, 90° for 4-facing sheets), independent of sheet row order, and persists rotation even when `lockRotation` is enabled.

---

## 3. Proportional `tile_size` Calibration & `MAX_OUTPUT_PIXELS` Guardrails

Setting `"tile_size"` tells `foundry-isomap` the map `tileWidth` (in pixels) for which the spritesheet was painted:
- On a `256×128` (`2×` HiDPI) map, a sheet authored at `tile_size ≈ 256` renders at **`1:1` native texels** (zero CPU resampling when `tile_size == 256`, or minimal gentle Lanczos-3 / Mitchell-Netravali scaling in linear premultiplied RGBA when tuning relative character heights).
- On a `128×64` (`1×`) map, the exact same `tile_size: 256` sheet automatically downscales `0.5×` with Lanczos-3 filtering and proportional anchor scaling — **one HiDPI spritesheet works cleanly on both `1×` and `2×` maps!**
- **Downscale at compile time, never upscale at runtime (`tile_size: 256` native, `--lossless`):** On `5 ft/cell` (`256×128`) isometric maps where walls stand ~`260 px` and furniture stands `110–165 px`, compile every character directly at its target pixel height inside a frame sized for **`tile_size: 256`** (zero runtime resampling, zero `sheetfit` clamping) and prefer **`--lossless` (`VP8L`)** to avoid 4:2:0 chroma blur on narrow characters:
  - Adult human (`~5'8"–6'0"`): **`172–192 px`** (`0.67–0.75×` of `256 px`; `240×288` for `16×4` NPCs, `200×236` for `22×8` PCs)
  - Dwarf / compact stocky build (`~4'8"`): **`150–156 px`** (`0.60×`; `224×256` for `16×4`)
  - Halfling / Small ancestry (`~3'6"–4'0"`): **`128–138 px`** (`0.50–0.54×`; `192×224` for `16×4` or `22×8`)
  - Tall 7–8 ft humanoid / mantis warrior (e.g. Thri-kreen): **`256–320 px`** (`1.00–1.25×`; `288×320`–`336×384` for `16×4`)
  - Only use minor `tile_size` tweaks (`±5%`) for last-mile tuning in the Token Editor — never shrink `tile_size` down to `125–200` on a `150 px` sprite, which forces blurry upscaling and can trigger `MAX_OUTPUT_PIXELS` clamping.

### CRITICAL Resampling Preflight Limits (`src/isomap/sheetfit.titan`)

When `tile_size` is present, `Sheet:pack` checks all limits below **before** allocating resampled frames. Exceeding **any** limit clamps the resampled size down, compensates with a blurry GPU draw scale, and displays a **`SheetRescaleClamped`** warning banner in Foundry!

| Preflight Limit | Exact Value | Formula / Note |
|---|---|---|
| `MAX_FRAMES` | `4,096` | `columns * rows` |
| `MAX_FRAME_SIDE` | `2,048` px | `max(new_fw, new_fh) <= min(2048, atlas_limit - 4)` |
| **`MAX_OUTPUT_PIXELS`** | **`8,388,608` px** | **`new_fw * new_fh * total_frames <= 8,388,608`** (the tightest cap for large `2×` 8-dir PC sheets!) |
| `MAX_INTERMEDIATE_BYTES` | `16 MiB` (`16,777,216` B) | `new_fw * src_fh * 16` B |
| Packed GPU atlas (`fits_pack`) | `<= min(GPU limit, 8,192)` | Target **`<= 4,096 × 4,096`** (`4 px` grid alignment + `4 px` gutter between frames) |
| OPFS sheet cache (`v0.3.0+`) | **16 MiB** per sheet entry | `96 MiB` sheet cache partition (`256` max entries; transparent zero-RLE keeps `22×8` sheets well under `16 MiB`) |

### Exact Safe `tile_size` Floor Table on `256×128` (`2×`) Maps

Given `ratio = target_tile_w / tile_size`, `new_fw = round(frame_w * ratio)`, `new_fh = round(frame_h * ratio)`:

| Sheet Layout | Frame Size | Source image | Total Frames | Hard `tile_size` Floor (`@256`) | Safe Recommended `tile_size` | Packed Atlas @ `4096` Limit |
|---|---|---|---|---|---|---|
| **PC `16×8`** (`idle:4, run:6, jump:4, prone:1, unc:1`) | `192 × 224` | `3072 × 1792` (`5.51M` px) | `128` | `>= 208` | `>= 220` | `4096 × 1596` |
| **PC `20×8`** (`idle:8, run:6, jump:4, prone:1, unc:1`) | `192 × 224` | `3840 × 1792` (`6.88M` px) | `160` | `>= 232` | `>= 240` | `4096 × 1824–2232` |
| **PC `22×8`** (`idle:8, run:8, jump:4, prone:1, unc:1`) | `192 × 224` | `4224 × 1792` (`7.57M` px) | `176` | **`>= 244`** | **`>= 246` (ideal `248–260`)** | `4096 × 2052–2160` |
| **NPC `14×4`** (`idle:8, run:6`) | `192 × 224` | `2688 × 896` (`2.41M` px) | `56` | `>= 138` | `230–285` | `2048 × 1272` |
| **NPC `16×4`** (`idle:8, run:8`) | `192 × 224` | `3072 × 896` (`2.75M` px) | `64` | `>= 147` | `230–285` | `2048–4096 × 992–1540` |
| **Quadruped `14×4`** (`idle:8, run:6`) | `224 × 168` | `3136 × 672` (`2.11M` px) | `56` | `>= 129` | `240–270` | `2048 × 1204` |

**Compiler invariant:** Always compute `new_fw * new_fh * total_frames` at `target_tile_w = 256` inside your spritesheet compiler and assert `<= 8,388,608` (clamping `tile_size >= 246` for `22×8` `192×224` sheets) so a small pose height shift never accidentally dips a tall PC below `244`!

---

## 4. Token Editor and Headless MCP Verification (`v0.4.0`–`v0.6.0`)

- **Isomap Token Editor** (`isomap-token-editor <sheet>.webp`, or `/tokens/` in the browser) previews every animation, Foundry condition (`Normal`, `Prone`, `Unconscious`, `Stunned`, `Defeated · Splat`), and facing on a `1×1` / `2×2` / `3×3` footprint diamond. Its **Scale** slider rewrites `tile_size` (`1.00×` means opaque height = one tile width) and its foot handle rewrites `anchor`; **Export WebP** replaces only `ISOS` and leaves encoded pixel chunks byte-identical. Use it for final grounding tweaks instead of recompiling.
- **`isomap-editor --mcp`** exposes the same checks headlessly. `scripts/verify_mcp.py sheet` runs them:

  ```sh
  python3 scripts/verify_mcp.py sheet build/guard.webp --tile-width 256 --capture build/qc/guard_contact.png
  python3 scripts/verify_mcp.py sheet build/beast.webp --footprint 2 --animation run --facing sw --frame 3 --capture build/qc/beast_run_sw_3.png
  ```

  | Tool | What to read |
  |---|---|
  | `sheet_open` | `hasFileMetadata: true`, `raw: false` (the chunk parsed), `frame`, `cols`, `rows`, `facingRows` (which row each of the 8 facings borrows). |
  | `sheet_validate` (`tileWidth`, `footprint`) | No issues: frame and anchor in bounds, `sheetfit` packing limits met at the target map `tileWidth`. |
  | `sheet_inspect` | `clamped: false` (no `SheetRescaleClamped` at that `tileWidth`), `opaqueHeight`, `scaleFactor` (opaque height ÷ tile width: about `0.55–0.62` for a human, about `0.45–0.50` for a 1-cell-authored `2×2` beast before the engine doubles it). |
  | `sheet_capture` | Default view with `contact: true` is one frame per authored facing on the footprint diamond with a height ruler: feet on the centre cross in every facing. Add `animation`, `facing`, `frame` to inspect one pose; `condition: "splat"` previews the defeat bloodsplat. |

  Paths are relative to the server root; symlinks and dot-directories are refused. `verify_mcp.py` roots the server at the sheet's folder. A raw PNG without an `isomap` chunk opens with an unconfirmed grid proposal: that is a compile failure, not something to confirm by hand.

---

## 5. Foundry VTT Wiring, Cache Revalidation, and Live-Test Safety

### Zero Actor flag edits when recompiling spritesheets
- On Foundry VTT `Actor#prototypeToken` and placed `TokenDocument`, `flags.foundry-isomap.spritesheet` stores **ONLY the asset path string** (e.g., `"tokens/isomap/hero.webp"`).
- Foundry does **not** store `frame`, `anchor`, `tile_size`, `facings`, or `animations` in document flags — the renderer reads all metadata fresh from the WebP's `ISOS` chunk.
- Therefore, upgrading an existing spritesheet in place (for example expanding `idle` from 4 → 8 frames or `run` from 6 → 8 frames) requires **zero Actor or Token flag updates**.

### HTTP & OPFS cache invalidation (`v0.3.0+`)
- `foundry-isomap` fetches spritesheets using `CacheMode.no_cache()` (conditional HTTP revalidation) and keys its OPFS atlas cache by a hash + fingerprint of the exact fetched WebP bytes.
- Overwriting a WebP on a local Foundry server invalidates OPFS automatically on reload. Behind a caching reverse proxy or CDN (e.g., Cloudflare), perform a hard reload (`Ctrl+Shift+R`) or purge edge cache after replacing a WebP.

### Live-test World Actor safety (HP auto-roll / system hooks!)
Many Foundry VTT game systems execute `preCreateToken` or `createToken` hooks that auto-roll hit points or mutate linked/synthetic Actor fields when a test token is created on a Scene. Before running any automated Playwright or script-driven live verification against a real campaign World:
1. Create a **dedicated non-active test Scene** (`active: false`) — never modify the GM's active live Scene.
2. **Snapshot every World Actor** (`toObject()`) referenced by test tokens **before** spawning any token.
3. After testing, verify every World Actor's state matches its pre-test snapshot byte-for-byte (restoring any system-mutated fields if needed), restore Scene feature/door flags to authored defaults, reset Fog of War (`canvas.fog.reset()`), and cleanly log out.
