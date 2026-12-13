---
{"title":"Token Spritesheet Format","description":"PNG tEXt isomap metadata schema for Foundry VTT isometric token spritesheets, including facing rows, animation playback priority, tile_size rescaling, and v0.4.0 frameGrid support.","reference":"spritesheet-format.md"}
---

## Authoring and compatibility overview

An isometric token spritesheet is a single 8-bit non-interlaced PNG carrying its frame layout, foot anchor, directional facing rows, named animations, and optional `tile_size` scale inside a PNG `tEXt` chunk named `isomap`.

- **Interactive alignment without repacking:** Open any raw or tagged PNG in the browser [Spritesheet Tuner](/tuner/)—or try [Kenney Adventurer](/tuner/?sample=kenney) or [Duster (8-dir)](/tuner/?sample=duster)—to inspect frames, calibrate anchors and scale, and export updated `tEXt` metadata while copying original pixel chunks byte-for-byte. For a step-by-step workflow, read the [Spritesheet Tuning Guide](/docs/tuning/).
- **v0.4.0+ `frameGrid` margins and gutters:** Starting with Foundry module **v0.4.0**, spritesheets may include an optional `frameGrid` object (`{ "cols", "rows", "margin": [mx, my], "gap": [gx, gy] }`) alongside `frame` so artist sheets with non-zero outer margins or inter-frame gutters load directly without slicing or re-encoding pixels. Tightly packed sheets omit `frameGrid` and remain compatible with all versions.
- **Exporting for Foundry `v0.3.4`:** Studio's `"0.3.4"` compatibility profile **blocks** exporting a sheet that relies on `frameGrid` because v0.3.4 slices sheets by floor division without margins or gutters. Use tight sheets for v0.3.4, or target the default `"current"` (`0.4.0`) profile.

The complete spritesheet format specification follows below.
