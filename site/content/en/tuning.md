---
{"title":"Token Tuning Guide","description":"How to align raw or misaligned token PNGs in the Isomap Token Editor: 3-step raw PNG onboarding, icon-based animation and condition previews, amber foot handle grounding, live 1.00× scale, and lossless export."}
---

This guide walks through turning a raw or misaligned character PNG into a grounded, properly scaled Foundry VTT isometric token using the browser [Token Editor](/tokens/) or native `isomap-token-editor` (desktop `>= 860 pt` and compact/mobile `< 860 pt`) without re-encoding a single pixel of artwork.

---

## 1. Open a raw or tagged PNG

Open the [Token Editor](/tokens/) and click **Open PNG**—or drop a PNG file directly onto the window on desktop. To practice on working examples first, launch [Kenney Adventurer](/tokens/?sample=kenney) or [Duster (8-dir)](/tokens/?sample=duster).

- **Tagged sheets** (carrying an existing `tEXt` or UTF-8 `iTXt` `isomap` chunk) load straight onto the stage with their authored `frame`, `frameGrid`, `anchor`, `tile_size`, `facings`, and `animations` intact. Unknown keys and custom status animations are preserved.
- **Raw sheets** (no `isomap` chunk) run a non-destructive alpha scan and present a **3-step onboarding card**:
  1. **Confirm detected grid:** compare up to three ranked grid candidates with confidence scores overlaid live on the sheet (or switch to manual frame dimensions on desktop).
  2. **Label facings and animations:** choose a facing-row preset (`4-dir diagonal` or `8-dir clockwise`) and verify detected `idle`, `run`, and condition ranges.
  3. **Confirm & Open Stage:** unlock the live isometric stage for scale, grounding, condition previews, and lossless PNG export.

---

## 2. Preview animations, Foundry conditions, and directions

- **Icon-based Animation & Condition chips:** Select movement animations (`Idle`, `Run`, `Jump`, `Fly`, `Swim`, `Teleport`, etc.) and Foundry conditions (`Normal`, `Prone`, `Unconscious`, `Stunned`, custom statuses, and **`Defeated · Splat`**) in one click or tap. The **stage pill** displays the full localized active animation and condition name—including clear notices when `Teleport` previews Foundry's procedural vanish-and-materialize fallback, and live procedural `isomap.bloodsplat` rendering for `Defeated · Splat`.
- **8-way Direction compass / strip:** Pick any of the eight directions (`NW` through `SE`), cycle with `Left`/`Right` or `[`/`]`, or toggle **Turntable** for continuous 360° inspection. On 4-dir sheets, authored diagonals stay bright while borrowed cardinal angles show which row Foundry will reuse.
- **Playback & stage options:** Scrub individual frames, switch `0.5×`–`2.0×` playback speed, toggle **Compare** (translucent before/after ghost), switch `Dark` / `Light` / `Checker` contrast backgrounds, and test `1×1`, `2×2`, or `3×3` floor diamonds beside the labeled `0.0`–`2.0×` height ruler.

---

## 3. Ground the character (`anchor`) safely

The `anchor: [ax, ay]` coordinate marks the exact frame-local pixel resting on the isometric tile's ground center `(x, y)`—normally the midpoint between the character's feet.

- **Explicit amber foot handle (`>= 44 × 44 pt`):** Drag the amber handle on the floor diamond to slide the sprite over the stationary tile (moving artwork right/down by `(dx, dy)` subtracts `(dx, dy)` from `anchor`). An `8 pt` movement dead-zone prevents accidental taps from editing, `Escape` cancels an in-flight drag, and dragging or swiping anywhere outside the handle never modifies `anchor` or `revision`.
- **One-click alignment:** Use **Auto-detect feet** (analyzing real sprite alpha across frames) or **Center on tile** to snap quickly, then scrub `idle` and `run` to check gait stability.

---

## 4. Calibrate visual scale (`tile_size`)

The live **Scale** slider adjusts `tile_size` immediately with a physical reference that stays consistent across save and reopen: **`1.00×`** means the character's measured opaque height (`H` pixels on the default `idle` frame) equals `1.00` tile width (`tile_size = H / scale`).

| Control / Formula | Behavior |
|---|---|
| Live **Scale** slider & numeric presets (`0.75×`, `1.00×`, `1.25×`, `1.50×`) | Continuously updates `tile_size = H / scale` in real time. Larger `tile_size` makes a token smaller on a given map; smaller `tile_size` makes it larger. |
| **Reset to file** | Restores the opened PNG's original metadata baseline in one undoable step. |
| Multi-cell creatures (`2 × 2`, `3 × 3`) | Author `tile_size` for a `1 × 1` baseline; Foundry automatically multiplies multi-cell tokens by `max(width, height) * draw_scale`. |

---

## 5. Desktop `Advanced` accordion (collapsed by default)

On desktop (`>= 860 pt`), expand **Advanced** at the bottom of the right rail (omitted in compact/mobile `< 860 pt` layouts) when you need precision controls:

1. **Anchor & Scale:** exact `Anchor X`/`Y` fields, `1 px` nudge buttons, and exact `tile_size`.
2. **Frame Grid:** frame dimensions (`frame`), explicit `cols × rows`, `margin`, and `gap` (`frameGrid`, Foundry module `0.4.0+`) for artist sheets with spacing gutters—tightly packed sheets omit `frameGrid` automatically.
3. **Rows & Clips:** per-row `facings[]` order and `animations.*` start column, frame count, `fps`, and `loop`.
4. **Metadata JSON:** validation diagnostics (`4,096`-frame and `8,192`-px limits, `sheetfit` clamping warnings) and read-only JSON preview.

---

## 6. Export losslessly and test on a map

1. Click **Export PNG** to write **only** the updated `tEXt` `isomap` chunk (`image.png_writer.replace_text` with ASCII `\uXXXX` escaping), copying `IHDR`, `PLTE`, `tRNS`, `IDAT`, color profile, and unrelated chunks byte for byte.
2. Keep the exported PNG intact—image optimizers that strip text chunks will remove your alignment metadata.
3. To see the token walk, cast shadows, and trigger wall cutaway on a real dungeon, drop the exported PNG straight onto the [Map Editor](/editor/?sample=scifi) canvas in **Test Sight** mode.

For the complete schema table and runtime playback priority order, see the [Token Spritesheet Format Reference](/docs/spritesheets/).
