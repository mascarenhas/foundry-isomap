---
{"title":"Install & Quick Start","description":"Install Isometric Maps in Foundry VTT V14, configure your first isometric Scene and token spritesheet, and verify WebGL2 and JSPI browser acceleration."}
---

## Installing in Foundry VTT V14

Isometric Maps (`v0.7.1`) targets **Foundry VTT V14** (`minimum: 14`, `verified: 14`). Every release ships the compiled WebAssembly renderer, lazily loaded embedded Map and Token Editors (`0 B` transferred during gameplay), the CC0 sample map bundle (`modules/foundry-isomap/maps/arcane-library.isomap.webp`), and the sample token spritesheet (`modules/foundry-isomap/tokens/kenney-adventurer.webp`).

1. Open Foundry VTT and go to **Add-on Modules → Install Module**.
2. Paste the official manifest URL from the [latest release](https://github.com/mascarenhas/foundry-isomap/releases):

```text
https://github.com/mascarenhas/foundry-isomap/releases/latest/download/module.json
```

3. Click **Install**. Alternatively, download `foundry-isomap.zip` from the releases page and extract it directly into `Data/modules/foundry-isomap/`.

> **Release `v0.6.0` & backward compatibility:** Release **v0.6.0** adopts **RFC 9649 WebP** containers (`.isomap.webp` maps and `.webp` tilesets/spritesheets, ~70–79% smaller with lossless alpha and native Foundry V14 uploads) and adds **embedded Map and Token Editors** directly inside Foundry VTT. Legacy `.zip` map bundles (v1 and v2) and `.png` token spritesheets/tilesets remain readable everywhere. The Map Editor (embedded or standalone) edits `version: 2` maps exclusively; upgrade legacy v1 maps explicitly with `isomap-editor --upgrade-v1`. Module **v0.4.0+** also supports v2 `lights[].optics` and spritesheet `frameGrid`.

---

## Quick start

1. Enable **Isometric Maps** in your world's **Manage Modules** dialog. If you plan to use the embedded Map or Token Editors, optionally customize **Configure Settings → Isometric Maps → Editor asset folder** (default `worlds/<world-id>/isomap`; the active GM auto-provisions `maps/` and `tokens/` subfolders).
2. Create a Scene with a **Square** grid and configure its grid size, distance, and units (for example, `100` px and `5 ft`). Diagonal movement follows the world's **Grid Diagonals** setting (`core.gridDiagonals`, which requires a page reload after changes).
3. In the Scene (or Level) configuration's **Background Image** field, click the cube button (**Browse for an isometric map bundle (.isomap.webp or legacy .zip)**) and choose a bundle—for example, `modules/foundry-isomap/maps/arcane-library.isomap.webp`—or click **Create map** / **Edit map** as GM to launch the embedded fullscreen Map Editor directly. The module prefixes Foundry's `#` virtual-source marker automatically (`#modules/foundry-isomap/maps/arcane-library.isomap.webp`) so Foundry distinguishes isometric map bundles from flat background images.

![Scene configuration background field showing the # virtual bundle path and cube browse button](/shots/13-scene-config-bundle.png)

4. Save and view the Scene. The active Gamemaster client resizes the Scene automatically to match the map's cell grid (one grid space per cell). GMs can also reopen the fullscreen Map Editor anytime from the **Edit map** tool in the **Tokens** control group.
5. Drag Actors from the sidebar onto the map to place Tokens. To attach or tune an isometric spritesheet or enable semi-ghost routing, open a Token or Prototype Token configuration, select the **Appearance** tab, and set **Isometric Spritesheet** (for example, `modules/foundry-isomap/tokens/kenney-adventurer.webp`, or click **Edit spritesheet** to open the embedded Token Editor dialog) or **Semi-Ghost Movement**.

![Isometric Spritesheet field in the Token configuration Appearance tab](/shots/03-token-config-field.png)

6. To verify **Player** vision: enable **Token Vision** (and optionally **Fog Exploration**) in Scene configuration, grant a Player user **Owner** permission on an Actor, and enable **Vision** on that Token. On load, the player automatically selects an owned token and looks strictly through its sightlines.

---

## Browser requirements

Both the Foundry VTT module and the browser **Map Editor** and **Token Editor** require a current browser supporting **WebAssembly JavaScript Promise Integration (JSPI)** and **WebGL2**:

- **Supported browsers:** Current **Chrome**, **Edge**, and other Chromium-based browsers, including Foundry VTT's bundled Electron desktop client when 3D acceleration is enabled.
- **Unsupported browsers:** Firefox and Safari do not yet provide the required WebAssembly JSPI runtime.

### Enabling hardware WebGL2 acceleration

If Chrome runs with graphics acceleration disabled, Isometric Maps falls back to CPU SwiftShader rendering and displays a one-per-page warning. Without WebGL2 at all, the Scene displays a selectable error card instead of mounting.

1. Open `chrome://settings/system`.
2. Turn on **Use graphics acceleration when available** and click **Relaunch**.
3. Open `chrome://gpu` and confirm **WebGL2** reports *Hardware accelerated* (Linux hosts and VMs also need working Vulkan or EGL GPU drivers).

---

## Client settings and performance

Open **Configure Settings → Isometric Maps** to tune rendering quality on each client:

| Setting | Default | Behavior |
|---|---|---|
| **Editor asset folder** *(world, GM)* | Blank (`worlds/<world-id>/isomap`) | Data-relative folder where the embedded Map and Token Editors upload content-addressed `.isomap.webp` maps (`maps/`) and `.webp` token sheets (`tokens/`). The active GM provisions the subfolders automatically. |
| **Graphics quality** | **Medium** | Scales 3D viewport DPR cap (`0.85` / `1.0` / `2.0`), ground lightmap and sightmap resolution (`1,024` / `1,280` / `2,048` px), v2 soft-shadow light budgets (`256` / `480` / `640` samples), and viewer shadow samples (`6` / `8` / `12` on v2; `6` / `12` / `12` on v1). Pauses flame flicker during active pan, zoom, or drag gestures on **Low** and **Medium** while keeping HUD text and overlays HiDPI-sharp. |
| **Performance metrics** | Off | Shows live frame rate, frame time, render resolution, and quad count (GMs can also toggle the gauge directly in the top bar). Click **Copy** to export a local diagnostic snapshot including sprite batch reuse counters (`spriteEmits`, `spriteUploads`, `spriteHits`). |
| **Flickering lights** | On | Animates map lights and token lights that use torch, flame, or pulse effects. Takes effect immediately. |
| **Wall cutaway** | On | Fades foreground walls and tall props near selected tokens where they cover the token or ground it sees (scoped to the active band on stacked v2 maps). |

### Persistent OPFS atlas cache

Live Foundry stages maintain a local Origin Private File System (OPFS) cache (`124 MiB` across three hard-partitioned LRU buckets: `96 MiB` for up to 256 token spritesheets, `24 MiB` for up to 32 map atlases, and `4 MiB` for bloodsplat tiers). Source files are revalidated with `no-cache` and keyed by exact fetched bytes, so edited `.isomap.webp` / `.webp` (or legacy `.zip` / `.png`) assets rebuild automatically without manual cache clearing. Initial token spritesheets pre-warm concurrently before the first frame to avoid placeholder-pawn flashes. If OPFS is unavailable or locked, the renderer falls back cleanly to in-memory storage.

---

## Troubleshooting

- **The map disappeared after I cancelled a browser reload:** Click once or press a key to restore the local viewport, then **reload the page before resuming play**. Foundry V14 closes its server socket as soon as navigation begins, even if you click **Stay**, so subsequent local edits or door clicks will not reach the server until you reload.
- **Blank player screen on a Token Vision Scene:** Confirm the player owns at least one Token on the viewed Level and that the Token has **Vision** enabled (or a light source within line of sight). If a token is Blinded or Burrowing with zero vision, its own sprite and condition icons remain visible so you can right-click it and clear the condition via **Status Effects**.
- **Non-square grid warning:** Isometric map cells are square. Using a hex or gridless Foundry Scene displays a warning because Foundry's grid measurements will not align with map cells.
- **Missing or corrupt bundle error:** A single selectable error card replaces the viewport with the exact load or validation failure so you can copy it directly.

Ready for table play? Continue to the [User Guide](/guide/) for every pointer gesture, keybinding, movement rule, and GM tool, or open a sample bundle in the [Map Editor](/editor/?sample=scifi).
