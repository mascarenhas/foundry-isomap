---
{"title":"Isometric Maps for Foundry VTT","description":"Isometric WebGL2 map rendering and embedded in-Foundry Map and Token Editors for Foundry VTT V14 over RFC 9649 WebP containers, plus standalone browser/Linux apps, isomap-convert CLI, and a 24-tool MCP server."}
---

## Author, tune, and play without leaving the grid

**Isometric Maps** (`v0.7.1`) renders Foundry VTT **V14** Scenes from self-contained **`.isomap.webp`** map bundles (with full read/import compatibility for legacy `.zip` bundles and `.png` sheets) using a WebAssembly and WebGL2 renderer written in [Titan](https://titan-lang.dev). Foundry stays the single source of truth for actors, tokens, sight, lighting settings, conditions, combat encounters, grid units, diagonal rules, and explored fog.

Two separate, local-first pure-`titan-cui` authoring apps—the **[Map Editor](/editor/)** and the **[Token Editor](/tokens/)**—run **embedded directly inside Foundry VTT V14**, standalone in your browser (in **English** and **[Português do Brasil](/pt-br/)**), or natively on Linux (`isomap-editor`, `isomap-token-editor`, and `isomap-convert`). Both editors save unified **RFC 9649 WebP** containers (~70–79% smaller than PNG/ZIP with lossless alpha, native Foundry `FilePicker` upload support, and zero pixel re-encoding on metadata/map edits via RIFF chunk splicing). In the standalone browser apps, every byte stays on your device.

### Launch live in your browser

| Sample | What it demonstrates | Open in Browser |
|---|---|---|
| **Sci-Fi Dungeon (v2)** | `76 × 54` HiDPI `.isomap.webp` map (~1.0 MB, 79% smaller than PNG ZIP) with embedded self-describing `sheets/terrain.webp` and `sheets/props.webp` tilesets, elevated catwalks over a flooded lake, 29 lights, 13 in-world GM switches, 10 toggleable features, and 12 two-sided doors (3 secret vents) | [Open in Map Editor](/editor/?sample=scifi) |
| **Arcane Library (v2)** | `24 × 24` isometric `.isomap.webp` dungeon built from Kenney CC0 art with an embedded self-describing `sheets/kenney.webp` tileset, paired doors, and warm candle penumbras | [Open in Map Editor](/editor/?sample=library) |
| **Kenney Adventurer** | 8-directional CC0 `.webp` token spritesheet (`ISOS` metadata) with `idle` and `run` cycles anchored for `128 × 64` tiles | [Open in Token Editor](/tokens/?sample=kenney) |
| **Duster (8-dir)** | `4224 × 1792` HiDPI 8-facing `.webp` character sheet with `idle`, `run`, `jump`, `prone`, and `unconscious` animations | [Open in Token Editor](/tokens/?sample=duster) |

---

## Core capabilities

### Real-time isometric rendering for Foundry V14

- **Dynamic linear lighting and soft shadows:** Map and token lights cast disc-sampled penumbras in linear light with incremental door updates, directional `optics` cones, flame flicker, and client **Graphics quality** presets (`Low`, `Medium`, `High`).
- **Stacked multi-elevation maps (v2):** Author up to four surface bands per Level (`base` plus three walk-under `passUnder` decks), vertical ladder and hoist links, water (`~`), open drops (`_`), low railings (`"walk"`), additive energy overlays, secret doors, and on-map GM switches (`Alt+Click`).
- **Wall cutaway and pixel-exact silhouettes:** Tall walls and pillars near selected tokens fade smoothly with distance. Tokens behind opaque geometry remain visible as stencil silhouettes in their disposition color.
- **Tactile tabletop controls:** Full-footprint A* routing honors all seven Foundry V14 diagonal rules. Press `Escape` to cancel an in-progress walk, hold `X` to share a pointer or ring with players, use the simplified right-click Token HUD and Combat Tracker links, or place fog-clipped spell area templates.
- **Persistent OPFS atlas cache:** Decoded token spritesheets, packed map atlases, and procedural dead bloodsplats cache locally in the browser's Origin Private File System and revalidate automatically when source bytes change.

### Embedded Foundry editors, standalone apps, CLI & MCP automation

- **Embedded in Foundry VTT V14 (`v0.6.0+`):** Open the compact **Token Editor** dialog right beside **Isometric Spritesheet** in Token/Prototype Token Configuration (`FILES_UPLOAD`), or launch the fullscreen GM **Map Editor** overlay from Scene Controls or Scene/Level Configuration. Saves upload content-addressed WebP files into the world's **Editor asset folder** (`foundry-isomap.assetFolder`), clamp out-of-bounds tokens, clean removed-band `surface` flags, and restore the live Stage cleanly—with `0 B` loaded during normal gameplay.
- **Map Editor (`/editor/` & `isomap-editor`):** Modeless desktop and `>= 9"` landscape-tablet workspace with four tools (`Select`, `Paint`, `Fill`, `Rect`), a **Target bar**, tabbed **Tiles** and **Decks & Layers** panels, an always-available right sidebar (**Map Summary** + grid resize, **`At this cell`** stack, isometric grid-rectangle multi-select bulk editor), self-describing `.webp` tilesets (`ISOT` v2, including multi-sheet export), colorblind-safe overlays with **Flat plane** / **Follow floor** grid modes, and one-click **Test Sight**.
- **Token Editor (`/tokens/` & `isomap-token-editor`):** Responsive desktop (`>= 860 pt`) and mobile (`< 860 pt`) workspace with icon-based Animation and Condition chips (including procedural `Defeated · Splat` bloodsplats), live absolute `1.00×` scale with **Reset to file**, an explicit `>= 44 × 44 pt` amber foot handle, 3-step raw sheet onboarding, and zero-reencode `ISOS` WebP export.
- **Zero cold debug-trace overhead:** Both browser apps ship isolated WebAssembly images (`map-editor.wasm.bin` and `token-editor.wasm.bin`) that transfer `0 B` of `.wasm.trace.bin` on normal boot (`?debug=trace` opts in).
- **Batch CLI converter & 24-tool MCP server:** Batch-convert legacy `.zip` bundles and `.png` sheets/tilesets with `isomap-convert --verify` (preserving map schema versions and normalizing tilesets to v2 `ISOT`). Upgrade legacy v1 maps to v2 `.isomap.webp` with `isomap-editor --upgrade-v1`. Automate workflows headlessly via `isomap-editor --mcp --root ./project` (**24 tools**, including `tileset_export`).

---

## Where to go next

- **Playing in Foundry V14?** Follow the [Installation & Quick Start](/install/) guide and keep the [User Guide](/guide/) handy at the table.
- **Building maps or tokens?** Start directly in the [Map Editor](/editor/) or [Token Editor](/tokens/), grab the [CC0 Samples](/samples/), and read the [Map Format](/docs/maps/), [Tileset Format](/docs/tilesets/), [Spritesheet Format](/docs/spritesheets/), and [Tuning Guide](/docs/tuning/).
- **Automating with CLI or AI agents?** Read [Editors & CLI](/docs/studio/) and the [MCP Server Reference](/docs/mcp/).
- **Want to inspect live renders first?** Browse the [Visual Gallery](/gallery/).
