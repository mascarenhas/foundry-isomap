# How to prepare a map and token art for Foundry

Use the **Map Editor** to make a map bundle and the **Spritesheet Tuner** to align a token's artwork. They share a workspace. You can switch between them without closing either document. Neither needs a Foundry installation, a game world or a sign-in.

The two files you take into Foundry are a **map ZIP** and a **token PNG**. Test tokens and camera settings are not a saved game. Export each changed document separately before closing the workspace.

## Open Studio

- **Browser:** open the [Map Editor](https://foundry-isomap.mascarenhas.site/editor/) or [Spritesheet Tuner](https://foundry-isomap.mascarenhas.site/tuner/) in a current Chromium-based browser with WebGL2 and WebAssembly JavaScript Promise Integration (JSPI). Use hardware acceleration. The app downloads its runtime and any samples you select. Files you pick or drop stay in the tab; Studio does not upload them or keep a server copy. If an automatic download is blocked, use **Save ready**.
- **Desktop:** on Linux, run `isomap-editor` with a graphical display. If a system picker is unavailable, use the path controls instead. The app uses OpenGL for the viewport; the software-window fallback needs Mesa with surfaceless EGL and OpenGL ES 3, which can run through llvmpipe.
- **Automation:** [use the native MCP server](mcp.md) for the same documents and offscreen PNG captures without a desktop. There is no server in the browser build.

```sh
isomap-editor --editor ruins.zip
isomap-editor --editor ruins.zip --token scout.png
isomap-editor --tuner scout.png
isomap-editor --mcp --root ./project
```

`--editor` is the default. With `--token`, choose a map with room for a test figure at cell `(5,5)`, measured from zero. This opens the map first and uses the companion as a sandbox token, not as a tile or background.

## Choose an import workflow

| What you have | How to open it | What to check before editing |
|---|---|---|
| A v1 or v2 `.zip` | Open the ZIP as a map. Try the [Arcane Library](https://foundry-isomap.mascarenhas.site/editor/?sample=library) or [Sci-Fi Dungeon](https://foundry-isomap.mascarenhas.site/editor/?sample=scifi). | Confirm the dimensions, tile projection and surface list. A failed import does not replace a working map. |
| A shared tilesheet | Open the PNG with its embedded `isomap.tileset` metadata or supply its companion JSON with the PNG. | Review grid cells or individual rectangles, anchors, wall sides and tags. Choose a new grid or append to a v2 palette. |
| Loose tile PNGs | Select or drop the PNGs together, optionally with one JSON manifest. On desktop you can select a folder. Bake the selection into shared sheets. | Unspecified tiles default to ground art. Give upright pieces a foot anchor and wall pieces the intended orientation. Resolve naming conflicts before appending. |
| Character PNGs for playtesting | Import one or more **token** sheets, select a sheet from the roster and place a test token. Use the Tuner first for an untagged PNG. | Check the facing and size on several tiles. The roster stays separate from the map ZIP. |

Import batches are limited to 256 files, 64 MiB per file and 128 MiB total. The [tileset reference](tileset-format.md) describes the companion file, including aliases for reusing one rectangle with more than one anchor. A tileset grid describes *source pixels*; a map grid describes *playable cells*.

The desktop file picker resolves the parent directory to its real path. Pick a regular file, not a symbolic link. Its filename must not start with a dot or contain `:` or `\`. The same filename rules apply to the typed path controls.

## Build a playable map

1. Start a blank v2 map or open an existing bundle. Choose the grid size and tile projection. For a conventional 2:1 diamond use `128 × 64` or `256 × 128` pixels. **Resizing the grid can crop terrain and art**; inspect the affected area before confirming a crop.
2. Choose a ground layer and a palette tile. Paint a stroke, draw a rectangle or fill a connected area. Undo applies to the whole stroke. Inspect a cell to distinguish overlapping layers and placements; hiding a layer for inspection does not erase its source tiles.
3. Set terrain and support elevations. A floor's signed elevation lifts it by `elevation × tileHeight` pixels. For a bridge, keep the lower floor, create a named `passUnder` deck and paint the raised floor there. Link the surfaces at a ladder or stair. A high platform does not by itself create a route up.
4. Put upright art on a separate layer. Choose the visible wall side, span, anchor and lighting probe for the drawing. **Add a wall segment separately** to block sight or movement. The visible height comes from the image above its anchor; changing a collision segment does not stretch that image.
5. Add doors with both leaf tiles and their initial state. For a feature such as a retractable bridge, gate the relevant placements and obstacles on the same feature, then add an on-map switch targeting that feature. Alternatively point a switch at an initially secret door. See the [map format](map-format.md) for the supported pairs and limits.
6. Position lights. `radius` is the outer reach; `bright` is the inner radius. For a beam narrower than 360°, `direction` is in degrees, with 0 looking along increasing grid Y and 90 toward decreasing X. `intensity: 0` extinguishes the light, including its halo. Preview with global lighting off so that the beam and shadows are visible.

A v1 bundle stays v1 until you explicitly upgrade it. Save a copy before upgrading. Resolve invalid identifiers or references indicated by validation. Upgrading is an undoable edit, not an automatic side effect of opening a map.

### Check movement, sight and dynamic state

Start in the GM overview. Place a test token on a valid support, then move it across an open area, into a blocked edge and between linked bands. A token's position is the top-left cell of its footprint; its sprite stands at the center. Elevation on the token adds a vertical offset above that support. A forced placement bypasses routing and does not establish that a path is walkable.

Select a test viewer and switch to sight mode. Check the viewing cone, the sight polygon and the illuminated area independently: an unobstructed line may end in darkness beyond the viewer's range. Try a carried light and open and close a door. Stacked surfaces share sight in the ground plane; switching the visible plane controls which deck art can occlude the lower floor. The preview does not model a second Foundry Level or another user's permissions.

Use a switch or a door control to change the **preview**. Reset the preview to return to the authored values. Use **Apply as initial** only if the next exported map should start in the tested state. Test figures and exploration are never written into the map. Foundry uses its own Scene grid distance, units, illumination and fog settings during play.

### Keyboard and pointer controls

| Action | Control |
|---|---|
| Open, save, new map | `Ctrl+O`, `Ctrl+S`, `Ctrl+N` |
| Desktop only: type an input path, type a new output path, quit | `Ctrl+Shift+O`, `Ctrl+Shift+S`, `Ctrl+Q` |
| Switch to Editor or Tuner | `Ctrl+1`, `Ctrl+2` |
| Undo, redo | `Ctrl+Z`, `Ctrl+Y` or `Ctrl+Shift+Z` |
| Fit map, zoom, pan | `F`, wheel, middle drag or hold `Space` and drag; `P` selects Pan |
| Paint, erase, rectangle, fill, inspect | `B`, `E`, `R`, `U`, `I` |
| Toggle grid, cutaway, sight mode or cycle planes | `G`, `C`, `V`, `N` |
| Place or move a test token | `T`, `M` |
| Select wall, door, light, switch or link | `W`, `D`, `L`, `X`, `J` |
| Layers, previous/next layer, reorder | `A`, `1` / `2`, `Shift+1` / `Shift+2` |
| Validate | `K` |
| Try a switch or door | `Alt` + click the control |
| Cancel the current gesture | `Escape` |

Use the on-screen controls if the browser reserves a shortcut. Finish typing in a field before using a tool shortcut. On a narrow display, open the panel you need and use the explicit pan and zoom controls to frame a cell.

**On desktop, use `Ctrl+Q` to quit with a check for unsaved work.** The operating system's window close button can close Studio without a prompt. The typed save path must be a new file; use the system picker to confirm replacing an existing file.

## Ground a character on the diamond

1. Open a tagged PNG or try [Kenney Adventurer](https://foundry-isomap.mascarenhas.site/tuner/?sample=kenney). With an untagged PNG, compare the suggested grids against the source. A confidence score describes the spacing of the pixels, not the intended actions. Confirm a candidate or enter the frame size yourself before exporting.
2. Check row and column counts, **left/top margin** and **horizontal/vertical gap**. Follow the last frame as well as the first. A wrong gap accumulates an error with every column. Blank frames, cut-off feet and inconsistent baselines warrant inspection before you adjust scale.
3. Put the foot anchor on the ground crosshair. If the character floats, move the art down: a three-pixel downward offset changes anchor `[16,44]` to `[16,41]`. This is one anchor for the sheet. A jump in only one frame may require fixing the source illustration.
4. Choose a nominal tile width and test the scale at several footprints. A smaller `tile_size` makes the same character **larger** on a given map. Changing the preview tile width or footprint alone does not edit the PNG.
5. Label the facing rows in source order. Scrub each animation using its zero-based starting column, frame count, FPS and loop setting. Compare the turntable, contact strip and previous alignment. Try the edited character on the map before saving.
6. Validate and export the PNG. Studio changes the embedded `isomap` metadata, not the image pixels. Keep that PNG intact: an optimizer that strips text chunks will discard the adjustment.

For exact field names, ranges and animation fallback rules, see the [spritesheet format](spritesheet-format.md).

## Export for the target module

The **current** profile targets Isometric Maps **0.4.0**. Select **0.3.4** when preparing files for an older game. That version ignores map-light `optics`, so validation warns that the light may appear round or brighter than expected. A sheet with explicit `frameGrid` margins or gutters would sample the wrong pixels in 0.3.4: export is blocked under that profile. Use a tightly packed source or update the module.

Reopen the exported files and verify a doorway, a sightline and the standing pose. To use them in Foundry, put the map ZIP in the viewed Level's background with a leading `#` and assign the PNG as the token's isometric spritesheet. The ZIP contains the map and its own assets; keep the token PNG available separately.
