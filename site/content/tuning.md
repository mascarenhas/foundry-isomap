---
{"title":"Spritesheet Tuning Guide","description":"How to align raw or misaligned token PNGs in the Isometric Spritesheet Tuner: grid detection, margins and gutters, foot anchors, tile_size calibration, facings, animations, and lossless export."}
---

This guide walks through turning a raw or misaligned character PNG into a grounded, properly scaled Foundry VTT isometric token using the [Spritesheet Tuner](/tuner/) (or `Ctrl+2` inside Studio, or `isomap-editor --tuner sheet.png` on desktop) without re-encoding a single pixel of artwork.

---

## 1. Open a raw or tagged PNG

Open the [Spritesheet Tuner](/tuner/) and click **Open Sheet (.png)**—or drop a PNG file directly onto the viewport. To practice on working examples first, launch [Kenney Adventurer](/tuner/?sample=kenney) or [Duster (8-dir)](/tuner/?sample=duster).

- **Tagged sheets** (containing an existing `tEXt` `isomap` chunk) load with their authored `frame`, `frameGrid`, `anchor`, `tile_size`, `facings`, and `animations` intact. Unknown keys and custom status animations are preserved.
- **Raw sheets** (no `isomap` chunk) trigger a single non-destructive alpha scan that proposes up to **three ranked grid candidates** with confidence scores and visual cell overlays. Nothing is overwritten until you apply a candidate or enter manual dimensions.

---

## 2. Lock in frame size, margins, and gutters

In the **Frame grid** inspector section, compare the grid overlay against the left-hand source sheet:

- **Tightly packed sheets** (`margin: [0, 0]`, `gap: [0, 0]`): set `frame: [width, height]` to match one cell. Studio omits `frameGrid` on export so the resulting PNG stays 100% compatible with Foundry module `v0.3.4` and `v0.4.0+`.
- **Sheets with outer margins or spacing gutters:** adjust `cols`, `rows`, `margin: [left, top]`, and `gap: [gx, gy]`. Studio writes these into the optional `frameGrid` object (`v0.4.0+`) instead of cropping or repacking pixels.
- **Watch Diagnostics & export:** check for cut-opaque seam warnings (art touching cell borders), empty cells inside active animation spans, or frame counts exceeding the `4,096`-frame limit.

---

## 3. Ground the character (`anchor`)

The `anchor: [ax, ay]` coordinate marks the exact frame-local pixel that sits on the isometric floor tile's center `(x, y)`—normally the midpoint between the character's feet.

In the right-hand live stage, toggle the floor diamond, foot crosshair, and contrast background, then align the figure visually:

- **Direct drag or numeric nudge:** Drag the artwork on the stage or nudge by pixel offsets `(dx, dy)`. Moving artwork **right or down** by `(dx, dy)` original pixels **subtracts** `(dx, dy)` from `anchor` (`anchor_x -= dx`, `anchor_y -= dy`), because the ground point moves opposite to the sprite shift.
- **Auto-baseline suggestion:** For raw sheets, Studio suggests a ground point from the first non-empty frame in each row and reports the opaque bounding-box spread across frames. Confirm the suggested layout or enter manual dimensions before exporting.
- **Check multiple facings and frames:** Scrub across `idle` and `run` frames to confirm feet stay planted without vertical jitter.

---

## 4. Calibrate visual scale (`tile_size`)

Isometric Maps rescales token sprites automatically to match any map's `tileWidth` when `tile_size` is set. Use the **Ground & scale** tab to preview the token against `1 × 1`, `2 × 2`, and `3 × 3` isometric footprints at your target map `tileWidth` (for example, `128` px or `256` px).

| Goal | Formula | Notes |
|---|---|---|
| Apply a visual multiplier `k > 0` to the current size | `tile_size = baseTileSize / k` | Unscaled sheets start from nominal `baseTileSize = 128`. Larger `tile_size` values make the token appear smaller on a given map; smaller values make it larger. |
| Match an opaque character height `H` px to `h` tile widths on a `1 × 1` token | `tile_size = H / h` | Example: a character `180` px tall targeting `0.72` tile widths gives `tile_size = 250`. |
| Multi-cell creatures (`2 × 2`, `3 × 3`) | Author `tile_size` for a `1 × 1` baseline | Foundry scales multi-cell tokens by `max(width, height) * draw_scale` automatically—do not bake the `2×` factor into `tile_size`. |

Check **Diagnostics & export** for `sheetfit` preflight limits (`8,388,608` total resampled pixels and `2,048` px max resampled frame side). If a target scale triggers residual GPU draw scaling, Studio displays the exact clamp warning so you can adjust before exporting.

---

## 5. Assign facing rows (`facings`)

In the **Facing rows** inspector section, label each row from top to bottom using screen directions:

```text
nw   w   sw   s   se   e   ne   n
```

(`s` faces toward the viewer; `n` faces away from the viewer.)

- Use the **4-way** or **8-way** quick presets, or reorder individual row labels directly.
- You never need to draw missing directions—Foundry borrows the nearest authored facing automatically, and Studio's turntable preview shows both exact authored rows and borrowed directions so you can verify every angle.

---

## 6. Configure animations (`animations`)

In the **Animation clips** inspector section, define contiguous column slices (`start` is 0-based; in the UI you can pick an inclusive last column and Studio calculates `count = last - start + 1`), `fps`, and `loop`:

- **Core cycles:** `idle` (default `6 fps`, `loop: true`) and `run` (default `12 fps`, `loop: true`).
- **Foundry V14 movement actions:** `walk`, `fly`, `fly_idle`, `jump` (`loop: false`), `swim`, `climb`, `crawl`, `burrow`, and `teleport` (shown as **Blink** in the Tuner, previewing forward departure and reverse arrival).
- **Status animations:** `prone`, `unconscious`, `stun` / `stunned`, plus any custom Foundry status ID key your game system sets on `actor.statuses`.

Use play/pause, frame step, scrubber, and the multi-facing contact strip to audit gait symmetry and loop seams.

---

## 7. Test live on a map and export losslessly

1. Click **Test on map** to pass your in-memory tuned PNG straight into the [Map Editor](/editor/) sandbox without saving to disk first. Place the token on a map, walk it across rooms and stacked decks, verify shadows, wall cutaway, and scale beside furniture—and switch back to Tuner anytime with zero lost edits.
2. Choose your target compatibility profile (`"current"` = Foundry module `v0.4.0+`, or `"0.3.4"` to verify zero `frameGrid` usage) and click **Export PNG**.
3. Studio rewrites **only** the `tEXt` `isomap` chunk (`replace_text`), streaming your original `IHDR`, `PLTE`, `tRNS`, `IDAT`, color profile, and unrelated chunks byte-for-byte with ASCII-safe JSON escaping.

For the full schema table and runtime playback priority order, see the [Token Spritesheet Format Reference](/docs/spritesheets/).
