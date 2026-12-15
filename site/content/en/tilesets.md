---
{"title":"Tileset Metadata Format","description":"Specification for RFC 9649 WebP ISOT and foundry-isomap-tileset v2 self-describing tileset metadata, legacy PNG import, and companion JSON manifests.","reference":"tileset-format.md"}
---

## Starting a map from self-describing tileset art

Drop a self-describing **`.webp` tileset** (`ISOT` v2—always normalized with no `image` field so renaming or `--hash` suffixes never break it), a legacy `.png` tileset (`isomap.tileset` `tEXt`/`iTXt`), a shared image plus companion `.json`, or loose tile images directly into the [Map Editor](/editor/). Existing `.webp` tilesets embed verbatim into `.isomap.webp` maps without pixel re-encoding; exporting any sheet back out (including multi-sheet selection in the editor or MCP `tileset_export`) extracts its bitstream with zero re-encoding.

Ready to try it? Open the [Map Editor](/editor/) and drop a `.webp` or `.png` tileset, or click **Import Tileset / Loose Tiles…**. The complete `ISOT` container and tileset metadata specification follows below.
