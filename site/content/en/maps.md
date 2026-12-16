---
{"title":"Map Bundle Format","description":"RFC 9649 .isomap.webp container layout, legacy .zip read compatibility, and complete v1 and v2 schema specification for foundry-isomap maps, studio v2 metadata, tilesheets, multi-elevation decks, lights, doors, and switches.","reference":"map-format.md"}
---

## Authoring overview

A `foundry-isomap` map bundle is a self-contained **`.isomap.webp`** file—an RFC 9649 Extended WebP (`VP8X`) container holding a `map.json` manifest (`ISOM`), nested standalone WebP tilesheets (`ISOF`), and a 160 px cover thumbnail (~70–79% smaller than legacy PNG ZIPs with lossless alpha and native Foundry V14 `FilePicker` upload support). Inspect, edit, validate, and export `version: 2` bundles in the embedded Foundry Map Editor, the browser [Map Editor](/editor/), or native `isomap-editor`—or start from [Sci-Fi Dungeon](/editor/?sample=scifi) or [Arcane Library](/editor/?sample=library). Legacy `.zip` bundles (v1 and v2) remain readable everywhere; batch-convert containers with `isomap-convert`, or upgrade v1 schemas to v2 `.isomap.webp` via `isomap-editor --upgrade-v1`.

### Key guarantees

- **Zero-reencode editing:** Map-only edits splice only the `ISOM` chunk; cover thumbnails, nested `ISOF` tilesheets, unknown RIFF chunks, unknown JSON keys, and explicit JSON `null` values round-trip byte-identically.
- **Semantic `studio` v2 metadata:** Optional top-level `studio` authoring state (`tileDefaults`, `owned`, `toggles`, `palette`, `elevationStep`) stays editor-only; Foundry VTT reads standard v2 runtime arrays. Missing `tileDefaults` resolve from embedded `ISOT` (or legacy `isomap.tileset`) chunks before heuristics.

For creating a new v2 map from a self-describing `.webp` tileset or loose images, see the [Tileset Metadata Format](/docs/tilesets/). The complete normative container and schema reference follows below.
