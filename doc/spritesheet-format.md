# Token Spritesheet Format Reference

A token's **Isometric Spritesheet** (`flags.foundry-isomap.spritesheet`, configured under **Appearance** in Token Configuration or Prototype Token Configuration) is a **WebP image (`.webp`)**—or a legacy **8-bit non-interlaced PNG** (supported for read and import). Both follow the same image decoding limits as [map bundle tiles](map-format.md#archive-and-image-constraints) (`8,192 × 8,192` px max per side, `16,777,216` max total pixels, `64 MiB` max file size), plus a hard limit of **4,096 frames** per spritesheet (`columns × rows <= 4096`). Map art uses a [separate tileset format](tileset-format.md).

## WebP container (`ISOS`) and legacy PNG compatibility

Token spritesheets written by the **Isomap Token Editor** (standalone or embedded inside Foundry VTT), MCP (`sheet_export`), and `isomap-convert` are **RFC 9649 Extended WebP (`.webp`)** files carrying an **`ISOS`** application chunk at the end of the RIFF stream (using the shared [8-byte binary envelope](map-format.md#binary-envelope-and-fourccs), decoded limit **4 MiB**):

```text
RIFF/WEBP
├── VP8X                 flags: ALPHA (+ICC/EXIF/XMP if preserved), canvas = sheet size
├── ALPH + VP8  | VP8L   q90 lossy + lossless alpha (default) or VP8L lossless bitstream
├── [EXIF] [XMP ]        preserved if present
├── ISOS                 envelope(UTF-8 JSON metadata, decoded <= 4 MiB)
└── [unknown chunks, preserved in original order]
```

- **Zero-reencode metadata edits:** Editing metadata on an existing `.webp` spritesheet splices only the `ISOS` chunk via RIFF chunk splicing—copying `ALPH`, `VP8 `/`VP8L`, `EXIF`, `XMP `, and unrelated chunks byte for byte (a simple-format WebP is promoted once to `VP8X` without touching its bitstream).
- **Legacy PNG read/import:** Legacy 8-bit PNG spritesheets storing JSON in a `tEXt` (or UTF-8 `iTXt`) chunk with keyword `isomap` remain readable everywhere (Foundry runtime, Token Editor, MCP, and `isomap-convert`). Opening a legacy PNG in the Token Editor encodes its pixels to WebP **once** (default lossy q90 + lossless alpha, or optional lossless `VP8L`); subsequent saves splice `ISOS` only. Batch-convert existing PNG sheets with `isomap-convert`.
- **Conflict rules:** Readers sniff file magic (`RIFF????WEBP` or `\x89PNG\r\n\x1a\n`), never filename extensions. A `.webp` carrying both `ISOS` and `ISOT` is rejected as ambiguous; a file carrying `ISOM` is a map bundle and must not carry top-level `ISOS`.

```json
{
  "frame": [62, 79],
  "anchor": [31.0, 72.0],
  "tile_size": 128,
  "facings": ["ne", "e", "se", "s", "sw", "w", "nw", "n"],
  "animations": {
    "idle": { "start": 0, "count": 1, "fps": 6 },
    "run": { "start": 1, "count": 10, "fps": 14 },
    "fly": { "start": 11, "count": 4, "fps": 10 },
    "jump": { "start": 15, "count": 6, "fps": 12, "loop": false },
    "teleport": { "start": 21, "count": 6, "fps": 16, "loop": false },
    "stunned": { "start": 27, "count": 2, "fps": 4 },
    "prone": { "start": 29, "count": 1, "fps": 1, "loop": false },
    "unconscious": { "start": 30, "count": 1, "fps": 1 }
  }
}
```

## Top-level metadata fields

| Field | Type | Required / Default | Meaning |
|---|---|---|---|
| `frame` | `[int, int]` | Required | `[width, height]` of one frame in pixels (`1..image_size`). Without `frameGrid`, the grid holds `floor(image_w / width)` columns by `floor(image_h / height)` rows. Both layouts allow at most `4,096` frames. |
| `frameGrid` | object | Optional, module **0.4.0+** | Explicit `cols`, `rows`, optional `margin` and `gap` for [spaced frames](#spaced-frames-framegrid). |
| `anchor` | `[number, number]` | Optional (`[frame_w / 2, frame_h]`) | Pixel within each frame that stands on the token's ground point (typically the character's feet). Non-finite components fall back to the default. |
| `tile_size` (or `tileSize`) | number | Optional (omitted) | Isometric map `tileWidth` in pixels for which the sheet was authored (`> 0` and `< 1e9`). When valid, frames and `anchor` rescale automatically to match the active map's `tileWidth`. `tile_size` takes precedence if both keys appear. |
| `facings` | string[] | Optional (row `0` for all) | Screen direction of each row from top to bottom. Valid tokens: `"nw"`, `"w"`, `"sw"`, `"s"` (toward viewer), `"se"`, `"e"`, `"ne"`, `"n"`. Omitted facings borrow the nearest listed facing. |
| `animations` | object | Optional (`idle` at column `0`, `count: 1`, `fps: 6`) | Map of animation name to frame-range descriptor (see [`animations`](#animations)). |

## Spaced frames (`frameGrid`)

A 136 × 199 px sheet with four 32 × 48 px frames across and four down can retain a left margin of 2 px, a top margin of 1 px and 2 px gaps between cells:

```json
{
  "frame": [32, 48],
  "frameGrid": { "cols": 4, "rows": 4, "margin": [2, 1], "gap": [2, 2] },
  "anchor": [16, 44],
  "facings": ["sw", "se", "nw", "ne"],
  "animations": { "idle": { "start": 0, "count": 4, "fps": 5 } }
}
```

- `cols` and `rows` are required positive integers. Their product must not exceed 4,096.
- `margin: [left, top]` and `gap: [horizontal, vertical]` are pairs of nonnegative pixel counts up to 8,192. Each pair defaults to `[0,0]`.
- A frame at zero-based `(column,row)` starts at `left + column × (width + horizontal)` and `top + row × (height + vertical)`. Its entire rectangle must fit inside the image. Extra pixels at the right or bottom are ignored. The anchor is measured **inside the frame**, not from the image's origin.
- Invalid explicit grids are errors. `frameGrid` requires Foundry module **0.4.0+**; older renderers slice strictly by `floor(image_size / frame)` and cannot read spaced grids. Tight layouts matching the default grid omit `frameGrid` automatically.

## Grounding and scale in the Token Editor

The ground point is fixed at the world position of the token. Moving the artwork right by `dx` and down by `dy` source pixels subtracts those offsets from `anchor`; for example, lowering a floating character 3 px changes `[16,44]` to `[16,41]`. There is no separate `foot` or `offset` field.

In the **Isomap Token Editor**, the live **Scale** slider uses a stable physical reference: **`1.00×`** means the character's measured opaque height (`H` pixels on the default `idle` frame) equals `1.00` tile width (`tile_size = H / scale`). Changing scale adjusts `tile_size` immediately without modifying pixels, and **Reset to file** restores the opened PNG's original metadata baseline in one undoable step. A relative multiplier `k` likewise maps to `old_tile_size / k` (using `128` when omitted). The preview tile projection, `1×1`/`2×2`/`3×3` footprint, and procedural `Defeated · Splat` bloodsplat preview affect only the stage, never the source pixels. Neither `scale` nor `heightTiles` needs a separate runtime field.

Without usable metadata, the Token Editor runs a non-destructive alpha scan and guides you through a 3-step onboarding card (confirming up to three ranked grid candidates, labeling facing rows and animations, and opening the stage). The suggested ground point uses the first nonempty frame in each row. Opaque backgrounds, empty art, or irregular gaps may require a manual grid. A suggestion alone is not exportable until confirmed or entered manually.

Exporting an existing `.webp` spritesheet splices only the `ISOS` chunk at the end of the RIFF stream, preserving pixel bitstreams, alpha, `EXIF`, `XMP `, unknown chunks, and unknown JSON metadata fields byte for byte. On first conversion from a legacy PNG, pixels are encoded once to WebP (q90 + lossless alpha by default, or lossless `VP8L`) and subsequent edits splice `ISOS` only. Animation column spans apply to every row.

## `animations`

Each entry in `animations` selects a contiguous horizontal slice of columns within every facing row:

| Field | Type | Core (`idle`, `run`) | Optional animations | Constraints |
|---|---|---|---|---|
| `start` | integer | Optional (default `0`) | Required | 0-based starting column (`0 <= start < columns`) |
| `count` | integer | Optional (default `1`) | Required | Number of frames (`1 <= count <= columns - start`) |
| `fps` | number | Optional (`idle`: `6.0`, `run`: `12.0`) | Optional (`12.0` for `fly`, `jump`, `teleport`, `swim`, `burrow`, `crawl`, `climb`; `6.0` for all other keys) | Finite number `> 0` |
| `loop` | boolean | Optional (default `true`) | Optional (`false` for `teleport` and `jump`; `true` for all other keys) | When `false`, playback clamps to the last frame once elapsed. A non-boolean value falls back to the animation's default rather than rejecting the entry. |

**Validation and legacy compatibility:**
- Omitting `animations.idle` uses `start: 0, count: 1, fps: 6.0, loop: true`. Omitting `animations.run` reuses `idle`.
- Inside `idle` and `run`, omitting `start` or `count` preserves v0.1.0 defaults (`0` and `1`).
- If `idle` or `run` is present but malformed (out-of-range columns, non-positive `fps`, or non-object), the entire spritesheet falls back to a **single static frame** anchored at `[image_w / 2, image_h]`.
- Malformed optional animation entries are skipped individually without breaking `idle`, `run`, or other valid animations (a non-boolean `loop` uses that key's default instead of skipping).

### Playback selection and Foundry V14 status mapping

Alive tokens choose their active animation in the following order:

1. **Teleporting (`teleport`):** When a committed teleport runs, the token plays `"teleport"` forward (`0 .. count - 1`) at the origin for `count / fps` seconds, then moves to the destination and plays `"teleport"` in reverse (`count - 1 .. 0`) for `count / fps` seconds. If the sheet does not define `"teleport"`, the renderer plays a `0.22 s`-per-phase vanish-and-materialize fallback over the `"idle"` frame.
2. **Moving (`TokenDocument.movementAction`):** While walking or flying along a path, the renderer looks up the token's active Foundry V14 `movementAction` ID (for example, `"fly"`, `"jump"`, `"swim"`, `"burrow"`, `"crawl"`, or `"climb"`) and falls back to `"run"` if the sheet does not define that key.
3. **Standing still (status and idle priority):** When stationary and alive, the renderer picks the first matching key defined on the sheet:
   1. `"unconscious"` (if the Actor has status `"unconscious"`).
   2. `"prone"` (if the Actor has status `"prone"`).
   3. `"stun"` / `"stunned"`: Foundry V14's built-in Stunned status ID is `"stun"`. When the Actor has `"stun"`, the renderer checks `"stun"` first and falls back to `"stunned"`. Symmetrically, when a system sets `"stunned"`, the renderer checks `"stunned"` first and falls back to `"stun"`.
   4. Any other active Foundry status ID on `actor.statuses` that matches a custom key in `animations`.
   5. `"fly_idle"`, then `"fly"`, when the token's effective `movementAction` is `"fly"`.
   6. `"idle"`.

Looping stationary animations start at a deterministic per-token frame offset derived from the token's ID (keeping copies out of lockstep while sharing the same `1 / fps` wakeup cadence); non-looping animations always play from frame `0`, and stationary picking always probes frame `0`.

Tokens carrying Foundry's defeated/dead status render an integrated animated ground bloodsplat rather than their spritesheet; reviving the token restores spritesheet playback.

## `tile_size` auto-rescaling

Set `"tile_size"` (or `"tileSize"`) to the isometric map `tileWidth` in pixels for which the artwork was painted (for example, `128` for standard `128 × 64` tiles, or `256` for high-resolution `256 × 128` art).

- **When omitted or invalid** (non-numeric, non-finite, `<= 0`, or `>= 1e9`), the field is ignored and the renderer uses legacy draw scaling (`map.tileWidth / 128`).
- **When valid**, the renderer computes `ratio = map.tileWidth / tile_size` and resamples every frame at load time:
  - **Filter kernels:** separable 2-pass horizontal-then-vertical filtering in **linear-light premultiplied RGBA**, using **Lanczos-3** for downscaling and **Mitchell-Netravali** bicubic (`B = 1/3, C = 1/3`) for upscaling. Alpha is clamped to `[0, 1]` and premultiplied RGB to `[0, alpha]` after each pass to prevent ringing halos and dark edge fringes.
  - **Proportional anchors:** `anchor` scales proportionally with the resampled frame dimensions (`anchor_x * new_w / frame_w`, `anchor_y * new_h / frame_h`).

### Rescaling preflight limits and clamping

Before allocating resampled frames, [`isomap.sheetfit`](../src/isomap/sheetfit.titan) checks
the target layout against memory and GPU limits:

| Limit | Value | Purpose |
|---|---|---|
| Maximum frames per sheet | `4,096` | Applies to both rescaled and unscaled spritesheets (`columns × rows <= 4096`) |
| Maximum resampled frame side | `2,048` px (capped by `atlas_limit - 4`) | Bounds per-frame resampled width and height |
| Maximum total resampled pixels | `8,388,608` px (`new_w × new_h × total_frames`) | Bounds total Wasm and atlas footprint |
| Maximum intermediate buffer | `16 MiB` (`16,777,216` B; `new_w × frame_h × 16` B) | Bounds the reusable horizontal-pass float buffer |
| Packed atlas texture side | `min(GPU max_texture_size, 8,192)` px | Includes 4 px grid alignment and at least 4 px between adjacent frames |
| Maximum residual draw scale | `10,000` | Rejects extreme ratios (`ratio >= 1e6` also falls back) |

If the desired resampled size exceeds any preflight limit (or shrinks a side below `1` px), the loader clamps the scale factor uniformly, rounds both frame dimensions to integer pixels, compensates with a residual GPU draw scale so the token still renders at the intended on-map size, and shows a warning notification whenever the residual scale differs from `1.0` by more than `1e-4`. If the scale ratio is rejected (`ratio >= 1e6`, residual scale `> 10,000`, or even minimum-scale resampling cannot fit), the loader shows the warning and falls back to unscaled packing with legacy draw scaling (or to the placeholder pawn with a warning if the unscaled sheet exceeds `4,096` frames or GPU atlas limits).

## Fallback and gutters

- An image without an `ISOS` (or legacy `isomap` `tEXt`/`iTXt`) chunk—or with malformed JSON, invalid legacy `frame`, or malformed `idle`/`run`—falls back to a **single static frame** anchored at `[image_w / 2, image_h]`. An explicit `frameGrid` requires a valid `frame` and valid grid dimensions.
- At load time, the renderer slices each grid cell into its own atlas entry aligned to a 4 px grid with at least 4 px of transparent gutter between adjacent frames, so linear texture filtering and mipmaps never bleed pixels from neighbors. Manual padding between frames in the source image is unnecessary.

## Sample generators

`make assets` runs two native Titan tools (`make_sample_token` and `make_sample_map`, sharing [`sample_art.titan`](../tools/sample_art.titan) to crop the Kenney sources and halve their dimensions with Lanczos-3 in premultiplied sRGB byte space; runtime `tile_size` resampling uses linear light instead) to build legacy intermediates under `build/assets/`, then runs `isomap-convert --verify --overwrite` to produce the published WebP samples:

- [`make_sample_token.titan`](../tools/make_sample_token.titan) → `module/tokens/kenney-adventurer.webp` (with embedded `ISOS` metadata).
- [`make_sample_map.titan`](../tools/make_sample_map.titan) → `module/maps/arcane-library.isomap.webp` (v2 bundle embedding the self-describing `sheets/kenney.webp` tileset with normalized v2 `ISOT`; see [Map Bundle Format Reference](map-format.md)).
