---
{"title":"Isometric Studio & CLI","description":"Guide and reference for Isometric Studio: browser WebAssembly Map Editor and Spritesheet Tuner, native Linux desktop isomap-editor CLI, four import workflows, and privacy guarantees.","reference":"studio.md"}
---

## One Studio, two targets

**Isometric Studio** compiles one shared Titan core into two targets with identical validation, projection, lighting, and rendering:

- **Browser WebAssembly:** Runs directly at [/editor/](/editor/) and [/tuner/](/tuner/) in any WebGL2 + JSPI Chromium browser with zero installation and zero server uploads.
- **Native Linux desktop & CLI:** A single executable, `isomap-editor`, providing both GUI modes and the built-in headless [MCP Server](/docs/mcp/):

```sh
isomap-editor                                       # Open Map Editor (default)
isomap-editor --editor ruins.zip                    # Open a v1/v2 map bundle directly
isomap-editor --editor ruins.zip --token scout.png  # Open map + preload sandbox token
isomap-editor --tuner scout.png                     # Open Spritesheet Tuner on a PNG
isomap-editor --mcp --root ./project                # Run headless MCP server (alias: mcp)
```

Switching between **Map Editor** and **Spritesheet Tuner** keeps your active map, active spritesheet, undo stacks, and live test sandbox intact in memory.

### Four map import workflows

1. **Open existing `.zip` bundle:** Load any v1 or v2 map bundle, edit layers, terrain, elevations, walls, doors, lights, features, switches, and links, validate, and export a deterministic `.zip`.
2. **Import shared tileset PNG + metadata:** Start a fresh v2 map (or append tiles) from a tilesheet PNG with embedded or companion [tileset metadata](/docs/tilesets/).
3. **Bake loose tile PNGs:** Drop individual tile PNGs plus optional metadata to pack them onto deterministic v2 tilesheets with 2 px gutters.
4. **Drop token spritesheets into the live sandbox:** Place tokens with `1 × 1` to `3 × 3` footprints, test A* routing, stacked `passUnder` decks, `Alt+Click` doors and GM switches, cutaway, shadows, and sightline visibility polygons offline—no Foundry server required.

### Privacy and compatibility

All file imports, tile baking, PNG `tEXt` rewrites, and `.zip` exports happen strictly inside your browser tab or local process. Nothing is uploaded, tracked, or stored on remote servers. Before exporting, validate against either `"current"` (`0.4.0+`) or `"0.3.4"` compatibility profiles to catch `lights[].optics` warnings or `frameGrid` blocks early. See [Keyboard and pointer controls](#keyboard-and-pointer-controls) below for every live shortcut (`Ctrl+1`/`Ctrl+2`, `F`, `B`/`E`/`R`/`U`/`I`, `G`/`C`/`V`/`N`, `T`/`M`, `W`/`D`/`L`/`X`/`J`, `K`, `Alt+Click`, `Escape`).

The full Studio & CLI reference follows below.
