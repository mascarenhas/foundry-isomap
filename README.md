# Isometric Maps for Foundry VTT

A Foundry VTT **V14** module that renders a Scene from an isometric map bundle (`.zip`) with
dynamic linear lighting, soft penumbra shadows, token sightlines, distance-based wall cutaway,
exact occlusion silhouettes, fog exploration, spell area templates, and grid-accurate movement in
the Scene's own units.

The renderer runs inside WebGL2 as a WebAssembly program written in
[Titan](https://titan-lang.dev), mounted over Foundry's canvas while keeping Foundry's documents
as the single source of truth for tokens, conditions, movement modes, vision, grid units,
illumination, doors, templates, and fog.

> **Status: prototype (0.2.0).** Requires a browser with WebAssembly JavaScript Promise
> Integration (JSPI) and WebGL2 (hardware-accelerated WebGL2 recommended; software rendering
> falls back with a warning)—current **Chrome**, **Edge**, and other Chromium-based browsers
> (including Foundry VTT's bundled Electron desktop client when 3D acceleration is enabled).

![The sample Arcane Library map rendered isometrically as the Gamemaster sees it](shots/01-gm-full-map.png)

## Highlights

**Rendering, spritesheets, and effects**
- **Map bundles (`.zip`):** Any Scene whose viewed Level uses a `#path/to/map.zip` background
  renders isometrically from the bundle's tiles, layers, walls, doors, and lights
  ([format reference](doc/map-format.md)).
- **Dynamic linear lighting and soft shadows:** Map lights are disc-sampled for soft shadow
  penumbras, animated flame flicker, and linear-space sprite lighting.
- **Wall cutaway and exact silhouettes:** Tall walls and props near a selected token fade where
  they cover the token or ground it sees, tapering smoothly with distance. Occluded tokens behind
  opaque tiles show through as pixel-exact stencil silhouettes in their disposition color.
- **Token spritesheets, extended animations, and auto-rescaling:** Attach an 8-bit PNG
  spritesheet on any Token or Prototype Token—with facing rows, optional movement/condition
  animations (`fly`, `jump`, `teleport`, `stunned`, `prone`, `unconscious`, and custom keys), and
  optional `tile_size` auto-rescaling—or fall back to a directional pawn in the token's
  disposition color ([format reference](doc/spritesheet-format.md)).
- **Integrated animated dead bloodsplats:** Tokens marked dead/defeated splash into procedural
  ground bloodsplats (three size tiers, three organic variants, 7-frame one-shot animation)
  layered beneath living tokens and restored immediately on revive.
- **Top-left condition icons:** Active status effects matching Foundry V14's `Token#_drawEffects`
  render as tinted badges at each token's top-left corner (up to 8 slots with `+N` overflow).

**Foundry VTT integration and gameplay controls**
- **Foundry stays the source of truth:** Sightlines read `TokenDocument.sight` (enabled, range,
  angle, vision mode, and blindness) together with the token's rotation, elevation, and Level;
  measurements use `scene.grid` and diagonal rules read the world's `core.gridDiagonals` setting;
  global illumination reads `scene.environment`; and every move commits through
  `TokenDocument#move`.
- **True diagonal movement and Foundry V14 diagonal rules:** Full-footprint A* routing, keyboard
  chords (100 ms window + Numpad diagonals), and distance measurement honor all seven Foundry V14
  `GRID_DIAGONALS` rules (`EQUIDISTANT`, `EXACT`, `APPROXIMATE`, `RECTILINEAR`,
  `ALTERNATING_1/2`, and `ILLEGAL`).
- **Simplified right-click Token HUD:** Right-clicking a token opens an inline HUD anchored clear
  of Foundry chrome with Token Configuration, Actor Sheet, a Status Effects palette, and Foundry
  V14's native Movement Mode picker.
- **Teleportation, semi-ghost movement, and facing persistence:** Teleport via `Ctrl+Left-Drag`,
  formation-preserving `Ctrl+X`/`Ctrl+V`, or HUD `blink` mode with two-phase animation; enable
  **Semi-Ghost Movement** on large tokens to pass interior props and narrow doorways while
  respecting walls and closed doors; cycle 45° facings with `Ctrl+Left`/`Ctrl+Right` with final
  facing persisted even when `lockRotation` is set.
- **Spell area templates:** Place Circle, Cone, and Line overlays (level-scoped via authenticated
  `User#query`), project visible read-only V14 non-behavior Regions, and clip templates
  pixel-exactly against Token Vision fog.
- **Fog exploration:** With *Fog Exploration* enabled, previously seen ground stays dimly visible
  out of sight (map geometry only, never tokens), persisted on the user's `FogExploration`
  document and cleared by *Reset Fog*.

| Wall cutaway from a selected token | Exact silhouette behind a solid wall |
|---|---|
| ![Walls near the selected Hero fade while far walls stay solid](shots/10-cutaway-falloff.png) | ![The selected Goblin stands behind an opaque wall and renders as a red silhouette](shots/17-selected-silhouette-cutaway-off.png) |

| Simplified Token HUD and condition icons | Spell area templates clipped against fog |
|---|---|
| ![Simplified right-click Token HUD with the Status Effects palette open](shots/29-token-hud-conditions.png) | ![Spell area template clipped strictly to seen cells at a closed door](shots/35-templates-fog-clipped.png) |

Browse all 66 end-to-end screenshots in [the visual gallery](shots/README.md).

## Installing

1. In Foundry VTT, open **Add-on Modules → Install Module**.
2. Paste the manifest URL from the
   [latest release](https://github.com/mascarenhas/foundry-isomap/releases):

   ```text
   https://github.com/mascarenhas/foundry-isomap/releases/latest/download/module.json
   ```

   Alternatively, download `foundry-isomap.zip` from a release and unpack its contents directly
   into `Data/modules/foundry-isomap/`.

Every release includes the compiled WebAssembly renderer, the sample map bundle
(`modules/foundry-isomap/maps/arcane-library.zip`), and the sample token spritesheet
(`modules/foundry-isomap/tokens/kenney-adventurer.png`).

## Quick start

1. Enable **Isometric Maps** in your world's **Manage Modules** dialog.
2. Create a Scene with a **Square** grid and set its grid size, distance, and units (for example,
   `100` px and `5 ft`). Diagonal movement follows the world's **Grid Diagonals** setting
   (`core.gridDiagonals`, which requires a reload when changed).
3. In the Scene (or Level) configuration's **Background Image** field, press the cube button
   (**Browse for an isometric map bundle (.zip)**) and pick a bundle—for example,
   `modules/foundry-isomap/maps/arcane-library.zip`. The module stores it with Foundry's `#`
   virtual-source prefix (`#modules/foundry-isomap/maps/arcane-library.zip`) so Foundry accepts
   the `.zip` path without trying to decode it as a flat image.
4. Save and view the Scene. The active Gamemaster client automatically resizes the Scene to the
   map's cell dimensions (one grid space per cell).
5. Drag Actors from the sidebar onto the map to place Tokens on cells. To assign an isometric
   spritesheet or enable semi-ghost routing, open a Token or Prototype Token configuration, switch
   to **Appearance**, and configure **Isometric Spritesheet** (for example,
   `modules/foundry-isomap/tokens/kenney-adventurer.png`) or **Semi-Ghost Movement**.
6. For **Player** testing: enable **Token Vision** (and optionally **Fog Exploration**) in Scene
   configuration, give a Player user **Owner** permission on an Actor, and enable **Vision** on
   that Token. On load, a player automatically selects an owned token when available (otherwise
   seeing only their own tokens until one is selected) and looks through its eyes.

## Controls, keybindings, and settings

### Pointer controls

The pointer cursor reflects what is under it: `pointer` over tokens, doors, movement tallies, and
removable template pills; `grabbing` while panning or dragging a token; and `crosshair` while using
the Ruler or spell template tools. When a living token stands over a dead bloodsplat, clicking
always selects the living token first.

| Input | Action |
|---|---|
| Left-click a token | Select it (draws a gold ring beneath every selected token) |
| `Shift` + left-click a token | Add the token to the selection, or remove it if already selected (non-GM players keep at least one owned token selected; never opens the Actor sheet) |
| Left-click the floor | Gamemaster releases the current selection (non-GM players keep their selected token so the map never blanks out) |
| Left-click a movement tally pill (`15 ft ×`) | Reset that token's accumulated movement tally |
| Left-click a template pill (`15 ft ×`) | Delete that spell area template (GM: any; player: own only) |
| Double-click a token | Open its Actor sheet (requires at least *Limited* Actor permission) |
| Right-click a token | Open (or toggle closed) the simplified Token HUD (owners and Gamemaster) |
| Left-drag a token | Preview its routed path and distance; release to move there and add to its movement tally |
| `Ctrl` + left-drag a token | Preview a straight violet teleport line to any valid floor cell; release to teleport there, adding `0` to the movement tally (leaving any existing tally unchanged) |
| Right-click the floor | Move every selected token there and add to each token's movement tally; notifies once if any selected token cannot reach it |
| Left-click a door | Open or close an unlocked door; Gamemaster unlocks a locked door (blocked for players while paused) |
| Right-click a door | Gamemaster locks or unlocks the door (players receive a notice) |
| Left-drag empty floor | Pan the camera |
| Right-drag or middle-drag anywhere | Pan the camera—even when starting on a token or door—without changing the selection or opening the HUD |
| Mouse wheel | Zoom smoothly toward the pointer |
| `Shift` + wheel / `Ctrl` + wheel | Rotate selected tokens by 45° (`Shift`) or 15° (`Ctrl`), persisted even when `lockRotation` is enabled |
| Ruler tool: left-drag | Measure straight-line distance in the Scene's grid units |
| Ruler tool: right-click, `Escape`, or switch tools | Clear the measurement |
| Template tools: left-drag (`Shift` for grid corners) | Place a Circle, Cone, or Line spell area template |
| Template tools: right-click a template | Delete that spell area template (GM: any; player: own only) |

### Keybindings

All isometric keybindings are **editable** under Foundry's **Configure Controls → Isometric
Maps**. On an isometric Scene, movement keys step all selected tokens along the map's isometric
axes around walls and closed doors; with no token selected, they pan the camera. Pressing a single
cardinal movement key waits **100 ms** so a staggered second orthogonal key forms a clean diagonal
chord (when the active diagonal rule permits diagonals). On normal Scenes, these keys fall through
to Foundry's own bindings.

| Action | Default keys | Behavior |
|---|---|---|
| Step up-right | `ArrowUp`, `W`, `Numpad8` | Step `-y` (screen upper-right) |
| Step down-left | `ArrowDown`, `S`, `Numpad2` | Step `+y` (screen lower-left) |
| Step up-left | `ArrowLeft`, `A`, `Numpad4` | Step `-x` (screen upper-left) |
| Step down-right | `ArrowRight`, `D`, `Numpad6` | Step `+x` (screen lower-right) |
| Step up | `Numpad7` | Diagonal `-x, -y` (screen up) |
| Step right | `Numpad9` | Diagonal `+x, -y` (screen right) |
| Step left | `Numpad1` | Diagonal `-x, +y` (screen left) |
| Step down | `Numpad3` | Diagonal `+x, +y` (screen down) |
| Rotate facing counter-clockwise | `Ctrl+ArrowLeft` | Cycle controlled tokens `-45°` (persisted even with `lockRotation`) |
| Rotate facing clockwise | `Ctrl+ArrowRight` | Cycle controlled tokens `+45°` (persisted even with `lockRotation`) |
| Cut selected tokens for teleport | `Ctrl+X` | Capture selected movable tokens into the teleport buffer (dims them to 65% opacity without deleting; yields when browser text is selected) |
| Teleport cut tokens to cursor | `Ctrl+V` | Rigidly teleport the cut formation to the pointer cell, adding `0` to movement tallies (yields when browser text is selected) |
| Close Token HUD or cancel gesture | `Escape` | Closes the Token HUD or cancels an active drag, measurement, template tool (returning to Select), or cut buffer without opening Foundry's Main Menu |
| Show the whole map | `0` (`Digit0`), `Home` | Fits the entire map in the viewport |
| Reset movement tally | `M` (`KeyM`) | Clears the movement tally on controlled tokens (or all tokens for GM when none are selected) |

### Simplified Token HUD and condition icons

- **Token HUD:** Right-clicking an owned token (or any token as GM) opens a compact HUD beside it
  containing four buttons: **Token Configuration**, **Actor Sheet** (when *Limited*+ permission
  applies), **Status Effects** (left-click toggles a condition; right-click toggles it as an
  overlay), and **Movement Mode** (exposes Foundry V14's native **Default (`<inferred>`)** mode
  plus all selectable movement actions from `CONFIG.Token.movement.actions`). The HUD clamps
  automatically inside the unobstructed stage area clear of `#sidebar` (flipping to the token's
  left near the sidebar), `#scene-controls`, and `#hotbar`.
- **Condition icons:** Up to `16` active effects matching Foundry V14's `Token#_drawEffects`
  (`ALWAYS`, or `CONDITIONAL` when temporary) are collected per token and rendered as tinted
  badges at the token's top-left corner (`4` per row, up to `8` slots; when more than `8` are
  collected, slot 8 shows `+N`, up to `+9`). On dead bloodsplats, condition icons stay hidden
  unless the token is hovered or selected.

### Movement rules, teleportation, semi-ghost, and bloodsplats

- **Foundry V14 diagonal rules (`CONST.GRID_DIAGONALS`):**

  | Rule | Routing & stepping | Diagonal step cost |
  |---|---|---|
  | `EQUIDISTANT` | 8-way A* + obstacle-safe line-of-sight smoothing | `1` cell |
  | `EXACT` | 8-way A* + smoothing | `√2` cells |
  | `APPROXIMATE` | 8-way A* + smoothing | `1.5` cells |
  | `ALTERNATING_1` | 8-way 2-parity A* + smoothing | Alternating `1`, `2`, `1`, … cells |
  | `ALTERNATING_2` | 8-way 2-parity A* + smoothing | Alternating `2`, `1`, `2`, … cells |
  | `RECTILINEAR` | 4-way orthogonal only (no diagonal steps, jumps, or smoothing) | Orthogonal only |
  | `ILLEGAL` | 4-way orthogonal only (no diagonal steps, jumps, or smoothing) | Orthogonal only |

  Walls, closed doors, and void corners always block diagonal cuts; normal walking may step
  diagonally past a single interior occupied prop (`x`) when the opposite orthogonal cell is
  walkable (`#`). Every move persists its final facing to `TokenDocument.rotation` even when
  `lockRotation` is enabled.
- **Semi-ghost vs. Fly vs. Jump:**
  - **Semi-Ghost Movement** (`flags.foundry-isomap.semiGhost`, in Token Configuration and Prototype
    Token Configuration **Appearance**): routes a token using a single grid-aligned anchor cell so
    large tokens ignore interior room props (`x`) and narrow 1-cell doorways/passages while
    remaining blocked by movement walls, closed doors, and map void. When enabled, Semi-Ghost
    overrides `fly` and `jump` collision rules (teleport/`blink` and GM Unconstrained Movement
    still take precedence).
  - **Fly** (`movementAction: "fly"`): passes over interior props (`x`), but still enforces the
    token's full `width × height` footprint against walls, closed doors, and passage width.
  - **Jump** (`movementAction: "jump"`): leaps directly over interior props (`x`) onto walkable
    floor (`#`) when line-of-sight is free of walls, closed doors, and void (orthogonal only under
    `ILLEGAL`/`RECTILINEAR`), falling back to normal routing otherwise.
- **Teleport gestures:** All teleports dispatch through Foundry V14's `TokenDocument#move` with
  action `"blink"` and play a synchronized two-phase animation across clients (forward departure
  at origin, reverse arrival at destination using the sheet's `"teleport"` animation or a
  `0.22 s`-per-phase vanish-and-materialize fallback, with fog visibility tested at the active
  visual position):
  - **`Ctrl+Left-Drag`:** Teleports a single token directly to any valid floor cell and adds **`0`**
    to its movement tally (leaving any existing tally unchanged).
  - **HUD `blink` mode:** Normal drag, right-click move, or keyboard step teleports directly and
    **adds measured distance** to the movement tally.
  - **`Ctrl+X` / `Ctrl+V`:** Teleports one or more cut tokens as a rigid formation centered at the
    pointer, preserving relative offsets and each token's existing facing, adding **`0`** to
    movement tallies (leaving existing tallies unchanged). Near map edges, the combined bounding
    box is shifted rigidly back inside the grid before prevalidating every token's landing
    (rejecting with a warning rather than partially pasting if any token would still land off valid
    floor; GM *Unconstrained Movement* allows landing in void inside map bounds). Blocked for
    non-GM players while paused.
- **Integrated dead bloodsplats:** Tokens carrying Foundry's defeated/dead status render as a
  ground bloodsplat generated lazily in three size tiers (`<= 1`, `<= 2`, `> 2` cells), three
  deterministic variants per tier, and a 7-frame (`14 fps`) one-shot splash animation. Tokens
  already dead on Scene load start settled on frame 7. Bloodsplats layer beneath upright walls and
  living tokens and restore the token's sprite immediately when revived.

### Spell area templates

- **Placement and options:** Select **Spell template: Circle**, **Cone**, or **Line** in the
  **Tokens** toolbar (your selected tokens and sightlines remain active), then drag from origin to
  set radius/length (`0.5`-cell increments; min `0.5` cells for Circle, `1.0` cell for Cone/Line;
  max `100` cells). Hold `Shift` to snap the origin to grid intersections instead of cell centers.
  When Cone or Line is active, a floating options pill lets you choose **Cone angle** (`53°`,
  `60°`, `90°`) or **Line width** (`1` or `2` cells).
- **Deletion and clearing:** Only module-placed templates are removable (projected Regions are
  read-only). Left-click a template's measurement pill (`15 ft ×`), right-click over a template
  while a template tool is active, or press **Clear spell templates** in the toolbar. Gamemasters
  can remove any placed template on the viewed Level; players can remove only their own.
- **Storage, authorization, and quotas:** Placed templates are stored per Level on
  `flags.foundry-isomap.templates`. Non-active-GM clients send mutations through Foundry V14's
  authenticated `User#query` (`CONFIG.queries["foundry-isomap.template"]`), which requires an
  active Gamemaster and `QUERY_USER` permission, enforces Scene/Level access rules, blocks players
  while paused, and enforces per-level quotas of **32 templates total** and **8 per non-GM
  player**.
- **Read-only V14 Regions and fog clipping:** Visible Foundry V14 `RegionDocument` shapes on the
  viewed Level (non-hidden for players; hidden Regions remain visible to the GM when their
  visibility setting permits) with no behaviors, no enabled restrictions, no subtracted hole shapes,
  and non-`gridBased` circles, round cones, or lines are projected read-only onto the floor. Under
  Token Vision (`MODE_SIGHT`), both placed templates and projected Regions are clipped cell-by-cell
  to known (currently seen or previously explored) cells with inward screen-pixel safety margins so
  zero fill, stroke, or label pixels leak into unseen fog; in `MODE_BLANK` (player with no active
  sightlines), templates are suppressed completely.

### Client settings and toolbar

- **Client settings** (**Configure Settings → Isometric Maps**):
  - **Wall cutaway** (default: on): fades walls and tall furniture near selected tokens where
    they hide a token or ground it sees. Takes effect immediately.
  - **Flickering lights** (default: on): animates flame flicker on map lights. Takes effect
    immediately.
- **Scene controls:** On an isometric Scene, only the **Tokens** control group is shown (walls,
  lighting, regions, templates, tiles, drawings, sounds, and notes controls are hidden). Inside
  **Tokens**, the active tools are **Select**, **Measure Distance** (Ruler), **Unconstrained
  Movement** (GM), **Spell template: Circle**, **Spell template: Cone**, **Spell template: Line**,
  **Clear spell templates**, **Show the whole isometric map**, **Reset movement tally**, and
  **Reset Fog of War** (GM); the **Target** tool is removed. Movement tallies also clear
  automatically when a Foundry Combat advances turn or round, or ends. Creating `Wall`,
  `AmbientLight`, or `Region` documents on an isometric Scene (including from macros or other
  modules) is refused because the map bundle defines them.
- **Player selection & blank-map prompts:** On a Token Vision Scene, non-GM players automatically
  select an owned token on load and keep at least one owned token selected when clicking empty floor.
  When a player has no active sightlines (owns no token in the Scene, or their selected token cannot
  see), the stage displays a centered prompt explaining why.

## Troubleshooting

Fatal renderer errors (missing JSPI, missing WebGL2, or a broken bundle) appear once on a
centered error card over the stage whose text can be selected and copied.

- **Missing WebAssembly JSPI:** Use current Chrome, Edge, or another Chromium-based browser
  (Firefox and Safari do not support the required JSPI runtime).
- **No WebGL2 or software rendering:** If Chrome has graphics acceleration off, Isometric Maps
  draws on the CPU and shows a one-per-page warning; without WebGL2 at all, the Scene cannot be
  drawn. To enable 3D acceleration in Chrome:
  1. Open `chrome://settings/system`.
  2. Switch on **Use graphics acceleration when available** and press **Relaunch**.
  3. Open `chrome://gpu` and confirm **WebGL2** is listed as *Hardware accelerated* (Linux hosts
     and VMs may also need working Vulkan/EGL GPU drivers).
- **Non-square grid warning:** Isometric map cells are square; if a Scene uses a hex or gridless
  grid, a warning notes that Foundry's grid distance rules will not match the map cells.

## Limits

- **Browser:** Requires Chrome or a Chromium-based browser with WebAssembly JSPI and WebGL2.
- **Map size and grid:** Square grids up to **200 × 200** cells (`40,000` floor tiles).
- **Token sizing and routing:** Tokens scale by `max(width, height)` grid spaces and route with
  full-footprint A* around walls, closed doors, and occupied props (or via single-cell anchor
  routing when **Semi-Ghost Movement** is enabled).
- **Spritesheets:** 8-bit non-interlaced PNGs up to `8,192 × 8,192` px (`16,777,216` pixels) and
  at most **4,096 frames** per sheet; `tile_size` auto-rescaling is bounded by preflight limits
  ([format reference](doc/spritesheet-format.md#rescaling-preflight-limits-and-clamping)).
- **Spell templates:** Up to **32** placed templates per Level (**8** per non-GM player); requires
  an active Gamemaster connected for non-active-GM mutations. Read-only V14 Region projection
  covers visible non-behavior Regions with no enabled restrictions, no subtracted holes, and
  non-`gridBased` circles, round cones, or lines (hidden Regions remain visible to the GM when
  their visibility setting permits).
- **Levels:** Only the currently viewed Level of a Scene is drawn isometrically.
- **Bundle-defined geometry:** Doors, walls, and lights come exclusively from the bundle;
  Foundry walls, lights, tiles, drawings, notes, and behavior Regions are not rendered, and
  Foundry secret doors are not supported.
- **Fog exploration:** Remembered per user; Foundry's *Shared* fog mode behaves like
  *Individual* exploration.

## How it works

```text
Foundry VTT page                                      WebAssembly (Titan)
┌─────────────────────────────────────────┐          ┌──────────────────────────────────────────┐
│ scripts/isomap.mjs        hooks, keys   │          │ src/main/           view, input, overlay │
│ scripts/scene.mjs         controls, UI  │  bridge  │ src/isomap/model    map.json, A* routing │
│ scripts/stage.mjs         canvas, WebGL │◄────────►│ src/isomap/         zip, png, resample   │
│ scripts/bridge.mjs        Foundry API   │          │ src/isomap/         lighting, sight, fog │
│ scripts/hud.mjs           HUD, tpl pill │          │ src/isomap/         sheet, bloodsplat    │
│ scripts/token-config.mjs  token flags   │          │ src/isomap/renderer single-pass, stencil │
└─────────────────────────────────────────┘          └──────────────────────────────────────────┘
```

- **Mounting:** On `canvasReady`, if the viewed Level's background points to a `.zip` bundle,
  the module mounts `#isomap-stage` over `#board` (at `--z-index-canvas`, beneath Foundry's
  interface) and launches the Wasm renderer plus the lightweight DOM overlay manager (`hud.mjs`).
  On `canvasTearDown`, it flushes pending fog exploration, disposes the Wasm instance and HUD, and
  removes the stage. Foundry's `#board` stays alive and hidden underneath so `canvas.tokens`
  remains authoritative for selection.
- **The bridge:** [`src/isomap/bridge.d.ts`](src/isomap/bridge.d.ts) defines the entire JS↔Wasm
  boundary, compiled to Titan bindings via `titan-dts-gen`. The renderer reads the Scene as a
  JSON snapshot and sends user actions (`controlToken`, `releaseTokens`, `moveToken`,
  `resetMovement`, `openTokenHud`, `openActorSheet`, `openTokenSheet`, `loadIcon`, `addTemplate`,
  `removeTemplate`, `clearTemplates`, `setDoor`, `measurePath`, `saveExplored`, `localize`,
  `notify`, `publish`) back to Foundry.
- **Bundle decoding and spritesheet resampling:** Pure-Titan ZIP, DEFLATE, and PNG decoders unpack
  `map.json`, tile PNGs, and spritesheets in WebAssembly, optionally resampling spritesheets in
  linear premultiplied RGBA (Lanczos-3 / Mitchell-Netravali) and packing them into mipmapped
  texture atlases with transparent gutters between sprites.
- **Single-pass linear lighting and stencil silhouettes:** Ground-space light, sight, and seen
  maps are computed from disc-sampled visibility polygons (giving soft penumbra shadows) and
  sampled directly in a single linear-light sprite pass, avoiding alpha-squaring artifacts. A
  D24S8 stencil pass marks exact pixels where opaque upright tiles cover tokens—including
  selected tokens when cutaway is off—and draws disposition-colored silhouettes only on those
  pixels.
- **Exploration:** Whenever a viewer's authoritative Foundry position or sight changes, its
  visibility polygon is scan-filled into an explored-ground bitmask where lit and persisted as a
  run-length encoded flag on the user's `FogExploration` document.

## Building

Building the WebAssembly renderer requires the **Titan 0.6.5+ browser SDK** (`titanc` and
`titan-dts-gen` on `PATH`) plus the released `titan-cui` (`0.3.0`) and `titan-gpu` (`0.1.0`)
browser provider rocks:

```sh
luarocks install titan-cui-browser
luarocks install titan-gpu-browser
```

By default, the `Makefile` resolves `cui.a`, `gpu.a`, and their `*.bindings.mjs` files from the
installed Titan browser SDK (`$(titanc --print-root)/lib/titan-browser/0.6`). To build against
uninstalled local provider trees instead, override `CUI_PROVIDER`, `GPU_PROVIDER`, and
`BINDINGS` (or set `FOUNDRY_ISOMAP_CUI_PROVIDER`, `FOUNDRY_ISOMAP_GPU_PROVIDER`, and
`FOUNDRY_ISOMAP_BINDINGS`).

```sh
make build        # compiles into build/wasm/ and stages runtime files into module/wasm/
make gen          # regenerates src/isomap/bridge.{browser.titan,bindings.mjs} from bridge.d.ts
make gen-check    # verifies generated bridge files match src/isomap/bridge.d.ts
make lint         # runs titanc --lint (--lint-enable=all, warnings/hints denied) for browser
make check-js     # syntax-checks module/scripts/*.mjs and tests/**/*.mjs with node --check
make assets       # rebuilds sample map & spritesheet (needs Kenney packs in ~/Downloads + Pillow)
make install FOUNDRY_DATA=~/foundrydata   # symlinks module/ into a Foundry data directory
make package      # creates build/release/foundry-isomap.zip and build/release/module.json
```

`make build` strips the `sourceMappingURL` section from the staged `module/wasm/isomap.wasm`
using `tools/strip_source_map.py` and keeps `.wasm.map` and `.titan-build.lock` inside
`build/wasm/`. `module/wasm/` is a build product and is not committed.

## Testing

```sh
npm install
TITAN_CHROME=/path/to/chrome make test    # or: TITAN_CHROME=... node tests/run.mjs [filter]
```

The end-to-end suite (`42` tests) starts a scratch Foundry VTT **V14** server on port `30614`
(override with `ISOMAP_FOUNDRY_PORT`) using:
- `TITAN_CHROME` — path to Chrome or `chrome-headless-shell` (required).
- `FOUNDRY_ROOT` — local Foundry VTT V14 install (default: `~/foundryvtt`, read-only).
- `FOUNDRY_LICENSE` — Foundry license file (default: `~/foundrydata/Config/license.json`,
  copied into scratch `build/foundry-data/`).
- `ISOMAP_TEST_WEBGL=software` — optional; runs the main suite on SwiftShader instead of the
  host GPU.

Every full, unfiltered run verifies Foundry document state and rendered pixels on the real module,
sample map, and sample spritesheet, and refreshes all 66 screenshots in `shots/`
([gallery](shots/README.md)).

## Credits

The sample map (`arcane-library.zip`) and sample spritesheet (`kenney-adventurer.png`) are built
from Kenney's [Isometric Dungeon and Isometric Library packs](https://www.kenney.nl) (CC0 1.0).
