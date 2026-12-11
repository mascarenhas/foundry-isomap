## Token spritesheets

A token's **Isometric Spritesheet** (`flags.foundry-isomap.spritesheet`) must be an **8-bit
non-interlaced PNG** (subject to the same `8192 × 8192` / `16,777,216`-pixel limits as map
tiles). Its frame layout is stored as UTF-8 JSON inside a PNG `tEXt` chunk with keyword
`isomap`:

```json
{
  "frame": [62, 79],
  "anchor": [31.0, 72.0],
  "facings": ["ne", "e", "se", "s", "sw", "w", "nw", "n"],
  "animations": {
    "idle": { "start": 0, "count": 1, "fps": 6 },
    "run": { "start": 1, "count": 10, "fps": 14 }
  }
}
```

| Field | Type | Required / Default | Meaning |
|---|---|---|---|
| `frame` | `[int, int]` | Required | `[width, height]` of one frame in pixels (`1..image_size`); sheet holds `floor(image_w / w)` columns by `floor(image_h / h)` rows |
| `anchor` | `[number, number]` | Optional (`[frame_w / 2, frame_h]`) | Pixel within each frame that stands on the token's ground point (typically the character's feet) |
| `facings` | string[] | Optional (row `0` for all) | Screen direction of each row from top to bottom. Valid tokens: `"nw"`, `"w"`, `"sw"`, `"s"` (toward viewer), `"se"`, `"e"`, `"ne"`, `"n"`. Omitted facings borrow the nearest listed facing |
| `animations.idle` | object | Optional (`start: 0, count: 1, fps: 6`) | Frame range while standing still: `start` (0-based column), `count` (`>= 1`), optional `fps` (`> 0`, default `6.0`). Multi-frame idle animations play automatically when `count > 1` |
| `animations.run` | object | Optional (reuses `idle`) | Frame range while walking: `start` (0-based column), `count` (`>= 1`), optional `fps` (`> 0`, default `12.0`) |

**Fallback and gutters:**
- An image without an `isomap` `tEXt` chunk—or with malformed JSON, out-of-range frame columns,
  or non-positive `fps`—silently falls back to a **single static frame** anchored at the middle
  of its bottom edge (`[width / 2, height]`).
- At load time, the renderer slices each grid cell into its own atlas entry surrounded by a
  transparent gutter, so linear texture filtering and mipmaps never bleed pixels from adjacent
  frames. You do not need to add manual padding between frames in the source PNG.

## Reference scripts

- `tools/make_sample_map.py` builds `module/maps/arcane-library.zip` from a plain-text floorplan
  and Kenney's CC0 tiles, demonstrating how to generate `kind`, `depth`, `cutaway`, walls, and
  doors from a grid layout.
- `tools/make_sample_token.py` builds `module/tokens/kenney-adventurer.png` and embeds its
  `isomap` `tEXt` chunk with Pillow.
