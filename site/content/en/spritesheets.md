---
{"title":"Token Spritesheet Format","description":"PNG tEXt isomap metadata schema for Foundry VTT isometric token spritesheets, including facing rows, animation playback priority, tile_size rescaling, and v0.4.0+ frameGrid support.","reference":"spritesheet-format.md"}
---

## Authoring and compatibility overview

An isometric token spritesheet is a single 8-bit non-interlaced PNG carrying its frame layout, foot anchor, directional facing rows, named animations, and optional `tile_size` scale inside a PNG `tEXt` chunk (or UTF-8 `iTXt` chunk on read) named `isomap`.

- **Interactive alignment without repacking:** Open any raw or tagged PNG in the browser [Token Editor](/tokens/) (or native `isomap-token-editor`)—or try [Kenney Adventurer](/tokens/?sample=kenney) or [Duster (8-dir)](/tokens/?sample=duster)—to preview animations, Foundry conditions, procedural `Defeated · Splat` bloodsplats, live `1.00×` scale, and foot grounding, then export updated `tEXt` metadata while copying original pixel chunks byte for byte. For a step-by-step workflow, read the [Token Tuning Guide](/docs/tuning/).
- **v0.4.0+ `frameGrid` margins and gutters:** Starting with Foundry module **v0.4.0**, spritesheets may include an optional `frameGrid` object (`{ "cols", "rows", "margin": [mx, my], "gap": [gx, gy] }`) alongside `frame` so artist sheets with non-zero outer margins or inter-frame gutters load directly without slicing or re-encoding pixels. Tightly packed sheets omit `frameGrid` automatically and remain compatible with older module versions.

The complete spritesheet format specification follows below.
