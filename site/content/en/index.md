---
{"title":"Isometric Maps for Foundry VTT","description":"Isometric WebGL2 map rendering for Foundry VTT V14 plus two local-first WebAssembly apps—Map Editor and Token Editor—native Linux apps, and a headless MCP server."}
---

## Author, tune, and play without leaving the grid

**Isometric Maps** renders Foundry VTT **V14** Scenes from self-contained `.zip` map bundles using a WebAssembly and WebGL2 renderer written in [Titan](https://titan-lang.dev). Foundry stays the single source of truth for actors, tokens, sight, lighting settings, conditions, combat encounters, grid units, diagonal rules, and explored fog.

Two separate, local-first pure-`titan-cui` authoring apps—the **[Map Editor](/editor/)** and the **[Token Editor](/tokens/)**—run directly in your browser (in **English** and **[Português do Brasil](/pt-br/)**) or natively on Linux (`isomap-editor` and `isomap-token-editor`). Paint multi-level v2 dungeons from self-describing tileset PNGs, align raw token spritesheets without re-encoding pixels, and verify sightlines, lighting, doors, switches, and stacked decks offline. Every byte stays on your device.

### Launch live in your browser

| Sample | What it demonstrates | Open in Browser |
|---|---|---|
| **Sci-Fi Dungeon (v2)** | `76 × 54` HiDPI map with embedded self-describing `sheets/terrain.png` and `sheets/props.png` tilesets, elevated catwalks over a flooded lake, 29 lights, 13 in-world GM switches, 10 toggleable features, and 12 two-sided doors (3 secret vents) | [Open in Map Editor](/editor/?sample=scifi) |
| **Arcane Library (v2)** | `24 × 24` isometric dungeon built from Kenney CC0 art with an embedded self-describing `sheets/kenney.png` tileset, paired doors, and warm candle penumbras | [Open in Map Editor](/editor/?sample=library) |
| **Kenney Adventurer** | 8-directional CC0 token spritesheet with `idle` and `run` cycles anchored for `128 × 64` tiles | [Open in Token Editor](/tokens/?sample=kenney) |
| **Duster (8-dir)** | `4224 × 1792` HiDPI 8-facing character sheet with `idle`, `run`, `jump`, `prone`, and `unconscious` animations | [Open in Token Editor](/tokens/?sample=duster) |

---

## Core capabilities

### Real-time isometric rendering for Foundry V14

- **Dynamic linear lighting and soft shadows:** Map and token lights cast disc-sampled penumbras in linear light with incremental door updates, directional `optics` cones, flame flicker, and client **Graphics quality** presets (`Low`, `Medium`, `High`).
- **Stacked multi-elevation maps (v2):** Author up to four surface bands per Level (`base` plus three walk-under `passUnder` decks), vertical ladder and hoist links, water (`~`), open drops (`_`), low railings (`"walk"`), additive energy overlays, secret doors, and on-map GM switches (`Alt+Click`).
- **Wall cutaway and pixel-exact silhouettes:** Tall walls and pillars near selected tokens fade smoothly with distance. Tokens behind opaque geometry remain visible as stencil silhouettes in their disposition color.
- **Tactile tabletop controls:** Full-footprint A* routing honors all seven Foundry V14 diagonal rules. Press `Escape` to cancel an in-progress walk, hold `X` to share a pointer or ring with players, use the simplified right-click Token HUD and Combat Tracker links, or place fog-clipped spell area templates.
- **Persistent OPFS atlas cache:** Decoded token spritesheets, packed map atlases, and procedural dead bloodsplats cache locally in the browser's Origin Private File System and revalidate automatically when source bytes change.

### Two focused authoring apps & headless MCP automation

- **Map Editor (`/editor/` & `isomap-editor`):** Modeless desktop and `>= 9"` landscape-tablet workspace with four tools (`Select`, `Paint`, `Fill`, `Rect`), a **Target bar** (Active Deck, `All levels` / `Focus deck`, Lower decks, auto/pinned target layer, Paint Elevation, `Snap to floor`), tabbed **Tiles** and **Decks & Layers** panels, an always-available right sidebar (**Map Summary** + grid resize, **`At this cell`** stack, isometric grid-rectangle multi-select bulk editor), self-describing `isomap.tileset` v2 PNGs, colorblind-safe overlays with **Flat plane** / **Follow floor** grid modes, and one-click **Test Sight**.
- **Token Editor (`/tokens/` & `isomap-token-editor`):** Responsive desktop (`>= 860 pt`) and mobile (`< 860 pt`) workspace with icon-based Animation and Condition chips (including procedural `Defeated · Splat` bloodsplats), live absolute `1.00×` scale with **Reset to file**, an explicit `>= 44 × 44 pt` amber foot handle, 3-step raw PNG onboarding, and lossless `tEXt` PNG export.
- **Zero cold debug-trace overhead:** Both browser apps ship isolated WebAssembly images (`map-editor.wasm.bin` and `token-editor.wasm.bin`) that transfer `0 B` of `.wasm.trace.bin` on normal boot (`?debug=trace` opts in).
- **Headless MCP & v1 CLI migration:** `isomap-editor --mcp --root ./project` exposes all 23 map, sandbox, spritesheet, and Mesa EGL screenshot tools over stdio JSON-RPC 2.0. Convert legacy v1 map ZIPs with `isomap-editor --upgrade-v1` (or `tools/upgrade_v1_map.titan`).

---

## Where to go next

- **Playing in Foundry V14?** Follow the [Installation & Quick Start](/install/) guide and keep the [User Guide](/guide/) handy at the table.
- **Building maps or tokens?** Start directly in the [Map Editor](/editor/) or [Token Editor](/tokens/), grab the [CC0 Samples](/samples/), and read the [Map Format](/docs/maps/), [Tileset Format](/docs/tilesets/), [Spritesheet Format](/docs/spritesheets/), and [Tuning Guide](/docs/tuning/).
- **Automating with CLI or AI agents?** Read [Editors & CLI](/docs/studio/) and the [MCP Server Reference](/docs/mcp/).
- **Want to inspect live renders first?** Browse the [Visual Gallery](/gallery/).
