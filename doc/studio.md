# Isomap Editors & CLI Reference

**Isometric Maps** ships two separate, pure-`titan-cui` authoring applications that share the same validated Titan rendering, lighting, and codec engines as Foundry VTT—running **embedded inside Foundry VTT V14 (`0.6.0+`)**, **standalone in the browser** without a Foundry server, or **natively on Linux** alongside the `isomap-convert` batch CLI:

1. **Isomap Map Editor (`isomap-editor` / `/editor/` / embedded fullscreen GM overlay):** Desktop and landscape-tablet (`>= 9"`, `>= 768 × 500`) workspace for creating, editing, validating, and testing `version: 2` isometric map bundles (`.isomap.webp`) and self-describing `.webp` tilesets (`ISOT` v2).
2. **Isomap Token Editor (`isomap-token-editor` / `/tokens/` / embedded Token Config dialog):** Responsive desktop and mobile workspace (`>= 860 pt` desktop layout switching live to `< 860 pt` compact portrait/landscape layout) for previewing animations, Foundry conditions, procedural bloodsplats, scale, and foot grounding on `.webp` token spritesheets (with legacy 8-bit PNG import) without re-encoding image pixels on metadata edits.

Both applications are fully bilingual (**English** `en` and **Brazilian Portuguese** `pt-BR`) from a single generated catalog (`studio/i18n/catalog.json`). Both editors **save WebP exclusively** (`.isomap.webp` maps, `.webp` tilesets, and `.webp` token sheets): legacy `.zip` map bundles and `.png` sheets/tilesets are encoded to WebP once on open/import (default lossy q90 + lossless alpha, or optional lossless `VP8L`), while subsequent edits splice only the `ISOM`/`ISOT`/`ISOS` RIFF chunk with zero pixel re-encoding. Test tokens, camera settings, and sight previews are never written into your map bundle.

---

## Embedded editors inside Foundry VTT V14 (`v0.6.0+`)

Because Foundry VTT V14 allows `.webp` uploads natively (while rejecting `.zip` uploads), module **v0.6.0+** stages both WebAssembly editors lazily under `module/wasm/studio/` (zero bytes loaded during ordinary gameplay) and mounts them directly inside Foundry:

### World asset storage (`foundry-isomap.assetFolder`)

Configure **Configure Settings → Isometric Maps → Editor asset folder** (world-scoped, GM-only; leave blank for the default `worlds/<world-id>/isomap`). The active GM automatically provisions `<folder>/maps` and `<folder>/tokens` on world `ready` and whenever the setting changes. Embedded saves upload content-addressed WebP files (`<folder>/maps/<slug>-<sha8>.isomap.webp` and `<folder>/tokens/<slug>-<sha8>.webp`) via Foundry's `FilePicker.upload`.

### Embedded Token Editor (Token & Prototype Token Configuration)

- **How to open:** Any user with Foundry's `FILES_UPLOAD` permission sees an **Edit spritesheet** button beside the **Isometric Spritesheet** field in **Token Configuration** and **Prototype Token Configuration** (**Appearance** tab).
- **Compact dialog:** Opens a resizable `ApplicationV2` dialog (`460 × 780`, compact Token Editor layout) preloaded with the current picker input (`.webp` or legacy `.png`). Local **Open Sheet** remains available to import art from disk.
- **Non-destructive save:** Saving uploads `<folder>/tokens/<slug>-<sha8>.webp` and updates the parent form's spritesheet input (firing `change`) so submitting the parent form persists all other unsaved edits together. If the parent form closed meanwhile, the editor persists the flag directly (`render: false`); if the field was edited elsewhere while the dialog was open, it preserves the user's input and notifies with the uploaded path. Closing with unsaved edits prompts for confirmation.

### Embedded Fullscreen Map Editor (GM only)

- **How to open:** Gamemasters with `FILES_UPLOAD` can launch the Map Editor from the **Edit map** tool in the **Tokens** scene control group (editing the viewed Level) or via the **Edit map** / **Create map** button beside **Background Image** in **Scene Configuration** (targeting `defaultLevel`) and **Level Configuration**. Opening a Level with no bundle starts a blank v2 map; opening a legacy v1 bundle shows an upgrade notice pointing to `isomap-editor --upgrade-v1`.
- **Clean Stage hand-off:** Opening acquires a single `StageGate`, flushes explored fog, releases the OPFS cache lock, disposes the live isometric Stage VM cleanly, and mounts a `100vw × 100vh` overlay with keyboard isolation (holding Foundry keys does not leak into the editor or back into the canvas on close).
- **Safe save & atomic token adjustment:**
  1. Uploads `<folder>/maps/<slug>-<sha8>.isomap.webp` and verifies the target Scene/Level and pinned source have not changed since open.
  2. Runs a dry-run `modifyBatch` pre-flight check, then commits the Level `background.src` update and affected Token updates (`render: false`, `animate: false`): tokens located on that Level outside the resized grid are clamped inside via `displace` movement, and tokens whose `flags.foundry-isomap.surface` references a removed band have that flag deleted. Surviving door and feature flags stay intact.
  3. Verifies readback (rolling back via compensating batch if a hook vetoed mid-commit), patches any open matching `SceneConfig`/`LevelConfig` input without re-rendering, disposes the editor VM and WebGL2 context cleanly, and restores the live isometric Stage on the updated map.
- **Tileset export & cancel:** Exporting a standalone `.webp` tileset inside the embedded Map Editor downloads the file locally without modifying the Level, marking the map clean, or closing the overlay. Closing or cancelling prompts if dirty, disposes the editor VM cleanly, and remounts the original live Stage.

---

## Launching standalone editors & CLI (Browser & Native Linux)

### Browser (zero installation, zero uploads)

Open the [Map Editor](https://foundry-isomap.mascarenhas.site/editor/) (`/pt-br/editor/` in Portuguese) or the [Token Editor](https://foundry-isomap.mascarenhas.site/tokens/) (`/pt-br/tokens/` in Portuguese; legacy `/tuner/` URLs redirect `301` to `/tokens/`) in a current Chromium-based browser with WebGL2 and WebAssembly JavaScript Promise Integration (JSPI).

- **Local-first execution:** Files you pick or drop never leave your browser tab. Each app loads only its own isolated WebAssembly bundle (`map-editor.wasm.bin` or `token-editor.wasm.bin`), with `worker-src 'none'` and zero server uploads.
- **Zero cold trace download:** Symbolicated `.wasm.trace.bin` files are not fetched on normal boot (`0 B` cold transfer). Append `?debug=trace` when diagnosing a runtime error.
- **Live language switching:** Toggle `EN | PT-BR` inside either editor without reloading or losing unsaved edits; the URL updates via `history.replaceState` (`/editor/` ↔ `/pt-br/editor/`, `/tokens/` ↔ `/pt-br/tokens/`) and persists to `localStorage("isomap.lang")`.
- **Save fallback:** If the browser blocks an automatic download, click **Save ready** (**Download pronto**) to download the exported `.isomap.webp` or `.webp` file locally.

### Native Linux desktop & CLI

Install all three standalone Linux executables (`isomap-editor`, `isomap-token-editor`, and `isomap-convert`) with `make studio-install PREFIX=~/.local/titan`:

```sh
# Map Editor (desktop GUI, headless MCP server, and v1->v2 map upgrader)
isomap-editor                                                      # Open Map Editor
isomap-editor [--lang en|pt-BR] dungeon.isomap.webp                # Open a v2 map bundle (or legacy .zip)
isomap-editor dungeon.isomap.webp --token scout.webp               # Open v2 map + preload sandbox token
isomap-editor --upgrade-v1 [--rename old=new] in.zip out.isomap.webp # Upgrade a legacy v1 map to v2 WebP
isomap-editor --mcp --root ./project                               # Run headless MCP server (alias: mcp)

# Token Editor (responsive desktop <-> compact/mobile GUI)
isomap-token-editor                                                # Open Token Editor
isomap-token-editor [--lang en|pt-BR] scout.webp                   # Open a .webp or legacy .png directly

# Batch container converter (schema-preserving legacy .zip/.png -> WebP)
isomap-convert --verify --recursive ./legacy-assets -o ./webp-out  # Convert a tree of legacy assets
isomap-convert --verify --hash --json dungeon.zip                  # Single file with content hash & JSON report
```

- **Native locale precedence:** `--lang <en|pt-BR>` > saved preference in `~/.config/foundry-isomap/prefs.json` > `LC_ALL` > `LC_MESSAGES` > `LANG` > `"en"`.
- **Standalone v1→v2 upgrader (`--upgrade-v1`):** Legacy v1 map bundles remain playable in Foundry VTT (in either `.zip` or `.isomap.webp`), while the Map Editor edits `version: 2` bundles exclusively. Upgrade any v1 map (`.zip` or `.isomap.webp`) with `isomap-editor --upgrade-v1 <input> <output.isomap.webp> [--rename old=new ...]` (or `tools/upgrade_v1_map.titan`). Stdout lists every renamed door ID and notes that v1 and v2 door flags use separate Foundry buckets. Passing the removed `--tuner` flag exits non-zero and points to `isomap-token-editor`.
- **Graphics backend:** Native windows use OpenGL; the software-window fallback and headless MCP captures use Mesa surfaceless EGL with OpenGL ES 3 (including `llvmpipe`).
- **Path rules:** Native file pickers resolve the parent directory to its real path. Pick a regular file (never a symlink) whose name does not start with `.` or contain `:` or `\`. Native map saves require the `.isomap.webp` suffix (saving a map as bare `.webp` is rejected); tileset and token saves require `.webp` (rejecting `.isomap.webp`). Typed save paths must target a new filename; use the system picker to confirm overwriting an existing file.
- **Automation:** See the [MCP Server Reference](mcp.md) for all 24 headless tools exposed by `isomap-editor --mcp` (covering maps, standalone tilesets, and token spritesheets).

### Batch converter CLI (`isomap-convert`)

`isomap-convert` (installed at `<PREFIX>/bin/isomap-convert` by `make studio-install`, where `PREFIX` defaults to `$(TITAN_ROOT_DIR)`) converts legacy `.zip` map bundles to `.isomap.webp` and legacy `.png` token spritesheets or tilesets to `.webp` using magic-byte classification (never filename extension):

```text
isomap-convert [options] <input>...
  -o, --out <path>     Single input: output file; otherwise output directory mirroring relative paths
                       (default: beside each input)
  -r, --recursive      Walk directories (lstat; never follows symlinks; skips --out subtree)
  -q, --quality <n>    Lossy quality 1..100 (default 90); alpha is always lossless
      --lossless       VP8L lossless encoding for every image
      --hash           Append -<sha8> (first 8 hex of output SHA-256) before .isomap.webp / .webp
      --overwrite      Replace existing outputs (default: refuse that item)
      --verify         Re-read the staged file from disk and validate with semantic readers before publishing
      --json           Machine-readable JSON summary on stdout; human messages on stderr
  -h, --help / --version (0.7.1)
```

- **Schema-preserving maps & normalized tilesets:** `isomap-convert` converts containers only—`version: 1` maps stay `version: 1` and `version: 2` maps stay `version: 2` (`--upgrade-v1` is an `isomap-editor` flag, not an `isomap-convert` flag). Standalone and nested tileset metadata are normalized to `version: 2` `ISOT` with no `image` field so renamed or `--hash`-suffixed tilesets stay valid.
- **Classification & safety:** Existing WebP inputs are skipped; untagged PNGs are skipped during `--recursive` walks and fail when passed explicitly; PNGs carrying both `isomap` and `isomap.tileset` fail as ambiguous. Colliding output paths (case-folded) fail before any write. Writes stage atomically in the target directory and clean up temp files on any failure.
- **Exit codes:** `0` = all items converted or skipped by design; `1` = at least one item failed (remaining items still complete); `2` = CLI usage error.

---

## Map Editor workflow

### Import sources

| Source | How to open | Notes |
|---|---|---|
| A v2 `.isomap.webp` (or legacy `.zip`) bundle | **File → Open Map (.isomap.webp, .zip)…** or drop onto the canvas. Try [Sci-Fi Dungeon](https://foundry-isomap.mascarenhas.site/editor/?sample=scifi) or [Arcane Library](https://foundry-isomap.mascarenhas.site/editor/?sample=library). | Opening a v2 `.isomap.webp` runs deterministic, non-dirty baseline reconciliation (legacy v2 `.zip` bundles convert once to WebP in memory and start dirty): stale `studioId` entries are pruned, coincident free wall segments (`<= 1e-4` cells on the same surface and feature gate) are adopted into `studio.owned`, and every tile gets an explicit `studio.tileDefaults` entry (`map.json` `studio.tileDefaults` > embedded `ISOT` / legacy `isomap.tileset` chunk > heuristic inference). Both bundled samples (`scifi-dungeon.isomap.webp` via `make scifi-studio` and `arcane-library.isomap.webp`) ship self-describing `ISOT` v2 sheets. |
| A self-describing `.webp` (`ISOT`) or legacy `.png` (`isomap.tileset`) tileset | Drop the image or use **Import Tileset / Loose Tiles…** | Populates the semantic palette (`All`, `Floors`, `Walls`, `Doors`, `Props`) immediately with zero extra dialogs, storing semantic defaults in `studio.tileDefaults` (light-emitting tiles appear under `Props` with light badges). Existing `.webp` tilesets embed verbatim without re-encoding; version 1 tileset manifests upgrade automatically on read. |
| Loose tile images (`.webp` or `.png`, + optional JSON) | Drop or select multiple files together (or a folder on desktop) | Bakes tiles once onto deterministic WebP sheets (`prefix-%04d.webp`) with 2 px transparent gutters. Export any sheet with **Export Reusable Tileset (.webp)** (with a multi-sheet chooser when a map has multiple sheets) to write a self-describing v2 `.webp` tileset with zero pixel re-encoding. |
| Stripped tilesheet (no `ISOT` / `tEXt` chunk) | Drop the image into the import flow | Opens assisted grid slicing (`frame`, `margin`, `gap`, skipping empty cells) so you can classify and save it as a self-describing v2 `.webp` tileset. |
| Token `.webp` / `.png` sheets for playtesting | Drop a token sheet in **Test Sight** (or use the token roster) | Places a sandbox token (`1×1`–`3×3`) to test A* movement, doors, switches, cutaway, shadows, and sightlines. Sandbox tokens are never saved into the map bundle. |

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
- **Right sidebar — `Map Summary` (nothing selected):** Always visible on wide viewports (or via the status strip `<` / `>` toggle). Lets you edit the map **Title**, **Size** (`Cols × Rows`, `1..200`) with **Apply** (shrinking shows an exact count of affected tiles, walls, doors, lights, other objects, and walkable cells in a confirmation dialog before **Shrink and remove**, undoable with `Ctrl+Z`), inspect deck/art/geometry/logic counts and **Issues** (including one-click **Normalize layer draw order** for `painter_order`), and trigger **Quick actions** (**Test Sight**, **Decks & Layers**, **Fit map (F)**, **Export WebP**).
- **Right sidebar — Single-item inspector & `At this cell` stack:** Shows the selected item's identity card (layer, deck, cell, elevation source — *own*, *from layer*, or *follows floor* — with **Reset to layer** and **Move to layer**), kind-specific controls (human-readable terrain *Walkable*, *Blocked*, *Water*, *Pit / Void*, *Empty*; wall/prop `move`/`sight`; **Attached Light** with *Emit light*, radius/color/flicker/optics, *Reset to tileset default*, *Detach light*; door initial state *Closed*, *Open*, *Locked*, *Secret*, *Cutaway near tokens*, and *Test Toggle Door*; or ON/OFF toggle controls *Linked Feature*, *Feature Default: Off | On* with `Affects N objects` counter, *Invert this object*, validated *Also act as GM Switch*, and *Test Toggle Live*), and the **`At this cell`** stack. **`At this cell`** displays the cell's **Walkable height** with `−`/`+` buttons to raise or lower everything in that cell together, lists every stacked tile and object at `(x, y)` top-to-bottom (including stacked floor tiles, stair decals, covered floors, walls, and props) with one-click select or delete, and provides **`Go`** links to jump directly to other decks occupying the same cell.
- **Right sidebar — Multi-selection bulk editor:** Selecting multiple items or sweeping an isometric grid rectangle opens bulk controls: removable class chips (`cells`, `walls`, `props`, `doors`, `lights`, `other`), bulk **Terrain** for selected cells, bulk **Elevation** step buttons (`−2×step`, `−step`, `+step`, `+2×step`) or exact **Set** value across cells and objects, **Move objects to deck** (floors stay on their deck), **Flip X** / **Duplicate** for objects, and **Delete N selected items**.
- **One-click `Test Sight` sandbox:** Click **Test Sight** in the top bar (or Map Summary) to auto-spawn a preview viewer token on the nearest walkable cell and enter live sight & lighting preview immediately—no manual token import needed first. (If the map has no walkable cell yet, a prompt guides you to paint one.) The Target bar switches to **View surface** caps (preventing you from hiding the viewer's deck), and the sidebar lets you **Add Token Sheet…**, pick the **Viewer token** or **Token deck**, adjust **Global Light**, **Darkness**, and **Cutaway**, and **Apply as Initial State** or **Reset Sandbox**. Leaving **Test Sight** restores your previous edit view (`All levels` / `Focus deck` and **Lower decks** setting).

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
| New, Open, Save / Export `.isomap.webp` | `Ctrl+N`, `Ctrl+O`, `Ctrl+S` |
| Desktop only: Open by path, Save to path, Quit (dirty check) | `Ctrl+Shift+O`, `Ctrl+Shift+S`, `Ctrl+Q` |
| Cancel modal / stroke, exit Test Sight, return to Select, or clear selection | `Escape` |

---

## Token Editor workflow

The **Isomap Token Editor** (`/tokens/`, `/pt-br/tokens/`, native `isomap-token-editor`, and the embedded Foundry Token Config dialog) opens raw or tagged `.webp` and legacy 8-bit `.png` spritesheets and switches live between **Desktop** (`>= 860 pt`, stage left + `320`–`360 pt` right rail + calm status strip) and **Compact/Mobile** (`< 860 pt`, portrait stage-over-scroll or landscape `48%`/`52%` split) whenever the viewport or native window resizes.

1. **Open a spritesheet or sample:** Click **Open Sheet** (or drop a `.webp` or `.png` on desktop) or pick any of the 8 CC0 sample sheets ([Kenney Adventurer](https://foundry-isomap.mascarenhas.site/tokens/?sample=kenney), [Duster](https://foundry-isomap.mascarenhas.site/tokens/?sample=duster), Doc, Wraith, Sparky, Smoca, Preserved, Preserved Mercenary). Opening a legacy PNG encodes it once to WebP and marks the sheet dirty for WebP save.
2. **Raw sheet 3-step onboarding:** Opening a sheet without `ISOS` (or legacy `isomap`) metadata runs a non-destructive alpha scan and presents up to three ranked grid candidates, facing/animation labels, and a **Confirm & Open Stage** action. Manual frame/margin/gap editing is available on desktop.
3. **Preview animations, Foundry conditions & directions:**
   - **Icon-based Animation & Condition chips** (`Idle`, `Run`, `Jump`, `Fly`, `Swim`, `Teleport`, etc. and `Normal`, `Prone`, `Unconscious`, `Stunned`, `Defeated · Splat`) keep controls compact across desktop and mobile while displaying the full localized active state in the **stage pill** (including procedural `Teleport` fallback notices and live procedural `isomap.bloodsplat` rendering for `Defeated · Splat`).
   - **8-way Direction compass / strip** (`NW`..`SE`, plus **Turntable**) highlights authored facing rows and shows which row Foundry borrows for omitted angles.
   - **Stage controls:** Switch `1×1` / `2×2` / `3×3` footprint diamonds, toggle **Compare** (translucent reference ghost), pick `Dark` / `Light` / `Checker` contrast backgrounds, and scrub frames with playback speed (`0.5×`–`2.0×`) beside the labeled `0.0`–`2.0×` height ruler.
4. **Calibrate scale & ground feet safely:**
   - **Live Scale slider:** Uses an absolute reference where **`1.00×`** equals opaque sprite height = 1 tile width (`tile_size = opaque_height / scale`), with numeric presets (`0.75×`, `1.00×`, `1.25×`, `1.50×`) and an undoable **Reset to file** button.
   - **Explicit amber foot handle (`>= 44 × 44 pt`):** Dragging the amber handle on the floor diamond shifts `anchor` live (with an `8 pt` dead-zone and `Escape` cancel; dragging or swiping outside the handle never mutates `anchor` or `revision`). Quick buttons **Auto-detect feet** and **Center on tile** align the sprite in one click.
5. **Desktop `Advanced` accordion (collapsed by default; omitted `< 860 pt`):** Expands exact `Anchor X/Y` + `1 px` nudge, exact `tile_size`, `Frame Grid` (`frame`, `cols`, `rows`, `margin`, `gap`), `Rows & Clips` (`facings[]` and `animations.*`), and read-only `Metadata JSON` diagnostics.
6. **Zero-reencode WebP save:** Click **Export WebP** to splice only the updated `ISOS` chunk on existing `.webp` files—copying pixel bitstreams, alpha, `EXIF`, `XMP `, and unrelated chunks byte for byte (legacy PNGs encode once on first WebP save, then splice on subsequent edits).

### Token Editor keyboard shortcuts

| Action | Shortcut |
|---|---|
| Play / Pause animation | `Space` |
| Turn facing CCW / CW | `Left` / `Right` or `[` / `]` |
| Fit stage / Zoom in / Zoom out | `F`, `+` (`=`), `-` |
| Undo, Redo | `Ctrl+Z`, `Ctrl+Shift+Z` or `Ctrl+Y` |
| Open, Save / Export `.webp` | `Ctrl+O`, `Ctrl+S` |
| Desktop only: Open by path, Save to path, Quit (dirty check) | `Ctrl+Shift+O`, `Ctrl+Shift+S`, `Ctrl+Q` |
| Cancel in-flight foot drag | `Escape` |

For exact metadata schemas and Foundry V14 runtime rules, see the [Map Format](map-format.md), [Tileset Format](tileset-format.md), and [Spritesheet Format](spritesheet-format.md) references.
