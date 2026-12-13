---
{"title":"Map Bundle Format","description":"Authoring guide and complete v1 and v2 schema specification for foundry-isomap .zip map bundles, tilesheets, multi-elevation decks, lights, doors, and switches.","reference":"map-format.md"}
---

## Authoring overview

A `foundry-isomap` map bundle is a portable `.zip` archive containing a root `map.json` manifest and its referenced PNG tile assets. You can inspect, edit, validate, and export both `version: 1` and `version: 2` bundles directly in the browser [Map Editor](/editor/)—or start from a bundled sample such as [Sci-Fi Dungeon (v2)](/editor/?sample=scifi) or [Arcane Library (v1)](/editor/?sample=library).

### Compatibility profiles and Studio metadata

- **Lossless editing:** Isometric Studio treats your original `map.json` and asset bytes as canonical. Unknown extension keys, JSON `null` values, credits, licenses, layer order, and schema version (`1` vs. `2`) round-trip untouched unless you run an explicit **Upgrade to v2** transaction.
- **Optional `studio` defaults:** Studio stores authoring conveniences (such as brush `elevationStep`, preview `gridDistance` / `gridUnits`, preview darkness/sky settings, and tileset `palette` metadata) under an optional top-level `studio` object. Foundry VTT ignores `studio` and continues to use the Scene's own grid, distance, darkness, and illumination settings.
- **v0.4.0+ light optics (`lights[].optics`):** Starting with Foundry module **v0.4.0**, v2 map lights accept an optional `optics` object (`bright`, `intensity`, `angle`, `direction`) for directional cones and bright/dim falloff. Exporting with Studio's `"0.3.4"` compatibility profile warns about `lights[].optics` because older renderers ignore it (a narrow beam becomes a full circle and a zero-intensity light can still illuminate the map); the default `"current"` (`0.4.0`) profile accepts it cleanly.

For creating a new v2 map from a tilesheet or loose tile PNGs, see the [Tileset Metadata Format](/docs/tilesets/). The complete normative schema reference follows below.
