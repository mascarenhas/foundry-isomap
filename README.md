# Isometric Maps for Foundry VTT

A Foundry VTT **V14** module that renders a Scene from an isometric map bundle (`.zip`) with
dynamic linear lighting, soft penumbra shadows, token sightlines, distance-based wall cutaway,
exact occlusion silhouettes, fog exploration, and measurement in the Scene's own grid units.

The renderer runs inside WebGL2 as a WebAssembly program written in
[Titan](https://titan-lang.dev), mounted over Foundry's canvas while keeping Foundry's documents
as the single source of truth for tokens, vision, grid units, illumination, doors, and fog.

> **Status: prototype (0.1.0).** Requires a browser with WebAssembly JavaScript Promise
> Integration (JSPI) and hardware-accelerated WebGL2—current **Chrome**, **Edge**, and other
> Chromium-based browsers (including Foundry VTT's bundled Electron desktop client when 3D
> acceleration is enabled).

![The sample Arcane Library map rendered isometrically as the Gamemaster sees it](shots/01-gm-full-map.png)

## Highlights

**Rendering and lighting**
- **Map bundles (`.zip`):** Any Scene whose viewed Level uses a `#path/to/map.zip` background
  renders isometrically from the bundle's tiles, layers, walls, doors, and lights
  ([format reference](doc/map-format.md)).
- **Dynamic linear lighting and soft shadows:** Map lights are disc-sampled for soft shadow
  penumbras, animated flame flicker, and linear-space sprite lighting.
- **Wall cutaway and exact silhouettes:** Tall walls and props near a selected token fade where
  they cover the token or ground it sees, tapering smoothly with distance. Hidden tokens behind
  opaque tiles show through as pixel-exact stencil silhouettes in their disposition color.
- **Token spritesheets and pawns:** Attach an 8-bit PNG spritesheet (multi-row facing grid or
  single frame) on any Token or Prototype Token, or fall back to a directional pawn in the
  token's disposition color ([format reference](doc/spritesheet-format.md)).

**Foundry VTT integration**
- **Foundry stays the source of truth:** Sightlines read `TokenDocument.sight` (enabled, range,
  angle, vision mode, blindness, rotation, elevation, and Level), grid measurements use
  `scene.grid`, global illumination reads `scene.environment`, and every move updates
  `TokenDocument`.
- **Gamemaster and player views:** With nothing selected, the Gamemaster sees the whole map and
  players see a prompt alongside their own tokens; selecting a token switches to its sightlines.
- **Fog exploration:** With *Fog Exploration* enabled, previously seen ground stays dimly
  visible out of sight (map geometry only, never tokens), persisted on the user's
  `FogExploration` document and cleared by *Reset Fog*.
- **Full pointer and keyboard controls:** Drag or right-click to move around walls and closed
  doors, right- or middle-drag to pan without changing selection, rotate with `Shift`/`Ctrl` +
  wheel, measure with the Ruler, and rebind all isometric movement keys in *Configure Controls*.

| Wall cutaway from a selected token | Exact silhouette behind a solid wall |
|---|---|
| ![Walls near the selected Hero fade while far walls stay solid](shots/10-cutaway-falloff.png) | ![The selected Goblin stands behind an opaque wall and renders as a red silhouette](shots/17-selected-silhouette-cutaway-off.png) |

| Soft penumbra shadows in linear light | Explored ground remembered out of sight |
|---|---|
| ![A stone pillar casts a soft-edged shadow from a nearby candle](shots/12-soft-shadow.png) | ![Previously explored rooms stay dimly lit while unseen tokens stay hidden](shots/14-explored-remembered.png) |

Browse all 60 end-to-end screenshots in [the visual gallery](shots/README.md).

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
   `100` px and `5 ft`).
3. In the Scene (or Level) configuration's **Background Image** field, press the cube button
   (**Browse for an isometric map bundle (.zip)**) and pick a bundle—for example,
   `modules/foundry-isomap/maps/arcane-library.zip`. The module stores it with Foundry's `#`
   virtual-source prefix (`#modules/foundry-isomap/maps/arcane-library.zip`) so Foundry accepts
   the `.zip` path without trying to decode it as a flat image.
4. Save and view the Scene. The active Gamemaster client automatically resizes the Scene to the
   map's cell dimensions (one grid space per cell).
5. Drag Actors from the sidebar onto the map to place Tokens on cells. To assign an isometric
   spritesheet, open a Token or Prototype Token configuration, switch to **Appearance**, and set
   **Isometric Spritesheet** to an 8-bit PNG—for example,
   `modules/foundry-isomap/tokens/kenney-adventurer.png`.
6. For **Player** testing: enable **Token Vision** (and optionally **Fog Exploration**) in Scene
   configuration, give a Player user **Owner** permission on an Actor, and enable **Vision** on
   that Token. Players see only their own tokens until they select one to look through its eyes.

## Controls, keybindings, and settings

### Pointer controls

The pointer cursor reflects what is under it: `pointer` over tokens and doors, `grabbing` while
panning or dragging a token, and `crosshair` while using the Ruler.

| Input | Action |
|---|---|
| Left-click a token | Select it (draws a gold ring beneath every selected token) |
| `Shift` + left-click a token | Add the token to the selection, or remove it if already selected (non-GM players keep at least one owned token selected; never opens the Actor sheet) |
| Left-click the floor | Gamemaster releases the current selection (non-GM players keep their selected token so the map never blanks out) |
| Left-click a movement tally pill (`15 ft ×`) | Reset that token's accumulated movement tally |
| Double-click a token | Open its Actor sheet (requires at least *Limited* Actor permission) |
| Right-click a token | Open its Token configuration (owners and Gamemaster) |
| Left-drag a token | Preview its routed path and distance; release to walk there and add to its movement tally |
| Right-click the floor | Move every selected token there and add to each token's movement tally; notifies once if any selected token cannot reach it |
| Left-click a door | Open or close an unlocked door; Gamemaster unlocks a locked door (blocked for players while paused) |
| Right-click a door | Gamemaster locks or unlocks the door (players receive a notice) |
| Left-drag empty floor | Pan the camera |
| Right-drag or middle-drag anywhere | Pan the camera—even when starting on a token or door—without changing the selection or opening a sheet |
| Mouse wheel | Zoom smoothly toward the pointer |
| `Shift` + wheel / `Ctrl` + wheel | Rotate selected tokens by 45° (`Shift`) or 15° (`Ctrl`) |
| Ruler tool: left-drag | Measure straight-line distance in the Scene's grid units |
| Ruler tool: right-click, `Escape`, or switch tools | Clear the measurement |

### Keybindings

All isometric keybindings are **editable** under Foundry's **Configure Controls → Isometric
Maps**. On an isometric Scene, movement keys step all selected tokens along the map's isometric
axes around walls and closed doors; with no token selected, they pan the camera. On normal
Scenes, these keys fall through to Foundry's own bindings.

| Action | Default keys | Map direction |
|---|---|---|
| Step up-right | `ArrowUp`, `W`, `Numpad8` | `-y` (screen upper-right) |
| Step down-left | `ArrowDown`, `S`, `Numpad2` | `+y` (screen lower-left) |
| Step up-left | `ArrowLeft`, `A`, `Numpad4` | `-x` (screen upper-left) |
| Step down-right | `ArrowRight`, `D`, `Numpad6` | `+x` (screen lower-right) |
| Step up | `Numpad7` | `-x, -y` (screen up) |
| Step right | `Numpad9` | `+x, -y` (screen right) |
| Step left | `Numpad1` | `-x, +y` (screen left) |
| Step down | `Numpad3` | `+x, +y` (screen down) |
| Show the whole map | `0` (`Digit0`), `Home` | Fits the entire map in the viewport |
| Reset movement tally | `M` (`KeyM`) | Clears the movement tally on controlled tokens (or all tokens for GM when none are selected) |

### Client settings and toolbar

- **Client settings** (**Configure Settings → Isometric Maps**):
  - **Wall cutaway** (default: on): fades walls and tall furniture near selected tokens where
    they hide a token or ground it sees. Takes effect immediately.
  - **Flickering lights** (default: on): animates flame flicker on map lights. Takes effect
    immediately.
- **Scene controls:** On an isometric Scene, only the **Tokens** control group is shown (walls,
  lighting, regions, templates, tiles, drawings, sounds, and notes controls are hidden). Inside
  **Tokens**, only **Select**, **Measure Distance** (Ruler), **Unconstrained Movement** (GM),
  **Show the whole isometric map**, **Reset movement tally**, and **Reset Fog of War** (GM) remain;
  the **Target** tool is removed. Movement tallies also clear automatically when a Foundry Combat
  advances turn or round, or ends. Creating `Wall`, `AmbientLight`, or `Region` documents on an
  isometric Scene (including from macros or other modules) is refused because the map bundle defines
  them.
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
- **Token sizing and routing:** Tokens scale by `max(width, height)` grid spaces. Standard
  `1 × 1` tokens route automatically around walls and closed doors; larger or fractional-size
  tokens move in a straight line while checking that their full footprint fits on open cells.
- **Levels:** Only the currently viewed Level of a Scene is drawn isometrically.
- **Bundle-defined geometry:** Doors, walls, and lights come exclusively from the bundle;
  Foundry walls, lights, tiles, drawings, templates, notes, and regions are not rendered, and
  Foundry secret doors are not supported.
- **Fog exploration:** Remembered per user; Foundry's *Shared* fog mode behaves like
  *Individual* exploration.

## How it works

```text
Foundry VTT page                                      WebAssembly (Titan)
┌─────────────────────────────────────────┐          ┌──────────────────────────────────────────┐
│ scripts/isomap.mjs        hooks, keys   │          │ src/main/           view, input, overlay │
│ scripts/scene.mjs         controls, UI  │  bridge  │ src/isomap/model    map.json, routing    │
│ scripts/stage.mjs         canvas, WebGL │◄────────►│ src/isomap/         zip, png, inflate    │
│ scripts/bridge.mjs        Foundry API   │          │ src/isomap/         lighting, sight, fog │
│ scripts/token-config.mjs  spritesheets  │          │ src/isomap/renderer single-pass, stencil │
└─────────────────────────────────────────┘          └──────────────────────────────────────────┘
```

- **Mounting:** On `canvasReady`, if the viewed Level's background points to a `.zip` bundle,
  the module mounts `#isomap-stage` over `#board` (at `--z-index-canvas`, beneath Foundry's
  interface) and launches the Wasm renderer. On `canvasTearDown`, it flushes pending fog
  exploration, disposes the Wasm instance, and removes the stage. Foundry's `#board` stays alive
  and hidden underneath so `canvas.tokens` remains authoritative for selection.
- **The bridge:** [`src/isomap/bridge.d.ts`](src/isomap/bridge.d.ts) defines the entire JS↔Wasm
  boundary, compiled to Titan bindings via `titan-dts-gen`. The renderer reads the Scene as a
  JSON snapshot and sends user actions (`controlToken`, `moveToken`, `setDoor`, `openActorSheet`,
  `openTokenSheet`, `measurePath`, `saveExplored`, `localize`, `notify`, `publish`) back to
  Foundry.
- **Bundle decoding:** Pure-Titan ZIP, DEFLATE, and PNG decoders unpack `map.json` and tile PNGs
  in WebAssembly and pack them into a mipmapped texture atlas with transparent gutters.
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

Building the WebAssembly renderer requires the **Titan 0.6 browser SDK** (`titanc` and
`titan-dts-gen` on `PATH`) plus the released `titan-cui` (`0.3.0`) and `titan-gpu` (`0.1.0`)
browser provider rocks:

```sh
luarocks install titan-cui-browser titan-gpu-browser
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

The end-to-end suite (`28` tests) starts a scratch Foundry VTT **V14** server on port `30614`
(override with `ISOMAP_FOUNDRY_PORT`) using:
- `TITAN_CHROME` — path to Chrome or `chrome-headless-shell` (required).
- `FOUNDRY_ROOT` — local Foundry VTT V14 install (default: `~/foundryvtt`, read-only).
- `FOUNDRY_LICENSE` — Foundry license file (default: `~/foundrydata/Config/license.json`,
  copied into scratch `build/foundry-data/`).
- `ISOMAP_TEST_WEBGL=software` — optional; runs the main suite on SwiftShader instead of the
  host GPU.

Every run verifies Foundry document state and rendered pixels on the real module, sample map,
and sample spritesheet, and refreshes all 60 screenshots in `shots/` ([gallery](shots/README.md)).

## Credits

The sample map (`arcane-library.zip`) and sample spritesheet (`kenney-adventurer.png`) are built
from Kenney's [Isometric Dungeon and Isometric Library packs](https://www.kenney.nl) (CC0 1.0).
