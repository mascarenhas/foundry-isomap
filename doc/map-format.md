# Map Bundle Format Reference

An isometric map bundle is a single **`.isomap.webp`** file—a valid RFC 9649 Extended WebP
(`VP8X`) container holding a `map.json` manifest chunk (`ISOM`) and one or more nested tilesheet
WebP entries (`ISOF`), plus a small cover thumbnail viewable directly in Foundry VTT's
`FilePicker`, browsers, and OS file managers (for token spritesheets, see the
[Token Spritesheet Format Reference](spritesheet-format.md)). A Foundry VTT Scene renders
isometrically when the background of its viewed Level is set to `#path/to/map.isomap.webp` (or a
legacy `#path/to/map.zip`; the Scene and Level configuration forms add the `#` prefix
automatically when you pick or enter a bundle path, while plain `.webp` images are not treated as
map bundles).

```text
arcane-library.isomap.webp  (RFC 9649 Extended WebP)
├── VP8X + [ALPH] VP8 / VP8L   informational 160 px cover thumbnail
├── ISOM                       envelope(map.json)
└── ISOF*                      sorted nested file entries:
    ├── LICENSE.txt
    └── sheets/kenney.webp     (complete standalone WebP, may carry ISOT)
```

Legacy `.zip` map bundles (`map.json` + PNG entries, v1 and v2) remain fully readable for runtime
play and editor/CLI import, but Studio editors and MCP write `.isomap.webp` exclusively. Because
Foundry VTT V14 permits `.webp` uploads natively while rejecting `.zip` uploads, `.isomap.webp`
enables direct in-Foundry map authoring and cuts bundle sizes by roughly 70–79% with lossless
alpha.

The bundle owns map geometry, materials, and lighting: tiles, layers, walls, doors, lights, and
(in `version: 2`) stacked surfaces, links, and toggleable features. Foundry VTT remains the
single source of truth for everything else: tokens, conditions, movement modes, and sight; grid
size and distance units (`scene.grid`) plus the world diagonal rule (`core.gridDiagonals`);
darkness and global illumination (`scene.environment`); door overrides
(`flags.foundry-isomap.doors` plus sibling `flags.foundry-isomap.doorsEncoded` for non-flat
legacy v1 door IDs; level-scoped `flags.foundry-isomap.doorStates.<levelKey>` in v2); feature
overrides (`flags.foundry-isomap.features.<levelKey>`, v2); placed-token surface band
(`flags.foundry-isomap.surface`, level-qualified `{ levelId, band }`, v2); level-scoped spell
area templates (`flags.foundry-isomap.templates.<id>`, each storing `levelId`); and explored fog
(`FogExploration`).

**Schema versions vs. containers:**
The `map.json` schema (`version: 1` or `version: 2`) and the container (`.isomap.webp` or legacy
`.zip`) are independent:
- **`"version": 1`** — Supported in the Foundry VTT runtime (in either `.isomap.webp` or legacy
  `.zip`) since v0.1.0 for backward compatibility (with projection safety limits enforced on both
  schemas, and sibling `doorsEncoded` storage for exceptional legacy door IDs). `isomap-convert`
  preserves `version: 1` when repackaging a v1 `.zip` to `.isomap.webp`. The **Isomap Map
  Editor** (standalone or embedded) and MCP `map_open` edit `version: 2` bundles exclusively and
  reject v1 bundles with `v1_unsupported`; upgrade legacy v1 maps explicitly with
  `isomap-editor --upgrade-v1 <input.zip|input.isomap.webp> <output.isomap.webp>` (or
  `tools/upgrade_v1_map.titan`), which reports any renamed door IDs and notes that v1 and v2 door
  flags live in separate buckets.
- **`"version": 2`** — Current authoring and runtime format for multi-elevation dungeons,
  non-orthogonal geometry, emissive and additive art, secret doors, toggleable features, shared
  tilesheets, richer terrain, up to 5-level map mipmaps, and optional `studio` v2 semantic
  authoring metadata. Both bundled reference maps—`module/maps/arcane-library.isomap.webp`
  (`24 × 24`, embedding a self-describing `sheets/kenney.webp` tileset) and
  `scifi-dungeon.isomap.webp` (`76 × 54`, with 13 in-world GM switches, 10 features, 12 doors,
  and 29 lights)—use `version: 2`.

Module **0.4.0+** adds optional [point-light optics](#point-light-optics-v2) to v2 without bumping
the map schema version. An older 0.3.4 client ignores `optics` (treating a directional beam as a
360° light and ignoring `intensity: 0`); update all clients to 0.4.0+ before relying on directional
beams to keep an area dark.

---

## WebP container specification (RFC 9649)

All `foundry-isomap` WebP containers (`.isomap.webp` maps, `.webp` tilesets, and `.webp` token
spritesheets) are valid **RFC 9649 Extended WebP (`VP8X`)** files. Application chunks sit at the
end of the RIFF stream after the image bitstream and after any `EXIF`/`XMP ` chunks (per RFC 9649
§2.7.1.6), so standard decoders, browsers, and Foundry VTT's `FilePicker` display the image
normally while ignoring unknown chunks.

### Binary envelope and FourCCs

Four application FourCCs share an **8-byte little-endian envelope**:

```text
off 0  u8   format    must be 1
off 1  u8   codec     0 = stored, 1 = zlib
off 2  u16  name_len  0 for ISOM/ISOS/ISOT; 1..1024 UTF-8 path bytes for ISOF
off 4  u32  size      decoded byte length (checked against the role limit before inflating)
off 8  u8[] name      UTF-8 relative POSIX path (ISOF only)
...    u8[] body      stored bytes (length == size), or one complete zlib stream consuming all
                      remaining payload bytes and inflating to exactly `size` bytes
```

| FourCC | Role | Payload | Decoded limit |
|---|---|---|---|
| `ISOM` | Map bundle manifest | UTF-8 `map.json` (no BOM), exactly one per map bundle | **16 MiB** (`16,777,216` B) |
| `ISOF` | Map bundle nested file entry | Named entry bytes, repeatable, sorted bytewise by path | **64 MiB** (`67,108,864` B) per entry |
| `ISOT` | Tileset metadata | UTF-8 `foundry-isomap-tileset` v2 JSON (no `image` field) | **4 MiB** (`4,194,304` B) |
| `ISOS` | Token spritesheet metadata | UTF-8 `isomap` token spritesheet JSON | **4 MiB** (`4,194,304` B) |

- **Compression rule:** Writers use zlib (`codec = 1`) whenever it saves at least 1 byte, **except**
  for `ISOF` entries whose body begins with WebP or PNG magic, which are always stored (`codec = 0`)
  so nested image sheets remain byte-copyable verbatim.
- **JSON fidelity:** Every JSON rewrite preserves explicit `null` values (including at array tails)
  and stores UTF-8 directly without ASCII escaping. Unchanged JSON chunks are copied as raw bytes.
- **Magic sniffing and conflict rules:** Readers classify inputs by file magic (`RIFF????WEBP`,
  `PK\x03\x04`, or `\x89PNG\r\n\x1a\n`), never by filename extension.
  - A file containing `ISOM` is a map bundle and **must not** also contain top-level `ISOS` or
    `ISOT`.
  - Top-level `ISOS` and `ISOT` together are rejected as ambiguous.
  - Duplicate `ISOM`, `ISOS`, or `ISOT` chunks are rejected.
  - Unknown FourCCs (including other `ISO*` codes) are ignored on read and preserved in order on
    write.

### Map bundle layout (`.isomap.webp`)

```text
RIFF/WEBP
├── VP8X                 canvas = cover size, ALPHA flag per cover
├── [ALPH] VP8  | VP8L   informational cover thumbnail (readers never use it for tiles)
├── ISOM                 envelope(map.json, decoded <= 16 MiB), exactly one
├── ISOF*                envelope(name = entry path, body = entry bytes), sorted bytewise by path
└── [unknown chunks, preserved in original order]
```

- **Cover image:** A center square crop (`min(w, h)`) of the first image entry in path order,
  resampled in sRGB to fit `160 × 160` px and encoded lossy **q75** with lossless alpha. A blank
  zero-sheet map uses a canonical `1 × 1` transparent lossless WebP cover. Updates preserve the
  existing cover byte for byte unless replacing the canonical blank when an image entry is added.
- **Nested `ISOF` entries:** Paths follow relative POSIX rules (no leading `/`, `\`, `:`, empty,
  `.`, or `..` segments, no NUL, at most `1,024` bytes, no duplicates; `map.json` is reserved).
  Image entries are complete standalone WebP files (readers also accept nested PNGs for
  robustness); nested images **must not** contain `ISOM` or `ISOF` (nesting depth is strictly `1`),
  and nested WebPs may carry an `ISOT` tileset chunk. Ancillary entries such as `LICENSE.txt` are
  preserved byte for byte.
- **Encoding defaults:** When encoding images from PNG or baking loose tiles, Studio and
  `isomap-convert` default to **lossy `VP8 ` quality `90` + lossless `ALPH`** (exact alpha channel,
  zeroed RGB on fully transparent pixels), with an optional **lossless `VP8L`** mode.
- **Zero-reencode RIFF chunk splicing guarantees:**

  | Operation | Chunks rewritten | Chunks kept byte-identical |
  |---|---|---|
  | Map-only edit (walls, doors, lights, switches, placements, metadata) | `ISOM` | cover chunks, all `ISOF`, unknown chunks |
  | Token or tileset metadata edit | `ISOS` / `ISOT` | `VP8X` payload (once extended), `ALPH`, `VP8 `/`VP8L`, `EXIF`, `XMP `, unknown |
  | Import an existing `.webp` tileset into a map | new `ISOF` (verbatim tileset bytes) + `ISOM` | cover and all other `ISOF` entries |
  | Extract a tileset from a map | nested `ISOF` body verbatim (splicing `ISOT` only if `tileDefaults` differ) | nested image bitstream chunks |
  | Legacy `.zip` or `.png` import/conversion | each PNG image encoded **once** on entry | ancillary entries verbatim |

---

## Archive and image constraints

| Asset | Supported formats | Hard limits | Unsupported |
|---|---|---|---|
| Map bundle (`.isomap.webp`) | RFC 9649 Extended WebP (`VP8X` + `ISOM` + `ISOF*`) | **64 MiB** (`67,108,864` B) whole file; **16 MiB** `ISOM`; **64 MiB** per `ISOF`; **256 MiB** total decoded; **4,096** entries | Nested `ISOM`/`ISOF` (depth > 1), duplicate/ambiguous `ISO*` chunks, animated WebP (`ANIM`) |
| Legacy map bundle (`.zip`, read/import only) | Stored (method 0) or Deflate (method 8) | **64 MiB** (`67,108,864` B) whole file / per entry; **256 MiB** total decoded; **4,096** entries | ZIP64, encryption, multi-disk archives, other compression methods |
| Tile and spritesheet images | **WebP** (`VP8 ` + `ALPH`, `VP8L`, `VP8X`) and legacy **8-bit PNG** (grayscale 0, RGB 2, palette 3, grayscale + alpha 4, RGBA 6, `tRNS`) | **8,192 × 8,192** px max per side; **16,777,216** total pixels (`64 MiB` RGBA) | Animated WebP, 1/2/4/16-bit PNG, interlaced PNG, JPEG/SVG/GIF |
| Packed texture atlas | Built at load time from unique tile rects plus placeholder pawns and selection ring | Fits within `min(GPU max_texture_size, 8,192)` px per side | Atlases exceeding device texture limits |

Crop standalone tile images tightly to their opaque bounds (or pack them into shared tilesheets via
v2 `rect`). At load time, the renderer packs sprites into a mipmapped atlas with transparent
gutters so filtering never bleeds across neighbors:
- **`version: 1`:** reuses decoded images by path but packs one physical slot per logical tile,
  with 3 mip levels (`1×`, `0.5×`, `0.25×`) and 4 px grid alignment and gutters.
- **`version: 2`:** deduplicates physical atlas slots by `(image, normalized rect)` and packs up
  to **5 mip levels** (`1×` down to `0.0625×`), preflighted with `16 px` grid alignment and
  spacing (`q = 16`) for crisp fit-to-screen zoom on large or high-resolution maps; automatically
  falls back to `q = 8` (4 levels) then `q = 4` (3 levels) if needed to stay within device texture
  limits.

Bundles are fetched with `no-cache` conditional revalidation (capped at `64 MiB` while streaming);
`map.json` is always parsed fresh on load, while packed base-level map atlases cache locally in the
browser's Origin Private File System (OPFS) keyed by exact bundle bytes and GPU texture limit so
edited bundles rebuild automatically.

---

## Coordinates and projection

A map is a grid of `cols × rows` square cells (`1` to `200` on each side). One cell equals one
Foundry Scene grid space. Cell `(x, y)` has its center at ground point `(x, y)`, so cell edges
lie on half-integer coordinates (`x ± 0.5`, `y ± 0.5`).

On screen, `x` increases toward the lower right, `y` increases toward the lower left, and
elevation `z` (in cells; signed in v2) lifts geometry upward by `z * tileHeight` pixels:

```text
screen_x = (x - y) * tileWidth / 2
screen_y = (x + y) * tileHeight / 2 - z * tileHeight
```

### Orthogonal edge suffixes (Kenney convention — v1 & v2)

Orthogonal walls (`wall-s`, `wall-e`, `wall-n`, `wall-w`) and corners (`corner-s`, `corner-n`)
follow Kenney's isometric tile-suffix naming:

| Edge | Ground line | Screen side |
|---|---|---|
| `S` | `y - 0.5` | Upper right |
| `E` | `x - 0.5` | Upper left |
| `N` | `y + 0.5` | Lower left |
| `W` | `x + 0.5` | Lower right |

### Grid-midpoint bevels (v2 diagonal kinds)

Diagonal bevel shorthand kinds (`wall-nw`, `wall-ne`, `wall-se`, `wall-sw`) use standard **grid**
cardinal edge midpoints—`N = (x, y - 0.5)`, `E = (x + 0.5, y)`, `S = (x, y + 0.5)`,
`W = (x - 0.5, y)`—independent of Kenney's orthogonal suffixes:

| Kind | Ground span (`A → B`) | Connects |
|---|---|---|
| `wall-nw` | `(x - 0.5, y) → (x, y - 0.5)` | Grid W → N |
| `wall-ne` | `(x, y - 0.5) → (x + 0.5, y)` | Grid N → E |
| `wall-se` | `(x + 0.5, y) → (x, y + 0.5)` | Grid E → S |
| `wall-sw` | `(x, y + 0.5) → (x - 0.5, y)` | Grid S → W |

---

## `map.json` Version 1 Reference

Version 1 bundles retain v1 semantics: unknown keys are ignored, unknown cell bytes are treated
as void, layer elevations are visual-only, doors sit at `elevation = 0`, and runtime door states
stay on flat `flags.foundry-isomap.doors` (with sibling `flags.foundry-isomap.doorsEncoded` only
for exceptional non-flat legacy door IDs); projection dimension/area safety limits apply to both
schemas.

```json
{
  "format": "foundry-isomap",
  "version": 1,
  "name": "The Arcane Library",
  "grid": { "cols": 8, "rows": 4 },
  "projection": { "tileWidth": 128, "tileHeight": 64 },
  "tiles": { "stone_N": { "image": "tiles/stone_N.png", "anchor": [64.0, 32.0] } },
  "cells": ["........", "..####..", "..#x##..", "........"],
  "layers": [],
  "walls": [],
  "doors": [],
  "lights": []
}
```

### Top-level fields (v1)

| Field | Type | Required / Default | Constraints |
|---|---|---|---|
| `format` | string | Required | Must equal `"foundry-isomap"` |
| `version` | integer | Required | `1` (or `2` for v2 opt-in; other values are rejected) |
| `name` | string | Optional (`"Isometric map"`) | Display name reported on the stage |
| `grid` | object | Required | `{ "cols": int, "rows": int }`, each in `1..200` |
| `projection` | object | Required | `{ "tileWidth": number, "tileHeight": number }`; finite numbers with `tileWidth >= 8`, `tileHeight >= 4`, max `4,096` px per side (`MAX_TILE_SIDE`), and `tileWidth * tileHeight <= 4,194,304` px (`MAX_TILE_AREA`, bounding the 16 MiB RGBA selection ring) |
| `tiles` | object | Required | Map of tile name → tile definition |
| `cells` | string[] | Required | Exactly `rows` strings, each exactly `cols` bytes |
| `layers` | object[] | Optional (`[]`) | Ground and upright tile layers |
| `walls` | object[] | Optional (`[]`) | Movement and sight segments |
| `doors` | object[] | Optional (`[]`) | Interactive doors |
| `lights` | object[] | Optional (`[]`) | Dynamic point lights |
| `description`, `credits`, `license` | string | Optional (ignored by parser) | Freeform attribution metadata |

### `tiles` (v1)

Each key in `tiles` defines a named sprite image inside the archive and its ground anchor—the
image pixel `(ax, ay)` that sits on a cell's ground center `(x, y)`:

```json
"stone_N": { "image": "tiles/stone_N.png", "anchor": [64.0, 32.0] }
```

| Field | Type | Required | Constraints |
|---|---|---|---|
| `image` | string | Required | Bundle-relative path to a WebP (or legacy PNG) image entry present in the bundle |
| `anchor` | `[number, number]` | Required | `[x, y]` pixel coordinate within the tile image |

### `cells` (v1)

`cells` contains one ASCII string per row (`y = 0 .. rows - 1`) with one character per column
(`x = 0 .. cols - 1`):

| Character | Meaning |
|---|---|
| `#` | Walkable floor a token can stand on |
| `x` | Occupied floor (column, table, furniture); drawn as floor, blocked for normal walking, passable by flying, teleporting, and semi-ghost tokens; jumping tokens may leap across `x` cells but cannot land on them (diagonal walking may step past one `x` neighbor when the opposite orthogonal neighbor is `#`) |
| `.` (or any other byte in v1) | Void / outside the map |

### `layers` (v1)

Ground layers render first in array order, followed by upright pieces sorted in depth order
(tokens interleave with uprights by depth). Each layer has a `kind` (`"ground"` or `"upright"`),
an optional visual `elevation`, and a `tiles` array. An optional `"name"` field may be included
for human readability and is ignored by the parser.

- **`elevation`** (number, optional, default `0`): in v1, lifts all tiles in the layer visually
  by `elevation * tileHeight` pixels (purely visual; not supported on v1 `doors`).

**Ground layer example:**

```json
{
  "kind": "ground",
  "elevation": 0,
  "tiles": [{ "tile": "stone_N", "x": 2, "y": 2 }]
}
```

**Upright layer example:**

```json
{
  "kind": "upright",
  "elevation": 0,
  "tiles": [
    { "tile": "stoneWall_S", "x": 3, "y": 2, "kind": "wall-s", "depth": 4.5, "cutaway": true }
  ]
}
```

| Upright tile field (v1) | Type | Required / Default | Meaning |
|---|---|---|---|
| `tile` | string | Required | Tile key defined in `tiles` |
| `x`, `y` | integer | Required | Cell coordinate (`0 <= x < cols`, `0 <= y < rows`) |
| `kind` | string | Required | `wall-s`, `wall-e`, `wall-n`, `wall-w`, `corner-s`, `corner-n`, `column-top`, `column-left`, `column-right`, `pillar`, or `prop` |
| `depth` | number | Optional (`x + y`) | Drawing order: smaller depths draw first; a token's depth is `x + y` of its ground point |
| `cutaway` | boolean | Optional (`false`) | Whether this piece fades to `0.34` opacity when it covers a selected token or lit ground that token sees (full within `1.5` cells, smoothstep falloff to `5.0` cells). Fading an upright tile visually does not alter any `walls[]` or door sight/movement segments |

Tokens occluded behind opaque upright pieces (`alpha >= 0.55`)—including selected tokens when
the client **Wall cutaway** setting is off or the covering piece has `"cutaway": false`—are
masked via a D24S8 stencil pass and drawn as pixel-exact disposition-colored silhouettes.

### `walls` (v1)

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

### `doors` (v1)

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
| `kind` | string | Required | One of the 11 v1 upright `kind` values |
| `a`, `b` | `[number, number]` | Required | Blocking segment endpoints in ground coordinates |
| `state` | string | Required | Initial state in a fresh Scene: `"open"`, `"closed"`, or `"locked"` |
| `tiles` | object | Required | `{ "open": "<tile>", "closed": "<tile>" }`, both defined in `tiles` |
| `depth` | number | Optional (`x + y`) | Upright sorting depth |
| `cutaway` | boolean | Optional (`true`) | Whether the door leaf participates in wall cutaway |

An informational `"edge"` field (as written by [`tools/make_sample_map.titan`](../tools/make_sample_map.titan)) is ignored by the
parser. Runtime door states in v1 are stored verbatim on `flags.foundry-isomap.doors` (for
example, `{ "library": "open" }`); non-flat legacy v1 door IDs (containing `.`, starting with
`-=` or `==`, or matching reserved JavaScript keys) are stored under sibling
`flags.foundry-isomap.doorsEncoded` using `k_<percent-encoded>` keys.

### `lights` (v1)

Dynamic point lights in linear RGB, sampled across a small disc to produce soft penumbra shadows
from every `sight` wall and closed door:

```json
{ "x": 2.0, "y": 2.0, "height": 40.0, "color": [1.0, 0.66, 0.32], "radius": 4.5 }
```

| Field | Type | Required / Default | Constraints |
|---|---|---|---|
| `x`, `y` | number | Required | Ground position in cell coordinates |
| `color` | `[number, number, number]` | Required | Light color in **linear RGB** |
| `radius` | number | Required | Reach in grid cells; must be `> 0` |
| `height` | number | Optional (`0.0`) | Height of the additive flame glow halo, in iso-plane pixels above ground |

---

## `map.json` Version 2 Reference

Setting `"version": 2` opts a bundle into all extensions below while keeping every v1 top-level
section (`grid`, `projection`, `tiles`, `cells`, `layers`, `walls`, `doors`, `lights`) valid as
a starting point.

### 1. Versioning, safe identifiers, and strict validation

**New top-level fields in v2:**

| Field | Type | Required / Default | Meaning |
|---|---|---|---|
| `version` | integer | Required (`2`) | Enables v2 parsing, stacked supports, materials, terrain, features, secrets, and deep mips |
| `maxStep` | number | Optional (`0.5`) | Maximum automatic height difference (in cells, `>= 0`) a walking token can step between adjacent cells without a link |
| `features` | object | Optional (`{}`) | Dictionary of named toggleable feature switches (see [§7](#7-secret-doors-independent-blockers-and-toggleable-features)) |
| `switches` | object[] | Optional (`[]`) | In-world GM controls on existing cells (see [§7](#7-secret-doors-independent-blockers-and-toggleable-features)) |
| `cellOverrides` | object[] | Optional (`[]`) | Feature-gated terrain overrides applied over `cells` or deck supports (see [§7](#7-secret-doors-independent-blockers-and-toggleable-features)) |
| `links` | object[] | Optional (`[]`) | Explicit bidirectional elevation/surface transitions such as ladders and lifts (see [§3](#3-multi-elevation-and-stacked-surfaces-passunder)) |
| `studio` | object | Optional | Authoring defaults and palette hints, ignored by the Foundry renderer (see [Studio settings](#studio-settings)) |

**Safe ASCII identifier rule (v2):** All v2 `doors[].id`, `switches[].id`, `features` keys, and `surface` band
names must match `[A-Za-z0-9_-]{1,64}` and must not be reserved JavaScript object properties
(`__proto__`, `prototype`, `constructor`, `toString`, `valueOf`, `hasOwnProperty`,
`isPrototypeOf`, `propertyIsEnumerable`, `toLocaleString`, `__defineGetter__`,
`__defineSetter__`, `__lookupGetter__`, `__lookupSetter__`) or Foundry V14 operators (`_del`,
`_replace`, `ForcedDeletion`, `ForcedReplacement`). In addition, `"base"` is reserved for the
base surface and cannot be used as a `passUnder` deck name.

**Strict v2 validation:** Unlike v1's lenient defaults, v2 rejects malformed inputs with error
messages naming the offending entry (`layers[i].tiles[j]`, door, feature, or key):
- Any `version` other than `1` or `2`.
- Non-finite or out-of-range numeric values (v2 strict numeric fields reject `|value| > 1,000,000`,
  negative `maxStep`, negative light color channels, `alpha`/`emissive`/`tint` outside `0..1`, or
  `haloRadius <= 0`).
- Degenerate segments (length `<= 1e-6`) on `walls[]`, `doors[]`, `span`, or `sortLine`.
- Specifying both `unlit` and `emissive` on the same JSON object.
- Specifying `invertFeature` without `feature`, or referencing an unknown `feature` or `surface`.
- Duplicate `doors[].id`, out-of-bounds `tiles[].rect`, or `footprint` on non-`prop`/`pillar`
  kinds or extending outside grid bounds.
- Conflicting active supports for the same `(deck, cell)` or non-increasing heights across
  overlapping bands at the same `(x, y)` (mutually exclusive `feature`/`invertFeature`
  alternatives are permitted).

---

#### Studio settings

Studio keeps editing defaults under `studio` rather than changing the gameplay schema.
This block is optional; a map exported without it still uses the same tiles, geometry and lighting.

```json
{
  "studio": {
    "version": 1,
    "elevationStep": 0.25,
    "gridDistance": 5,
    "gridUnits": "ft",
    "preview": { "darkness": 0.3, "globalLight": false, "sky": [1, 1, 1] },
    "palette": {
      "stone_N": { "kind": "ground", "order": 0, "tags": ["stone"] }
    }
  }
}
```

- `version` identifies the Studio settings schema, **not** the map version. The current value is `2` (`1` remains accepted on read; see [§9](#9-authoring-metadata-studio-v2-and-ground-painters-order)).
- `elevationStep` is a positive snap increment in cells for the height brush. It does not affect
  `maxStep` or the conversion `liftPx = elevation × tileHeight`.
- `gridDistance` is a positive distance per cell; `gridUnits` is the label. Both describe the
  preview only. The Foundry Scene still sets the grid scale and units during play.
- `preview.darkness` is in `0..1`, `globalLight` a boolean, and `sky` an RGB triple in `0..1`.
  These preview defaults never override Foundry's environment settings.
- `palette` is keyed by the corresponding tile names in `tiles`. Each value supplies authoring
  hints such as zero-based display order, tags and a default piece kind or wall side. Actual
  placements in `layers` determine what the game renders. Test tokens, camera position, preview
  toggles and exploration history do not become map geometry or Foundry flags.

---

### 2. Tilesheet sub-rects, aliasing, and placement transforms

Pack multiple sprites into shared WebP (or legacy PNG) tilesheets and reuse them with zero
duplicated pixels in the bundle or GPU atlas.

**`tiles` definition fields (v2):**

| Field | Type | Required / Default | Constraints & behavior |
|---|---|---|---|
| `image` | string | Required | Non-empty bundle-relative image path (`ISOF` entry in `.isomap.webp`, or member path in legacy `.zip`). Each unique path is decoded **once** per bundle |
| `rect` | `[x, y, w, h]` | Optional (full image) | Non-negative integer top-left origin and positive size (`w <= img_w - x`, `h <= img_h - y`). A whole-image rect `[0, 0, img_w, img_h]` normalizes to the same physical slot as omitting `rect`. Identical `(image, normalized rect)` entries share one physical atlas slot |
| `anchor` | `[ax, ay]` | Required | Pixel coordinate **in the final displayed rectangle** (after `flipX`, if set on the tile definition; the loader does **not** auto-mirror a tile definition's anchor) |
| `flipX` | boolean | Optional (`false`) | Horizontally mirrors UVs at draw time (and alpha hit-testing) with **zero** extra atlas pixels |

**Placement-level transforms (ground, upright, and door placements):**

| Field | Type | Default | Meaning |
|---|---|---|---|
| `flipX` | boolean | `false` | Toggles horizontal flip via XOR with the tile definition's `flipX`, and mirrors the logical tile anchor (`ax → rect_w - ax`) once for that placement |
| `offset` | `[dx, dy]` | `[0, 0]` | Visual shift in **fractional ground cells** before projection (not pixels). Moves the drawn sprite and shifts authored `span`/`sortLine` consistently; does **not** move logical cells, walkable supports, walls, or doors |

```json
"tiles": {
  "wall_e": { "image": "sheets/dungeon.webp", "rect": [0, 0, 128, 128], "anchor": [64, 96] },
  "wall_s": { "image": "sheets/dungeon.webp", "rect": [0, 0, 128, 128], "anchor": [64, 96], "flipX": true },
  "crate_alt": { "image": "sheets/dungeon.webp", "rect": [128, 0, 64, 64], "anchor": [32, 48] }
}
```

---

### 3. Multi-elevation and stacked surfaces (`passUnder`)

Elevations are signed floating-point heights in **cells** (for example, on a `2 m/cell` map,
`-1.5` is a `-3 m` sunken lake, `-2.5` is a `-5 m` cistern, and `+1.5` is a `+3 m` overhead
catwalk).

#### Base surface vs. decals vs. `passUnder` decks

- **Base surface (`"base"`):** Every non-void cell in `cells` exists on band `"base"`. Its
  height comes from the topmost active ordinary ground tile (`floor: true`, `passUnder: false`)
  at that cell (highest `elevation`; later file order breaks ties). A non-void base cell with no
  ground tile retains its `cells` terrain at `elevation = 0`. Ground art never turns a `.` base
  cell into walkable floor.
- **Decorative ground decals (`floor: false`):** Setting `"floor": false` on a ground layer or
  placement draws flat artwork (scorch marks, energy overlays, water ripples, grates over pits)
  without creating or modifying walkable support. A `floor: false` layer may target `"base"` or
  any declared deck surface without setting `passUnder: true`.
- **Stacked walk-under decks (`passUnder: true`):** Setting `"passUnder": true` on a ground
  layer creates a distinct walkable support band above lower geometry (for example, bridges and
  catwalks suspended over a swimmable lake or open pit):
  - **`surface`** (string): band name; defaults to `"deck"` when `passUnder: true` (and `"base"`
    otherwise). Cannot be `"base"`.
  - **Up to 4 total bands** including `"base"` (`base` + up to 3 stacked deck bands).
  - **Vertical band order:** band ordinals are assigned in order of first defining `passUnder`
    layer—**author lower decks before higher decks** (never rely on alphabetical names or
    feature state).
  - **Strict stacking rules:** at any `(x, y)`, each deck band may have at most one active
    support (`floor: true`; additional art on that deck uses `floor: false`), and overlapping
    bands must have **strictly increasing elevation** (`base < band 2 < band 3 < band 4`). A
    named band may vary in elevation across different cells (sloped bridges/ramps). A deck over
    a `.` void or `_` pit does not create a lower walkable cell.
  - **`terrain`** (string, optional on `passUnder` deck layers/placements, default `"#"`): sets
    deck cell terrain to `"#"`, `"x"`, `"~"`, or `"_"` (not `"."`).
  - **Deck-scoped objects:** uprights, doors, and lights standing on a deck must specify that
    deck's `"surface"` and matching `elevation`; `links` reference endpoint bands
    (`[x, y, "surface"]`) rather than an `elevation` field.

**Ground layer & placement fields (v2 additions):**

| Field | Where | Type | Default | Meaning |
|---|---|---|---|---|
| `elevation` | Layer, placement | number (signed cells) | `0` (placement inherits layer) | Height in cells (`liftPx = elevation * tileHeight`) |
| `passUnder` | Layer | boolean | `false` | Creates a distinct stacked support band at each active `floor: true` placement |
| `surface` | Layer | string | `"deck"` if `passUnder`, else `"base"` | Target band name (`"base"` or a declared deck band) |
| `floor` | Layer, placement | boolean | `true` (placement inherits layer) | `false` draws decals without defining walkable support (`floor: true` on a deck requires `passUnder: true` on the layer) |
| `terrain` | Deck layer, deck placement | `"#"` \| `"x"` \| `"~"` \| `"_"` | `"#"` | Terrain type of each active deck cell (invalid on `"base"` or `floor: false`) |
| `flipX`, `offset` | Placement | — | — | See [§2](#2-tilesheet-sub-rects-aliasing-and-placement-transforms) |
| `unlit`/`emissive`, `blend`, `alpha`, `tint` | Layer, placement | — | — | See [§6](#6-emissive-unlit-additive-materials-and-per-light-controls) |
| `feature`, `invertFeature` | Layer, placement | — | — | See [§7](#7-secret-doors-independent-blockers-and-toggleable-features) |

#### Step height (`maxStep`) and vertical `links`

- **`maxStep`** (top-level number, default `0.5` cells): walking and semi-ghost tokens
  automatically step between adjacent cells whose elevation difference is `<= maxStep`. Same-band
  neighbors are preferred; automatic cross-band transitions happen only at deck boundaries where
  one band starts or ends within `maxStep` (preventing accidental jumps between parallel stacked
  corridors or plunging off a broken high catwalk).
- **`links`** (top-level array): explicit bidirectional connections (ladders, pylons, vertical
  shafts, lifts) that override `maxStep` between the **same cell** across bands or between
  **cardinal neighbors** (`|dx| + |dy| <= 1`; diagonal links are rejected):

  ```json
  "links": [
    { "from": [7, 5, "base"], "to": [7, 5, "catwalk"] },
    { "from": [12, 4, "base"], "to": [13, 4, "catwalk"], "feature": "ladderDown" }
  ]
  ```

  Each endpoint is `[x, y]` (defaults to `"base"`) or `[x, y, "surface"]`. Endpoints must differ
  and stay within grid bounds. Links still respect walls, doors, active supports, and movement
  mode; optional `feature` / `invertFeature` gates whether the link is active.

#### Runtime elevation, View Surface selector, and sight/fog scope

- **Painter's order and occlusion:** The renderer draws one complete section per support band
  (base first, then ascending `passUnder` decks), completing each band's ground tiles, decals,
  uprights, tokens, glows, and silhouettes before the next deck paints over them. Opaque upper
  decks naturally occlude lower tokens, bloodsplats, icons, labels, and HUDs; holes in a deck
  reveal the band below. Wall cutaway is scoped to the selected token's own band (selecting a
  swimmer under a catwalk never fades catwalk walls).
- **Foundry vertical convention (v2):**
  - `TokenDocument.elevation` acts as a signed fly/dive **offset** relative to
    `canvas.level.elevation.base` in Scene distance units:
    `effectiveLift = support.lift + (token.elevation - level.elevation.base) / grid.distance * tileHeight`.
    Ordinary walkers stay at the Level's base elevation and follow slopes and sunken floors
    automatically; flying/diving offsets stay intact across stairs.
  - `flags.foundry-isomap.surface` persists `{ levelId, band }` independently of elevation offset.
  - 3D route distances pass `{ x, y, elevation }` (Scene pixels for `x` and `y`, Scene distance
    units for `elevation`) on every waypoint to Foundry's `canvas.grid.measurePath`.
- **View Surface selector:** On stacked maps, a client-local selector lets you view **Top** (all
  bands), **Base**, or a named deck (hiding higher bands' geometry, tokens, halos, and clicks so
  tokens beneath decks stay clickable and playable without mutating Foundry state; under Token
  Vision, underside inspection requires a controlled viewer with access to that band).
- **Sight and fog scope:** Stacked `passUnder` decks are bridges/catwalks inside a **single
  Foundry Level**—they share that Level's projected XY visibility polygons and `FogExploration`
  record. Use separate Foundry Levels when you need completely independent multi-story fog and
  line-of-sight.

---

### 4. Terrain semantics and low-barrier walls

#### Terrain characters (`cells` in v2, deck `terrain`, and `cellOverrides`)

| Char | Meaning | Walk | Semi-ghost | Swim | Fly | Jump | Blink |
|---|---|---|---|---|---|---|---|
| `#` | Dry walkable floor | Yes | Anchor | Yes | Full footprint | Land | Anchor |
| `x` | Occupied prop/obstacle | No | Yes | No | Yes | Cross only (no landing) | Yes |
| `~` | Water / hazard | Yes (`+8` step penalty) | Yes (`+8` step penalty) | Yes (normal cost) | Yes (normal cost) | Cross & legal landing | Yes |
| `_` | Open drop / pit | No | No | No | Cross & hover | Cross only (no landing) | Cross only |
| `.` | Void / outside map | No | No | No | No | No | Cross only |

- **Water routing weight (`~`):** For walking and semi-ghost tokens, each step whose destination
  footprint touches `~` incurs an internal A* routing penalty equivalent to **+8 straight steps**
  (`+8000` vs `1000` per straight cell) so auto-routing prefers dry walkways unless the dry detour
  costs more than the water penalty or the clicked destination is itself water. The penalty biases
  path selection only—it never inflates measured distance or movement tallies. Tokens in Foundry's
  `swim` movement action pay zero water penalty (and untagged swimmers prefer lower water at
  stacked cells).
- **Open drop (`_`):** Distinct from `.` void—flying tokens can cross or hover over `_`, and
  jumping tokens can leap across `_` to land on `#` or `~` on the far side, while casual walking
  and semi-ghost movement cannot step onto `_`.

#### Low-barrier and band-scoped `walls` (v2)

| Field | Type | Default | Meaning |
|---|---|---|---|
| `a`, `b` | `[number, number]` | Required | Non-degenerate segment endpoints in ground cell coordinates |
| `move` | `true` \| `false` \| `"walk"` | `true` | `true`: blocks Walk, Semi-Ghost, Swim, Fly, and Jump (ignored by Blink). `"walk"`: waist-high railing/low cover—blocks Walk, Semi-Ghost, and Swim, but lets **Fly** and legal **Jump** pass over. `false`: passes all movement |
| `sight` | boolean | `true` | Blocks map lights and token sightlines (use `"move": "walk", "sight": false` for open railings) |
| `surface` | string | Omitted (all bands) | Restricts **movement** blocking to the named band (`"base"` or a deck); sight blocking remains projected across the Level |
| `feature`, `invertFeature` | string, boolean | Omitted, `false` | Optional feature gate (see [§7](#7-secret-doors-independent-blockers-and-toggleable-features)) |

---

### 5. Non-orthogonal geometry, two-sided partitions, and multi-cell props

**Upright tile placement fields (v2 additions):**

| Field | Type | Default | Meaning |
|---|---|---|---|
| `kind` | string | Required | Any v1 kind, plus diagonal bevels `wall-nw`, `wall-ne`, `wall-se`, `wall-sw` (grid midpoints) or `wall-custom` |
| `elevation` | number | Inherits layer (`0`) | Signed height in cells |
| `surface` | string | Inherits layer (`"base"`) | Support band this upright belongs to |
| `span` | `[[ax, ay], [bx, by]]` | Required for `wall-custom`; optional override for other kinds | Explicit non-degenerate ground baseline segment (shifted by `offset`). Drives sorting (`in_front`), lighting baseline, and cutaway distance; does **not** create collision walls |
| `twoSided` | boolean | `false` | Opt-in two-sided interior partition lighting (see below) |
| `footprint` | `[w, h]` | `[1, 1]` | Positive integer grid extents from top-left cell `(x, y)` (valid on `prop` and `pillar` only; must stay inside map bounds). Controls sorting boundary and outward face light probes only—does not generate walls or terrain |
| `sortLine` | `[[ax, ay], [bx, by]]` | Omitted | Explicit non-degenerate sorting boundary override (shifted by `offset`, takes precedence over `footprint`; leaves default lighting baseline unchanged unless `lightOffset` is also set) |
| `lightOffset` | `[ox, oy]` | Kind/footprint default | Cell-space vector shifting the light probe (`[0, 0]` truly means zero shift) |
| `depth` | number | `span` midpoint `x+y`, else footprint center `x+y` + `offset`, else `x+y` + `offset` | Static tie-breaking depth |
| `cutaway` | boolean | `false` (`true` on doors) | Same-band wall cutaway participation |
| `flipX`, `offset` | — | — | See [§2](#2-tilesheet-sub-rects-aliasing-and-placement-transforms) |
| `unlit`/`emissive`, `blend`, `alpha`, `tint` | — | — | See [§6](#6-emissive-unlit-additive-materials-and-per-light-controls) |
| `feature`, `invertFeature` | — | — | See [§7](#7-secret-doors-independent-blockers-and-toggleable-features) |

- **Non-orthogonal sorting (`wall-nw/ne/se/sw`, `wall-custom`, `sortLine`):** Sorting tests a
  token's ground position against the resolved segment `A → B` using an endpoint-order-invariant
  signed cross product with the camera direction `(1, 1)`. Reversing `span` endpoints produces
  identical sorting. Edge-on segments (`dx == dy`) fall back cleanly to midpoint probing and
  `depth`.
- **Two-sided interior partitions (`twoSided: true`):** Standard one-sided walls sample light on
  one side, which leaves interior partitions dark when viewed from the back room under Token
  Vision. Setting `"twoSided": true` on an interior wall or door probes both sides (`±normal`)
  and picks a single whole RGB sample where live LOS strictly outranks remembered-only fog, so
  both rooms light the partition cleanly without leaking bright unseen light from the far side.
- **Avoiding prop self-shadowing (`footprint` & `lightOffset`):**
  - A multi-cell obstacle like a `2×2` boulder enclosed by a sight box can declare
    `"kind": "prop", "footprint": [2, 2]` at its top-left cell `(x, y)`: the renderer splits its
    front boundary across both near edges and probes `0.1` cells outside each near face instead of
    probing inside the sight box.
  - A corridor prop standing beside a front wall can set `"lightOffset": [0, 0]` (or a custom
    offset) instead of the legacy `[0.45, 0.45]` default so its probe stays inside its own room.

---

### 6. Emissive, unlit, additive materials, and per-light controls

#### Layer and placement materials (v2)

Supported on ground layers/placements, upright layers/placements, and door leaves. Placement
values override layer values, including explicit `false` or `0`:

| Field | Type | Default | Constraints & behavior |
|---|---|---|---|
| `unlit` | boolean | Omitted | Shorthand: `true` sets `emissive = 1.0`, `false` sets `emissive = 0.0`. Cannot appear with `emissive` on the same JSON object |
| `emissive` | number | `0.0` | Minimum incident linear light in `0..1` (`L_final = max(L, emissive * LOS)`). Cannot appear with `unlit` on the same JSON object |
| `blend` | `"normal"` \| `"additive"` | `"normal"` | `"additive"` draws with premultiplied `ONE + ONE` blending (brightening underlying pixels without darkening them, e.g. laser beams, plasma arcs, holo displays). Additive tiles never occlude tokens or write stencil masks |
| `alpha` | number | `1.0` | Authored opacity in `0..1`, multiplied once with texel alpha and cutaway fade. Zero-alpha tiles do not occlude |
| `tint` | `[r, g, b]` | `[1, 1, 1]` | Linear RGB color multiplier, each channel in `0..1` |

**Fog privacy invariant:** Under Token Vision (`MODE_SIGHT`), `unlit`, `emissive`, and
`"additive"` tiles are strictly masked by live sight (`LOS`)—they never glow through unseen fog,
remembered-only fog, or `MODE_BLANK`, and never illuminate neighboring tiles.

#### Per-light controls and scaling (v2)

| Field | Type | Default | Constraints & behavior |
|---|---|---|---|
| `x`, `y` | number | Required | Ground position in cells |
| `color` | `[r, g, b]` | Required | Non-negative linear RGB |
| `radius` | number | Required | Reach in grid cells (`> 0`) |
| `height` | number | `0.0` | Halo lift in iso-plane pixels above the light's surface elevation |
| `elevation` | number | `0.0` | Signed surface height in cells (moves halo billboard base) |
| `surface` | string | `"base"` | Band the light halo belongs to (hidden when View Surface hides that band) |
| `flicker` | boolean | `true` | `false` disables flame flicker for steady lamps, fluorescents, lasers, and monitors (and avoids idle wakeups when no active light flickers) |
| `halo` | boolean | `true` | `false` suppresses the floating additive glow billboard while keeping ground/wall lighting |
| `haloRadius` | number | `1.0` | Positive multiplier (`> 0`) scaling halo billboard size only (does not change `radius`) |
| `optics` | object | Omitted | Optional bright radius, intensity and cone (module 0.4.0+; see [Point-light optics](#point-light-optics-v2)) |
| `shape` | `"point"` | `"point"` | Optional; only `"point"` is supported (`"segment"` is **not** included in v0.3.0 and is rejected—author rows of steady `halo: false` point lights plus `"blend": "additive"` strips instead) |
| `feature`, `invertFeature` | string, boolean | Omitted, `false` | Optional feature gate; disabled lights emit no light, halo, or flicker |

#### Point-light optics (v2)

For example, this lamp casts a 90° beam towards decreasing grid `x`. Its full-bright region
extends two cells, then fades to the `radius` of six cells. `color` stays in linear RGB;
`intensity` multiplies all three channels once.

```json
{
  "x": 7, "y": 5, "radius": 6, "color": [1, 0.8, 0.5],
  "optics": { "bright": 2, "intensity": 1.5, "angle": 90, "direction": 90 },
  "flicker": false, "halo": false
}
```

| `optics` field | Default | Meaning |
|---|---|---|
| `bright` | `0` | Inner radius in cells, `0..radius`. The outer fade always occupies at least 2% of the radius. |
| `intensity` | `1` | Linear gain from `0` to `16` inclusive. `0` disables the light, including its halo and contribution to vision and explored fog. |
| `angle` | `360` | Full opening in degrees, greater than `0` and at most `360`. A full circle ignores direction. |
| `direction` | `0` | Degrees modulo `360`: `0` towards `+y`, `90` towards `−x`, `180` towards `−y`, `270` towards `+x`, in **grid** coordinates. |

All four fields are optional finite numbers. Without `optics`, lights keep their original radial
falloff. `angle` limits the light cast onto surfaces and the illuminated area used for token
visibility and exploration; a light does not grant sight through walls. The decorative halo at
the source is not a second beam or an extra sight radius.

#### Graphics quality and map lights

**Large-map lighting budget and Graphics quality presets (v2):** Soft-shadow sampling scales with
the client's **Graphics quality** setting (**Configure Settings → Isometric Maps**) and combines
with incremental per-door invalidation (toggling one door rebuilds only lights whose radius plus
the `0.35`-cell soft-shadow sample guard overlaps the changed sight segment):

| Preset | 3D viewport DPR cap | Ground-map long-side cap (`4..48` texels/cell) | v2 light sample budget (`4..16`/light) | Viewer samples (v1 / v2) | Flame clock during active pan/drag |
|---|---|---|---|---|---|
| `Low` | `0.85` | `1,024` px | `256` | `6` / `6` | Frozen |
| `Medium` (default) | `1.0` | `1,280` px | `480` | `12` / `8` | Frozen |
| `High` | `2.0` | `2,048` px | `640` | `12` / `12` | Continuous |

The v2 per-light sample count is `clamp(light_budget_v2 // max(1, authoredLights), 4, 16)` (for
example, on a 40-light map: 6 samples on `Low`, 12 on `Medium`, and 16 on `High`; v1 maps keep
their 192-sample budget across all presets). Text, condition icons, and overlays always render at
native display resolution.

---

### 7. Secret doors, independent blockers, and toggleable features

#### Doors (v2 additions)

| Field | Type | Default | Meaning |
|---|---|---|---|
| `id` | string | Required | Unique safe ASCII ID (`[A-Za-z0-9_-]{1,64}`, non-reserved) |
| `state` | `"open"` \| `"closed"` \| `"locked"` \| `"secret"` | Required | `"secret"` hides all player affordances until a GM reveals it |
| `blockMove` | boolean | `true` | Whether the door blocks movement when `closed` or `locked` |
| `blockSight` | boolean | `true` | Whether the door blocks sight/light when `closed` or `locked` |
| `elevation` | number | `0` | Signed height in cells |
| `surface` | string | `"base"` | Support band the door belongs to |
| `kind`, `span`, `sortLine`, `lightOffset`, `twoSided`, `depth`, `cutaway` | — | `cutaway: true` | Same geometry options as upright tiles (`wall-custom` doors default `span` to `[a, b]` + `offset`) |
| `flipX`, `offset`, `unlit`/`emissive`, `blend`, `alpha`, `tint` | — | — | Same transform and material options as upright tiles |
| `feature`, `invertFeature` | string, boolean | Omitted, `false` | Optional feature gate (inactive doors are hidden and block neither movement nor sight) |

- **Secret door lifecycle and anti-leak rules:**
  - While `"secret"`, the door renders `tiles.closed` (wall-blending art) and **blocks both
    movement and sight regardless of `blockMove`/`blockSight`** (explicit `false` flags are
    accepted in JSON and take effect once revealed—for example, a concealed grate with
    `"blockSight": false` admits sight after reveal).
  - Non-GM players see ordinary wall art only: zero hover detection, pointer cursor change,
    tooltip, right-click notice, or public stage door listing.
  - Gamemasters see a discreet reveal marker on visible secret doors; `Alt` + left-clicking (or using
    the GM **Map features** dialog / `revealDoor(id)`) transitions `secret → closed` (reveal does
    not simultaneously open the door). Gamemasters can re-conceal authored secret doors via the
    dialog or `revealDoor(id, true)`.
  - Note: because the map bundle is downloaded by the browser to render locally, `"secret"`
    hides gameplay/UI affordances rather than cryptographically withholding bundle files.
- **v2 door hover calibration:** Door hover probes step vertically by `max(0.95 * half_h, 1.0)`
  from `0` through `max(tileHeight, anchor_y)` combined with transformed sprite alpha hit-testing
  (supporting tall doors on `256×128` maps) and probe sight along the door segment's perpendicular
  normal (supporting diagonal doors).

#### In-world GM `switches`

Hold `Alt` to see the switch markers and `Alt` + left-click the marked cell to use one.
A normal click still selects a token on that cell. `Alt` + left-click also opens or closes
doors in v1 and v2; `Alt` + right-click locks or unlocks a door as GM. If a switch and
door overlap, the switch takes the left click. The **Map features** dialog and the
on-map controls change the same Level-specific state.

```json
"switches": [
  { "id": "winch", "x": 10, "y": 6, "feature": "bridgeSwitch" },
  { "id": "ventPanel", "x": 8, "y": 5, "surface": "catwalk", "secretDoor": "vent" }
]
```

- Declare up to 256 switches. Each needs a unique safe `id`, integer in-grid cell `x`, `y`,
  and exactly one target. `feature` names a feature to toggle, **not** a visibility gate.
  `secretDoor` names a door authored with `state: "secret"`. Using its switch reveals the
  closed door or conceals it again, even if it has since been opened or locked.
- `surface` defaults to `base`. No two switches may occupy the same cell on the same
  surface. Choose a cell that can have support (`#`, `x` or `~`); a switch adds no tile,
  collision or light of its own. A console prop is optional.
- A switch cannot be used when its support is absent, an open pit, outside the viewed
  plane or covered by an upper deck, or when its target door is disabled. If a switch
  removes its own support, use the dialog to restore the feature.
- Only GMs see or operate switches. This hides controls during play; it does not make
  `map.json` private. Maps without `switches` need no changes. v1 ignores this field.

#### Toggleable `features` and `cellOverrides`

Define named encounter switches in top-level `"features"` and reference them across layers,
placements, walls, doors, lights, links, and `cellOverrides`:

```json
"features": {
  "bridgeSwitch": { "active": false, "gmOnly": true, "label": "Retractable Bridge" },
  "bankA": { "active": true, "gmOnly": false, "label": "Harvester Bank A" },
  "catwalkBroken": { "active": false, "gmOnly": true, "label": "Collapsed Catwalk" }
},
"cellOverrides": [
  { "x": 11, "y": 6, "terrain": "#", "feature": "bridgeSwitch" },
  { "x": 8, "y": 5, "surface": "catwalk", "terrain": "_", "feature": "catwalkBroken" }
]
```

- **`features.<id>`:**
  - `active` (boolean, default `true`): initial state on a fresh Level.
  - `gmOnly` (boolean, default `true`): accepted metadata carried into the GM-local policy only
    (does not control visibility in v0.3.0; the dialog and all feature writes are always GM-only,
    and toggled geometry follows normal sight).
  - `label` (string, optional, defaults to `<id>`): literal display label in the GM **Map
    features** dialog (rendered as plain text, never HTML).
- **Feature gating (`feature` & `invertFeature`):**
  - Any v2 ground layer/placement, upright layer/placement, wall, door, light, link, or
    `cellOverrides` entry accepts `"feature": "<id>"` and optional `"invertFeature": true`
    (default `false`; requires `"feature"`).
  - An item is active when its feature's effective state differs from `invertFeature` (use a
    pair of placements with `"feature": "x"` and `"feature": "x", "invertFeature": true` for
    clean on/off sprite swaps).
  - A placement's gate and its parent layer's gate combine by logical **AND**.
- **`cellOverrides`:**
  - Each entry has `x`, `y`, optional `surface` (default `"base"`), `terrain` (`#`, `x`, `~`,
    `_`, or `.` on `"base"`; `#`, `x`, `~`, or `_` on a deck), and optional `feature` /
    `invertFeature`.
  - Active overrides apply in declaration order (last active wins per `(surface, x, y)`). On a
    deck surface, an override changes terrain only where a deck support exists (it never creates
    a missing deck cell).
- **Persistence and authority:**
  - On v2 maps, runtime overrides persist per Level in
    `flags.foundry-isomap.features.<levelKey>.<id>` and
    `flags.foundry-isomap.doorStates.<levelKey>.<id>` (where `<levelKey>` is the Foundry Level
    ID, or `"_"` on level-less scenes; restoring an authored default deletes the override key).
  - All door and feature mutations route through the authenticated active-GM handler
    `CONFIG.queries["foundry-isomap.mapAction"]`. On the client, players only receive hover and
    click affordances for visible, non-secret doors; on the GM side, the handler enforces Scene
    and Level access, unpaused state, unlocked non-secret `open ↔ closed` transitions, `QUERY_USER`
    permission, and—when Token Vision is enabled—an eligible owned sight-capable token on the
    Level (it does not re-compute per-door LOS on the GM). Gamemasters can toggle features,
    reveal/re-conceal secrets, and reset defaults from the **Map features** button in the Tokens
    toolbar, or call
    `game.modules.get("foundry-isomap").api.setFeature(id, active)` and
    `api.revealDoor(id, conceal)` for individual changes.

---

### 8. Complete Version 2 example (`map.json`)

This sparse illustrative manifest assumes a `sheets/mine.webp` tilesheet of at least `384 × 300`
px and omits floor tiles on peripheral cells for brevity:

```json
{
  "format": "foundry-isomap",
  "version": 2,
  "name": "Mine Utilities Slice",
  "maxStep": 0.5,
  "grid": { "cols": 14, "rows": 12 },
  "projection": { "tileWidth": 128, "tileHeight": 64 },
  "tiles": {
    "floor":      { "image": "sheets/mine.webp", "rect": [0, 0, 128, 64],    "anchor": [64, 32] },
    "water":      { "image": "sheets/mine.webp", "rect": [128, 0, 128, 64],  "anchor": [64, 32] },
    "catwalk":    { "image": "sheets/mine.webp", "rect": [256, 0, 128, 64],  "anchor": [64, 32] },
    "rail":       { "image": "sheets/mine.webp", "rect": [0, 64, 68, 48],    "anchor": [34, 40] },
    "wall_bevel": { "image": "sheets/mine.webp", "rect": [68, 64, 76, 112],  "anchor": [38, 96] },
    "partition":  { "image": "sheets/mine.webp", "rect": [144, 64, 72, 112], "anchor": [36, 96] },
    "boulder":    { "image": "sheets/mine.webp", "rect": [216, 64, 168, 128],"anchor": [84, 96] },
    "laser":      { "image": "sheets/mine.webp", "rect": [0, 176, 128, 64],  "anchor": [64, 32] },
    "vent_shut":  { "image": "sheets/mine.webp", "rect": [128, 176, 68, 108],"anchor": [34, 96] },
    "vent_open":  { "image": "sheets/mine.webp", "rect": [196, 192, 28, 108],"anchor": [14, 96] }
  },
  "cells": [
    "..............",
    ".############.",
    ".###~~~~####_.",
    ".###~~~~####_.",
    ".###~~~~####_.",
    ".#####xx#####.",
    ".#####xx#####.",
    ".############.",
    ".############.",
    ".############.",
    ".############.",
    ".............."
  ],
  "features": {
    "laserGate": { "active": true, "gmOnly": false, "label": "Laser Barrier" },
    "bridgeOut": { "active": false, "gmOnly": true, "label": "Emergency Bridge" }
  },
  "cellOverrides": [
    { "x": 12, "y": 3, "terrain": "#", "feature": "bridgeOut" }
  ],
  "links": [
    { "from": [3, 2, "base"], "to": [4, 2, "base"] },
    { "from": [4, 2, "base"], "to": [4, 2, "catwalk"] }
  ],
  "layers": [
    {
      "name": "lake",
      "kind": "ground",
      "elevation": -1.5,
      "tiles": [
        { "x": 4, "y": 2, "tile": "water" },
        { "x": 5, "y": 2, "tile": "water" },
        { "x": 4, "y": 3, "tile": "water" },
        { "x": 5, "y": 3, "tile": "water" }
      ]
    },
    {
      "name": "main-floor",
      "kind": "ground",
      "elevation": 0,
      "tiles": [
        { "x": 2, "y": 2, "tile": "floor" },
        { "x": 3, "y": 2, "tile": "floor" },
        { "x": 12, "y": 3, "tile": "catwalk", "feature": "bridgeOut" }
      ]
    },
    {
      "name": "laser-decal",
      "kind": "ground",
      "elevation": 0,
      "floor": false,
      "blend": "additive",
      "unlit": true,
      "alpha": 0.75,
      "tint": [0.2, 1.0, 0.45],
      "feature": "laserGate",
      "tiles": [{ "x": 8, "y": 2, "tile": "laser" }]
    },
    {
      "name": "catwalk-deck",
      "kind": "ground",
      "passUnder": true,
      "surface": "catwalk",
      "elevation": 1.5,
      "tiles": [
        { "x": 4, "y": 2, "tile": "catwalk", "terrain": "#" },
        { "x": 5, "y": 2, "tile": "catwalk", "terrain": "#" }
      ]
    },
    {
      "name": "uprights",
      "kind": "upright",
      "elevation": 0,
      "tiles": [
        { "x": 2, "y": 2, "kind": "wall-nw", "tile": "wall_bevel", "cutaway": true },
        { "x": 8, "y": 3, "kind": "wall-e", "tile": "partition", "twoSided": true },
        { "x": 6, "y": 5, "kind": "prop", "tile": "boulder", "footprint": [2, 2] },
        { "x": 9, "y": 4, "kind": "prop", "tile": "rail", "flipX": true, "offset": [0.15, -0.15], "lightOffset": [0, 0] }
      ]
    },
    {
      "name": "catwalk-rails",
      "kind": "upright",
      "surface": "catwalk",
      "elevation": 1.5,
      "tiles": [{ "x": 4, "y": 2, "kind": "wall-n", "tile": "rail" }]
    }
  ],
  "walls": [
    { "a": [3.5, 2.5], "b": [5.5, 2.5], "move": "walk", "sight": false, "surface": "catwalk" },
    { "a": [7.5, 1.5], "b": [7.5, 3.72], "move": true, "sight": true },
    { "a": [7.5, 4.28], "b": [7.5, 4.5], "move": true, "sight": true },
    { "a": [8.5, 1.5], "b": [8.5, 2.5], "move": true, "sight": false, "feature": "laserGate" }
  ],
  "doors": [
    {
      "id": "vent_north",
      "x": 8,
      "y": 4,
      "kind": "wall-e",
      "a": [7.5, 3.72],
      "b": [7.5, 4.28],
      "state": "secret",
      "blockMove": true,
      "blockSight": false,
      "twoSided": true,
      "tiles": { "closed": "vent_shut", "open": "vent_open" }
    }
  ],
  "lights": [
    { "x": 8.0, "y": 2.0, "height": 18, "color": [0.2, 1.0, 0.45], "radius": 4.0, "flicker": false, "halo": false, "feature": "laserGate" },
    { "x": 4.5, "y": 2.0, "height": 40, "elevation": 1.5, "surface": "catwalk", "color": [1.0, 0.82, 0.55], "radius": 5.5, "flicker": false, "halo": true, "haloRadius": 1.4 }
  ]
}
```

---

### 9. Authoring metadata (`studio` v2) and ground painter's order

The **Isomap Map Editor** stores optional authoring metadata under a top-level `"studio"` object in
`map.json` (`version: 2`). The Foundry VTT runtime ignores `"studio"` completely; all gameplay
geometry, lights, doors, features, switches, and cell overrides are written into the standard v2
runtime arrays so every exported `.isomap.webp` runs identically in Foundry VTT V14 (`0.6.0+`).

| Field (`studio.*`) | Type | Meaning |
|---|---|---|
| `version` | integer | `2` (or legacy `1` on read). |
| `elevationStep` | number | Positive elevation increment used by authoring controls (default `0.25`). |
| `gridDistance`, `gridUnits` | number, string | Sandbox preview distance scale (defaults `5`, `"ft"`). |
| `preview` | object | Sandbox defaults: `darkness` (`0..1`), `globalLight` (boolean), `sky` (`[r, g, b]`). |
| `palette` | object | Map of tile name → palette display hints (`category`, `order`, `label`, `tags`, `side`, `piece`). |
| `nextId` | integer | Monotonic counter (`>= 1`) used to mint stable `studioId` identifiers. |
| `tileDefaults` | object | Map of tile name → imported [`foundry-isomap-tileset` v2](tileset-format.md) semantic defaults (`wall`, `door`, `prop`, `lights`, `toggle`, `floor`, `terrain`). Travels inside the `.isomap.webp` bundle so **Reset to tileset default** works after reopening; re-importing a tileset refreshes `tileDefaults` while preserving per-instance `overrides`. |
| `owned` | object | Map of parent `studioId` → derived child bindings (`walls`, `lights`, `overrides`, `detached`) linking a painted wall, door, or lit prop to its generated `walls[]` and `lights[]` entries. Moving, cloning, flipping, re-elevating, feature-gating, or deleting the parent updates or removes its owned children in one atomic transaction. |
| `toggles` | object | Map of toggle `studioId` → paired ON/OFF entity record (`tile`, `feature?`, `inverted`, `offPlacement?`, `onPlacement?`, `offWalls`, `onWalls`, `offLights`, `onLights`, `switchId?`, `overrides`, `emitLights?`). Exports as standard `feature` / `invertFeature` placements, per-state `walls[]`, per-state `lights[]`, and optional `switches[]` entries, and recombines into one editable entity on reopen. |

- **Open-time reconciliation, free-wall adoption, and `tileDefaults` precedence:** When opening a v2
  map bundle (`.isomap.webp` or legacy `.zip`, including generator-built maps such as
  `scifi-dungeon.isomap.webp` with its 422 wall segments), the Map Editor runs a deterministic,
  non-dirty baseline reconciliation pass (legacy `.zip` bundles convert once to WebP in memory and
  open dirty):
  1. Stale `studioId` references are pruned and any single wall-art placement whose ground edge
     matches exactly one free segment in `walls[]` within `1e-4` cells on the same surface and
     feature gate (`surface`, `feature`/`invertFeature`) is adopted into `studio.owned` in memory—so
     replacing or deleting that wall tile updates its collision segment without leaving duplicate
     or orphaned walls, while free or beveled segments remain untouched.
  2. Every tile in `tiles` is given an explicit `studio.tileDefaults` entry in strict precedence
     order: **(a)** an existing `map.json` `studio.tileDefaults` entry is kept verbatim; **(b)** the
     embedded `ISOT` chunk (or legacy PNG `tEXt`/`iTXt` `isomap.tileset` chunk) of the tile's own
     sheet asset inside the bundle supplies explicit defaults and fills missing `studio.palette`
     hints; **(c)** any remaining tiles fall back to heuristic inference marked `inferred: true`.
     Use [`tools/attach_tile_defaults.titan`](../tools/attach_tile_defaults.titan) (`make
     scifi-studio` for the Sci-Fi Dungeon sample) to write curated `studio.tileDefaults` /
     `studio.palette` into `map.json` and splice matching `ISOT` v2 chunks into a bundle's nested
     WebP sheets without re-encoding pixels.
- **Authoring-only ground painter's order:** On non-additive ground layers (`kind: "ground"` and
  `blend != "additive"`), painting a new tile inserts only that tile at its canonical isometric
  `(x + y, y, x)` draw-order position without shuffling pre-existing placements. Diagnostics emit a
  non-blocking `painter_order` warning if a ground layer has out-of-order entries, paired with an
  undoable `normalize_layer_order` repair action. The Foundry runtime (`sort_flats_v2` in
  [`src/isomap/model.titan`](../src/isomap/model.titan)) is intentionally unchanged so published
  maps preserve any deliberate art overlap.
