# Map Bundle and Spritesheet Format Reference

An isometric map bundle is a single `.zip` archive containing a root `map.json` manifest and the
PNG tile images it references. A Foundry VTT Scene renders isometrically when the background of
its viewed Level is set to `#path/to/map.zip` (the Scene and Level configuration forms add the
`#` prefix automatically when you pick or enter a `.zip` path).

```text
arcane-library.zip
├── map.json
└── tiles/
    ├── stone_N.png
    ├── stoneWall_S.png
    └── …
```

The bundle owns map geometry and lighting: tiles, layers, walls, doors, and map lights. Foundry
VTT remains the source of truth for everything else: tokens and their sight, grid size and
distance units (`scene.grid`), darkness and global illumination (`scene.environment`), door
state overrides (`flags.foundry-isomap.doors`), and explored fog (`FogExploration`).

## Archive and image constraints

| Asset | Supported formats | Hard limits | Unsupported |
|---|---|---|---|
| Map bundle (`.zip`) | Stored (method 0) or Deflate (method 8) | **64 MiB** (`67,108,864` B) uncompressed per entry | ZIP64, encryption, multi-disk archives, other compression methods |
| Tile and spritesheet PNGs | 8-bit per channel: grayscale (0), RGB (2), palette (3), grayscale + alpha (4), RGBA (6); `tRNS` transparency for grayscale, RGB, and palette | **8192 × 8192** px max per side; **16,777,216** total pixels (`64 MiB` RGBA) | 1/2/4/16-bit depth, interlaced PNGs, WebP/JPEG/SVG/GIF |
| Packed texture atlas | Built at load time from all bundle tiles plus placeholder pawns | Fits within `min(GPU max_texture_size, 8192)` px per side | Atlases exceeding device texture limits |

Crop tile PNGs tightly to their opaque bounds; the renderer packs every tile into a single
mipmapped atlas with transparent gutters around each sprite so filtering never bleeds across
neighbors.

## Coordinates and projection

A map is a grid of `cols × rows` square cells (`1` to `200` on each side). One cell equals one
Foundry Scene grid space. Cell `(x, y)` has its center at ground point `(x, y)`, so cell edges
lie on half-integer coordinates (`x ± 0.5`, `y ± 0.5`).

On screen, `x` increases toward the lower right and `y` increases toward the lower left:

```text
screen_x = (x - y) * tileWidth / 2
screen_y = (x + y) * tileHeight / 2
```

A cell's four edges follow Kenney's isometric tile-suffix naming:

| Edge | Ground line | Screen side |
|---|---|---|
| `S` | `y - 0.5` | Upper right |
| `E` | `x - 0.5` | Upper left |
| `N` | `y + 0.5` | Lower left |
| `W` | `x + 0.5` | Lower right |

## `map.json` schema

```json
{
  "format": "foundry-isomap",
  "version": 1,
  "name": "The Arcane Library",
  "grid": { "cols": 24, "rows": 24 },
  "projection": { "tileWidth": 128, "tileHeight": 64 },
  "tiles": { "stone_N": { "image": "tiles/stone_N.png", "anchor": [64.0, 32.0] } },
  "cells": ["........", "..####..", "..#x##..", "........"],
  "layers": [],
  "walls": [],
  "doors": [],
  "lights": []
}
```

### Top-level fields

| Field | Type | Required / Default | Constraints |
|---|---|---|---|
| `format` | string | Required | Must equal `"foundry-isomap"` |
| `version` | integer | Required | Must equal `1` |
| `name` | string | Optional (`"Isometric map"`) | Display name reported on the stage |
| `grid` | object | Required | `{ "cols": int, "rows": int }`, each in `1..200` |
| `projection` | object | Required | `{ "tileWidth": number, "tileHeight": number }`; `tileWidth >= 8`, `tileHeight >= 4` |
| `tiles` | object | Required | Map of tile name → tile definition (see [`tiles`](#tiles)) |
| `cells` | string[] | Required | Exactly `rows` strings, each exactly `cols` bytes (see [`cells`](#cells)) |
| `layers` | object[] | Optional (`[]`) | Ground and upright tile layers (see [`layers`](#layers)) |
| `walls` | object[] | Optional (`[]`) | Movement and sight segments (see [`walls`](#walls)) |
| `doors` | object[] | Optional (`[]`) | Interactive doors (see [`doors`](#doors)) |
| `lights` | object[] | Optional (`[]`) | Dynamic point lights (see [`lights`](#lights)) |
| `description`, `credits`, `license` | string | Optional (ignored by parser) | Freeform attribution metadata |

### `tiles`

Each key in `tiles` defines a named sprite image inside the archive and its ground anchor—the
image pixel `(ax, ay)` that sits on a cell's ground center `(x, y)`:

```json
"stone_N": { "image": "tiles/stone_N.png", "anchor": [64.0, 32.0] }
```

| Field | Type | Required | Constraints |
|---|---|---|---|
| `image` | string | Required | Archive-relative path to a PNG entry present in the `.zip` |
| `anchor` | `[number, number]` | Required | `[x, y]` pixel coordinate within the tile image |

### `cells`

`cells` contains one ASCII string per row (`y = 0 .. rows - 1`) with one character per column
(`x = 0 .. cols - 1`):

| Character | Meaning |
|---|---|
| `#` | Walkable floor a token can stand on |
| `x` | Occupied floor (column, table, furniture); drawn as floor but not walkable |
| `.` (or any other byte) | Void / outside the map |

### `layers`

Layers render in array order. Each layer has a `kind` (`"ground"` or `"upright"`), an optional
visual `elevation`, and a `tiles` array. An optional `"name"` field may be included for human
readability and is ignored by the parser.

- **`elevation`** (number, optional, default `0`): lifts all tiles in the layer visually by
  `elevation * tileHeight` pixels. `elevation` is purely visual (it does not create multi-story
  walkability) and is not supported on `doors`.

**Ground layer example** (flat tiles lit per pixel across their ground coordinates):

```json
{
  "kind": "ground",
  "elevation": 0,
  "tiles": [{ "tile": "stone_N", "x": 2, "y": 2 }]
}
```

**Upright layer example** (walls, columns, furniture, depth-sorted with tokens):

```json
{
  "kind": "upright",
  "elevation": 0,
  "tiles": [
    { "tile": "stoneWall_S", "x": 3, "y": 2, "kind": "wall-s", "depth": 4.5, "cutaway": true }
  ]
}
```

| Upright tile field | Type | Required / Default | Meaning |
|---|---|---|---|
| `tile` | string | Required | Tile key defined in `tiles` |
| `x`, `y` | integer | Required | Cell coordinate (`0 <= x < cols`, `0 <= y < rows`) |
| `kind` | string | Required | Placement within the cell for lighting base-lines and front/behind sorting: `wall-s`, `wall-e`, `wall-n`, `wall-w` (along that edge), `corner-s`, `corner-n` (meeting of edges `S`/`E` or `N`/`W`), `column-top`, `column-left`, `column-right` (corner post), `pillar`, or `prop` (cell center) |
| `depth` | number | Optional (`x + y`) | Drawing order: smaller depths draw first; a token's depth is `x + y` of its ground point |
| `cutaway` | boolean | Optional (`false`) | Whether this piece fades to `0.34` opacity when it covers a selected token or lit ground that token sees (full within `1.5` cells, smoothstep falloff to `5.0` cells). Cutaway pieces still block light and sight |

Tokens hidden behind opaque upright pieces (`alpha >= 0.55`)—including selected tokens when the
client **Wall cutaway** setting is off or the covering piece has `"cutaway": false`—are masked
via a D24S8 stencil pass and drawn as pixel-exact disposition-colored silhouettes.

### `walls`

Line segments on the ground plane between endpoints `a` and `b` (crossing segments are split
automatically when computing visibility polygons):

```json
{ "a": [5.5, 7.5], "b": [5.72, 7.5], "move": true, "sight": true }
```

| Field | Type | Required / Default | Meaning |
|---|---|---|---|
| `a`, `b` | `[number, number]` | Required | Segment endpoints in ground cell coordinates |
| `move` | boolean | Optional (`true`) | Blocks token steps and routing |
| `sight` | boolean | Optional (`true`) | Blocks map lights and token sightlines |

For example, a low table that blocks walking without blocking vision uses
`"move": true, "sight": false`.

### `doors`

Each door combines an upright piece (switching between two tiles) with a wall segment `a`–`b`
that blocks both movement and sight whenever the door is not `"open"`:

```json
{
  "id": "library",
  "x": 11,
  "y": 10,
  "kind": "wall-e",
  "a": [10.5, 9.72],
  "b": [10.5, 10.28],
  "state": "closed",
  "tiles": { "closed": "stoneWallDoorClosed_E", "open": "stoneWallDoorOpen_E" },
  "depth": 20.5,
  "cutaway": true
}
```

| Field | Type | Required / Default | Constraints |
|---|---|---|---|
| `id` | string | Required | Unique door identifier within the map (duplicates are rejected) |
| `x`, `y` | integer | Required | Cell coordinate inside `0..cols-1`, `0..rows-1` |
| `kind` | string | Required | One of the 11 upright `kind` values |
| `a`, `b` | `[number, number]` | Required | Blocking segment endpoints in ground coordinates |
| `state` | string | Required | Initial state in a fresh Scene: `"open"`, `"closed"`, or `"locked"` (secret doors are not supported) |
| `tiles` | object | Required | `{ "open": "<tile>", "closed": "<tile>" }`, both defined in `tiles` |
| `depth` | number | Optional (`x + y`) | Upright sorting depth |
| `cutaway` | boolean | Optional (`true`) | Whether the door leaf participates in wall cutaway |

Doors always sit at `elevation = 0`. An informational `"edge"` field (as written by
`tools/make_sample_map.py`) is ignored by the parser.

Runtime door states are stored on the Foundry Scene flag `flags.foundry-isomap.doors` (for
example, `{ "library": "open" }`), syncing across clients and persisting between sessions. Any
user can left-click a visible unlocked door to open or close it while the game is unpaused; only
a Gamemaster can lock or unlock doors (right-click, or left-click a locked door).

### `lights`

Dynamic point lights in linear RGB, sampled across a small disc to produce soft penumbra shadows
from every `sight` wall and closed door:

```json
{ "x": 2.0, "y": 2.0, "height": 40.0, "color": [1.0, 0.66, 0.32], "radius": 4.5 }
```

| Field | Type | Required / Default | Constraints |
|---|---|---|---|
| `x`, `y` | number | Required | Ground position in cell coordinates |
| `color` | `[number, number, number]` | Required | Light color in **linear RGB** (lighting is computed in linear space before sRGB output) |
| `radius` | number | Required | Reach in grid cells; must be `> 0` |
| `height` | number | Optional (`0.0`) | Height of the additive flame glow halo, in iso-plane pixels above ground |

Every entry in `lights` renders an additive flame glow halo at `(x, y)` lifted by `height` and
flickers gently when the client **Flickering lights** setting is enabled.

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
