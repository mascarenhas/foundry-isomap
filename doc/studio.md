# Isomap Editors & CLI Reference

**Isometric Maps** ships two separate, pure-`titan-cui` authoring applications that share the same validated Titan rendering, lighting, and codec engines as Foundry VTT without requiring a Foundry server, game world, or sign-in:

1. **Isomap Map Editor (`isomap-editor` / `/editor/`):** Desktop and landscape-tablet (`>= 9"`, `>= 768 × 500`) workspace for creating, editing, validating, and testing `version: 2` isometric map bundles (`.zip`) and self-describing tileset PNGs (`isomap.tileset` v2).
2. **Isomap Token Editor (`isomap-token-editor` / `/tokens/`):** Responsive desktop and mobile workspace (`>= 860 pt` desktop layout switching live to `< 860 pt` compact portrait/landscape layout) for previewing animations, Foundry conditions, procedural bloodsplats, scale, and foot grounding on 8-bit token spritesheet PNGs without re-encoding image pixels.

Both applications are fully bilingual (**English** `en` and **Brazilian Portuguese** `pt-BR`) from a single generated catalog (`studio/i18n/catalog.json`). The two files you bring into Foundry VTT are a **map ZIP** (`version: 2`) and a **token PNG**; test tokens, camera settings, and sight previews are never written into your map bundle.

---

## Launching the editors (Browser & Native Linux)

### Browser (zero installation, zero uploads)

Open the [Map Editor](https://foundry-isomap.mascarenhas.site/editor/) (`/pt-br/editor/` in Portuguese) or the [Token Editor](https://foundry-isomap.mascarenhas.site/tokens/) (`/pt-br/tokens/` in Portuguese; legacy `/tuner/` URLs redirect `301` to `/tokens/`) in a current Chromium-based browser with WebGL2 and WebAssembly JavaScript Promise Integration (JSPI).

- **Local-first execution:** Files you pick or drop never leave your browser tab. Each app loads only its own isolated WebAssembly bundle (`map-editor.wasm.bin` or `token-editor.wasm.bin`), with `worker-src 'none'` and zero server uploads.
- **Zero cold trace download:** Symbolicated `.wasm.trace.bin` files are not fetched on normal boot (`0 B` cold transfer). Append `?debug=trace` when diagnosing a runtime error.
- **Live language switching:** Toggle `EN | PT-BR` inside either editor without reloading or losing unsaved edits; the URL updates via `history.replaceState` (`/editor/` ↔ `/pt-br/editor/`, `/tokens/` ↔ `/pt-br/tokens/`) and persists to `localStorage("isomap.lang")`.
- **Save fallback:** If the browser blocks an automatic download, click **Save ready** (**Download pronto**) to download the exported file locally.

### Native Linux desktop & CLI

Install both standalone Linux executables with `make studio-install` (into `$(PREFIX)/bin/`):

```sh
# Map Editor (desktop GUI, headless MCP server, and v1->v2 map converter)
isomap-editor                                           # Open Map Editor
isomap-editor [--lang en|pt-BR] dungeon.zip             # Open a v2 map bundle directly
isomap-editor dungeon.zip --token scout.png             # Open v2 map + preload sandbox token
isomap-editor --upgrade-v1 [--rename old=new] in.zip out.zip  # Convert a legacy v1 map ZIP to v2
isomap-editor --mcp --root ./project                    # Run headless MCP server (alias: mcp)

# Token Editor (responsive desktop <-> compact/mobile GUI)
isomap-token-editor                                     # Open Token Editor
isomap-token-editor [--lang en|pt-BR] scout.png         # Open a raw or tagged PNG directly
```

- **Native locale precedence:** `--lang <en|pt-BR>` > saved preference in `~/.config/foundry-isomap/prefs.json` > `LC_ALL` > `LC_MESSAGES` > `LANG` > `"en"`.
- **Standalone v1 converter & removed `--tuner` flag:** Legacy v1 map bundles remain playable in Foundry VTT, while the Map Editor edits `version: 2` bundles exclusively. Convert any v1 map using `isomap-editor --upgrade-v1 <input.zip> <output.zip> [--rename old=new ...]` (or `tools/upgrade_v1_map.titan`) before editing. Passing the legacy `--tuner` flag to `isomap-editor` exits non-zero and points you to `isomap-token-editor`.
- **Graphics backend:** Native windows use OpenGL; the software-window fallback and headless MCP captures use Mesa surfaceless EGL with OpenGL ES 3 (including `llvmpipe`).
- **Path rules:** Native file pickers resolve the parent directory to its real path. Pick a regular file (never a symlink) whose name does not start with `.` or contain `:` or `\`. Typed save paths must target a new filename; use the system picker to confirm overwriting an existing file.
- **Automation:** See the [MCP Server Reference](mcp.md) for all 23 headless tools exposed by `isomap-editor --mcp` (covering both maps and token spritesheets).

---

## Map Editor workflow

### Import sources

| Source | How to open | Notes |
|---|---|---|
| A v2 `.zip` bundle | **File → Open Map (.zip)…** or drop onto the canvas. Try [Sci-Fi Dungeon](https://foundry-isomap.mascarenhas.site/editor/?sample=scifi) or [Arcane Library](https://foundry-isomap.mascarenhas.site/editor/?sample=library). | Opening a v2 map runs deterministic, non-dirty baseline reconciliation: stale `studioId` entries are pruned, coincident free wall segments (`<= 1e-4` cells on the same surface and feature gate) are adopted into `studio.owned`, and every tile gets an explicit `studio.tileDefaults` entry (`map.json` `studio.tileDefaults` > embedded `isomap.tileset` PNG `tEXt` chunk > heuristic inference). Both bundled samples (`scifi-dungeon.zip` via `make scifi-studio` and `arcane-library.zip`) ship self-describing `isomap.tileset` v2 sheets. |
| A self-describing tileset PNG (`isomap.tileset` v2) | Drop the PNG or use **Import Tileset / Loose Tiles…** | Populates the semantic palette (`All`, `Floors`, `Walls`, `Doors`, `Props`) immediately with zero extra dialogs, storing semantic defaults in `studio.tileDefaults` (light-emitting tiles appear under `Props` with light badges). Version 1 tileset manifests upgrade automatically on read. |
| Loose tile PNGs (+ optional JSON) | Drop or select multiple PNGs together (or a folder on desktop) | Bakes tiles deterministically onto shared PNG sheets with 2 px transparent gutters. Re-export a single sheet with **Export Reusable Tileset PNG** to embed `isomap.tileset` v2 losslessly. |
| Stripped tilesheet PNG (no `tEXt` chunk) | Drop the PNG into the import flow | Opens assisted grid slicing (`frame`, `margin`, `gap`, skipping empty cells) so you can classify and save it as a self-describing v2 tileset. |
| Token PNGs for playtesting | Drop a token PNG in **Test Sight** (or use the token roster) | Places a sandbox token (`1×1`–`3×3`) to test A* movement, doors, switches, cutaway, shadows, and sightlines. Sandbox tokens are never saved into the map `.zip`. |

Import batches accept at most `256` files, `64 MiB` per file, and `128 MiB` total. See the [Tileset Format Reference](tileset-format.md) and [Map Format Reference](map-format.md) for full schemas.

### Modeless navigation, Target bar & 4 universal tools

The Map Editor uses a single `48 pt` top bar, a `34 pt` **Target bar** directly above the canvas, a tabbed `268 pt` left panel (**Tiles** | **Decks & Layers**), and an always-available `280 pt` right sidebar (open by default on wide viewports and toggleable from the status strip). Camera pan and erase are never separate modes:

- **Tools:**
  1. **`Select` (`V` / `S` / `I`):** Click to select an authored placement, floor tile, or free object (repeated clicks cycle stacked elements at that cell); drag across the grid to sweep an **isometric grid-rectangle** multi-selection on the Active Deck (capturing both objects and floor cells); `Shift+Click` / `Shift+Drag` adds or toggles selection (floor selections stay on a single deck); drag selected objects to move them atomically with their owned walls, lights, and toggles; press **`Delete` / `Backspace`** to remove selected items, floor tiles, and owned children in one undoable step. Derived child walls and lights are edited through their parent placement's inspector (or promoted via **Detach light**) rather than selected separately.
  2. **`Paint` (`B`):** Click or drag to paint the active palette item with a live landing preview on the Active Deck. Painting a semantic wall, window, curtain, door, lit prop, or ON/OFF toggle automatically spawns its exact half-grid collision geometry and attached lights, replacing coincident owned/adopted walls on the same edge without duplicates.
  3. **`Fill` (`G`):** Flood-fill a contiguous region of matching cells on the Active Deck. If a fill with a light-bearing tile would add more than `8` lights, the editor asks whether to keep the lights, place art only, or cancel.
  4. **`Rect` (`R`):** Drag an isometric rectangle on the Active Deck (with the same `> 8` light confirmation guard).
- **Target bar (Edit mode):** Sits above the canvas and controls where new tiles land:
  - **Deck** selector (`1` / `2` cycle decks) picks the Active Deck (`Base` or any walk-under deck).
  - **View** switches between **All levels** and **Focus deck** (`A`). In **Focus deck**, you only select and paint on the focused deck.
  - **Lower decks** (shown when focused on a walk-under deck) chooses **Show** (default), **Dim**, or **Hide** in one click.
  - **Layer** shows **`Auto · <layer>`** (the resolved target layer for the active tile and hovered cell) or lets you pin a specific compatible layer on the Active Deck.
  - **Elev.** sets the Paint Elevation for empty cells (`Shift+1` / `Shift+2` step by `studio.elevationStep`, default `0.25`; **`0`** resets to the deck default).
  - **Snap to floor** (on by default) makes newly painted tiles over existing floor inherit that floor's elevation instead of using Paint Elevation.
- **Camera & quick actions (active in every tool):**
  - **Right-drag (`>= 5 px`)** or **middle-drag** (or `Space + drag`): pan the camera (Foundry V14 parity).
  - **Right-click (`< 5 px`):** cancels an active paint stroke and returns to `Select`, opens a compact context menu over a selected item, or clears selection on empty space.
  - **Mouse wheel:** zoom toward the cursor; **`+` (`=`) / `-`** zoom in/out; **`F`** or **Fit** frames the whole map; **`C`** toggles wall cutaway.
  - **`Alt+Click`:** toggles doors and GM switches in both **Test Sight** and edit mode; on any other tile while editing, acts as an **eyedropper** (picking the tile, Active Deck, and Paint Elevation).
  - **`[` / `]`:** cycle orientation variants (`N`/`E`/`S`/`W`, bevels) of the active palette family; **`X`** flips selected items horizontally (`flipX`).

### Semantic palette, Decks & Layers, overlays & right sidebar

- **Left panel — `Tiles` tab (6-category `2×3` palette):** **All**, **Floors**, **Walls**, **Doors**, **Props**, and **Special** (*Invisible Wall*, *Sight Blocker*, *Low Barrier*, *Water Zone*, *Pit / Void*, *Stair / Deck Link*, *GM Switch*, *Free Light Source*). Light-emitting tiles (including tilesets using `category: "light"`) are grouped under **Props** with light badges, while standalone **Free Light Source** lives under **Special**. Helper tiles marked `role: "openLeaf"` or `role: "toggleOn"` stay tucked behind their primary door or toggle entry. A live landing readout (`{kind} → {layer} · z {z}`) confirms where the active tile will land.
- **Left panel — `Decks & Layers` tab (`L`):** Replaces the legacy modal with a live virtualized list grouped by deck (**Base** plus up to **3** walk-under decks via **`+ Deck`**; `"Top"` is removed from Decks and replaced by the **All levels** / **Focus deck** view switch). Each deck row sets the Active Deck, shows default elevation and counts, toggles deck visibility, and opens inline controls to rename, edit default elevation, **Move deck up** / **Move deck down**, or **Delete deck** (with undoable confirmation). Each layer row shows its full untruncated name, eye toggle, active **`target`** chip, kind (**Floor**, **Decal**, **Effects**, **Objects**), elevation (`z`, `tiles vary`, or `tiles set z`), feature gate, and cross-deck object count, with inline rename, elevation, feature gate, **Move up** / **Move down**, **Pin as paint target** / **Use automatic target**, and **Delete layer** controls. Add **`+ Floor`**, **`+ Decal`**, or **`+ Objects`** directly under any deck, open **Features…** for full feature CRUD, or run **Normalize layer draw order**.
- **Authoring-only ground painter's order:** Painting on a non-additive ground layer inserts the new tile at its canonical `(x + y, y, x)` draw-order slot without disturbing existing placements. Out-of-order layers surface a non-blocking `painter_order` warning with a one-click undoable **Normalize layer draw order** repair.
- **Overlays & Flat / Follow-floor grid:** Click **Overlays** in the top bar to toggle **Grid**, **Walls & Barriers**, **Doors**, **Lights**, **Links & Switches**, and **Terrain Tint**, and view the 6-row WCAG colorblind-safe edge legend (**Solid Wall**, **Window / Grate**, **Low Barrier**, **Curtain / Foliage**, **Invisible Wall**, **Sight Blocker**) plus solid vs. dashed rings for attached vs. free lights. The **Grid** row switches between **Flat plane** (reference plane at Paint Elevation) and **Follow floor** (per-cell outlines that follow each floor tile's elevation).
- **Right sidebar — `Map Summary` (nothing selected):** Always visible on wide viewports (or via the status strip `<` / `>` toggle). Lets you edit the map **Title**, **Size** (`Cols × Rows`, `1..200`) with **Apply** (shrinking shows an exact count of affected tiles, walls, doors, lights, other objects, and walkable cells in a confirmation dialog before **Shrink and remove**, undoable with `Ctrl+Z`), inspect deck/art/geometry/logic counts and **Issues** (including one-click **Normalize layer draw order** for `painter_order`), and trigger **Quick actions** (**Test Sight**, **Decks & Layers**, **Fit map (F)**, **Export ZIP**).
- **Right sidebar — Single-item inspector & `At this cell` stack:** Shows the selected item's identity card (layer, deck, cell, elevation source — *own*, *from layer*, or *follows floor* — with **Reset to layer** and **Move to layer**), kind-specific controls (human-readable terrain *Walkable*, *Blocked*, *Water*, *Pit / Void*, *Empty*; wall/prop `move`/`sight`; **Attached Light** with *Emit light*, radius/color/flicker/optics, *Reset to tileset default*, *Detach light*; door initial state *Closed*, *Open*, *Locked*, *Secret*, *Cutaway near tokens*, and *Test Toggle Door*; or ON/OFF toggle controls *Linked Feature*, *Feature Default: Off | On* with `Affects N objects` counter, *Invert this object*, validated *Also act as GM Switch*, and *Test Toggle Live*), and the **`At this cell`** stack. **`At this cell`** displays the cell's **Walkable height** with `−`/`+` buttons to raise or lower everything in that cell together, lists every stacked tile and object at `(x, y)` top-to-bottom (including stacked floor tiles, stair decals, covered floors, walls, and props) with one-click select or delete, and provides **`Go`** links to jump directly to other decks occupying the same cell.
- **Right sidebar — Multi-selection bulk editor:** Selecting multiple items or sweeping an isometric grid rectangle opens bulk controls: removable class chips (`cells`, `walls`, `props`, `doors`, `lights`, `other`), bulk **Terrain** for selected cells, bulk **Elevation** step buttons (`−2×step`, `−step`, `+step`, `+2×step`) or exact **Set** value across cells and objects, **Move objects to deck** (floors stay on their deck), **Flip X** / **Duplicate** for objects, and **Delete N selected items**.
- **One-click `Test Sight` sandbox:** Click **Test Sight** in the top bar (or Map Summary) to auto-spawn a preview viewer token on the nearest walkable cell and enter live sight & lighting preview immediately—no manual token import needed first. (If the map has no walkable cell yet, a prompt guides you to paint one.) The Target bar switches to **View surface** caps (preventing you from hiding the viewer's deck), and the sidebar lets you **Add Token PNG…**, pick the **Viewer token** or **Token deck**, adjust **Global Light**, **Darkness**, and **Cutaway**, and **Apply as Initial State** or **Reset Sandbox**. Leaving **Test Sight** restores your previous edit view (`All levels` / `Focus deck` and **Lower decks** setting).

### Map Editor keyboard shortcuts

| Action | Shortcut |
|---|---|
| Select, Paint, Fill, Rect | `V` (or `S`, `I`), `B`, `G`, `R` |
| Toggle Decks & Layers tab | `L` |
| Previous / Next Active Deck | `1` / `2` |
| Toggle All levels / Focus deck | `A` |
| Lower / Raise Paint Elevation (`studio.elevationStep`) | `Shift+1` / `Shift+2` |
| Reset Paint Elevation to deck default | `0` |
| Cycle tile orientation variant / Flip X | `[` / `]`, `X` |
| Toggle wall cutaway | `C` |
| Toggle door or switch / Eyedropper (edit) | `Alt` + click |
| Delete selected items, floor tiles & owned children | `Delete` or `Backspace` |
| Duplicate selection | `Ctrl+D` |
| Undo, Redo | `Ctrl+Z`, `Ctrl+Shift+Z` or `Ctrl+Y` |
| Fit map, Zoom in / out, Pan | `F`, `+` (`=`) / `-` or wheel, right-drag / middle-drag / `Space` + drag |
| New, Open, Export ZIP | `Ctrl+N`, `Ctrl+O`, `Ctrl+S` |
| Desktop only: Open by path, Save to path, Quit (dirty check) | `Ctrl+Shift+O`, `Ctrl+Shift+S`, `Ctrl+Q` |
| Cancel modal / stroke, exit Test Sight, return to Select, or clear selection | `Escape` |

---

## Token Editor workflow

The standalone **Isomap Token Editor** (`/tokens/`, `/pt-br/tokens/`, and native `isomap-token-editor`) opens raw or tagged 8-bit PNG spritesheets and switches live between **Desktop** (`>= 860 pt`, stage left + `320`–`360 pt` right rail + calm status strip) and **Compact/Mobile** (`< 860 pt`, portrait stage-over-scroll or landscape `48%`/`52%` split) whenever the viewport or native window resizes.

1. **Open a PNG or sample:** Click **Open PNG** (or drop a PNG on desktop) or pick any of the 8 CC0 sample sheets ([Kenney Adventurer](https://foundry-isomap.mascarenhas.site/tokens/?sample=kenney), [Duster](https://foundry-isomap.mascarenhas.site/tokens/?sample=duster), Doc, Wraith, Sparky, Smoca, Preserved, Preserved Mercenary).
2. **Raw PNG 3-step onboarding:** Opening a PNG without an `isomap` chunk runs a non-destructive alpha scan and presents up to three ranked grid candidates, facing/animation labels, and a **Confirm & Open Stage** action. Manual frame/margin/gap editing is available on desktop.
3. **Preview animations, Foundry conditions & directions:**
   - **Icon-based Animation & Condition chips** (`Idle`, `Run`, `Jump`, `Fly`, `Swim`, `Teleport`, etc. and `Normal`, `Prone`, `Unconscious`, `Stunned`, `Defeated · Splat`) keep controls compact across desktop and mobile while displaying the full localized active state in the **stage pill** (including procedural `Teleport` fallback notices and live procedural `isomap.bloodsplat` rendering for `Defeated · Splat`).
   - **8-way Direction compass / strip** (`NW`..`SE`, plus **Turntable**) highlights authored facing rows and shows which row Foundry borrows for omitted angles.
   - **Stage controls:** Switch `1×1` / `2×2` / `3×3` footprint diamonds, toggle **Compare** (translucent reference ghost), pick `Dark` / `Light` / `Checker` contrast backgrounds, and scrub frames with playback speed (`0.5×`–`2.0×`) beside the labeled `0.0`–`2.0×` height ruler.
4. **Calibrate scale & ground feet safely:**
   - **Live Scale slider:** Uses an absolute reference where **`1.00×`** equals opaque sprite height = 1 tile width (`tile_size = opaque_height / scale`), with numeric presets (`0.75×`, `1.00×`, `1.25×`, `1.50×`) and an undoable **Reset to file** button.
   - **Explicit amber foot handle (`>= 44 × 44 pt`):** Dragging the amber handle on the floor diamond shifts `anchor` live (with an `8 pt` dead-zone and `Escape` cancel; dragging or swiping outside the handle never mutates `anchor` or `revision`). Quick buttons **Auto-detect feet** and **Center on tile** align the sprite in one click.
5. **Desktop `Advanced` accordion (collapsed by default; omitted `< 860 pt`):** Expands exact `Anchor X/Y` + `1 px` nudge, exact `tile_size`, `Frame Grid` (`frame`, `cols`, `rows`, `margin`, `gap`), `Rows & Clips` (`facings[]` and `animations.*`), and read-only `Metadata JSON` diagnostics.
6. **Lossless PNG export:** Click **Export PNG** to write only the updated `tEXt` `isomap` chunk (`image.png_writer.replace_text`) while preserving `IDAT` pixels, palette, alpha, and unrelated chunks byte for byte.

### Token Editor keyboard shortcuts

| Action | Shortcut |
|---|---|
| Play / Pause animation | `Space` |
| Turn facing CCW / CW | `Left` / `Right` or `[` / `]` |
| Fit stage / Zoom in / Zoom out | `F`, `+` (`=`), `-` |
| Undo, Redo | `Ctrl+Z`, `Ctrl+Shift+Z` or `Ctrl+Y` |
| Open PNG, Export PNG | `Ctrl+O`, `Ctrl+S` |
| Desktop only: Open by path, Save to path, Quit (dirty check) | `Ctrl+Shift+O`, `Ctrl+Shift+S`, `Ctrl+Q` |
| Cancel in-flight foot drag | `Escape` |

For exact metadata schemas and Foundry V14 runtime rules, see the [Map Format](map-format.md), [Tileset Format](tileset-format.md), and [Spritesheet Format](spritesheet-format.md) references.
