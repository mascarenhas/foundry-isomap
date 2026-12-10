# Isometric Maps for Foundry VTT

A Foundry VTT **V14** module that draws a Scene as an isometric map: dynamic lighting with
soft shadows, token sightlines, walls that fade when they hide what a token sees, and
measurement in the Scene's own grid units.

The map is drawn with WebGL2 by a WebAssembly program written in
[Titan](https://titan-lang.dev), using `titan-gpu` for rendering and `titan-cui` for the canvas
and input. Foundry stays the source of truth for everything but the map itself.

> **Status: prototype.** Chrome only, and it needs 3D (hardware) acceleration.

![The sample map as the Gamemaster sees it](shots/01-gm-full-map.png)

## What it does

| | |
|---|---|
| **Maps** | A Scene whose background is a map bundle (`.zip`: metadata and tile PNGs) is drawn isometrically. The bundle defines tiles, layers, walls, doors and lights. See [the format](doc/map-format.md). |
| **Tokens** | Drawn from an *Isometric Spritesheet* (a new field in the Token and Prototype Token configuration), or as a pawn in the token's disposition color that shows its facing. |
| **Sight** | From each token's own Vision settings: enabled, range, angle, vision mode, rotation and position. |
| **Units** | One map cell is one grid space of the Scene, so `scene.grid` decides what a cell measures (5 ft, 2 m). |
| **Global illumination** | The Scene's global light lights the whole map; a selected token still sees only along its sightlines. |
| **Movement** | Drag a token, right-click where it should walk, or step it with the arrow keys along the map's axes. Walls and closed doors are in the way. Every move is a `TokenDocument` update. |
| **Selection** | Click selects (Shift adds, a click on the floor releases); it is Foundry's own selection. Double-click opens the actor sheet, right-click the token configuration. |
| **Measuring** | Foundry's ruler tool measures along the map in grid units. |
| **Camera** | The wheel zooms toward the pointer; drag the floor (or right-drag anywhere) to pan. |
| **Gamemaster** | Sees the whole map with nothing selected, and through a token's eyes when one is selected. |
| **Players** | See nothing of the map until they select a token they own. |
| **Exploration** | With the Scene's *Fog Exploration* on, ground a user's tokens have seen stays dimly visible once it is out of sight: the map only, never the tokens on it. It is kept in the user's `FogExploration` for the Scene, and *Reset Fog* clears it. |
| **Cutaway** | Walls and tall furniture near a selected token turn translucent where they cover it or ground it sees; the effect fades with distance, so far walls stay solid. A token hidden behind a wall shows through as a silhouette in its disposition color. |

| Cutaway from a selected token | A token hidden by a wall |
|---|---|
| ![](shots/10-cutaway-falloff.png) | ![](shots/11-occluded-token-gm.png) |
| **Soft shadows** | **Explored rooms, remembered** |
| ![](shots/12-soft-shadow.png) | ![](shots/14-explored-remembered.png) |

More in [the gallery](shots/README.md).

Wall, light and region tools are removed on an isometric Scene, and creating those documents
there is refused: the bundle defines them.

## Using it

1. Enable **Isometric Maps** in your world.
2. Create a Scene. In its configuration, set the grid size and distance as usual.
3. In the background field, press the cube button and pick a map bundle, for example
   `modules/foundry-isomap/maps/arcane-library.zip`. The field shows it as
   `#modules/foundry-isomap/maps/arcane-library.zip`.
4. View the Scene. It takes the size of the map, one grid space per cell.
5. Drop actors on the map. To give a token a spritesheet, open its configuration, go to
   *Appearance*, and set *Isometric Spritesheet*, for example
   `modules/foundry-isomap/tokens/kenney-adventurer.png`.

| Input | Action |
|---|---|
| Click a token | Select it (Shift: add to the selection) |
| Click the floor | Release the selection |
| Double-click a token | Open its actor sheet |
| Right-click a token | Open its token configuration |
| Drag a token | Move it along the shown path |
| Right-click the floor | The selected token walks there |
| Arrow keys, WASD, numpad | Step the selected token: Right is down-right, Down is down-left |
| Click a door | Open or close it (Gamemaster: unlock) |
| Right-click a door | Gamemaster: lock or unlock |
| Wheel | Zoom toward the pointer |
| Drag the floor, right-drag, middle-drag | Pan |
| Ruler tool, drag | Measure |

### Without 3D acceleration

The module needs WebGL2. If Chrome has graphics acceleration turned off, the map is drawn on
the CPU and a warning says so; without WebGL2 at all, the Scene is not drawn and a notice
explains why. To turn acceleration on: open `chrome://settings/system`, switch on **Use
graphics acceleration when available**, and press **Relaunch**. Afterwards `chrome://gpu`
lists WebGL2 as *Hardware accelerated*.

### Installing

In Foundry's *Add-on Modules → Install Module*, paste the manifest URL of a
[release](https://github.com/mascarenhas/foundry-isomap/releases):

```
https://github.com/mascarenhas/foundry-isomap/releases/latest/download/module.json
```

or unpack a release's `foundry-isomap.zip` into `Data/modules/foundry-isomap/`. The release
holds the compiled renderer, the sample map (`maps/arcane-library.zip`) and the sample
spritesheet (`tokens/kenney-adventurer.png`).

### Settings

Both are per client, under *Configure Settings → Isometric Maps*: **Wall cutaway** and
**Flickering lights**, on by default.

## How it works

```
Foundry VTT page                                   WebAssembly (Titan)
┌──────────────────────────────────────┐          ┌─────────────────────────────────────┐
│ scripts/isomap.mjs   hooks, keys      │          │ src/main.titan      view, input      │
│ scripts/scene.mjs    what is isometric│  bridge  │ src/isomap/model     map.json        │
│ scripts/stage.mjs    canvas, lifetime │◄────────►│ src/isomap/zip, png, inflate         │
│ scripts/bridge.mjs   Foundry's side   │          │ src/isomap/lighting, sight           │
│ scripts/token-config.mjs  the field   │          │ src/isomap/renderer  titan-gpu       │
└──────────────────────────────────────┘          └─────────────────────────────────────┘
```

- **Mounting.** On `canvasReady`, if the Level being viewed has a bundle as its background, the
  module puts a canvas over Foundry's own and runs the renderer on it. On `canvasTearDown` it
  disposes the program and removes the canvas. Foundry's canvas stays alive underneath, hidden,
  because its Token objects hold the selection.
- **The bridge.** [`src/isomap/bridge.d.ts`](src/isomap/bridge.d.ts) is the whole interface
  between the two sides; `titan-dts-gen` generates the Titan wrappers from it. The renderer reads
  the Scene as one JSON snapshot and asks for changes (`controlToken`, `moveToken`, `setDoor`,
  `openActorSheet`, …). It keeps no Scene state: what it asked for comes back as the next
  snapshot, after Foundry has applied it.
- **The bundle** is fetched and decoded in WebAssembly by pure-Titan ZIP, DEFLATE and PNG
  decoders, and its tiles are packed into one texture atlas.
- **Lighting.** Each frame draws a top-down lightmap: every light's visibility polygon against
  the map's walls, as a fan with a radial falloff. A light is a small disc, sampled at several
  points, which gives shadows a penumbra that widens with distance. Sightlines are the same
  polygons from a token's position, limited to its sight angle and range.
- **Exploration.** Each time a line of sight changes, its polygon is scan-filled into a grid
  over the ground (a few texels per cell) where the ground is lit. The renderer samples that
  grid for ground out of sight; the bridge stores it, run-length encoded, as a flag on the
  user's `FogExploration` document.
- **Cutaway** is decided per pixel: a piece marked `cutaway` fades where the ground behind
  that pixel is seen and lit, scaled by how near the piece stands to the selected token, and
  wholly when it covers the token.

## Building

The renderer needs the Titan browser SDK and the `titan-cui` and `titan-gpu` browser
providers. With those in the environment (`CUI_PROVIDER`, `GPU_PROVIDER`, `BINDINGS`; see the
`Makefile`):

```sh
make build        # compiles src/ into module/wasm/
make lint         # titanc --lint for the browser target
make check-js     # node --check on the module and the tests
make assets       # rebuilds the sample bundle and spritesheet (needs Kenney's packs and Pillow)
make install FOUNDRY_DATA=~/foundrydata    # links module/ into a Foundry data directory
make package      # build/release/: foundry-isomap.zip and module.json, as a release ships them
```

`module/wasm/` is a build product and is not committed.

## Testing

```sh
npm install
make test         # or: node tests/run.mjs [filter]
```

The tests start the local Foundry VTT install (`~/foundryvtt`, with its license) on its own
port with a scratch data directory, and drive it with headless Chromium: the real module, the
compiled renderer, the sample bundle and spritesheet. They check each behavior above against
Foundry's document state and against the pixels on screen, on the machine's GPU, and check the
two acceleration notices with acceleration turned off. Screenshots go to `shots/`
([gallery](shots/README.md)).

## Limits

- Chrome only. Maps up to 200 × 200 cells.
- Tokens are drawn at one size per grid space of their width; a token larger than one cell
  moves in a straight line rather than around walls.
- One Level per Scene is drawn: the one being viewed.
- Doors, walls and lights come only from the bundle; Foundry's own walls, lights, tiles,
  drawings and regions are not drawn on an isometric Scene.
- Exploration is remembered per user; Foundry's shared fog mode is treated like the individual
  one.

## Credits

The sample map and the sample token are built from Kenney's
[Isometric Dungeon and Isometric Library packs](https://www.kenney.nl) (CC0 1.0).
