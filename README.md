# Isometric Maps for Foundry VTT

A Foundry VTT **V14** module that renders a Scene from a self-contained **`.isomap.webp`**
isometric map bundle (with full read/import support for legacy `.zip` bundles) with dynamic linear
lighting, soft penumbra shadows, token sightlines, distance-based wall cutaway, exact occlusion
silhouettes, fog exploration, spell area templates, grid-accurate movement, and **embedded in-Foundry
Map and Token Editors**.

The renderer runs inside WebGL2 as a WebAssembly program written in
[Titan](https://titan-lang.dev), mounted over Foundry's canvas while keeping Foundry's documents
as the single source of truth for tokens, conditions, movement modes, vision, grid units,
illumination, doors, templates, and fog.

> **Status: prototype (0.6.0).** Requires a browser with WebAssembly JavaScript Promise
> Integration (JSPI) and WebGL2 (hardware-accelerated WebGL2 recommended; software rendering
> falls back with a warning)—current **Chrome**, **Edge**, and other Chromium-based browsers
> (including Foundry VTT's bundled Electron desktop client when 3D acceleration is enabled).

![The sample Arcane Library map rendered isometrically as the Gamemaster sees it](shots/01-gm-full-map.png)

## Build maps and align token art (Embedded in Foundry, Browser, or Native Linux)

Two separate pure-`titan-cui` authoring apps run **directly inside Foundry VTT V14 (`0.6.0+`)**,
standalone in your browser (in **English** and **Brazilian Portuguese** at
[foundry-isomap.mascarenhas.site](https://foundry-isomap.mascarenhas.site/) and
[/pt-br/](https://foundry-isomap.mascarenhas.site/pt-br/)), or natively on Linux alongside the
`isomap-convert` batch converter. Both editors **save WebP exclusively** (`.isomap.webp` maps,
`.webp` tilesets, and `.webp` token sheets—shrinking real assets by ~70–79% with lossless alpha
and zero pixel re-encoding on metadata/map edits via RFC 9649 RIFF chunk splicing), while reading
and importing legacy `.zip` bundles and `.png` sheets:

- **[Map Editor](https://foundry-isomap.mascarenhas.site/editor/?sample=scifi)** (`isomap-editor`
  on Linux, `/editor/` and `/pt-br/editor/` in the browser, or **embedded fullscreen GM overlay**
  inside Foundry via **Edit map** in Scene Controls or `SceneConfig`/`LevelConfig`): author
  `version: 2` `.isomap.webp` map bundles with four universal tools (`Select`, `Paint`, `Fill`,
  `Rect`), a **Target bar**, tabbed **Tiles** and **Decks & Layers** panels, an always-available
  right sidebar (**Map Summary** + grid resize, **`At this cell`** stack, multi-select bulk
  editor), self-describing `.webp` tilesets (`ISOT` v2, including multi-sheet export),
  colorblind-safe overlays with **Flat plane** / **Follow floor** grid modes, and one-click
  **Test Sight**. Embedded saves upload content-addressed `<slug>-<sha8>.isomap.webp` files to the
  world's **Editor asset folder** (`foundry-isomap.assetFolder`), clamp out-of-bounds tokens, and
  clean up removed-band `surface` flags while keeping surviving door/feature flags intact. Upgrade
  legacy v1 maps on the CLI with `isomap-editor --upgrade-v1 <in.zip|in.isomap.webp>
  <out.isomap.webp>` (or `tools/upgrade_v1_map.titan`).
- **[Token Editor](https://foundry-isomap.mascarenhas.site/tokens/?sample=kenney)**
  (`isomap-token-editor` on Linux, `/tokens/` and `/pt-br/tokens/` in the browser on desktop and
  mobile, or **embedded compact `ApplicationV2` dialog** via **Edit spritesheet** beside
  `flags.foundry-isomap.spritesheet` in `TokenConfig`/`PrototypeTokenConfig` for users with
  `FILES_UPLOAD`): preview icon-based Animation and Foundry Condition chips (including procedural
  `Defeated · Splat` bloodsplats), 8-way directions, live absolute `1.00×` scale with **Reset to
  file**, and an explicit amber foot handle (`>= 44 × 44 pt`) with 3-step raw sheet onboarding and
  zero-reencode `ISOS` WebP export.
- **Batch converter CLI (`isomap-convert`) & 24-tool MCP server:** `make studio-install` installs
  `isomap-editor`, `isomap-token-editor`, and `isomap-convert` (schema-preserving batch converter
  from legacy `.zip`/`.png` to `.isomap.webp`/`.webp` with `--verify`, `--hash`, `--lossless`,
  and `--json`). The native `isomap-editor --mcp --root ./project` executable embeds the
  display-free **24-tool** MCP server (including `tileset_export`, `serverInfo.version = "0.6.0"`).
  See the [Editors & CLI guide](doc/studio.md), [tileset format](doc/tileset-format.md), and
  [MCP tool reference](doc/mcp.md).

## Highlights

**Rendering, spritesheets, and effects**
- **Unified WebP containers (`.isomap.webp` & `.webp`, plus legacy `.zip`/`.png` read support):**
  Any Scene whose viewed Level uses `#path/to/map.isomap.webp` (or legacy `#path/to/map.zip`)
  renders isometrically from the bundle's tiles, layers, walls, doors, and lights. RFC 9649
  Extended WebP (`VP8X`) containers upload natively through Foundry V14's `FilePicker`, show cover
  thumbnails in browsers and file pickers, and shrink map and token assets by ~70–79% with
  lossless alpha. Opt-in **`version: 2`** bundles add signed multi-elevation floors and up to four
  surface bands including `base` (at most three stacked `passUnder` decks), diagonal bevels and
  `twoSided` interior partitions, emissive/unlit/additive materials, per-light flicker, halo, and
  `optics` controls, shared tilesheet sub-rects and `flipX`, secret doors, toggleable map features,
  richer terrain (`~` water, `_` open drops, `"walk"` low railings), and up to 5-level map mipmaps
  ([format reference](doc/map-format.md)).
- **Dynamic linear lighting, soft shadows, and Graphics quality presets:** Map lights are
  disc-sampled for soft shadow penumbras, incremental per-door light invalidation, optional flame
  flicker, and linear-space sprite lighting. Client **Graphics quality** (`Low` / `Medium` /
  `High`) scales 3D viewport DPR, ground-map resolution, and v2 soft-shadow budgets while keeping
  text and overlays HiDPI-sharp.
- **Wall cutaway and exact silhouettes:** Tall walls and props near a selected token fade where
  they cover the token or ground it sees, tapering smoothly with distance. Occluded tokens behind
  opaque tiles show through as pixel-exact stencil silhouettes in their disposition color.
- **Token spritesheets, extended animations, and auto-rescaling:** Attach a `.webp` (`ISOS`) or
  legacy 8-bit PNG spritesheet on any Token or Prototype Token—with facing rows, optional
  movement/condition
  animations (`fly`, `jump`, `teleport`, `stunned`, `prone`, `unconscious`, and custom keys), and
  optional `tile_size` auto-rescaling—or fall back to a directional pawn in the token's
  disposition color ([format reference](doc/spritesheet-format.md)).
- **Persistent OPFS atlas cache and spritesheet preloading:** Decoded token spritesheets and
  packed map bundle atlases (keyed by exact fetched bytes) plus procedural bloodsplat atlases
  (keyed by tier and GPU texture limit) cache locally in the browser's Origin Private File System
  (OPFS), while initial token spritesheets pre-warm concurrently before the first frame to avoid
  placeholder-pawn flashes on normal loads (falling back silently to an ephemeral in-memory
  runtime when OPFS is busy or unavailable).
- **Integrated animated dead bloodsplats:** Tokens marked dead/defeated splash into procedural
  ground bloodsplats (three size tiers, three organic variants, 7-frame one-shot animation)
  layered beneath living tokens and restored immediately on revive.
- **Top-left condition icons:** Active status effects matching Foundry V14's `Token#_drawEffects`
  render as tinted badges at each token's top-left corner (up to 8 slots with `+N` overflow).

**Foundry VTT integration and gameplay controls**
- **Foundry stays the source of truth:** Sightlines read `TokenDocument.sight` (enabled, range,
  angle, vision mode, and blindness) together with the token's rotation, elevation, and Level;
  measurements use `scene.grid` and diagonal rules read the world's `core.gridDiagonals` setting;
  global illumination reads `scene.environment`; XY position changes commit through
  `TokenDocument#move`, while same-XY band-only surface transfers and rotation-only changes use
  `TokenDocument#update`.
- **True diagonal movement and Foundry V14 diagonal rules:** Full-footprint A* routing, keyboard
  chords (100 ms window + Numpad diagonals), and distance measurement honor all seven Foundry V14
  `GRID_DIAGONALS` rules (`EQUIDISTANT`, `EXACT`, `APPROXIMATE`, `RECTILINEAR`,
  `ALTERNATING_1/2`, and `ILLEGAL`).
- **Shared pointers and previews (Foundry 14.371+):** Hold `X` to point, click to leave a
  marker, or show your group a route before you move. No separate pointer module is required.
- **Simplified right-click Token HUD and multi-band surface controls:** Right-clicking a token
  opens an inline HUD anchored clear of Foundry chrome with Token Configuration, Actor Sheet, a
  Status Effects palette, Movement Mode picker, combat button and GM-only visibility toggle. On stacked v2 maps, a
  floating **Surface** selector switches between **Top**, **Base**, and named decks (with
  same-cell vertical link buttons) while keeping hidden decks and covered tokens non-interactive.
- **GM Map Features & Secret Doors:** On v2 maps that declare toggleable features or secret
  doors, a Gamemaster toolbar button opens **Map Features & Secret Doors** to switch encounter
  elements (retractable bridges, barriers, lights, cell overrides) and reveal or re-conceal
  secret doors via authenticated active-GM `User#query` requests, suppressing all unrevealed
  secret-door gameplay/UI affordances for non-GM players (the map bundle itself is still
  fetched by clients for local rendering).
- **Token clipboard, teleportation, semi-ghost movement, and facing persistence:** Copy and
  duplicate tokens across pastes and Scenes via `Ctrl+C`/`Ctrl+V` (using Foundry's clipboard), or
  teleport tokens in formation (including across stacked v2 surfaces) via `Ctrl+Left-Drag`,
  `Ctrl+X`/`Ctrl+V` with live landing outlines, or HUD `blink` mode with two-phase animation;
  enable **Semi-Ghost Movement** on large tokens to pass interior props and narrow doorways while
  respecting walls and closed doors. `Ctrl+Left` and `Ctrl+Right` cycle through the spritesheet's
  poses even when `lockRotation` is set (locked tokens block non-GM movement, rotation, and
  clipboard actions while leaving GMs unrestricted).
- **Spell area templates:** Place Circle, Cone, and Line overlays (level-scoped via authenticated
  `User#query`), project visible read-only V14 non-behavior Regions, and clip templates
  pixel-exactly against Token Vision fog.
- **Fog exploration:** With *Fog Exploration* enabled, previously seen ground stays dimly visible
  out of sight (map geometry only, never tokens), persisted on the user's `FogExploration`
  document and cleared by *Reset Fog*.

| Wall cutaway from a selected token | Exact silhouette behind a solid wall |
|---|---|
| ![Walls near the selected Hero fade while far walls stay solid](shots/10-cutaway-falloff.png) | ![The selected Goblin stands behind an opaque wall and renders as a red silhouette](shots/17-selected-silhouette-cutaway-off.png) |

| Sci-Fi Dungeon: catwalk over the lake | GM Map Features & Secret Doors |
|---|---|
| ![Three adventurers on the catwalk above a miner and Sparky in the water, with Top selected](shots/55-scifi-catwalk.png) | ![The GM has deployed the modular bridge between Areas 2 and 3 and revealed a secret vent](shots/55-scifi-features.png) |

| Simplified Token HUD and condition icons | Spell area templates clipped against fog |
|---|---|
| ![Simplified right-click Token HUD with the Status Effects palette open](shots/29-token-hud-conditions.png) | ![Spell area template clipped strictly to seen cells at a closed door](shots/35-templates-fog-clipped.png) |

Browse all 70 screenshots in [the visual gallery](shots/README.md). The
[Sci-Fi Dungeon example](examples/scifi-dungeon/README.md) includes the v2 map and seven
token spritesheets under [CC0 1.0](examples/scifi-dungeon/LICENSE). They are available in
the repository, not in the module ZIP.

## Installing

1. In Foundry VTT, open **Add-on Modules → Install Module**.
2. Paste the manifest URL from the
   [latest release](https://github.com/mascarenhas/foundry-isomap/releases):

   ```text
   https://github.com/mascarenhas/foundry-isomap/releases/latest/download/module.json
   ```

   Alternatively, download `foundry-isomap.zip` from a release and unpack its contents directly
   into `Data/modules/foundry-isomap/`.

Every release includes the compiled WebAssembly renderer, the lazily loaded embedded editors
(`module/wasm/studio/`, zero bytes fetched during ordinary play), the sample map bundle
(`modules/foundry-isomap/maps/arcane-library.isomap.webp`), and the sample token spritesheet
(`modules/foundry-isomap/tokens/kenney-adventurer.webp`).

## Quick start

1. Enable **Isometric Maps** in your world's **Manage Modules** dialog. Optionally set the world's
   **Editor asset folder** (`foundry-isomap.assetFolder`, default `worlds/<world-id>/isomap`) if
   you plan to use the embedded Map or Token Editors.
2. Create a Scene with a **Square** grid and set its grid size, distance, and units (for example,
   `100` px and `5 ft`). Diagonal movement follows the world's **Grid Diagonals** setting
   (`core.gridDiagonals`, which requires a reload when changed).
3. In the Scene (or Level) configuration's **Background Image** field, press the cube button
   (**Browse for an isometric map bundle (.isomap.webp or legacy .zip)**) and pick a bundle—for
   example, `modules/foundry-isomap/maps/arcane-library.isomap.webp` (or click **Create map** /
   **Edit map** as GM to launch the embedded fullscreen Map Editor directly). The module stores
   bundles with Foundry's `#` virtual-source prefix
   (`#modules/foundry-isomap/maps/arcane-library.isomap.webp`) so Foundry distinguishes isometric
   map bundles from flat background images.
4. Save and view the Scene. The active Gamemaster client automatically resizes the Scene to the
   map's cell dimensions (one grid space per cell).
5. Drag Actors from the sidebar onto the map to place Tokens on cells. To assign or edit an
   isometric spritesheet or enable semi-ghost routing, open a Token or Prototype Token
   configuration, switch to **Appearance**, and configure **Isometric Spritesheet** (for example,
   `modules/foundry-isomap/tokens/kenney-adventurer.webp`, or click **Edit spritesheet** to open
   the embedded Token Editor) or **Semi-Ghost Movement**.
6. For **Player** testing: enable **Token Vision** (and optionally **Fog Exploration**) in Scene
   configuration, give a Player user **Owner** permission on an Actor, and enable **Vision** on
   that Token. On load, a player automatically selects an owned token when available (otherwise
   seeing only their own tokens until one is selected) and looks through its eyes.

## Controls, keybindings, and settings

### Pointer controls

Click a token's sprite or anywhere on its occupied floor tiles. Hovering outlines the full
footprint, even during idle animation. A living token takes priority over a bloodsplat.
Hold `Alt` in Select to target a door instead of the token in front of it.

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
| `Ctrl` + left-drag a token | Preview a straight violet teleport line to any valid floor cell (including across stacked v2 surfaces on the active view plane); release to teleport there, adding `0` to the movement tally (leaving any existing tally unchanged) |
| Right-click the floor in Select | Close the Token HUD without moving any tokens |
| Right-click during a left drag of a token | Cancel the preview before releasing either button |
| `Alt` + left-click a door | Open or close an unlocked door. A GM can unlock a locked door or reveal a secret door (`secret → closed`). Players cannot operate doors while paused |
| `Alt` + right-click a door | Lock or unlock it (GM only) |
| `Alt` + left-click a switch tile | Toggle its feature or reveal/re-conceal its secret door (GM only, v2 maps with switches) |
| Hold `X` + left-click | Place or move your marker without selecting a token or operating a door |
| Left-drag empty floor in Select | Select visible tokens whose center or footprint intersects the box (players: owned tokens only). An empty box clears the GM's selection but keeps a player's selection |
| `Shift` + left-drag empty floor | Add tokens to the selection without deselecting any |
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
| Rotate facing counter-clockwise | `Ctrl+ArrowLeft` | Step back one pose (90° for four facings, 45° for eight facings or a pawn) |
| Rotate facing clockwise | `Ctrl+ArrowRight` | Advance one pose and save the facing, even with `lockRotation` |
| Cut selected tokens for teleport | `Ctrl+X` | Capture selected movable tokens on the viewed Level into the teleport buffer (dims them to 65% opacity without deleting; yields when browser text is selected) |
| Copy selected tokens | `Ctrl+C` | Copy selected tokens to Foundry's clipboard for formation-preserving duplication (requires Create Tokens permission; yields when browser text is selected) |
| Place cut or copied tokens at cursor | `Ctrl+V` | Paste whichever of `Ctrl+X` or `Ctrl+C` ran last as a rigid formation at the pointer, adding `0` to movement tallies (cuts move once; copies paste repeatedly and across Scenes; yields when browser text is selected) |
| Point | Hold `X` (`KeyX`) | Show a large hand; release to stop pointing. `Ctrl+X` still cuts tokens |
| Cancel | `Escape` | Cancel the held gesture first, then an ongoing walk, then close the Token HUD. With no window to dismiss, hide a copy landing preview (keeping Foundry's clipboard) or clear a measurement, template tool, cut buffer, or marker |
| Show the whole map | `0` (`Digit0`), `Home` | Fits the entire map in the viewport |
| Reset movement tally | `M` (`KeyM`) | Clears the movement tally on controlled tokens (or all tokens for GM when none are selected) |

### Simplified Token HUD and condition icons

- **Token HUD:** Right-clicking an owned token (or any token as GM) opens a compact HUD beside it
  containing **Token Configuration**, **Actor Sheet** (when *Limited*+ permission
  applies), **Status Effects** (left-click toggles a condition; right-click toggles it as an
  overlay), and **Movement Mode** (exposes Foundry V14's native **Default (`<inferred>`)** mode
  plus all selectable movement actions from `CONFIG.Token.movement.actions`). GMs also get
  **Toggle visibility**: the crossed-out eye is highlighted when the token is hidden. The HUD tracks the
  token's true v2 surface lift, hides automatically if the token becomes occluded behind an upper
  deck, and clamps inside the unobstructed stage area clear of `#sidebar` (flipping to the token's
  left near the sidebar), `#scene-controls`, and `#hotbar`.
  If Blinded or Burrowing leaves you with no sight, your own visible tokens and their
  condition icons remain on the blank map. Right-click your token and use **Status Effects**
  to clear the condition. Linked tokens share Actor effects; unlinked tokens have their own.
- **Toggle Combat:** When the Combat Tracker is available, click the crossed swords to add
  the token to the viewed encounter, or remove it if the swords are highlighted. The same
  action applies to the other tokens you control. If there is no encounter, a GM can create
  one with this button; players need an existing encounter and permission to change its
  combatants. Removing the last combatant does not delete the encounter.
- **Combat Tracker:** Hover a row to highlight the token's footprint. Selecting a combatant
  through its row or using **Pan To** centers the isometric view at the current zoom. **Ping**
  briefly marks the token without moving anyone's camera or replacing an `X` marker. Each
  viewer must be able to see the token on their current surface.
- **Multi-band Surface selector (stacked v2 maps):** On v2 maps with active `passUnder` decks, a
  client-local **Surface** bar lets you switch between **Top** (all bands), **Base**, and named
  decks without mutating Foundry state or clearing selection. Hiding upper decks also hides their
  pieces, tokens, icons, halos, doors, and click targets so tokens below remain playable (under
  Token Vision, underside inspection requires a controlled viewer with access to that band). When
  a selected token stands on a same-cell vertical link (such as a pylon ladder), **Go: `<target>`**
  buttons appear on the bar to climb or descend in place.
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

  Walls, movement-blocking doors (closed/locked v1 doors, or v2 doors with `blockMove` active —
  `blockMove: false` remains passable), and void corners always block diagonal cuts; normal
  walking may step diagonally past a single interior occupied prop (`x`) when the opposite
  orthogonal cell is walkable (`#` or `~`).
- **Cancel a walk:** Press `Escape` while your controlled tokens are still walking to undo
  their latest active steps. Earlier steps stay charged. The module restores the previous
  cell, surface, facing and tally unless another change superseded them. Sight and carried
  light stay at the preceding committed step until arrival. Cancellation cannot undo a
  teleport, a finished walk or a game-system trigger. If Foundry rejects it, the map
  follows the current Token document.
- **Facing:** Tokens turn along the route. With both sight and light set to 360°, they
  rest facing down-right (`se`, 270°). During a started combat, an active combatant
  instead faces the center of its visible, undefeated opponents (neutral tokens consider
  all other eligible combatants). With none in sight, it faces down-right. A narrower
  sight or light cone keeps its travel direction. Manual turns override the arrival pose
  and persist until the next move, even with `lockRotation`.
- **Semi-ghost, Fly, Jump, Swim, and v2 terrain:**
  - **Semi-Ghost Movement** (`flags.foundry-isomap.semiGhost`, in Token Configuration and Prototype
    Token Configuration **Appearance**): routes a token using a single grid-aligned anchor cell so
    large tokens ignore interior room props (`x`) and narrow 1-cell doorways/passages while
    remaining blocked by movement walls, movement-blocking doors, and map void. When enabled,
    Semi-Ghost overrides `fly` and `jump` collision rules (teleport/`blink` and GM Unconstrained
    Movement still take precedence).
  - **Fly** (`movementAction: "fly"`): passes over interior props (`x`), water (`~`), open drops
    (`_`), and v2 low railings (`"move": "walk"`), while still enforcing the token's full
    `width × height` footprint against full walls, movement-blocking doors, and passage width.
  - **Jump** (`movementAction: "jump"`): leaps directly over interior props (`x`), open drops
    (`_`), and v2 low railings (`"move": "walk"`) onto `#` or `~` when line-of-sight is free of
    full walls, movement-blocking doors, and void (orthogonal only under `ILLEGAL`/`RECTILINEAR`),
    falling back to normal routing otherwise.
  - **Swim (`movementAction: "swim"`) and water (`~`):** On v2 maps, normal walking and semi-ghost
    movement apply an internal `+8`-step A* penalty to `~` water cells so auto-routing prefers dry
    walkways unless targeting water directly (without inflating measured distances); `swim` pays
    zero water penalty and prefers lower water on untagged stacked cells.
  - **3D elevation & multi-band movement (v2):** Walking tokens step automatically across heights
    up to `maxStep` (default `0.5` cells) and cross larger drops or stacked decks via authored
    `links[]` (stairs, ramps, ladders, lifts). Routes measure true 3D XYZ distance via Foundry V14
    `BaseGrid#measurePath` and persist the active band in level-qualified
    `flags.foundry-isomap.surface` while preserving `TokenDocument.elevation` as a signed fly/dive
    offset from the Level base.
- **Teleport gestures:** XY position teleports dispatch through Foundry V14's `TokenDocument#move`
  with action `"blink"` and play a synchronized two-phase animation across clients (forward
  departure at origin, reverse arrival at destination using the sheet's `"teleport"` animation or
  a `0.22 s`-per-phase vanish-and-materialize fallback, with fog visibility tested at the active
  visual position). Changing only a token's v2 support band at the same `(x, y)` commits through
  `TokenDocument#update` with `isomapMove: "transfer"` and smoothly shifts height rather than
  playing a `"blink"` teleport, even when triggered with `Ctrl`:
  - **`Ctrl+Left-Drag`:** Teleports a single token directly to any valid floor cell (or transfers
    band at the same `(x, y)`) and adds **`0`** to its movement tally (leaving any existing tally
    unchanged).
  - **HUD `blink` mode:** A normal drag or keyboard step teleports directly and
    **adds measured distance** to the movement tally.
  - **`Ctrl+X`, `Ctrl+C`, and `Ctrl+V` (token clipboard & landing preview):**
    - **`Ctrl+C` / `Ctrl+V` (duplicate):** Copies controlled tokens into Foundry's native clipboard
      (requiring Foundry's **Create Tokens** / `TOKEN_CREATE` permission — Assistant GM and up by
      default) and pastes copies in rigid formation centered at the pointer, repeatedly and across
      Scenes. Copies land on the target map's decks with an empty movement tally (`moved` cleared)
      and preserve linked/unlinked actor data, art, facing, hidden state, light, and sight.
    - **`Ctrl+X` / `Ctrl+V` (group teleport):** Teleports one or more cut tokens on the viewed
      Level as a rigid formation centered at the pointer in a single `Scene#moveTokens` operation
      (or `updateEmbeddedDocuments` for same-XY band transfers), preserving relative offsets and
      each token's existing facing and adding **`0`** to movement tallies. Tokens belonging to
      other Levels are skipped on cut. If any cut token still has a previous step in flight,
      nothing moves, the cut buffer stays intact, and a warning asks you to retry; if another
      module or Region holds a member back, the count is reported.
    - **Last-wins, landing outlines, and edge clamping:** `Ctrl+V` places whichever of `Ctrl+C` or
      `Ctrl+X` ran last (a cut moves once; a copy persists across pastes and Scene switches; all
      three shortcuts yield when browser text is selected). While a cut or copy is pending,
      hovering the map previews the formation's landing footprint in **green** (copy), **purple**
      (cut), or **red** with `"blocked"` when invalid — players learn nothing about unexplored
      floor. Pressing `Escape` hides the copy preview (keeping Foundry's clipboard) or cancels a
      cut buffer. Near map edges, the combined bounding box shifts rigidly back inside the grid
      before prevalidating every landing (GM *Unconstrained Movement* allows landing in void inside
      map bounds). Blocked for non-GM players while paused.
- **Locked tokens (`document.locked`):** Non-GM players cannot move, teleport, rotate, change
  decks, cut, copy, or paste a locked token, though they can still select it and open its Token
  HUD. Gamemasters remain unrestricted on locked tokens.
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

### Lighting

- **Global Light** (GM only, off by default): click the sun at the top of the map to light
  your full-map view. Selecting a sighted token still shows its normal vision. This setting stays
  on your client and never changes the Scene's global light, players' views, or fog exploration.
- **Token lights:** set bright or dim range in Token Configuration. Light moves with the token,
  casts shadows at walls and closed doors, and follows its facing for directional cones. Color,
  alpha, luminosity, attenuation, and darkness limits apply. An ally with sight enabled but zero
  range can still see and explore lit areas in line of sight. Hidden or burrowed tokens, disabled
  sources, and negative lights emit no light.

### Client settings, toolbar, and Map Features

- **Client settings** (**Configure Settings → Isometric Maps**):
  - **Graphics quality** (default: **Medium**; choices: **Low**, **Medium**, **High**): adjusts
    3D viewport DPR cap (`0.85` / `1.0` / `2.0`), ground lightmap/sightmap long-side cap (`1,024`
    / `1,280` / `2,048` px), v2 soft-shadow light budget (`256` / `480` / `640` samples), viewer
    soft-shadow samples (`6` / `8` / `12` on v2; `6` / `12` / `12` on v1), and pauses the flame
    flicker clock during active pan, zoom/inertia, and token or template drags on **Low** and
    **Medium** to reduce per-frame lighting work on large dungeons and integrated GPUs. Text,
    condition icons, and overlays always remain HiDPI-sharp. Takes effect immediately.
  - **Performance metrics** (default: off): GMs can also click the gauge in the top bar, to
    the left of the Surface selector. Players first enable it here. Pan or zoom to see frame
    rates, frame times, rendering resolution and quad count. Click **Copy** to share a local
    diagnostic snapshot. Active frame rates and frame-time percentiles skip pauses over
    500 ms; raw FPS includes them. GPU timing measures command submission, not how long
    the graphics card takes to finish.
    The GM's copied snapshot also counts sprite batches built (`spriteEmits`), uploaded
    (`spriteUploads`), and reused (`spriteHits`) since the renderer was created. The counters
    restart when the renderer is replaced, for example after WebGL context loss.
  - **Flickering lights** (default: on): animates map lights and token lights with torch, flame,
    or pulse animations. Takes effect immediately.
  - **Wall cutaway** (default: on): fades walls and tall furniture near selected tokens where
    they hide a token or ground it sees (scoped to the selected token's support band on stacked v2
    maps). Takes effect immediately.
- **Scene controls:** On an isometric Scene, only the **Tokens** control group is shown (walls,
  lighting, regions, templates, tiles, drawings, sounds, and notes controls are hidden). Inside
  **Tokens**, the active tools are **Select**, **Measure Distance** (Ruler), **Unconstrained
  Movement** (GM), **Spell template: Circle**, **Spell template: Cone**, **Spell template: Line**,
  **Clear spell templates**, **Pull Players to View** (GM), **Map features & secret doors** (GM,
  shown on v2 maps that declare features or secret doors), **Edit map** (GM with `FILES_UPLOAD`),
  **Show the whole isometric map**, **Reset movement tally**, and **Reset Fog of War** (GM); the
  **Target** tool is removed. Movement tallies also clear
  automatically when a Foundry Combat advances turn or round, or ends. Creating `Wall`,
  `AmbientLight`, or `Region` documents on an isometric Scene (including from macros or other
  modules) is refused because the map bundle defines them.
- **Pull Players to View (GM):** Center your map and choose a zoom, then click the crosshairs
  in **Tokens**. Players viewing the same Scene and Level receive your camera position and
  zoom, limited to their own screen and map bounds. Their Surface selection, tokens and sight
  stay local. Players can pan or zoom immediately afterward. The count reports accepted
  requests; a blank map, active gesture or change of sight can prevent a move.
- **Top bar:** Click the gauge, Surface or Global Light controls directly. The gaps between
  them let you interact with the map underneath.
- **On-map switches (GM):** In Select, hold `Alt` to show switches on visible, active
  tiles. `Alt`-click to use one. The map and dialog share the same state. Map authors can
  assign a feature or a secret door to a tile using [v2 `switches`](doc/map-format.md#in-world-gm-switches).
- **GM Map Features & Secret Doors dialog:** Opens a native Foundry dialog listing every named v2
  feature switch (showing **Default** vs. **Override** state, plus **Reset all to defaults**) and
  every authored secret door (**Reveal** / **Re-conceal**). All door and feature writes go through
  the authenticated active-GM `CONFIG.queries["foundry-isomap.mapAction"]` handler (the client
  exposes hover/click affordances only on visible non-secret doors; the GM handler enforces Scene
  and Level access, unpaused state, unlocked non-secret `open ↔ closed` transitions, `QUERY_USER`
  permission, and—under Token Vision—an eligible owned sight-capable token on the Level rather
  than re-computing per-door LOS). Gamemasters can also script individual changes via
  `game.modules.get("foundry-isomap").api.setFeature(id, active)` and
  `api.revealDoor(id, conceal)`.
- **Player selection & blank-map prompts:** On a Token Vision Scene, non-GM players automatically
  select an owned token on load and keep at least one owned token selected when clicking empty floor.
  When a player has no active sightlines (owns no token in the Scene, or their selected token cannot
  see), a prompt explains why the map is blank.

### Sharing pointers, rulers and drag previews

On Foundry 14.371 or later, others on the same Scene and Level can see your cursor and
name in your user color. Hold `X` to point with a large hand. Click while holding it to
leave a ring. Release `X` to keep the ring there; click normally or press `Escape` to
clear it. Moving the pointer off the map clears your cursor and preview but keeps a
placed ring. Changing Scene or Level, or disconnecting, clears everything. Foundry permissions for cursors,
rulers and pings govern ordinary pointers, measurements and move previews, and intentional
marks respectively.

In Token Vision, ordinary cursors, tracker pings and drag previews require current
visibility. Hands, rings and ruler measurements can also appear on explored ground.
If any cell the path touches fails its visibility check, the whole path and its distance
are omitted. A marker requires a visible or otherwise permitted **anchor**: its ring,
hand or label can extend beyond that tile, so it still works beside a wall or over a
narrow bridge. The blank map shows no shared overlays.

**Privacy:** Hidden or secret token drags, including mixed selections, are suppressed
before sending. Other activity uses Foundry’s transient `userActivity` channel, not
document or chat writes. Foundry distributes these packets world-wide. Scene, Level,
surface and sight filtering control what the map displays, **not** what a user inspecting
network traffic can read. Do not point at a secret location you need to keep confidential.

### Remote view and scene capture (`foundry-relay`)

Isometric Maps registers GM-only `isomap-view` and `isomap-image` handlers on the unmodified
`foundry-rest-api` module's WebSocket manager (tested with `3.4.1`) so a `foundry-relay` build
with `/isomap/*` routes can inspect or frame the isometric camera and capture screenshots from
either a live or headless Gamemaster browser:

- **`GET /isomap/view`** reads the active isometric camera, surface, and selection.
- **`POST /isomap/view`** updates the view using `cellX`+`cellY`, `fit`, or `tokens` (plus optional
  `zoom`, `select`, and `surface`) and replies once the updated frame is on screen.
- **`GET /isomap/image`** returns the isometric map without Foundry's UI chrome (`format`: `png`,
  `jpeg`, or `base64`, plus optional `quality` and `width`). See `docs/api.md` in `foundry-relay`
  for the full route specification.

**Privacy and limits:** Only a connected Gamemaster browser answers (player browsers never
respond). `POST /isomap/view` moves that GM's real view and selection, and `GET /isomap/image`
captures everything that GM sees—including hidden tokens—so captured images are not player-safe. A
hidden or background browser tab returns HTTP `400`, and captures exceeding the relay's `16 MiB`
message limit are refused. **Pull Players to View** is unaffected.

## Troubleshooting

**The map disappeared after I cancelled a reload.** Click once or press a key to restore
the local view. **Reload the page before resuming play.** Foundry V14 closes its server
connection when the browser starts to leave, even if you choose **Stay**. You can still
pan or zoom locally, but changes such as opening a door may not reach the server.

To release the previous page's memory ([Titan issue 481](https://github.com/mascarenhas/titan/issues/481)),
the module stops its renderer before the page unloads. Even a cancelled reload can discard
in-progress local atlas-cache writes. Missing entries are rebuilt from the source images.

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
- **Map size, projection, and stacking:** Square grids up to **200 × 200** cells (`40,000` floor
  tiles); tile projection up to `4,096` px per side and `4,194,304` px area (`tileWidth * tileHeight`);
  up to **4** surface bands (`base` + 3 `passUnder` decks) per v2 Level.
- **Token sizing and routing:** Tokens scale by `max(width, height)` grid spaces and route with
  full-footprint A* around walls, closed doors, and occupied props (or via single-cell anchor
  routing when **Semi-Ghost Movement** is enabled).
- **Spritesheets:** WebP (`ISOS`) and legacy 8-bit non-interlaced PNGs up to `8,192 × 8,192` px
  (`16,777,216` pixels) and at most **4,096 frames** per sheet; `tile_size` auto-rescaling is
  bounded by preflight limits
  ([format reference](doc/spritesheet-format.md#rescaling-preflight-limits-and-clamping)).
- **Spell templates:** Up to **32** placed templates per Level (**8** per non-GM player); requires
  an active Gamemaster connected for non-active-GM mutations. Read-only V14 Region projection
  covers visible non-behavior Regions with no enabled restrictions, no subtracted holes, and
  non-`gridBased` circles, round cones, or lines (hidden Regions remain visible to the GM when
  their visibility setting permits).
- **Levels:** Only the currently viewed Level of a Scene is drawn isometrically.
- **Bundle-defined geometry:** Doors (including v2 secret doors), walls, and fixed lights come
  from the bundle; Foundry walls, ambient lights, tiles, drawings, notes, and behavior Regions
  are not rendered. Stacked v2 `passUnder` decks share the viewed Level's projected XY sight and
  fog; use separate Foundry Levels for completely independent multi-story sight and fog.
- **Fog exploration:** Remembered per user; Foundry's *Shared* fog mode behaves like
  *Individual* exploration.

## How it works

Foundry owns the documents. The JavaScript host in `module/scripts/` connects Foundry's
hooks, controls, and document APIs to the Titan view in `src/main/`. Titan interprets gestures,
plans routes, and renders the Scene.

- **Mounting:** On `canvasReady`, if the viewed Level's background points to a `.isomap.webp` (or
  legacy `.zip`) bundle, the module mounts `#isomap-stage` over `#board` (at `--z-index-canvas`,
  beneath Foundry's interface) and launches the Wasm renderer plus the lightweight DOM overlay
  manager (`hud.mjs`). Opening the embedded fullscreen Map Editor acquires a single `StageGate`
  that suspends and disposes the live Stage cleanly and restores it when the editor saves or
  closes.
  On `canvasTearDown`, it flushes pending fog exploration, disposes the Wasm instance and HUD, and
  removes the stage. Foundry's `#board` stays alive and hidden underneath so `canvas.tokens`
  remains authoritative for selection.
- **Live view:** [`bridge.d.ts`](src/isomap/bridge.d.ts) defines 31 bindings. The host sends a
  Scene snapshot and input events. Titan converts Scene units and reads flags in `state.titan`
  and `flags.titan`, combines movement keys in `keys.titan`, and asks Foundry to measure paths
  and apply changes. The host checks permissions against the live documents.
- **Sprite batches:** Vertices are in isometric world coordinates. A stationary picture or a
  short pan can reuse the last uploaded batch while lighting and camera uniforms remain live.
  A pan past the last viewport builds a small margin. Changes to figures, hover, fading,
  zoom, surfaces or map geometry rebuild the batch without that margin.
- **GM decisions:** [`authority_host.d.ts`](src/isomap/authority_host.d.ts) defines one private
  binding, `registerAuthority`. The active GM's `authority.titan` checks door, feature, and
  spell-template requests and returns proposed flag changes. `map-actions.mjs` authenticates
  requests, rechecks access and state, and writes the changes. For another Scene or Level,
  a separate `--policy` instance can read the map without a canvas, WebGL, or persistent storage.
  `wasm-runtime.mjs` shares the result of `compile()` across instances on the same page, not
  their mutable state.
- **Bundle decoding and spritesheets:** Titan's RFC 9649 WebP reader (`image.webp` over the
  vendored `libwebp v1.6.0` decoder, `isomap.bundle`, and `isomap.imagefile`) plus legacy ZIP,
  DEFLATE, and PNG readers unpack `map.json`, shared tilesheets, and spritesheets. The renderer
  deduplicates tiles by path and rectangle.
  `sheetfit.titan` checks the target frame size and memory budget before `image.resample`
  filters frames in linear premultiplied RGBA. The renderer packs the images into mipmapped
  texture atlases (up to five levels on v2 maps).
- **Atlas cache:** Live stages mount a single Titan-side OPFS
  directory (`foundry-isomap.cache` at `/cache`, backed by one `isomap.worker.mjs` Web Worker and
  a `160 MiB` hydration ceiling; no JS IndexedDB, SQLite binary, or COOP/COEP headers) storing CPU
  base-level `atlas.Layout` slots—encoded per slot as raw premultiplied RGBA8 or transparent-zero
  RLE, whichever is smaller (`ISOC` v1 with 64-bit FNV-1a keys, independent fingerprints, and
  payload checksums)—across three hard-partitioned LRU buckets (**124 MiB** total: `96 MiB` / up
  to `256` token spritesheets, `24 MiB` / up to `32` map atlases with `map.json` still parsed
  fresh, and `4 MiB` / up to `6` entries across bloodsplat tiers `1..3`); reduced GPU mipmaps are
  still generated on upload via `HALVE_FS`. Spritesheet and map-bundle fetches use `no-cache`
  conditional revalidation and hash exact fetched bytes so edited `.isomap.webp`/`.webp` or legacy
  `.zip`/`.png` assets rebuild
  automatically, while procedural bloodsplats are keyed by tier, GPU texture limit, and
  codec/algorithm revision with no source file. Before reporting ready, live stages pre-warm
  unique initial token spritesheets concurrently using up to `4` cooperative Titan Tasks under a
  bounded `2,250 ms` preload wait (not a total startup cap—sheets still in flight past `2,250 ms`
  may briefly show placeholder pawns and swap in as soon as ready) while skipping hidden unowned
  tokens for non-GM clients. Ineligible contexts (such as insecure non-`localhost` HTTP origins or
  missing OPFS/Worker APIs) skip OPFS outright; in eligible contexts, an exclusive-lock collision
  from another live tab (`OPFSStoreBusyError`), blocked worker/CSP, wrong-kind OPFS entry,
  over-cap hydration, or `2 s` storage-start stall retries once silently without VFS. Same-tab
  scene switches release the lock on unmount (`dispose()`), and the off-scene GM `--policy` Wasm
  instance never mounts OPFS or spawns the storage worker.
- **Per-band linear lighting and stencil silhouettes:** Ground-space light, sight, and seen maps
  are computed from disc-sampled visibility polygons (giving soft penumbra shadows) and sampled
  directly in one linear-light sprite pass per visible support band, avoiding alpha-squaring
  artifacts. Each band uses a fresh D24S8 stencil pass to mark exact pixels where opaque upright
  tiles cover tokens on that band—including selected tokens when cutaway is off—and draws
  disposition-colored silhouettes only on those pixels before rendering higher decks.
- **Sprite reuse while panning:** The renderer can reuse an uploaded batch while the viewport
  stays within its bounds and the figures, hover outline, zoom and visibility are unchanged.
  To compare against 0.3.2, load the [Sci-Fi Dungeon](examples/scifi-dungeon/) with all seven
  sheets warm, choose Medium, disable flicker, and pan about 30 pixels around the catwalk at
  `(48, 20)` at 0.65× zoom. On a Radeon 890M in Chromium 156 (1920×1220, DPR 2), three paired
  128-frame runs used 0.20 instead of 1.00 sprite uploads per frame. Median time from renderer
  wake to the last draw submission fell from 5.0 to 4.0 ms; the 95th percentile was nearly
  unchanged (6.6 to 6.7 ms). This measures CPU time including submission waits, not display FPS.
- **Exploration:** Whenever a viewer's Foundry position, sight, or illumination changes, its
  visibility polygon is scan-filled into an explored-ground bitmask where lit and persisted as a
  run-length encoded flag on the user's `FogExploration` document.

## Building

Use **Titan 0.7.0+** with the matching browser SDK, WASI SDK 34, Binaryen 133, and Node.js 26+.
Put `titanc` and `titan-dts-gen` on `PATH`. Install the browser providers
**`titan-cui-browser` 0.5.0+** and **`titan-gpu-browser` 0.3.0+**:

```sh
luarocks install titan-cui-browser
luarocks install titan-gpu-browser
```

By default, the `Makefile` resolves `cui.a`, `gpu.a`, and their `*.bindings.mjs` files from the
installed Titan browser SDK (`$(titanc --print-root)/lib/titan-browser/0.7`). To build against
uninstalled local provider trees instead, override `CUI_PROVIDER`, `GPU_PROVIDER`, and
`BINDINGS` (or set `FOUNDRY_ISOMAP_CUI_PROVIDER`, `FOUNDRY_ISOMAP_GPU_PROVIDER`, and
`FOUNDRY_ISOMAP_BINDINGS`).

```sh
make build        # compiles into build/wasm/ and stages runtime files into module/wasm/
make gen          # regenerates the live and private authority bindings
make gen-check    # checks both sets of generated files against their .d.ts declarations
make lint         # checks Titan app, packages, tools, and tests; denies warnings and hints
make check-js     # syntax-checks the host and test scripts with node --check
make assets       # optional: rebuilds the two Kenney samples from the unpacked packs
make install FOUNDRY_DATA=~/foundrydata   # symlinks module/ into a Foundry data directory
make package      # creates build/release/foundry-isomap.zip and build/release/module.json
```

`make build` builds the runtime WebAssembly image (linked against the decoder-only vendored
`libwebpdec.a` archive, keeping all WebP encoder code out of `isomap.wasm`), strips
`sourceMappingURL` via `tools/strip_source_map.titan`, stages the six allowlisted lazily loaded
embedded editor files under `module/wasm/studio/` (zero `.wasm.trace.gz` and zero raw `.wasm`), and
copies third-party licenses (`libwebp`, `titan-cui`, `titan-gpu`) under `module/wasm/licenses/`.
`make package` requires `zip` and ships only `module/`, not the examples, tools, or MCP binaries.

Builds and tests use the checked-in samples. To regenerate them, unpack `kenney_isometricDungeon`
and `kenney_isometricLibrary` under `~/Downloads`, or run `make assets KENNEY_DIR=/path/to/packs`
with their parent directory. The native Titan tools `tools/make_sample_map.titan` and
`tools/make_sample_token.titan` share `tools/sample_art.titan`. Building, regenerating the
samples, testing, and packaging require no Python. The optional Python scripts in
`.agent/skills/` are for authors creating maps and spritesheets independently of the build.

### Standalone editors and the bilingual static site

Install the matching native **`titan-cui` 0.5.0+** and **`titan-gpu` 0.3.0+** providers for
desktop and MCP builds. Native Linux builds link with `ld.lld`; if it is not on `PATH`, set
`TITAN_LLD` (for example, `TITAN_LLD="$WASI_SDK_PATH/bin/ld.lld"`). Linux offscreen rendering
uses Mesa's `libEGL.so.1` and OpenGL ES 3; it works without a display. Install Node dependencies
with `npm ci` to generate the site.

```sh
make studio-native       # build/studio/native/{isomap-editor,isomap-token-editor,isomap-convert,...}
make studio-install      # binaries and notices under the Titan prefix; override with PREFIX=...
make studio-gen-check    # verify Studio's web bindings and generated en/pt-BR i18n catalogs
make studio-browser      # isolated map-editor.wasm and token-editor.wasm browser bundles
make site                # bilingual static site (/ and /pt-br/), docs, samples, and both apps in build/site/
make clean-studio        # remove Studio and generated site outputs
```

Both browser apps load zero `.wasm.trace.bin` bytes on normal boot (`?debug=trace` opts in) and
share one deduplicated set of binaries, CC0 samples, and gallery PNGs across `/` (`en`) and
`/pt-br/` (`pt-BR`). Serve `build/site/` over HTTP with its `_headers` and `_redirects` rules,
not as local `file:` URLs. `make site-dry` uses the Cloudflare `cf` CLI for an assets-only dry
run without publishing. The Foundry module ZIP ships only the six lazily loaded files under
`wasm/studio/` (never the static site, MCP server, or native CLI tools).

### Reusable Titan packages

The Makefile uses the source trees directly. Each package also has a LuaRocks source rockspec
and independent native and browser-target tests.

| Package | Public modules and purpose |
|---|---|
| [titan-archive](packages/titan-archive/) | `archive.bytes`, SHA-256 (`sha256_hex`), ZIP, DEFLATE, and zlib readers and writers |
| [titan-image](packages/titan-image/) | `image`, `image.png`, `image.png_writer`, `image.webp` (runtime decoder-only + RIFF reader), `image.webp_writer` (encoder + lossless RIFF chunk splicer over vendored `libwebp v1.6.0`), and `image.resample`; depends on `titan-archive` |
| [titan-visibility](packages/titan-visibility/) | `visibility.segments` splits intersecting walls; `visibility` computes visibility polygons and point containment |

## Testing

```sh
npm install
export TITAN_CHROME=/path/to/chrome
make test                   # build, native package and application tests, then the Foundry suite
make test-packages          # native tests across archive, image (PNG + WebP), and visibility
make test-packages-browser  # the same package tests compiled to Wasm and run in Node.js
make test-unit              # Native Titan application/container tests and Node host-policy tests
make test-scifi             # build and run just the Sci-Fi Dungeon case
make test-relay RELAY=/path/to/foundry-relay REST_API=/path/to/foundry-rest-api  # real relay view/capture test (outputs build/relay-test/)
make studio-lint test-studio-unit test-studio-unit-browser
make test-studio-mcp test-studio-desktop  # real Linux binary, headless EGL and Xvfb
make test-studio-browser test-site        # real browser UI, downloads, links and privacy
make test-studio-interop                  # MCP → browser → MCP → Foundry artifact checks
make test-convert test-skills             # isomap-convert CLI + authoring-skill repeatability gates
```

The Foundry runner covers all core, v2, WebP container, legacy ZIP/PNG compatibility, and embedded
Token/Map Editor cases, including multi-client tests for movement rollback, conditions, shared
pointers and paths, map switches, Combat Tracker actions, facing, atomic map saves, and reload
leak checks. Case 69 checks beam lighting and spaced animation frames using independent fixtures,
so `make test` needs no Studio installation. The interop target repeats that case on WebP exports
from both Studio hosts. Native desktop checks also require `xvfb-run` and `xdotool`.
`reset()` deletes scratch Combats, restores token and user permissions and clears
temporary controls. Cache case 45 also runs native cache tests (covering both WebP and legacy
fixtures). After building, pass one or more name substrings, for example `node tests/run.mjs
"61." "62."`.

Use a free port for the scratch Foundry VTT **V14** server (default `30614`, override with
`ISOMAP_FOUNDRY_PORT`). The runner reuses a server already listening there. Set:
- `TITAN_CHROME` — path to Chrome or `chrome-headless-shell` (required).
- `FOUNDRY_ROOT` — local Foundry VTT V14 install (default: `~/foundryvtt`, read-only).
- `FOUNDRY_LICENSE` — Foundry license file (default: `~/foundrydata/Config/license.json`,
  copied into scratch `build/foundry-data/`).
- `ISOMAP_TEST_WEBGL=software` — optional; runs the main suite on Mesa `llvmpipe` instead of
  the host GPU.

`make test-scifi` uses the prebuilt [Sci-Fi Dungeon](examples/scifi-dungeon/) (with 13 in-world
GM switches, 10 features, 12 doors, and 29 lights) and all seven spritesheets. It checks cold and
warm atlas loads, token picking and lighting, swimming under the catwalk, live `Alt+Click` GM
switches, feature toggles, and secret doors. A full, unfiltered run also checks the upgraded v2
Kenney Arcane Library sample (`module/maps/arcane-library.isomap.webp`, embedding
`sheets/kenney.webp`), legacy `.zip`/`.png` runtime fixtures, and synthetic fixtures, refreshing
all 70 [gallery screenshots](shots/README.md).

## Credits

The sample map (`arcane-library.isomap.webp`) and sample spritesheet (`kenney-adventurer.webp`) are built
from Kenney's [Isometric Dungeon and Isometric Library packs](https://www.kenney.nl) (CC0 1.0).
The Sci-Fi Dungeon map and character art shown here come from the
[CC0 1.0 example project](examples/scifi-dungeon/README.md).
