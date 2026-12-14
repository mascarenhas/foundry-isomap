# Isomap MCP Server Reference

The Linux `isomap-editor` executable includes a built-in **Model Context Protocol (MCP)** server over standard input and output exposing **23 tools** for both v2 isometric maps and token spritesheets. Each process owns one workspace (`Session` for maps/sandbox + `SheetSession` for token spritesheets). It never opens a desktop window, never binds a network port, and never connects to Foundry. Offscreen PNG captures initialize a surfaceless Mesa EGL device lazily on first call. Browser builds (`map-editor.wasm.bin`, `token-editor.wasm.bin`) and `isomap-token-editor` do not contain the MCP server.

## Start the server

Requires Linux 5.6 or later (`openat2` + `RESOLVE_BENEATH` confines file access strictly inside `--root`).

Run `isomap-editor --mcp --root ./project` (or `isomap-editor mcp --root ./project`). Without `--root`, the server roots itself at the current working directory. Client configuration example:

```json
{
  "mcpServers": {
    "isomap-editor": {
      "command": "isomap-editor",
      "args": ["--mcp", "--root", "./project"]
    }
  }
}
```

Use a dedicated `--root` folder containing only files the client should read or write. All tool paths are relative to `--root`. Absolute paths, `..` parent traversal, dot-directories, URLs, directories as input files, pipes, and **all symlinks** (even symlinks targeting files inside `--root`) are refused. Create output directories before exporting. Map outputs must end in `.zip`; sheets and captures in `.png`. Writes use an atomic same-directory temp rename and require `overwrite: true` to replace an existing file.

Opening a map or sheet replaces only that document (`discardDirty: true` required if unsaved edits exist). Export clears dirty state only after the file write succeeds. Unsaved state, sandbox tokens, camera state, and undo history vanish when the process exits.

> **Legacy v1 maps:** `map_open` edits `version: 2` bundles exclusively and returns a structured `v1_unsupported` error on a `version: 1` archive. Convert v1 maps first on the CLI with `isomap-editor --upgrade-v1 [--rename old=new] input.zip output.zip` (or `tools/upgrade_v1_map.titan`).

## Transport

Exchange one UTF-8 JSON-RPC 2.0 object per line on stdout/stdin. Blank lines are ignored. Send `initialize`, wait for its reply, then send `notifications/initialized`. `tools/list` returns the complete JSON input schemas. Accepted protocol versions: `2025-11-25`, `2025-06-18`, and `2025-03-26` (other proposed versions receive `2025-11-25`).

```jsonl
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"map-client","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"session","arguments":{}}}
```

The first content block is JSON text. Inspect `result.isError` and the returned `issues` array (`severity`, `code`, `path`, `message`, optional `params`), not only the JSON-RPC status. Capture calls append a base64 `image/png` block when `inline` is not `false`. The server supports `ping` and request cancellation via `notifications/cancelled` (`requestId`). Diagnostics write to `stderr` so library output never corrupts protocol framing.

- Maximum input line: `4 MiB`. Maximum reply: `16 MiB` (page large collections via `offset`/`limit`).
- Import batch limits: at most `256` files, `64 MiB` per file, `128 MiB` total. `files` takes relative paths, never base64 payloads.
- Coordinates, rows, columns, layer indices, and animation frames are zero-based. Rectangles are `[x, y, width, height]` with positive sizes. Map positions are in cells.
- Group related edits in one `ops` array; any invalid op rejects the transaction atomically. Pass `ifRevision` to reject stale updates.

## Map and sandbox tools (13 tools)

Arguments marked `?` are optional.

| Tool | Arguments and effect |
|---|---|
| `map_open` | `path`, `discardDirty?`, `repair?` — load a `version: 2` map bundle (runs deterministic non-dirty baseline reconciliation and free-wall adoption). `repair` applies an explicit edit list before validation. Rejects v1 bundles with `v1_unsupported`. |
| `map_new` | `cols`, `rows`, `name?`, `tileWidth?`, `tileHeight?`, `terrain?`, `discardDirty?` — create a `version: 2` map with empty ground and upright layers. |
| `map_tileset` | `png`, `metadata?`, `target?`, `grid?`, `name?`, `terrain?`, `tileWidth?`, `tileHeight?`, `prefix?`, `discardDirty?` — import a shared tilesheet PNG (reading embedded `isomap.tileset` v1/v2 `tEXt`/`iTXt` or a companion JSON). `target` is `new` or `append`. |
| `map_bake` | `files`, `metadata?`, `target?`, `grid?`, `name?`, `terrain?`, `tileWidth?`, `tileHeight?`, `prefix?`, `discardDirty?` — bake individual loose tile PNGs into shared PNG sheets. |
| `map_inspect` | `section?`, `id?`, `index?`, `layer?`, `rect?`, `offset?`, `limit?` — summary, source, or a page of records (default limit `100`, max `1,000`). |
| `map_edit` | `ops`, `ifRevision?` — commit one atomic v2 map transaction (supports both low-level collection ops and semantic v2 ops listed below). |
| `map_pick` | `x`, `y`, `surface?`, `layer?` — return terrain, support elevation, placement indices, nearby geometry, and controls at a cell. |
| `map_validate` | `from?` — validate schema, assets, ground painter's order (`painter_order`), unlinked toggles (`unlinked_toggle`), active light budget (`> 64` lights), links, overrides, and switches. Pass `{x, y, surface}` in `from` for reachability checks. |
| `map_export` | `out`, `overwrite?` — write a validated deterministic v2 map `.zip` with its assets. |
| `token_import` | `files`, `names?`, `replace?` — register tagged token PNGs into the sandbox token library. Raw PNGs must first be confirmed via `sheet_edit`. |
| `token_edit` | `ops`, `ifRevision?` — `add`, `update`, `remove`, `move`, `step`, `traverse`, or `turn` sandbox tokens; returns evaluated positions, routes, and viewer state. |
| `map_preview` | `view?`, `doors?`, `features?`, `switch?`, `reset?`, `applyInitial?`, `advanceSeconds?`, `explore?` — preview door/feature/switch state, lighting, sight, and movement. Only `applyInitial: true` commits tested overrides into the map. |
| `map_capture` | `view?`, `region?`, `out?`, `inline?`, `overwrite?` — render an offscreen GPU PNG of the map sandbox. `region` fits a cell rectangle `[x, y, w, h]`. |

### Map inspection and edit operations

`map_inspect.section` accepts `summary` (including `owned` and `toggles` counts), `source`, `cells`, `tiles`, `palette`, `tileDefaults`, `owned`, `toggles`, `layers`, `placements`, `surfaces`, `walls`, `doors`, `lights`, `features`, `switches`, `cellOverrides`, `links`, `tokens`, `preview`, `assets`, or `history`.

Each entry in `map_edit.ops` specifies an `"op"`:

- **Document & layout ops:**
  - `properties` (`set`, optional `unset`) updates top-level map or `studio` metadata.
  - `resize` (`cols`, `rows`, optional `crop`) changes grid dimensions.
  - `normalize_layer_order` (optional `layer` index; omits to normalize all non-additive ground layers) stably sorts ground tiles into canonical `(x + y, y, x)` painter's order.
- **Direct painting & terrain ops:**
  - `paint`, `erase`, `fill`, `rect` (`layer`, `tile`, and `at` / `points` / `rect`). On non-additive ground layers, `paint` inserts newly placed tiles in canonical `(x + y, y, x)` order without reordering pre-existing entries.
  - `terrain`, `elevation` (`rect`, `value`, target `surface` or `layer`).
- **Semantic v2 authoring ops (`studio.owned` & `studio.toggles`):**
  - `paint_semantic` (`tile`, `at` | `rect` | `points`, optional `fill`, `surface`, `elevation`, `flipX`, `layer`, `replace`, `emitLights`, `feature`, `invertFeature`, `placement`): paints using `studio.tileDefaults` (spawning owned wall/door/prop segments and attached lights, replacing coincident owned/adopted walls on the same edge).
  - `toggle_place` (`tile`, `at`, optional `surface`, `elevation`, `flipX`, `layer`, `feature`, `inverted`, `switch`, `emitLights`) and `toggle_update` (`id`, optional `active`, `feature`, `inverted`, `switch`, `emitLights`): create or update a paired ON/OFF `studio.toggles` entity (`active` edits `features[id].active`, `switch` validates all `switches[]` invariants).
  - `move_selection` (`ids`, `dx`, `dy`), `clone_selection` (`ids`, `dx?`, `dy?`), `flip_selection` (`ids`), `set_surface_elevation` (`ids`, `surface?`, `elevation?`), and `delete_selection` (`ids`): move, clone with fresh `studioId`s, mirror horizontally (`flipX` + mirrored wall side/span + light offset/direction), change deck/elevation, or delete parents together with all owned children and toggles atomically.
  - `override_owned` (`id`, `wall?: {move?, sight?}`, `light?: {slot?, enabled?, radius?, color?, height?, offset?, flicker?, halo?, haloRadius?, optics?}`, `feature?`, `invertFeature?`), `reset_owned` (`id`), and `detach_light` (`id`, `slot?` | `lightId?`): apply per-instance deltas, reset back to `studio.tileDefaults`, or promote an attached light to a free light.
  - `feature_crud` (`action`: `"create"` | `"rename"` | `"toggle"` | `"delete"`, `id`, optional `to`, `active`, `label`, `gmOnly`): manage `features` while keeping references and linked toggles consistent.
- **Low-level collection ops:**
  - `add`, `update`, `delete`, `duplicate`, `rename`, `reorder` on `collection` (`tiles`, `features`, `layers`, `placements`, `walls`, `doors`, `lights`, `links`, `cellOverrides`, `switches`, `surfaces`, or deleting an unreferenced entry in `assets`).

Example atomic edit:

```json
{
  "ops": [
    {"op": "paint", "layer": 0, "tile": "floor", "points": [[2, 3], [5, 3]]},
    {"op": "add", "collection": "lights", "value": {"x": 3, "y": 3, "radius": 5, "color": [1, 0.7, 0.4], "optics": {"bright": 2, "intensity": 1, "angle": 70, "direction": 270}}}
  ]
}
```

### Token and camera arguments

`token_edit` items carry `id` and `op` (`add`, `update`, `remove`, `move`, `step`, `traverse`, `turn`). `x, y` locate the footprint's **top-left** cell; `width, height` are whole cells; `elevation` offsets vertically above support; `rotation` is in degrees (`0` toward `+Y`, `270` toward `+X`). Supported movement actions: `walk`, `fly`, `swim`, `jump`, `blink`, and `semi-ghost`.

`map_preview.view` and `map_capture.view` accept `width`, `height`, `fit`, `center: [x, y]`, `zoom`, `plane` (`top`, `base`, or named surface), `cutaway`, `mode` (`gm` or `sight`), `viewer`, `globalLight`, `darkness`, `sky`, `flicker`, `time`, `overlays` (`grid`, `walls`, `doors`, `lights`, `links`, `switches`, `terrain`, `sight`, `selection`), and `hiddenLayers`. Pass `doors` and `features` override maps at the top level of `map_preview`, not inside `view`.

## Spritesheet tools (8 tools)

| Tool | Arguments and effect |
|---|---|
| `sheet_open` | `path` or library `id`, `discardDirty?` — open one 8-bit PNG. Raw PNGs without an `isomap` chunk open with an unconfirmed auto-detected proposal. |
| `sheet_detect` | `threshold?`, `candidateCount?` — return up to three ranked grid candidates with confidence scores without committing edits. |
| `sheet_inspect` | `section?` (`summary`, `metadata`, `grid`, `bounds`, `animations`, `history`), `row?`, `column?`, `offset?`, `limit?`, `tileWidth?`, `footprint?` — inspect frame layout, `scaleFactor`, `opaqueHeight`, bounds, or baseline spread. |
| `sheet_edit` | `patch?`, `remove?`, `offset?`, `scale?`, `heightTiles?`, `autoFeet?`, `centerFeet?`, `resetScaleToFile?`, `resetToFile?`, `row?`, `column?`, `candidate?`, `ifRevision?` — commit metadata edits. Confirm raw art with `candidate: 0` or supply `patch.frame` manually. `resetToFile: true` restores the opened PNG's original metadata baseline alone. |
| `sheet_validate` | `tileWidth?`, `footprint?` — preflight frame bounds, anchor bounds, and `sheetfit` atlas packing limits. |
| `sheet_preview` | `view?`, `advanceSeconds?` — select animation, Foundry condition, facing, or advance playback/turntable/effect clocks. |
| `sheet_capture` | `view?`, `out?`, `inline?`, `overwrite?` — render one stage pose, bloodsplat preview, or multi-facing contact strip. |
| `sheet_export` | `out`, `overwrite?`, `registerAs?` — write updated `tEXt` `isomap` metadata losslessly without re-encoding image pixels. Optional `registerAs` registers the PNG into the sandbox token library only after save succeeds. |

`sheet_preview.view` and `sheet_capture.view` accept `width`, `height`, `tileWidth`, `footprint` (`1`, `2`, or `3`), `zoom`, `background` (`dark`, `light`, `checker`, `black`, `white`), `animation`, `condition` (`normal`, `prone`, `unconscious`, `stunned`, `splat`, or a custom status key), `frame` (0-based within the active clip), `facing`, `play`, `speed`, `turntable`, `contact`, `guides`, and `compare`.

## Workspace tools (2 tools)

| Tool | Arguments and effect |
|---|---|
| `history` | `target` (`map`, `sandbox`, or `sheet`), `op` (`undo` or `redo`), `count?` (default `1`). |
| `session` | `mode?` (`editor` or `tuner`), `reset?` (`map`, `sandbox`, `sheet`, or `all`), `discardDirty?` — inspect workspace state or reset a target document. |

## Capture limits and example workflow

Default capture dimensions: `1280 × 800`. Each side must be `64`–`4096` px, total pixels `<= 8,388,608`. Above `2,097,152` pixels, pass `out` with `inline: false`; smaller captures may return inline base64 PNGs. Captures exclude UI chrome and leave the active interactive camera unchanged.

```jsonl
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"map_open","arguments":{"path":"ruins.zip"}}}
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"sheet_open","arguments":{"path":"scout.png"}}}
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"sheet_edit","arguments":{"offset":[0,3]}}}
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"sheet_export","arguments":{"out":"grounded.png","registerAs":"scout"}}}
{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"token_edit","arguments":{"ops":[{"op":"add","id":"guide","value":{"x":3,"y":3,"sheet":"scout","sight":{"range":6,"angle":90}}}]}}}
{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"map_capture","arguments":{"view":{"mode":"sight","viewer":"guide","width":2048,"height":1536,"overlays":["sight"]},"out":"sight.png","inline":false}}}
```
