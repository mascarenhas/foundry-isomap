# Isometric Studio MCP reference

The Linux `isomap-editor` executable exposes 23 Model Context Protocol tools over standard input and output. Each process owns one workspace. It does not open a desktop window, start an HTTP server, connect to Foundry or join a game. Capture opens a surfaceless Mesa EGL device on demand. The editor and Tuner in a browser do not contain this server.

## Start the server

Use Linux 5.6 or later. Studio uses `openat2` to keep file access inside the chosen directory.

Run `isomap-editor --mcp --root ./project` from the directory containing an existing `project` folder. `isomap-editor mcp` is equivalent to `isomap-editor --mcp`. Without `--root`, the root is the process working directory. Here is a client configuration for an executable on `PATH`; change the directory to your project location:

```json
{
  "mcpServers": {
    "isometric-studio": {
      "command": "isomap-editor",
      "args": ["--mcp", "--root", "./project"]
    }
  }
}
```

Use a dedicated root containing only files the client should be able to read. Tool paths are relative to this root. Absolute paths, parent traversal, dot-directories, URLs, directories as input files, pipes and **all symlinks**, even those pointing back inside the root, are refused. Create output directories before using them. Map output must end in `.zip`; sheets and captures in `.png`. Writes use a temporary sibling followed by atomic rename. An existing file requires `overwrite:true`.

Opening a map or sheet replaces only that document. A dirty document requires `discardDirty:true`. Export acknowledges the save only after a successful file write. Unsaved state, token imports, camera, test tokens and movement history disappear when the process exits.

## Transport

Exchange one UTF-8 JSON-RPC 2.0 object per line. Blank and whitespace-only lines are ignored. Use distinct string or integer request IDs. Send `initialize`, wait for its response, then send `notifications/initialized`. `tools/list` returns the complete input schemas. The server accepts `2025-11-25`, `2025-06-18` and `2025-03-26`; for another proposed version it responds with its preferred `2025-11-25`.

```jsonl
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"map-client","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"session","arguments":{}}}
```

The first content block is JSON text. For tool failures inspect `result.isError` and the returned `issues` (`severity`, `code`, `path`, `message`), not only the JSON-RPC status. For a capture the next block normally contains a base64 `image/png`. Bad JSON, malformed requests, unsupported methods and invalid RPC parameters use protocol errors. The server also accepts `ping` and cancellation of pending requests via `notifications/cancelled` with `requestId`. EOF ends the process; diagnostics go to stderr.

- Maximum input line: 4 MiB. Maximum reply: 16 MiB. Page large collections rather than fetching the entire source.
- Import at most 256 files, 64 MiB each, 128 MiB per batch. `files` means a list of paths, not base64 payloads.
- Coordinates, rows, columns, layer indices and animation frames in tool arguments are zero-based. A rectangle is `[x,y,width,height]` with positive counts. Positions on a map are in cells, not screen pixels.
- Group related changes in one `ops` array. An invalid operation rejects the transaction. Where accepted, pass the last observed `ifRevision` to reject changes based on an outdated document. History is bounded; a new edit after undo discards the redo branch.

## Map and sandbox tools

Arguments marked `?` are optional. All examples below show the `arguments` object of a `tools/call`, not another protocol.

| Tool | Arguments and effect |
|---|---|
| `map_open` | `path`, `discardDirty?`, `repair?` — load a v1 or v2 map. `repair` is an explicit edit list applied to a draft before validation, not a permission to ignore errors. |
| `map_new` | `cols`, `rows`, `name?`, `tileWidth?`, `tileHeight?`, `terrain?`, `discardDirty?` — create a v2 map with empty ground and upright layers. |
| `map_tileset` | `png`, `metadata?`, `target?`, `grid?`, `name?`, `terrain?`, `tileWidth?`, `tileHeight?`, `prefix?`, `discardDirty?` — import shared art. The PNG can carry embedded metadata; otherwise supply a companion JSON path. |
| `map_bake` | `files`, `metadata?`, `target?`, `grid?`, `name?`, `terrain?`, `tileWidth?`, `tileHeight?`, `prefix?`, `discardDirty?` — bake individual tiles into shared PNG sheets. For either import, `target` is `new` or `append`; `grid` sets the new map's `cols` and `rows`. |
| `map_inspect` | `section?`, `id?`, `index?`, `layer?`, `rect?`, `offset?`, `limit?` — summary, source or a page of records. Default page size 100, maximum 1,000. |
| `map_edit` | `ops`, `ifRevision?` — commit one map transaction. See the operation families below. |
| `map_pick` | `x`, `y`, `surface?`, `layer?` — return terrain, support height, placement indices, nearby geometry and controls. |
| `map_validate` | `compatibility?`, `from?` — check the format, art and geometry. Supply `{x,y,surface}` in `from` for reachability checks. |
| `map_export` | `out`, `overwrite?`, `compatibility?` — write a validated map ZIP, including its local assets. |
| `token_import` | `files`, `names?`, `replace?` — register tagged token PNGs by filename stem or matching list of IDs. A raw PNG must first be confirmed in Tuner. |
| `token_edit` | `ops`, `ifRevision?` — add, update, remove, move, turn, step or traverse with test tokens. Returns the evaluated positions, routes and viewer result. |
| `map_preview` | `view?`, `doors?`, `features?`, `switch?`, `reset?`, `applyInitial?`, `advanceSeconds?`, `explore?` — preview current door and feature overrides, lighting, viewer and movement. `switch` is the authored switch ID. `reset:true` clears overrides. Only `applyInitial:true` turns them into map edits. |
| `map_capture` | `view?`, `region?`, `out?`, `inline?`, `overwrite?` — capture the current sandbox. `region` fits a rectangle in map cells; view overrides apply only to this capture. |

### Map edits and inspection

`map_inspect.section` selects `summary`, `source`, `cells`, `tiles`, `palette`, `layers`, `placements`, `surfaces`, `walls`, `doors`, `lights`, `features`, `switches`, `cellOverrides`, `links`, `tokens`, `preview`, `assets` or `history`. Use `layer` for placements. Asset summaries give names, byte counts and whether a tile references the file. Unused attachments are preserved on export unless explicitly removed.

Each `map_edit.ops` entry has an `op`:

- `properties` sets map fields via `set` and optional `unset`. `resize` takes `cols`, `rows` and optional `crop`; `upgrade` converts v1 to v2, optionally with `renames`.
- `paint`, `erase`, `fill` and `rect` target `layer` and the applicable `at`, `points` or `rect`. Use a tile ID and optional placement properties for new art. `terrain` and `elevation` take `rect`, `value` and the target `surface` or `layer` as appropriate.
- `add`, `update`, `delete`, `duplicate`, `rename` and `reorder` address a `collection` with the appropriate `id` or `index`. Add with `value`; update with `set` and optional `unset`; rename or reorder with `to`. Collections include `tiles`, `features`, `layers`, `placements`, `walls`, `doors`, `lights`, `links`, `cellOverrides`, `switches` and `surfaces`. The `assets` collection permits explicit deletion of an unreferenced attachment only. See the [map](map-format.md) and [tileset](tileset-format.md) references for record layouts.

For example, with `floor` already in the palette and a ground layer at index 0:

```json
{
  "ops": [
    {"op":"paint","layer":0,"tile":"floor","points":[[2,3],[5,3]]},
    {"op":"add","collection":"lights","value":{"x":3,"y":3,"radius":5,"color":[1,0.7,0.4],"optics":{"bright":2,"intensity":1,"angle":70,"direction":270}}}
  ]
}
```

### Token and camera arguments

A `token_edit` operation has an `id` and an `op`. Use `add` or `update` with a `value` object. `x,y` locate the footprint's **top-left** cell. `width,height` are whole cells, `elevation` is an offset above the support, and `rotation` is in degrees, with 0 toward increasing Y and 270 toward increasing X. Set `sheet` to an imported ID. Other fields include `surface`, `action`, `animation`, `selected`, `dead`, `sight:{range,angle}` and `light:{radius,bright,angle,color,intensity,flicker}`. Ranges and radii use cells; light color is a linear RGB triple.

Use `move` with `x,y` and optional `surface`, `action`, `force`; `step` with `dx,dy`; `traverse` with a linked `surface`; `turn` with either `rotation` or signed `steps`; or `remove`. Movement actions are `walk`, `fly`, `swim`, `jump`, `blink` and `semi-ghost`. A forced placement does not prove a valid route. Use `advanceSeconds` to sample a walk after the initial frame.

```json
{"ops":[{"op":"add","id":"guide","value":{"sheet":"scout","x":3,"y":3,"rotation":270,"sight":{"range":6,"angle":90}}}]}
```

`map_preview.view` and `map_capture.view` accept `width`, `height`, `fit`, `center:[x,y]`, `zoom`, `plane`, `cutaway`, `mode`, `viewer`, `globalLight`, `darkness`, `sky`, `flicker`, `time`, `overlays` and `hiddenLayers`. `plane` is `top`, `base` or a named surface. Use `mode:"sight"` with a test-token `viewer`, or `mode:"gm"` for an overview. Overlay names are `grid`, `walls`, `doors`, `lights`, `links`, `switches`, `terrain`, `sight` and `selection`. Use `doors` and `features` in `map_preview` as ID-to-state and ID-to-boolean objects. They are not part of `view`.

## Spritesheet tools

| Tool | Arguments and effect |
|---|---|
| `sheet_open` | `path` or library `id`, `discardDirty?` — open one PNG. Raw art gets a proposed, unconfirmed layout. |
| `sheet_detect` | `threshold?`, `candidateCount?` — return up to three candidate grids, confidence and metadata without committing a guess. |
| `sheet_inspect` | `section?` (`summary`, `metadata`, `grid`, `bounds`, `animations`, `history`), `row?`, `column?`, `offset?`, `limit?`, `tileWidth?`, `footprint?` — inspect frame data, bounds or baseline variation. |
| `sheet_edit` | `patch?`, `remove?`, `offset?`, `scale?`, `heightTiles?`, `row?`, `column?`, `candidate?`, `ifRevision?` — commit metadata. Confirm a raw proposal with `candidate:0` or set `patch.frame` manually. |
| `sheet_validate` | `tileWidth?`, `footprint?`, `compatibility?` — preflight the packed grid and target module. |
| `sheet_preview` | `view?`, `advanceSeconds?` — select a pose, scrub or advance the preview clock. |
| `sheet_capture` | `view?`, `out?`, `inline?`, `overwrite?` — render one pose or a contact strip. |
| `sheet_export` | `out`, `overwrite?`, `compatibility?`, `registerAs?` — write metadata without re-encoding image pixels. Optional library registration takes effect only after the file is saved. |

`sheet_preview.view` and `sheet_capture.view` accept `width`, `height`, `tileWidth`, `footprint` (1, 2 or 3), `zoom`, `background` (`dark`, `black`, `light` or `white`), `animation`, `frame`, `facing`, `play`, `speed`, `turntable`, `contact`, `guides` and `compare`. Frame 0 is the **first frame in the selected animation**, not necessarily column 0 of the PNG. `compare` places the previous reference pose behind the current sprite when comparable. A contact strip displays the authored facing rows.

Use `offset:[dx,dy]` to move art right or down in source pixels. Use a positive `scale` multiplier, an approximate `heightTiles` based on opaque bounds, or a `tile_size` patch, not conflicting scale settings together. See the [spritesheet reference](spritesheet-format.md) for the full metadata schema. For both document types, `compatibility:"current"` targets module 0.4.0; `"0.3.4"` warns about `optics` and blocks `frameGrid` export.

## Workspace tools

| Tool | Arguments and effect |
|---|---|
| `history` | `target` (`map`, `sandbox` or `sheet`), `op` (`undo` or `redo`), `count?` — default 1. |
| `session` | `mode?` (`editor` or `tuner`), `reset?` (`map`, `sandbox`, `sheet` or `all`), `discardDirty?` — switch modes, reset a selected document or inspect the workspace. |

## Capture limits and example workflow

The default capture size is `1280 × 800`. Each side must be 64–4096 pixels. The total is limited to **8,388,608 pixels**. Above **2,097,152 pixels** pass `out` and `inline:false`; otherwise the PNG can be returned inline. Captures use the same map, lighting and token art as Studio. They exclude desktop controls and do not change the active camera.

After initialization, with `ruins.zip` and a tagged `scout.png` under the chosen root, these requests align the character, register the saved result, preview the viewer's sight and write a large capture:

```jsonl
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"map_open","arguments":{"path":"ruins.zip"}}}
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"sheet_open","arguments":{"path":"scout.png"}}}
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"sheet_edit","arguments":{"offset":[0,3]}}}
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"sheet_export","arguments":{"out":"grounded.png","registerAs":"scout"}}}
{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"token_edit","arguments":{"ops":[{"op":"add","id":"guide","value":{"x":3,"y":3,"sheet":"scout","sight":{"range":6,"angle":90}}}]}}}
{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"map_capture","arguments":{"view":{"mode":"sight","viewer":"guide","width":2048,"height":1536,"overlays":["sight"]},"out":"sight.png","inline":false}}}
```
