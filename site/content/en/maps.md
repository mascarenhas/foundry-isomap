---
{"title":"Map Bundle Format","description":"Authoring guide and complete v1 and v2 schema specification for foundry-isomap .zip map bundles, studio v2 metadata, tilesheets, multi-elevation decks, lights, doors, and switches.","reference":"map-format.md"}
---

## Authoring overview

A `foundry-isomap` map bundle is a portable `.zip` archive containing a root `map.json` manifest and its referenced PNG tile assets. You can inspect, edit, validate, and export `version: 2` bundles directly in the browser [Map Editor](/editor/)—or start from a bundled v2 sample such as [Sci-Fi Dungeon](/editor/?sample=scifi) or [Arcane Library](/editor/?sample=library). Legacy `version: 1` bundles remain supported in Foundry VTT and convert cleanly on the CLI via `isomap-editor --upgrade-v1 <input.zip> <output.zip>` (or `tools/upgrade_v1_map.titan`).

### Authoring metadata (`studio` v2) and compatibility

- **Lossless editing:** The Map Editor treats your original `map.json` and asset bytes as canonical. Unknown extension keys, JSON `null` values, credits, licenses, and layer order round-trip untouched.
- **Semantic `studio` v2 metadata:** The Map Editor stores authoring state (`elevationStep`, preview defaults, `palette`, `nextId`, imported `tileDefaults`, derived `owned` walls/lights, and paired ON/OFF `toggles`) under an optional top-level `studio` object. On open, missing `studio.tileDefaults` entries resolve from embedded `isomap.tileset` PNG `tEXt` chunks inside the bundle before falling back to heuristics. Foundry VTT ignores `studio` completely and reads standard v2 runtime geometry, lights, doors, features, and switches.
- **Authoring-only ground painter's order:** Painting on non-additive ground layers inserts newly painted tiles in canonical `(x + y, y, x)` draw order without disturbing existing placements, while leaving the Foundry runtime's `sort_flats_v2` untouched.
- **v0.4.0+ light optics (`lights[].optics`):** Starting with Foundry module **v0.4.0**, v2 map lights accept an optional `optics` object (`bright`, `intensity`, `angle`, `direction`) for directional cones and bright/dim falloff. Older **v0.3.4** clients ignore `optics`.

For creating a new v2 map from a self-describing tileset PNG or loose tile PNGs, see the [Tileset Metadata Format](/docs/tilesets/). The complete normative schema reference follows below.
