---
{"title":"Isometric Maps for Foundry VTT","description":"Isometric WebGL2 map rendering for Foundry VTT V14 plus a zero-upload browser Map Editor, Spritesheet Tuner, native desktop app, and headless MCP server."}
---

## Author, tune, and play without leaving the grid

**Isometric Maps** renders Foundry VTT **V14** Scenes from self-contained `.zip` map bundles using a WebAssembly and WebGL2 renderer written in [Titan](https://titan-lang.dev). Foundry stays the single source of truth for actors, tokens, sight, lighting settings, conditions, combat encounters, grid units, diagonal rules, and explored fog.

With **Isometric Studio**, you can open existing maps, paint new multi-level dungeons from tilesheets or loose tile PNGs, align raw token spritesheets without re-encoding pixels, and test sightlines, lighting, doors, switches, and stacked decks directly in your browser. Every byte stays on your device.

### Launch live in your browser

| Sample | What it demonstrates | Open in Studio |
|---|---|---|
| **Sci-Fi Dungeon (v2)** | `76 × 54` HiDPI map, elevated catwalks over a flooded lake, 29 lights, 10 toggleable features, 12 two-sided doors including 3 secret vents | [Open in Map Editor](/editor/?sample=scifi) |
| **Arcane Library (v1)** | Classic `24 × 24` isometric dungeon built from Kenney CC0 art with walls, doors, pillars, and warm candle penumbras | [Open in Map Editor](/editor/?sample=library) |
| **Kenney Adventurer** | 8-directional CC0 token spritesheet with `idle` and `run` cycles anchored for `128 × 64` tiles | [Open in Spritesheet Tuner](/tuner/?sample=kenney) |
| **Duster (8-dir)** | `4224 × 1792` HiDPI 8-facing character sheet with `idle`, `run`, `jump`, `prone`, and `unconscious` animations | [Open in Spritesheet Tuner](/tuner/?sample=duster) |

---

## Core capabilities

### Real-time isometric rendering for Foundry V14

- **Dynamic linear lighting and soft shadows:** Map and token lights cast disc-sampled penumbras in linear light with incremental door updates, flame flicker, and client **Graphics quality** presets (`Low`, `Medium`, `High`).
- **Stacked multi-elevation maps (v2):** Author up to four surface bands per Level (`base` plus three walk-under `passUnder` decks), vertical ladder and hoist links, water (`~`), open drops (`_`), low railings (`"walk"`), additive energy overlays, secret doors, and on-map GM switches (`Alt+Click`).
- **Wall cutaway and pixel-exact silhouettes:** Tall walls and pillars near selected tokens fade smoothly with distance. Tokens behind opaque geometry remain visible as stencil silhouettes in their disposition color.
- **Tactile tabletop controls:** Full-footprint A* routing honors all seven Foundry V14 diagonal rules. Press `Escape` to cancel an in-progress walk, hold `X` to share a pointer or ring with players, use the simplified right-click Token HUD and Combat Tracker links, or place fog-clipped spell area templates.
- **Persistent OPFS atlas cache:** Decoded token spritesheets, packed map atlases, and procedural dead bloodsplats cache locally in the browser's Origin Private File System and revalidate automatically when source bytes change.

### Standalone Studio & AI agent automation

- **Four map import workflows:** Open existing v1 or v2 `.zip` bundles, start from a shared tileset PNG plus metadata, bake loose tile PNGs into packed v2 sheets, and drop token spritesheets into the live test sandbox.
- **Lossless spritesheet tuning:** Auto-detect frame pitch, margins, and gutters on raw PNGs, nudge foot anchors and `tile_size` scale live on a `1×1` to `3×3` isometric diamond, preview facing rows and animations, and export updated `tEXt` `isomap` metadata while copying original image bytes untouched.
- **One native binary with headless MCP:** Run the same Studio natively on Linux as `isomap-editor` or expose all 23 editing, validation, and offscreen GPU screenshot tools to AI agents over stdio JSON-RPC 2.0 via `isomap-editor --mcp`.

---

## Where to go next

- **Playing in Foundry V14?** Follow the [Installation & Quick Start](/install/) guide and keep the [User Guide](/guide/) handy at the table.
- **Building maps or tokens?** Start directly in the [Map Editor](/editor/) or [Spritesheet Tuner](/tuner/), grab the [CC0 Samples](/samples/), and read the [Map Format](/docs/maps/), [Tileset Format](/docs/tilesets/), [Spritesheet Format](/docs/spritesheets/), and [Tuning Guide](/docs/tuning/).
- **Automating with CLI or AI agents?** Read [Studio & CLI](/docs/studio/) and the [MCP Server Reference](/docs/mcp/).
- **Want to inspect live renders first?** Browse the [Visual Gallery](/gallery/).
