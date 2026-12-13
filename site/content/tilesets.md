---
{"title":"Tileset Metadata Format","description":"Specification for foundry-isomap tileset metadata JSON and PNG tEXt chunks used to import shared tilesheets or bake loose tile PNGs into v2 map bundles.","reference":"tileset-format.md"}
---

## Starting a map from tileset art

Isometric Studio supports two art-first ways to create a brand-new `version: 2` map (or append new tile palettes to an existing map):

1. **Shared tilesheet PNG + metadata:** Open a single tilesheet PNG whose metadata is either embedded as an uncompressed PNG `tEXt` chunk with keyword `isomap.tileset` or supplied alongside it as a companion UTF-8 `.json` file (companion takes precedence). Studio retains your original PNG bytes once inside the exported `.zip` and maps each tile to its exact sub-rectangle without duplicating pixels.
2. **Loose individual tile PNGs + optional metadata:** Select or drop a batch of individual tile PNGs (with or without a companion metadata JSON). Studio packs them deterministically onto shared v2 tilesheets with 2 px transparent separation and populates your palette automatically.

### Minimal companion example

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
    { "name": "altar", "rect": [0, 130, 96, 100], "anchor": [48, 92], "kind": "upright", "piece": "prop", "tags": ["ritual"] }
  ]
}
```

Palette hints (`kind`, `piece`, `side`, `twoSided`, `tags`) are saved into the map's optional `studio.palette` block for editor ergonomics, while runtime `map.tiles` definitions emit only standard `image`, `anchor`, `rect`, and `flipX` fields. Ready to try it? Open the [Map Editor](/editor/) and use **Import Tileset** or **Bake Tile PNGs**.

The complete tileset metadata specification follows below.
