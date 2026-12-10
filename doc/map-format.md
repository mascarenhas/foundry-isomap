# Map bundle format

An isometric map is one `.zip` file: a `map.json` and the tile images it names. A Scene is
isometric when the background of the Level being viewed points to a bundle, written as the
virtual source `#path/to/map.zip` (the Scene configuration form adds the `#` for you).

```
arcane-library.zip
├── map.json
└── tiles/
    ├── stone_N.png
    ├── stoneWall_S.png
    └── …
```

The bundle supplies the map: its tiles, walls, doors and lights. Everything else comes from
Foundry: tokens and their sight, the size of a grid space in feet or meters (`scene.grid`),
darkness and global illumination (`scene.environment`), and the state of each door (a Scene
flag, see [Doors](#doors)).

The archive may store or deflate its entries (no encryption, no ZIP64). Images are PNG:
8 bits per channel, grayscale, RGB, palette or RGBA, not interlaced.

## Coordinates

The map is a grid of `cols` × `rows` cells, at most 200 × 200. One cell is one Scene grid
space. Cell (x, y) has its center at ground point (x, y), so its edges lie on half-integer
lines.

On screen, x grows toward the lower right and y toward the lower left:

```
screen x = (x - y) * tileWidth / 2
screen y = (x + y) * tileHeight / 2
```

A cell's four edges are named like Kenney's tile suffixes:

| Edge | Ground line | On screen |
|---|---|---|
| `S` | y − 0.5 | upper right |
| `E` | x − 0.5 | upper left |
| `N` | y + 0.5 | lower left |
| `W` | x + 0.5 | lower right |

## `map.json`

```json
{
  "format": "foundry-isomap",
  "version": 1,
  "name": "The Arcane Library",
  "grid": { "cols": 24, "rows": 24 },
  "projection": { "tileWidth": 128, "tileHeight": 64 },
  "tiles": { … },
  "cells": [ … ],
  "layers": [ … ],
  "walls": [ … ],
  "doors": [ … ],
  "lights": [ … ]
}
```

`description`, `credits` and `license` are optional text.

### `tiles`

Each tile is an image and its anchor: the pixel of the image that sits on the ground point of
the cell the tile is placed on.

```json
"stone_N": { "image": "tiles/stone_N.png", "anchor": [64.0, 32.0] }
```

Crop the images to their opaque pixels; the renderer packs them into one atlas.

### `cells`

One string per row, one character per cell: `.` is empty, `#` is floor a token can stand on,
`x` is floor that is occupied (a column, furniture).

```json
"cells": ["........", "..####..", "..#x##..", "........"]
```

### `layers`

Layers draw in order. A layer raised by `elevation` (in cells) is drawn that much higher.

A `ground` layer holds flat tiles, lit at every pixel:

```json
{ "name": "floor", "kind": "ground", "elevation": 0,
  "tiles": [{ "tile": "stone_N", "x": 2, "y": 2 }] }
```

An `upright` layer holds everything that stands: walls, columns, furniture. Uprights are
sorted by `depth` together with the tokens.

```json
{ "name": "structure", "kind": "upright", "elevation": 0,
  "tiles": [{ "tile": "stoneWall_S", "x": 3, "y": 2, "kind": "wall-s", "depth": 4.5, "cutaway": true }] }
```

| Field | Meaning |
|---|---|
| `kind` | Where the piece stands in its cell, which decides how it is lit and when it is in front of a token: `wall-s`, `wall-e`, `wall-n`, `wall-w` (along that edge), `corner-s`, `corner-n` (the corner where edges S and E, or N and W, meet), `column-top`, `column-left`, `column-right` (a post on that corner), `pillar`, `prop` (in the middle of the cell) |
| `depth` | Drawing order: a piece draws before every piece and token of greater depth. A token's depth is x + y of where it stands. Default: x + y |
| `cutaway` | The **wall-cutaway hint**: whether the piece may fade to show what it hides. Default: false (true for doors) |

A piece with `cutaway` fades when it covers a selected token, and where it covers ground that
a selected token sees: fully next to the token, less with distance, and not at all from five
cells away. It keeps blocking light and sight.

### `walls`

Segments on the ground, between ground points `a` and `b`:

```json
{ "a": [5.5, 7.5], "b": [5.72, 7.5], "move": true, "sight": true }
```

`move` stops tokens from crossing; `sight` stops light and line of sight. Both default to
true. A low table would be `"move": true, "sight": false`.

### `doors`

```json
{ "id": "library", "x": 11, "y": 10, "edge": "E", "kind": "wall-e",
  "a": [10.5, 9.72], "b": [10.5, 10.28],
  "state": "closed",
  "tiles": { "closed": "stoneWallDoorClosed_E", "open": "stoneWallDoorOpen_E" },
  "depth": 20.5, "cutaway": true }
```

A door is an upright piece with two tiles and a segment `a`–`b` that blocks movement and sight
unless the door is open. `state` is the door's state in a fresh Scene: `open`, `closed` or
`locked`.

The current state of each door is stored on the Scene, in the flag
`flags.foundry-isomap.doors` (`{ "library": "open" }`), so every client sees the same doors
and a Scene keeps them between sessions. Anyone can open and close an unlocked door by
clicking it; only a Gamemaster locks and unlocks (right-click, or a click on a locked door).

### `lights`

```json
{ "x": 2.0, "y": 2.0, "height": 40.0, "color": [1.0, 0.66, 0.32], "radius": 4.5 }
```

A light at ground point (x, y) reaching `radius` cells, in linear RGB. `height` is where its
flame is drawn, in pixels above the ground. Lights cast soft shadows from every `sight` wall.

## Making a bundle

`tools/make_sample_map.py` builds the sample bundle from a plain-text floorplan and Kenney's
CC0 tiles, and is the reference for producing `kind`, `depth` and wall segments from a
floorplan.

## Token spritesheets

A token's spritesheet (the *Isometric Spritesheet* field of its configuration) is one PNG with
a grid of equal frames, one row per facing. Its layout is a JSON object in a PNG `tEXt` chunk
named `isomap`:

```json
{ "frame": [62, 79], "anchor": [31.0, 72.0],
  "facings": ["nw", "w", "sw", "s", "se", "e", "ne", "n"],
  "animations": { "idle": { "start": 0, "count": 1 }, "run": { "start": 1, "count": 10, "fps": 14 } } }
```

`frame` is the size of a frame and `anchor` the pixel of a frame that stands on the ground.
`facings` names the rows by the screen direction the figure faces (`s` is toward the viewer).
Facings the sheet does not name borrow the nearest one it has. `run` plays while the token
walks. An image without the chunk is one frame, shown for every facing, standing on the middle
of its bottom edge. `tools/make_sample_token.py` builds the sample from Kenney's character
frames.
