# Tileset format reference

A tileset describes reusable, self-describing map art for the **Isomap Map Editor**. It is not a map or a token. Importing a tileset populates a [version 2 map](map-format.md) palette and semantic tile defaults (`studio.tileDefaults`); the exported `.isomap.webp` map bundle contains its own nested WebP sheets and tile definitions, so Foundry VTT never needs the original tileset manifest at runtime.

## WebP container (`ISOT`) and supported sources

Standalone tilesets written by Studio, MCP (`tileset_export`), and `isomap-convert` are **RFC 9649 Extended WebP (`.webp`)** files carrying an **`ISOT`** application chunk at the end of the RIFF stream (using the shared [8-byte binary envelope](map-format.md#binary-envelope-and-fourccs), decoded limit **4 MiB**, lossless alpha always preserved):

```text
RIFF/WEBP
├── VP8X                 flags: ALPHA (+ICC/EXIF/XMP if preserved), canvas = sheet size
├── ALPH + VP8  | VP8L   q90 lossy + lossless alpha (default) or VP8L lossless bitstream
├── [EXIF] [XMP ]        preserved if present
├── ISOT                 envelope(foundry-isomap-tileset v2 JSON, decoded <= 4 MiB)
└── [unknown chunks, preserved in original order]
```

- **Self-contained v2 `ISOT` normalization:** Every `ISOT` chunk written by Studio, MCP, or `isomap-convert` is normalized to **`version: 2`** and carries **no `image` field** (neither top-level nor per tile). Embedded metadata always describes its containing image, so renaming a tileset file or appending a content hash (`--hash`) never breaks it. Readers remain tolerant of legacy embedded metadata that includes an `image` field by resolving it to the containing image.
- **Zero-reencode guarantees:** Editing tileset metadata splices only the `ISOT` chunk, keeping `ALPH`, `VP8 `/`VP8L`, `EXIF`, `XMP `, and unknown chunks byte-identical. Importing a `.webp` tileset into a map inserts its bytes verbatim as an `ISOF` entry; exporting a tileset from a `.isomap.webp` map extracts that `ISOF` body verbatim (splicing `ISOT` only when `studio.tileDefaults` differ).
- **Conflict rules:** A `.webp` file carrying both `ISOT` and `ISOS` is rejected as ambiguous; a file carrying `ISOM` (a map bundle) must not also carry top-level `ISOT`.

### Supported import sources (WebP + legacy PNG)

- **Self-describing WebP (`ISOT`) or legacy PNG (`isomap.tileset`):** Drop a single self-describing `.webp` tileset—or a legacy `.png` carrying a `tEXt` or UTF-8 `iTXt` chunk with keyword `isomap.tileset`—into the Map Editor to populate the semantic palette (`All`, `Floors`, `Walls`, `Doors`, `Props`—with light-emitting tiles grouped under `Props` with light badges) immediately with zero extra dialogs. Opening a v2 map bundle whose nested sheets embed `ISOT` (such as `arcane-library.isomap.webp`'s `sheets/kenney.webp` or `scifi-dungeon.isomap.webp`'s `sheets/terrain.webp` and `sheets/props.webp`, built with `make scifi-studio` / [`tools/attach_tile_defaults.titan`](../tools/attach_tile_defaults.titan)) also populates missing `studio.tileDefaults` and `studio.palette` entries ahead of heuristic inference. The [token spritesheet](spritesheet-format.md) chunk (`ISOS` / legacy `isomap`) is separate.
- **Shared WebP/PNG + companion JSON:** Supply a companion UTF-8 `.json` manifest alongside the sheet image. If both a companion JSON and embedded `ISOT` / `isomap.tileset` metadata are present, the companion takes precedence and the editor emits a `metadata_precedence` warning.
- **Individual loose images (WebP or PNG):** Supply individual tile images with or without a JSON manifest to bake them once into packed v2 WebP tilesheets separated by 2 px transparent gutters. Without a manifest, baking creates one walkable `floor` tile per image in sorted filename order using the stem (filename without extension) and a centered anchor.
- **Stripped-metadata fallback:** If an image optimizer stripped the `ISOT` or `isomap.tileset` metadata from a shared sheet, the Map Editor offers assisted grid slicing (`frame`, `margin`, `gap`, skipping empty transparent cells) so you can classify and re-export it as a self-describing v2 `.webp` tileset.

Every image must satisfy the [map image limits](map-format.md#archive-and-image-constraints): WebP or non-interlaced 8-bit PNG, at most `8,192` pixels per side, and `16,777,216` pixels total. One import batch accepts at most `256` files, `64 MiB` per file, and `128 MiB` total. Image names in companion manifests are case-sensitive relative names referring only to files supplied in the same batch (never URLs, traversal segments, or external disk paths). Duplicate basenames are rejected.

## Version 2 self-describing example

`dungeon.webp` packs floors, a solid stone wall, a see-through iron grate, a paired door with its open leaf, a candle stand with a coupled warm point light, and a feature-linked ON/OFF brazier (note the absence of any `image` field inside self-contained `ISOT` metadata):

```json
{
  "format": "foundry-isomap-tileset",
  "version": 2,
  "name": "Dungeon Essentials",
  "tileWidth": 128,
  "tileHeight": 64,
  "grid": { "frame": [128, 128], "margin": [0, 0], "gap": [2, 2] },
  "tiles": [
    {
      "name": "stone_N",
      "label": { "en": "Stone Floor", "pt-BR": "Piso de Pedra" },
      "cell": [0, 0],
      "anchor": [64, 96],
      "category": "floor",
      "floor": true,
      "terrain": "#",
      "tags": ["stone", "dungeon"]
    },
    {
      "name": "stoneWall_S",
      "label": { "en": "Stone Wall (S)", "pt-BR": "Parede de Pedra (S)" },
      "cell": [1, 0],
      "anchor": [64, 104],
      "category": "wall",
      "wall": { "side": "s", "twoSided": true, "move": true, "sight": true, "cutaway": true },
      "tags": ["stone", "wall"]
    },
    {
      "name": "ironGrate_S",
      "label": { "en": "Iron Grate (S)", "pt-BR": "Grade de Ferro (S)" },
      "cell": [2, 0],
      "anchor": [64, 104],
      "category": "wall",
      "wall": { "side": "s", "twoSided": true, "move": true, "sight": false, "cutaway": true },
      "tags": ["window", "grate"]
    },
    {
      "name": "doorClosed_S",
      "label": { "en": "Stone Door (S)", "pt-BR": "Porta de Pedra (S)" },
      "cell": [3, 0],
      "anchor": [64, 104],
      "category": "door",
      "door": {
        "pair": "doorOpen_S",
        "side": "s",
        "defaultState": "closed",
        "move": true,
        "sight": true,
        "cutaway": true,
        "twoSided": true
      },
      "tags": ["door"]
    },
    {
      "name": "doorOpen_S",
      "label": { "en": "Stone Door Open (S)", "pt-BR": "Porta de Pedra Aberta (S)" },
      "cell": [4, 0],
      "anchor": [64, 104],
      "category": "door",
      "role": "openLeaf"
    },
    {
      "name": "candleStand_N",
      "label": { "en": "Candle Stand", "pt-BR": "Candelabro" },
      "rect": [0, 130, 64, 96],
      "anchor": [32, 84],
      "category": "prop",
      "prop": { "piece": "prop", "footprint": [1, 1], "cutaway": false, "move": true, "sight": false },
      "lights": [
        {
          "offset": [0, 0],
          "height": 38,
          "radius": 5.0,
          "color": [1.0, 0.7, 0.36],
          "flicker": true,
          "halo": true,
          "haloRadius": 1.0,
          "optics": { "bright": 2.0, "intensity": 1.0, "angle": 360, "direction": 0 }
        }
      ],
      "tags": ["candle", "light"]
    },
    {
      "name": "brazierOff",
      "label": { "en": "Brazier (Toggle)", "pt-BR": "Braseiro (Liga/Desliga)" },
      "rect": [66, 130, 64, 96],
      "anchor": [32, 84],
      "category": "prop",
      "prop": { "piece": "prop", "footprint": [1, 1], "cutaway": false, "move": true, "sight": false },
      "toggle": {
        "off": "brazierOff",
        "on": "brazierOn",
        "defaultState": "off",
        "offState": { "move": true, "sight": false, "geometry": "footprint", "lights": [] },
        "onState": {
          "move": true,
          "sight": false,
          "geometry": "footprint",
          "lights": [
            { "offset": [0, 0], "height": 34, "radius": 6.0, "color": [1.0, 0.62, 0.25], "flicker": true, "halo": true }
          ]
        }
      },
      "tags": ["brazier", "toggle"]
    },
    {
      "name": "brazierOn",
      "label": { "en": "Brazier Lit", "pt-BR": "Braseiro Aceso" },
      "rect": [132, 130, 64, 96],
      "anchor": [32, 84],
      "category": "prop",
      "role": "toggleOn"
    }
  ]
}
```

## Manifest fields

| Field | Required or default | Meaning |
|---|---|---|
| `format` | Required | Must equal `"foundry-isomap-tileset"`. |
| `version` | Required | `2` (recommended) or `1` (automatically upgraded on read to the internal v2 model). |
| `name` | Optional | Human-readable tileset name. |
| `tileWidth`, `tileHeight` | `128`, `64` | Width and height of the isometric ground diamond in pixels. Subject to the same projection limits as `map.json` (`tileWidth >= 8`, `tileHeight >= 4`, max `4,096` per side, area `<= 4,194,304`). |
| `image` | Omitted in embedded `ISOT`; single supplied image in companion JSON | Default relative image filename for companion-JSON tile items that omit `image` (stripped automatically when writing embedded `ISOT`). |
| `grid` | Required when any tile uses `cell` | `{ "frame": [w, h], "margin": [left, top], "gap": [horizontal, vertical] }`. `frame` entries are positive integers; `margin` and `gap` default to `[0, 0]`. |
| `tiles` | Required | Nonempty ordered array of tile definitions. Palette order follows this array exactly. |

## Tile fields (v2)

| Field | Required or default | Meaning |
|---|---|---|
| `name` | Required | Unique nonempty logical tile name used in `map.json`. |
| `image` | Manifest default | Relative source image filename (companion JSON only; stripped when embedded in `ISOT`). |
| `cell` | Optional | Zero-based `[column, row]` integer pair. Requires `grid`; mutually exclusive with `rect`. |
| `rect` | Optional | `[x, y, w, h]` integer rectangle in source pixels (`w, h >= 1`). Without `cell` or `rect`, the full image is used. |
| `anchor` | Ground: `[w/2, h/2]`; upright/wall: `[w/2, h]` | `[ax, ay]` in pixels relative to the crop. Fractional values are allowed; anchors outside the crop produce an `anchor_outside` warning. |
| `flipX` | `false` | Mirror the tile horizontally. Author `anchor` in the displayed orientation. |
| `label` | Optional | Localized display names keyed by locale, e.g. `{ "en": "Stone Wall", "pt-BR": "Parede de Pedra" }`. |
| `category` | Inferred from semantic blocks (`door`, `wall`, `prop`/`toggle`, `lights`, else `floor`) | Semantic tile category: `"floor"`, `"wall"`, `"door"`, `"prop"`, or `"light"`. In the Map Editor's `2×3` palette (**All**, **Floors**, **Walls**, **Doors**, **Props**, **Special**), tiles with `category: "light"` or attached `lights[]` are grouped under **Props** with light badges (while standalone **Free Light Source** lives in **Special**). |
| `role` | Optional | Helper tile marker hidden from primary paint buttons: `"openLeaf"` (paired open door sprite) or `"toggleOn"` (paired active sprite of an ON/OFF `toggle` object). |
| `terrain` | `"#"` for floor tiles | Terrain byte applied when painting (`"#"`, `"x"`, `"~"`, `"_"`, or `"."`). |
| `floor` | `true` for floor tiles | Whether the ground placement provides walking support (`floor: false` for decorative rugs or overlays). |
| `wall` | Optional | Semantic wall descriptor (see below). |
| `door` | Optional | Paired interactive door descriptor (see below). |
| `prop` | Optional | Upright prop or architectural piece descriptor (see below). |
| `lights` | Optional | Array of coupled point-light emitters spawned with the tile (see below). |
| `toggle` | Optional | Feature-linked ON/OFF paired object descriptor (see below). |
| `tags` | Optional | Array of search strings for palette filtering. |

Grid cells start at `x = left + column * (w + horizontal)` and `y = top + row * (h + vertical)`. Crops must lie completely inside their image. Anchor and `flipX` may vary across aliases that share one physical source rectangle.

### Semantic block fields

#### `wall`

| Field | Type | Default | Meaning |
|---|---|---|---|
| `side` | string | Required | Orthogonal Kenney edge (`n`, `e`, `s`, `w`), grid-midpoint bevel (`nw`, `ne`, `sw`, `se`), or `"custom"` (requires `span`). |
| `span` | `[[ax, ay], [bx, by]]` | Required for `side: "custom"` | Two distinct cell-relative ground endpoints. |
| `twoSided` | boolean | `false` | Enables two-sided interior partition lighting. |
| `move` | `true` \| `false` \| `"walk"` | `true` | Movement blocking (`true` = solid, `"walk"` = low barrier passable by jump/fly, `false` = passable curtain/foliage). |
| `sight` | boolean | `true` | Sight and light blocking (`false` for windows, grates, and low barriers). |
| `cutaway` | boolean | `true` | Participates in distance-based wall cutaway near selected tokens. |

Independent `move` and `sight` flags cover solid walls (`true`/`true`), windows and grates (`true`/`false`), low railings (`"walk"`/`false`), curtains and foliage (`false`/`true`), and open archways (`false`/`false`).

#### `door`

| Field | Type | Default | Meaning |
|---|---|---|---|
| `pair` | string | Required | Name of the matching open-leaf tile in the same tileset (validated on import). |
| `side` | string | Required | Door orientation (`n`, `e`, `s`, `w`, `nw`, `ne`, `sw`, `se`, or `custom` with `span`). |
| `span` | `[[ax, ay], [bx, by]]` | Required for `side: "custom"` | Custom cell-relative door span. |
| `defaultState` | string | `"closed"` | Initial Foundry door state: `"closed"`, `"open"`, `"locked"`, or `"secret"`. |
| `move` | boolean | `true` | Written as `doors[].blockMove` when placed. |
| `sight` | boolean | `true` | Written as `doors[].blockSight` when placed. |
| `cutaway` | boolean | `true` | Wall cutaway participation. |
| `twoSided` | boolean | `true` | Two-sided partition lighting. |

#### `prop`

| Field | Type | Default | Meaning |
|---|---|---|---|
| `piece` | string | `"prop"` | Upright piece kind: `prop`, `pillar`, `corner-s`, `corner-n`, `column-top`, `column-left`, or `column-right`. |
| `footprint` | `[w, h]` | `[1, 1]` | Positive integer cell extents (`1..16` per side). |
| `cutaway` | boolean | `false` | Wall cutaway participation. |
| `move` | `true` \| `false` \| `"walk"` | `false` | Optional movement collision around the prop footprint. |
| `sight` | boolean | `false` | Optional sight blocking around the prop footprint. |

#### `lights[]`

Each entry defines a point light spawned alongside the tile placement and aligned with [`map.json` v2 lights](map-format.md#point-light-optics-v2):

| Field | Type | Default | Constraints & meaning |
|---|---|---|---|
| `offset` | `[dx, dy]` | `[0, 0]` | Cell-space offset from the placement center. |
| `height` | number | `0` | Light source height in pixels above the placement elevation. |
| `radius` | number | Required | Positive illumination radius in cells (`(0, 10000]`). |
| `color` | `[r, g, b]` | Required | Linear RGB light color; each channel in `[0, 16]`. |
| `flicker` | boolean | `true` | Enables torch/flame flicker animation. |
| `halo` | boolean | `true` | Renders an additive glow billboard at the light origin. |
| `haloRadius` | number | `1.0` | Positive halo scale multiplier (`(0, 100]`). |
| `optics` | object | Omitted | Optional `{ "bright": 0..radius, "intensity": 0..16, "angle": (0, 360], "direction": deg }` matching `map.json` v2. |

#### `toggle`

Defines a single atomic ON/OFF entity paired with a map `feature`:

| Field | Type | Default | Meaning |
|---|---|---|---|
| `off` | string | Required | Tile name rendered when the toggle is off (must exist in `tiles[]`). |
| `on` | string | Required | Tile name rendered when the toggle is on (must exist in `tiles[]`). |
| `defaultState` | `"off"` \| `"on"` | `"off"` | State rendered when unlinked or as the default preview state. |
| `offState`, `onState` | object | `{ "move": false, "sight": false, "geometry": "footprint", "lights": [] }` | Per-state collision (`move`, `sight`, `geometry: "footprint" \| "wall"`) and per-state `lights[]`. Default `geometry` is `"wall"` when the tile also carries a `wall` block, else `"footprint"`. |

## Version 1 compatibility (automatic upgrade on read)

Existing `foundry-isomap-tileset` version `1` manifests remain readable with deterministic field mapping into the v2 model:

| v1 field | Mapped v2 semantics |
|---|---|
| `format`, `tileWidth`, `tileHeight`, `image`, `grid`, `tiles[]` | Preserved verbatim in exact palette order; `cell` remains valid alongside `rect`. |
| `name`, `image`, `cell`, `rect`, `anchor`, `flipX`, `tags` | Preserved verbatim. |
| `kind: "ground"` | `category: "floor"`, `floor: true`, `terrain: "#"`. |
| `kind: "wall"` + `side` (`n..sw` or `"custom"`) + `span?` + `twoSided?` | `category: "wall"`, `wall: { side, span?, twoSided, move: true, sight: true, cutaway: true }`. |
| `kind: "upright"` + `piece` (all 7 piece values) | `category: "prop"`, `prop: { piece, footprint: [1, 1], cutaway: false, move: false, sight: false }`. |

Exporting a reusable tileset always writes a `.webp` file carrying a normalized `version: 2` `ISOT` chunk with no `image` field. Legacy `.png` tilesets can also be batch-converted via `isomap-convert`.

## Loose-file baking and runtime atlas limits

```json
{
  "format": "foundry-isomap-tileset",
  "version": 2,
  "tiles": [
    { "name": "slab", "image": "slab.png", "category": "floor", "floor": true, "terrain": "#", "tags": ["floor"] },
    { "name": "column", "image": "column.png", "category": "prop", "prop": { "piece": "pillar", "cutaway": true, "move": true, "sight": true }, "anchor": [32, 94] }
  ]
}
```

Shared-sheet import of an existing `.webp` tileset stores its bytes verbatim once inside the `.isomap.webp` bundle; a legacy `.png` sheet is encoded to WebP once on import. Baking loose images packs their crops onto deterministic WebP pages (`prefix-%04d.webp`, `<= 4,096` px per side, encoded once) sorted by descending height, descending width, then name, separated by 2 transparent pixels, reusing one physical rectangle for aliases of the same source region. Runtime `map.tiles` definitions emit only `image`, `rect`, `anchor`, and optional `flipX`; semantic defaults travel in `studio.tileDefaults` and palette hints in `studio.palette`.

All sheets referenced by a map must still fit inside the map's single runtime GPU texture atlas together with the placeholder pawns, selection ring, and mipmap gutters. Splitting tiles across multiple sheet pages does not increase the graphics device's texture limit.
