---
{"title":"Token Spritesheet Format","description":"RFC 9649 WebP ISOS container and legacy PNG isomap metadata schema for Foundry VTT isometric token spritesheets, including facing rows, animation priority, tile_size rescaling, and frameGrid.","reference":"spritesheet-format.md"}
---

## Authoring and compatibility overview

An isometric token spritesheet is an RFC 9649 Extended WebP (`.webp`) image carrying its frame layout, foot anchor, directional facing rows, named animations, and optional `tile_size` scale inside an **`ISOS`** RIFF chunk (~69% smaller than PNG with lossless alpha). Legacy 8-bit PNG spritesheets (`tEXt`/`iTXt` `isomap`) remain readable everywhere and convert cleanly via the Token Editor or `isomap-convert`.

- **Interactive alignment inside Foundry or standalone:** Click **Edit spritesheet** in Foundry's Token Configuration, open the browser [Token Editor](/tokens/) (try [Kenney Adventurer](/tokens/?sample=kenney) or [Duster (8-dir)](/tokens/?sample=duster)), or run native `isomap-token-editor`. Metadata edits on `.webp` sheets splice only `ISOS` with zero pixel re-encoding. For a step-by-step workflow, read the [Token Tuning Guide](/docs/tuning/).

The complete spritesheet format specification follows below.
