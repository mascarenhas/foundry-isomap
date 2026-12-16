# Isomap MCP Server Reference

The Linux `isomap-editor` executable includes a built-in **Model Context Protocol (MCP)** server (`serverInfo.version = "0.6.0"`) over standard input and output exposing **24 tools** for both v2 isometric maps, standalone tilesets, and token spritesheets. Each process owns one workspace (`Session` for maps/sandbox + `SheetSession` for token spritesheets). It never opens a desktop window, never binds a network port, and never connects to Foundry. Offscreen PNG captures initialize a surfaceless Mesa EGL device lazily on first call. Browser builds (`map-editor.wasm.bin`, `token-editor.wasm.bin`) and `isomap-token-editor` do not contain the MCP server.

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

Use a dedicated `--root` folder containing only files the client should read or write. All tool paths are relative to `--root`. Absolute paths, `..` parent traversal, dot-directories, URLs, directories as input files, pipes, and **all symlinks** (even symlinks targeting files inside `--root`) are refused. Create output directories before exporting. Map exports must end in **`.isomap.webp`**; tileset and token spritesheet exports in **`.webp`** (never `.isomap.webp`); offscreen captures remain **`.png`**. Writes use an atomic same-directory temp rename and require `overwrite: true` to replace an existing file.

Opening a map or sheet replaces only that document (`discardDirty: true` required if unsaved edits exist). Map and sheet exports clear dirty state only after the file write succeeds (`tileset_export` never marks the map clean). Unsaved state, sandbox tokens, camera state, and undo history vanish when the process exits.

> **Legacy v1 maps:** `map_open` edits `version: 2` bundles exclusively and returns a structured `v1_unsupported` error on a `version: 1` bundle (whether `.zip` or `.isomap.webp`). Convert v1 maps first on the CLI with `isomap-editor --upgrade-v1 [--rename old=new] <input.zip|input.isomap.webp> <output.isomap.webp>` (or `tools/upgrade_v1_map.titan`).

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

## Map and sandbox tools (14 tools)

Arguments marked `?` are optional. Encoding options (`quality` `1..100`, default `90` with lossless alpha; `lossless` boolean) are accepted on `map_bake` (which always packs and encodes new WebP sheets, even from loose `.webp` inputs) and on non-WebP import calls (`map_open` on a legacy `.zip`, `map_tileset` on a legacy `.png`, and `sheet_open` on a legacy `.png`); passing them to `map_open`, `map_tileset`, or `sheet_open` for an input that is already WebP returns `invalid_argument`, because imported WebP pixels are stored verbatim and never re-encoded on export.

| Tool | Arguments and effect |
|---|---|
| `map_open` | `path`, `discardDirty?`, `repair?`, `quality?`, `lossless?` — load a `version: 2` map bundle (`.isomap.webp` or legacy `.zip`; legacy `.zip` bundles encode to WebP once on open and start dirty). Runs deterministic baseline reconciliation, free-wall adoption, and `studio.tileDefaults` materialization with `map.json` > embedded `ISOT` / legacy `tEXt` `isomap.tileset` > inference precedence. `repair` applies an explicit edit list before validation. Rejects v1 bundles with `v1_unsupported`. |
| `map_new` | `cols`, `rows`, `name?`, `tileWidth?`, `tileHeight?`, `terrain?`, `discardDirty?` — create a `version: 2` map with empty ground and upright layers. |
| `map_tileset` | `png`, `metadata?`, `target?`, `grid?`, `name?`, `terrain?`, `tileWidth?`, `tileHeight?`, `prefix?`, `discardDirty?`, `quality?`, `lossless?` — import a shared `.webp` or legacy `.png` tilesheet (reading embedded `ISOT` / `isomap.tileset` v1/v2 or a companion JSON). Existing `.webp` tilesets are stored verbatim without re-encoding. `target` is `new` or `append`. |
| `map_bake` | `files`, `metadata?`, `target?`, `grid?`, `name?`, `terrain?`, `tileWidth?`, `tileHeight?`, `prefix?`, `discardDirty?`, `quality?`, `lossless?` — bake individual loose tile images (`.webp` or `.png`) once into shared WebP tilesheets (`prefix-%04d.webp`). |
| `map_inspect` | `section?`, `id?`, `index?`, `layer?`, `rect?`, `offset?`, `limit?`, `summary?`, `cols?`, `rows?`, `tile?`, `surface?`, `x?`, `y?`, `elevation?`, `snap?`, `state?`, `hiddenLayers?`, `hiddenDecks?`, `flipX?`, `replace?`, `feature?`, `invertFeature?` — summary, source, a page of records (default limit `100`, max `1,000`), `layers` with `summary: true`, `resizeImpact`, or `landing` previews. |
| `map_edit` | `ops`, `ifRevision?` — commit one atomic v2 map transaction (supports document, brush, cell-elevation, semantic v2, selection, and collection ops listed below). |
| `map_pick` | `x`, `y`, `surface?`, `layer?`, `hiddenLayers?`, `hiddenDecks?` — return terrain, support elevation, placement indices, top-to-bottom cell `stack`, other occupied `decks` counts, nearby geometry, and controls at a cell. |
| `map_validate` | `from?` — validate schema, assets, ground painter's order (`painter_order`), unlinked toggles (`unlinked_toggle`), active light budget (`> 64` lights), links, overrides, and switches. Pass `{x, y, surface}` in `from` for reachability checks. |
| `map_export` | `out`, `overwrite?` — write a validated deterministic v2 `.isomap.webp` map bundle (splicing only `ISOM` when sheet entries are unchanged). Returns `{out, revision, bytes, sha256, spliced}`. Accepts no encoding options. |
| `tileset_export` | `out`, `overwrite?`, `sheet?` — extract a standalone reusable `.webp` tileset (normalized v2 `ISOT` with no `image` field, zero pixel re-encoding) from the open map. `out` must end in `.webp` (not `.isomap.webp`). `sheet` selects the nested entry path and is required when the map contains multiple image entries (errors list the available candidates). Never marks the map clean. |
| `token_import` | `files`, `names?`, `replace?` — register tagged token sheets (`.webp` or legacy `.png`) into the sandbox token library. Raw untagged images must first be confirmed via `sheet_edit`. |
| `token_edit` | `ops`, `ifRevision?` — `add`, `spawn`, `update`, `remove`, `move`, `step`, `traverse`, or `turn` sandbox tokens; returns evaluated positions, routes, and viewer state. |
| `map_preview` | `view?`, `doors?`, `features?`, `switch?`, `reset?`, `applyInitial?`, `advanceSeconds?`, `explore?` — preview door/feature/switch state, lighting, sight, and movement. Only `applyInitial: true` commits tested overrides into the map. |
| `map_capture` | `view?`, `region?`, `out?`, `inline?`, `overwrite?` — render an offscreen GPU PNG of the map sandbox. `region` fits a cell rectangle `[x, y, w, h]`. |

### Map inspection and edit operations

`map_inspect.section` accepts `summary` (including `owned`, `toggles`, `placements`, and `decks`), `source`, `cells`, `tiles`, `palette`, `tileDefaults`, `owned`, `toggles`, `layers` (pass `summary: true` for per-layer kind/deck/elevation/gate/foreign rows), `placements`, `surfaces` (includes per-deck counts with `foreignStored` reported separately from `objects`/`foreign` and free-item counts for `walls`/`lights`/`switches`, plus `elevation` and `definingLayer`), `walls`, `doors`, `lights`, `features`, `switches`, `cellOverrides`, `links`, `tokens`, `preview`, `assets`, `history`, `resizeImpact` (`cols`, `rows` — counts tiles, walls, clipped walls, doors, lights, links, switches, overrides, toggles, and walkable cells removed by shrinking), or `landing` (`tile`, `x`, `y`, optional `surface`, `elevation`, `snap`, `layer`, `state`, `hiddenLayers`, `hiddenDecks`, `flipX`, `replace`, `feature`, `invertFeature` — previews where `paint_semantic` lands).

Each entry in `map_edit.ops` specifies an `"op"`:

- **Document & layout ops:**
  - `properties` (`set`, optional `unset`) updates top-level map or `studio` metadata.
  - `resize` (`cols`, `rows`, optional `crop`, `fill`) changes grid dimensions (`crop: true` confirms shrinking away content and prunes/clips out-of-bounds geometry; `fill` sets the terrain code for newly added Base cells).
  - `normalize_layer_order` (optional `layer` index; omits to normalize all non-additive ground layers) stably sorts ground tiles into canonical `(x + y, y, x)` painter's order.
- **Direct painting, cell elevation & terrain ops:**
  - `paint`, `erase`, `fill`, `rect` (`layer`, `tile`, and `at` | `points` | `rect` | `cells`). On non-additive ground layers, `paint` inserts newly placed tiles in canonical `(x + y, y, x)` order without reordering pre-existing entries.
  - `terrain`, `elevation` (`at` | `points` | `rect` | `cells`, `value`, target `surface` or `layer`, optional `state`, `exceptLayers`, `exceptDecks`; `terrain` also accepts `fill` and `skipUnsupported`).
  - `elevate` (`at` | `rect` | `cells`, `delta` | `value`, optional `surface`, `scope`: `"support"` | `"ground"` | `"cell"`, `state`, `exceptLayers`, `exceptDecks`): adjusts or sets elevation for floor supports, all ground layers, or every tile and object in the targeted cells while respecting hidden layers/decks.
  - `clear_cells` (`at` | `rect` | `cells`, optional `surface`, `scope`: `"ground"` | `"cell"`, `exceptLayers`, `exceptDecks`): removes ground tiles or full cell contents on a deck without touching hidden layers/decks.
  - `move_placement` (`layer`, `index`, `to`, optional `exceptLayers`, `exceptDecks`): moves one placement (or both halves of a linked toggle) to another compatible layer on the same deck while preserving effective terrain.
- **Semantic v2 authoring ops (`studio.owned` & `studio.toggles`):**
  - `paint_semantic` (`tile`, `at` | `rect` | `points` | `cells`, optional `fill`, `surface`, `elevation`, `snap`, `flipX`, `layer`, `replace`, `emitLights`, `feature`, `invertFeature`, `placement`, `state`, `exceptLayers`, `exceptDecks`): paints through the shared target-landing resolver using `studio.tileDefaults` (spawning owned wall/door/prop segments and attached lights, replacing coincident owned/adopted walls on the same edge).
  - `toggle_place` (`tile`, `at`, optional `surface`, `elevation`, `snap`, `flipX`, `layer`, `feature`, `inverted`, `switch`, `emitLights`, `state`, `exceptLayers`, `exceptDecks`) and `toggle_update` (`id`, optional `active`, `feature`, `inverted`, `switch`, `emitLights`): create or update a paired ON/OFF `studio.toggles` entity (`active` edits `features[id].active`, `switch` validates all `switches[]` invariants).
  - `move_selection` (`ids?`, `refs?`, `free?`, `dx`, `dy`, `exceptLayers?`, `exceptDecks?`), `clone_selection` (`ids?`, `refs?`, `free?`, `dx?`, `dy?`, `exceptLayers?`, `exceptDecks?`), `flip_selection` (`ids?`, `refs?`, `free?`, `exceptLayers?`, `exceptDecks?`), `set_surface_elevation` (`ids?`, `refs?`, `free?`, `surface?`, `elevation?: number | null`, `delta?`, `exceptLayers?`, `exceptDecks?`), and `delete_selection` (`ids?`, `refs?`, `free?`, `exceptLayers?`, `exceptDecks?`): address placements by `studioId` (`ids`) or `{layer, index}` (`refs`), and/or free objects via `free` (`{walls?, lights?, doors?, switches?, links?}` for `move_selection`, `clone_selection`, and `delete_selection`; `{walls?, lights?, doors?, switches?}` for `set_surface_elevation`; `{lights?, doors?}` for `flip_selection`; `free`-only selections are accepted on all five ops) to move, clone with fresh `studioId`s, mirror horizontally (`flipX` + mirrored wall side/span + light offset/direction), change deck/elevation (passing `elevation: null` resets to layer elevation), or delete parents together with all owned children and toggles atomically while respecting hidden masks.
  - `override_owned` (`id`, `wall?: {move?, sight?}`, `light?: {slot?, enabled?, radius?, color?, height?, offset?, flicker?, halo?, haloRadius?, optics?}`, `feature?`, `invertFeature?`), `reset_owned` (`id`), and `detach_light` (`id`, `slot?` | `lightId?`): apply per-instance deltas, reset back to `studio.tileDefaults`, or promote an attached light to a free light.
  - `feature_crud` (`action`: `"create"` | `"rename"` | `"toggle"` | `"delete"`, `id`, optional `to`, `active`, `label`, `gmOnly`): manage `features` while keeping references and linked toggles consistent.
- **Low-level collection ops:**
  - `add`, `update`, `delete`, `duplicate`, `rename`, `reorder` on `collection` (`tiles`, `features`, `layers`, `placements`, `walls`, `doors`, `lights`, `links`, `cellOverrides`, `switches`, `surfaces`, or deleting an unreferenced entry in `assets`).
  - For `surfaces` (walk-under decks, max 3 above `base`): `add` accepts `objects: true` to also create an upright layer; `delete` accepts `cascade: true` to remove the deck's layers and objects (otherwise rejects non-empty decks with `deck_not_empty`). For `layers`, `reorder` accepts either `to` (target index) or `swap` (exchange two indices).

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

`token_edit` items carry `id` and `op` (`add`, `spawn`, `update`, `remove`, `move`, `step`, `traverse`, `turn`). `spawn` (`id`, optional `near: [x, y]`, `surface`, `value`) places or relocates a test token on the nearest standable cell (returning `no_spawn` if no walkable floor exists). `x, y` locate the footprint's **top-left** cell; `width, height` are whole cells; `elevation` offsets vertically above support; `rotation` is in degrees (`0` toward `+Y`, `270` toward `+X`). Supported movement actions: `walk`, `fly`, `swim`, `jump`, `blink`, and `semi-ghost`.

`map_preview.view` and `map_capture.view` accept `width`, `height`, `fit`, `center: [x, y]`, `zoom`, `plane` (`top`, `base`, or named surface), `lower` (`show`, `dim`, or `hide` — controls how lower decks render when `plane` focuses a walk-under deck; default `show`), `gridElevation` (`-64..64`, height of the flat `"grid"` plane), `cutaway`, `mode` (`gm` or `sight`), `viewer`, `globalLight`, `darkness`, `sky`, `flicker`, `time`, `overlays` (`grid`, `grid_surface`, `walls`, `doors`, `lights`, `links`, `switches`, `toggles`, `terrain`, `sight`, `selection`), `hiddenLayers`, and `hiddenDecks`. Pass `doors` and `features` override maps at the top level of `map_preview`, not inside `view`.

## Spritesheet tools (8 tools)

| Tool | Arguments and effect |
|---|---|
| `sheet_open` | `path` or library `id`, `discardDirty?`, `quality?`, `lossless?` — open one `.webp` or legacy 8-bit `.png` spritesheet (legacy PNGs encode to WebP once on entry and start dirty). Raw sheets without `ISOS` / `isomap` metadata open with an unconfirmed auto-detected proposal. |
| `sheet_detect` | `threshold?`, `candidateCount?` — return up to three ranked grid candidates with confidence scores without committing edits. |
| `sheet_inspect` | `section?` (`summary`, `metadata`, `grid`, `bounds`, `animations`, `history`), `row?`, `column?`, `offset?`, `limit?`, `tileWidth?`, `footprint?` — inspect frame layout, `scaleFactor`, `opaqueHeight`, bounds, or baseline spread. |
| `sheet_edit` | `patch?`, `remove?`, `offset?`, `scale?`, `heightTiles?`, `autoFeet?`, `centerFeet?`, `resetScaleToFile?`, `resetToFile?`, `row?`, `column?`, `candidate?`, `ifRevision?` — commit metadata edits. Confirm raw art with `candidate: 0` or supply `patch.frame` manually. `resetToFile: true` restores the opened file's original metadata baseline alone. |
| `sheet_validate` | `tileWidth?`, `footprint?` — preflight frame bounds, anchor bounds, and `sheetfit` atlas packing limits. |
| `sheet_preview` | `view?`, `advanceSeconds?` — select animation, Foundry condition, facing, or advance playback/turntable/effect clocks. |
| `sheet_capture` | `view?`, `out?`, `inline?`, `overwrite?` — render one stage pose, bloodsplat preview, or multi-facing contact strip. |
| `sheet_export` | `out`, `overwrite?`, `registerAs?` — write a `.webp` spritesheet (splicing only `ISOS` on existing WebP files with zero pixel re-encoding; accepts no encoding options). Optional `registerAs` registers the saved `.webp` into the sandbox token library only after save succeeds. |

`sheet_preview.view` and `sheet_capture.view` accept `width`, `height`, `tileWidth`, `footprint` (`1`, `2`, or `3`), `zoom`, `background` (`dark`, `light`, `checker`, `black`, `white`), `animation`, `condition` (`normal`, `prone`, `unconscious`, `stunned`, `splat`, or a custom status key), `frame` (0-based within the active clip), `facing`, `play`, `speed`, `turntable`, `contact`, `guides`, and `compare`.

## Workspace tools (2 tools)

| Tool | Arguments and effect |
|---|---|
| `history` | `target` (`map`, `sandbox`, or `sheet`), `op` (`undo` or `redo`), `count?` (default `1`). |
| `session` | `mode?` (`editor`, `tokens`, or `tuner`), `reset?` (`map`, `sandbox`, `sheet`, or `all`), `discardDirty?` — inspect workspace state or reset a target document. |

## Capture limits and example workflow

Default capture dimensions: `1280 × 800`. Each side must be `64`–`4096` px, total pixels `<= 8,388,608`. Above `2,097,152` pixels, pass `out` with `inline: false`; smaller captures may return inline base64 PNGs. Captures exclude UI chrome and leave the active interactive camera unchanged.

```jsonl
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"map_open","arguments":{"path":"ruins.isomap.webp"}}}
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"sheet_open","arguments":{"path":"scout.webp"}}}
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"sheet_edit","arguments":{"offset":[0,3]}}}
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"sheet_export","arguments":{"out":"grounded.webp","registerAs":"scout"}}}
{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"tileset_export","arguments":{"out":"terrain.webp","sheet":"sheets/terrain.webp"}}}
{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"token_edit","arguments":{"ops":[{"op":"add","id":"guide","value":{"x":3,"y":3,"sheet":"scout","sight":{"range":6,"angle":90}}}]}}}
{"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"map_capture","arguments":{"view":{"mode":"sight","viewer":"guide","width":2048,"height":1536,"overlays":["sight"]},"out":"sight.png","inline":false}}}
```
