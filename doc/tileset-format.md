# Tileset format reference

A tileset describes reusable map art for Isometric Studio. It is not a map or a token. Importing one creates a [version 2 map](map-format.md) palette. The exported map bundle contains its own PNGs and tile definitions; Foundry does not need the original tileset manifest.

## Sources

- **One PNG:** Supply a companion UTF-8 JSON file, or embed the JSON in an uncompressed PNG `tEXt` chunk with keyword `isomap.tileset`. A companion takes precedence if both are present. The [token spritesheet](spritesheet-format.md) keyword `isomap` is different.
- **Individual PNGs:** Supply the files together with one JSON manifest. Without a manifest, baking proposes one ground tile per PNG in filename order, using the filename without `.png` as its name and centering its anchor.

A PNG must meet the [map image limits](map-format.md#archive-and-image-constraints): non-interlaced, 8 bits per channel, at most 8,192 pixels on either side and 16,777,216 pixels total. A batch accepts at most 256 files, 64 MiB per file and 128 MiB in total. Names refer only to files supplied together, never to URLs or other files on disk. Names are case-sensitive. Duplicate basenames are ambiguous and rejected.

## Shared-sheet example

`dungeon.png` is at least 258 × 230 pixels. The first two tiles use a regular grid and the altar uses an independent rectangle in the same image.

```json
{
  "format": "foundry-isomap-tileset",
  "version": 1,
  "image": "dungeon.png",
  "tileWidth": 128,
  "tileHeight": 64,
  "grid": { "frame": [128, 128], "margin": [0, 0], "gap": [2, 2] },
  "tiles": [
    { "name": "floor", "cell": [0, 0], "anchor": [64, 96], "kind": "ground", "tags": ["stone"] },
    { "name": "wall", "cell": [1, 0], "anchor": [64, 104], "kind": "wall", "side": "ne", "twoSided": true },
    { "name": "altar", "rect": [0, 130, 96, 100], "kind": "upright", "piece": "prop" }
  ]
}
```

## Manifest fields

| Field | Required or default | Meaning |
|---|---|---|
| `format` | Required | `"foundry-isomap-tileset"` |
| `version` | Required | `1` (the tileset schema, not the map version) |
| `tileWidth`, `tileHeight` | `128`, `64` | Width and height of the isometric ground diamond, not necessarily the dimensions of a sprite. Same projection limits as `map.json`. |
| `image` | The only supplied PNG, if unambiguous | Default relative PNG name. Use tile-level names when sources differ. |
| `grid` | Required for `cell` | `frame: [w,h]` gives the positive pixel width and height of each frame. Optional `margin: [left,top]` and `gap: [horizontal,vertical]` are nonnegative pixel counts; both default to `[0,0]`. |
| `tiles` | Required | Nonempty array in palette order. |

## Tile fields

| Field | Required or default | Meaning |
|---|---|---|
| `name` | Required | Unique nonempty tile name used by the map. |
| `image` | Manifest default | Source PNG filename. |
| `cell` | Optional | `[column,row]`, zero-based nonnegative integers. Requires `grid`; cannot coexist with `rect`. |
| `rect` | Optional | `[x,y,w,h]` in source pixels. `(x,y)` is the top left; `w` and `h` are positive integers. Without `rect` or `cell`, the entire image is used. |
| `anchor` | See below | `[ax,ay]` in pixels relative to the crop, not the whole sheet. Fractional anchors are legal. An outside anchor produces a warning. |
| `flipX` | `false` | Mirror the tile horizontally. Specify the anchor in the **displayed** orientation. |
| `kind` | `"ground"` | `"ground"`, `"upright"` or `"wall"`. |
| `piece` | `"prop"` for `upright` | `prop`, `pillar`, `corner-n`, `corner-s`, `column-top`, `column-left` or `column-right`. Upright only. |
| `side` | Required for `wall` | `n`, `e`, `s`, `w` use Kenney edges; `ne`, `nw`, `se`, `sw` use grid bevels (see [coordinates and projection](map-format.md#coordinates-and-projection)); `custom` requires `span`. |
| `span` | Only for `side: "custom"` | Two distinct ground points `[[ax,ay],[bx,by]]` in **cells relative to the placement**, not image pixels. |
| `twoSided` | `false` | Wall only. Use lighting from both sides of an interior partition. |
| `tags` | Optional | Array of search strings. |

The grid cell begins at `x = left + column × (w + horizontal)` and `y = top + row × (h + vertical)`. Rectangles include their first pixel and exclude their right and bottom endpoints. Crops must fit inside the PNG. Ground anchors default to `[w/2,h/2]`; uprights and walls default to `[w/2,h]`. Anchor and flip can differ between aliases of one crop.

Wall art is not collision geometry. A `wall` preset chooses the corresponding `wall-<side>` upright; the map's independent `walls` segments control movement and sight. A custom span translates to map coordinates on placement.

## Loose-file example and export

```json
{
  "format": "foundry-isomap-tileset",
  "version": 1,
  "tiles": [
    { "name": "slab", "image": "slab.png", "tags": ["floor"] },
    { "name": "column", "image": "column.png", "kind": "upright", "piece": "pillar", "anchor": [32, 94] }
  ]
}
```

Shared-sheet import stores the original PNG once. Baking individual files places their crops on one or more PNG pages in descending height and width, then name order, separated by two transparent pixels. It preserves the full crop, including transparent margins, and reuses a single physical rectangle for aliases of the same source region. The exported `tiles` object maps each logical name to its archive-relative `image`, `rect`, `anchor` and optional `flipX`. Placement defaults and search tags belong to the Studio palette.

All pages must still fit in the map's **single** runtime atlas together with the placeholder pawns, selection ring and filtering gutters. Splitting files across pages does not increase the graphics device's texture limit.
