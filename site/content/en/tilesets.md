---
{"title":"Tileset Metadata Format","description":"Specification for foundry-isomap-tileset v2 self-describing PNG tEXt metadata and companion JSON manifests used to author semantic v2 maps.","reference":"tileset-format.md"}
---

## Starting a map from self-describing tileset art

The **Isomap Map Editor** supports three art-first ways to create a brand-new `version: 2` map or expand an existing palette:

1. **Self-describing tileset PNG (`isomap.tileset` v2):** Drop a single shared tilesheet PNG carrying an embedded `tEXt` (or UTF-8 `iTXt`) chunk named `isomap.tileset`—or supply a companion `.json` file alongside it (companion takes precedence). The editor populates the semantic palette (`All`, `Floors`, `Walls`, `Doors`, `Props`—with light-emitting tiles grouped under `Props` with light badges) immediately with zero extra dialogs, keeps original PNG bytes once inside the exported `.zip`, and stores semantic defaults in `studio.tileDefaults`. Opening a v2 map bundle whose sheets embed `isomap.tileset` (such as `arcane-library.zip` or `scifi-dungeon.zip`) likewise reads those chunks ahead of heuristics. Version 1 tileset manifests upgrade automatically on read.
2. **Loose individual tile PNGs (+ optional manifest):** Drop or select individual tile PNGs to bake them deterministically onto shared v2 sheets with 2 px transparent gutters. Export a single sheet back out via **Export Reusable Tileset PNG** to embed `isomap.tileset` v2 losslessly (`image.png_writer.replace_text`).
3. **Stripped PNG fallback:** If an image optimizer removed the `isomap.tileset` chunk from a shared PNG, the Map Editor offers assisted grid slicing (`frame`, `margin`, `gap`, skipping empty cells) so you can classify tiles and re-export a self-describing PNG.

### Minimal v2 example

```json
{
  "format": "foundry-isomap-tileset",
  "version": 2,
  "image": "dungeon.png",
  "tileWidth": 128,
  "tileHeight": 64,
  "grid": { "frame": [128, 128], "margin": [0, 0], "gap": [2, 2] },
  "tiles": [
    { "name": "floor", "label": { "en": "Stone Floor", "pt-BR": "Piso de Pedra" }, "cell": [0, 0], "anchor": [64, 96], "category": "floor", "floor": true, "terrain": "#" },
    { "name": "wall_ne", "label": { "en": "Stone Wall", "pt-BR": "Parede de Pedra" }, "cell": [1, 0], "anchor": [64, 104], "category": "wall", "wall": { "side": "ne", "twoSided": true, "move": true, "sight": true, "cutaway": true } },
    { "name": "altar", "label": { "en": "Altar", "pt-BR": "Altar" }, "rect": [0, 130, 96, 100], "anchor": [48, 92], "category": "prop", "prop": { "piece": "prop", "footprint": [1, 1], "move": true, "sight": false } }
  ]
}
```

Ready to try it? Open the [Map Editor](/editor/) and drop a tileset PNG or click **Import Tileset / Loose Tiles…**. The complete tileset metadata specification follows below.
