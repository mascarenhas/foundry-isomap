# Switches, Light Optics, Self-Describing Tilesets & MCP Verification (`v0.3.4`–`v0.6.0`)

What changed for map authors after `v0.3.3`, how `scripts/compile_isomap_v2.py` supports each addition, and how to verify a bundle headlessly with the real editor. Schema authority: [`doc/map-format.md`](../../../../doc/map-format.md), [`doc/tileset-format.md`](../../../../doc/tileset-format.md), [`doc/studio.md`](../../../../doc/studio.md), [`doc/mcp.md`](../../../../doc/mcp.md).

| Module | Addition | Where you author it |
|---|---|---|
| `0.3.4` | In-world GM `switches[]`; `Alt` + click on doors and switches | `grid-plan.json` → `switches` |
| `0.4.0` | `lights[].optics` (bright radius, intensity, cone); Map Editor + MCP server | `grid-plan.json` → `lights[].optics` |
| `0.5.0` | Self-describing tileset PNGs (`tEXt` `isomap.tileset` v2), `studio.tileDefaults`, ground painter's order | `tile-manifest.json` → `tileset` blocks; emitted by the compiler |
| `0.6.0` | WebP bundles (`ISOM` + `ISOF`), standalone WebP sheets (`ISOT`), unchanged exports without pixel re-encoding | Compiler + `isomap-convert`; legacy ZIP/PNG imports remain supported |

---

## 1. In-world GM `switches[]` (Rule 10d)

A switch is a GM-only control on an existing cell. Holding `Alt` shows the markers; `Alt` + left-click on the marked cell uses one. It toggles a feature or reveals and re-conceals an authored secret door. It adds no tile, collision, or light: pair it with a lever, winch, or console prop so the GM can find it.

```json
"switches": [
  { "id": "winch_north", "x": 10, "y": 6, "feature": "bridge_north" },
  { "id": "panel_vent", "x": 8, "y": 5, "surface": "catwalk", "secretDoor": "vent_11" }
]
```

The compiler copies `switches` from the plan into `map.json` and enforces:

| Rule | Detail |
|---|---|
| Count | At most `256`. |
| `id` | Safe ASCII (`^[A-Za-z0-9_-]{1,64}$`, non-reserved), unique among switches. |
| Cell | Integer `x`, `y` inside the grid. `surface` defaults to `"base"` and must be a declared band. |
| Slot | No two switches on the same `(surface, x, y)`. |
| Target | Exactly one of `feature` (a declared feature it toggles, **not** a visibility gate) or `secretDoor` (the `id` of a door authored with `state: "secret"`). |
| Support | The cell can have support on that surface: `#`, `x`, or `~`. Never void `.` or pit `_`. On a deck, a `floor: true` deck tile must exist there. |
| Not covered | No active upper-deck support above the cell in the default feature state. A covered switch can only be used after the GM selects the lower plane. |
| No door collision | Not on a cell that hosts a door on the same surface: the switch takes the `Alt` + left-click, so the door could no longer be opened that way. Put it on the adjacent floor cell. |

The first six are engine parse errors. The last two are playability failures the Map Editor reports as warnings (`covered_switch`) or leaves silent; the compiler fails the build on both.

**Support and cover are resolved per feature state.** For each switch the validator takes every feature that gates a deck tile or a `cellOverrides` entry on that cell, tries each on/off combination, and resolves the cell the way the engine does: active supports first, then `cellOverrides` in declaration order, last active one wins.

| Result | Severity |
|---|---|
| No combination leaves `#`, `x` or `~` (for example a `#` cell with an ungated override to `_`) | error |
| Covered by an upper deck in the initial state | error |
| Unsupported in the initial state, supported in another (`inactive_switch`) | warning |
| Supported at first, unsupported in some state (the message names the state, and says so when the switch's own feature is the cause) | warning |
| Uncovered at first, covered once a gated deck turns on | warning |

A build is clean only at `0` warnings, so treat all five as failures unless the design calls for one and the cheat sheet says why.

Design notes:

- A switch that removes its own support (a lever standing on the bridge it retracts) strands itself. Stand the control on fixed ground.
- Players never see switches, but `map.json` is downloaded by every client. A switch hides a control, not a secret.
- `Alt` + left-click also opens and closes doors; `Alt` + right-click locks and unlocks as GM. In the Map Editor the same gesture toggles doors and switches in **Test Sight**, and is the eyedropper while editing.
- List every switch in the GM cheat sheet with its cell, target, and default state.

---

## 2. Point-light `optics` (module `0.4.0+`)

```json
{ "x": 7, "y": 5, "radius": 6, "color": [1, 0.8, 0.5], "height": 40,
  "optics": { "bright": 2, "intensity": 1.5, "angle": 90, "direction": 90 },
  "flicker": false, "halo": false }
```

| Field | Default | Range | Meaning |
|---|---|---|---|
| `bright` | `0` | `0..radius` | Inner full-bright radius in cells; the light then fades out to `radius`. |
| `intensity` | `1` | `0..16` | Linear gain on all three colour channels. `0` switches the light off, halo included. |
| `angle` | `360` | `(0, 360]` | Full cone opening in degrees. `360` ignores `direction`. |
| `direction` | `0` | any (mod 360) | Cone axis in **grid** coordinates. |

`direction` on screen:

| `direction` | Grid | Screen | Typical use |
|---|---|---|---|
| `0` | `+y` | down-left (SW) | Lamp on a back-right wall washing the room |
| `90` | `−x` | up-left (NW) | Beam toward the back-left wall |
| `180` | `−y` | up-right (NE) | Beam toward the back-right wall |
| `270` | `+x` | down-right (SE) | Lamp on a back-left wall washing the room |

- The field names are exactly these four. `rotation` and `attenuation` do not exist; the compiler warns on any unknown key because the engine silently ignores it.
- The compiler scales `lights[].height` for `2×` maps and passes `optics` through untouched: every optics field is in cells or degrees.
- A cone limits the lit area and the area that counts for token visibility. It never grants sight through walls, and the halo billboard is not a second beam.
- Clients older than `0.4.0` ignore `optics` and draw a plain 360° light. Update every client before relying on a cone or on `intensity: 0`.
- Use `bright` with a modest `radius` for hearths and braziers, and a `60..120` cone for windows, skylights, lantern slits, and spotlights. Directional lights still count toward the budget: stay at 30 map lights or fewer (the Map Editor warns above 64).
- Converting an overhead map: `extract_dd2vtt.py` maps Universal VTT `range` to `radius` and `intensity` to `optics.intensity`.

---

## 3. Self-describing tilesets (`studio.tileDefaults` + `ISOT` v2)

Every compiled bundle now carries its tile semantics twice, both ignored by the Foundry renderer:

- **`map.json` → `studio`**: `tileDefaults` (semantic defaults per tile) and `palette` (display hints), with `version: 2`, `elevationStep`, `gridDistance`, `gridUnits`, `nextId`. The Map Editor uses them for semantic painting and **Reset to tileset default**.
- **Each `sheets/*.webp`** has one `ISOT` chunk: a UTF-8 `foundry-isomap-tileset` v2 manifest listing that sheet's tiles with `rect`, `anchor`, `flipX`, and the same semantics, without self-`image` fields. The file in `build/sheets/` is byte-identical to its nested `ISOF` body in the `.isomap.webp`, so dropping `build/sheets/terrain.webp` into the Map Editor populates the palette with no dialog.

Pass `--no-tileset-metadata` to skip both.

A plan may carry its own `studio` object. Scalar keys (`gridDistance`, `gridUnits`, `elevationStep`, `preview`) replace the defaults. `studio.tileDefaults.<tile>` and `studio.palette.<tile>` are **final** tileset v2 values (light `height` already in sheet pixels): they merge over the inferred entry field by field and reach both `map.json` and the sheet's chunk. A palette entry's `label` (per language), `tags`, `category` and `role` are written to the tile default too, so a plan that only adds a `pt-BR` label under `studio.palette` keeps the `en` label and ships both in the standalone sheet; display hints such as `order` stay in `studio.palette`. Where both blocks set the same field, `tileDefaults` wins. An entry that names no runtime tile is dropped with a `[tileset]` note. Prefer `tileset` blocks in the manifest; use plan-level entries for a one-off fix to a single alias.

### What the compiler infers

Semantics come from how the plan uses each runtime tile:

| Usage in `grid-plan.json` | Emitted semantics |
|---|---|
| `doors[].tiles.closed` | `category: "door"`, `door: { pair, side, defaultState, move, sight, cutaway, twoSided }` from the doors that use it |
| `doors[].tiles.open` | `category: "door"`, `role: "openLeaf"` |
| Upright `wall-s/e/n/w`, bevel, or `wall-custom` | `category: "wall"`, `wall: { side, span?, twoSided, cutaway, move, sight }`. `move` and `sight` are copied from the `walls[]` segment lying under the art: solid `true/true`, window or grate `true/false`, railing `"walk"/false`, curtain `false/true`, no segment `false/false` |
| Upright `prop`, `pillar`, `corner-*`, `column-*` | `category: "prop"`, `prop: { piece, footprint, cutaway, move, sight: false }`; `move` is `true` when the prop stands on `x` cells |
| Ground layer | `category: "floor"`, `floor`, and `terrain` (the majority `cells` character under it, or the deck `terrain`) |
| Unused | Falls back to the manifest's `uprightKind` / `layer` |

### What you author

Add a `tileset` object to a base tile (inherited by all its runtime aliases) or to one `runtimeTileIndex` entry (wins). Each key replaces the inferred one; `wall`, `door`, `prop`, `label` and `toggle` merge field by field, at every level: inferred, then base tile, then alias. An alias that sets only `wall.cutaway` keeps the base tile's `move` and `sight`.

**Aliases face another way than their base tile**, so orientation never leaks from base to alias:

- `side` comes from how the plan places the alias, else from the alias's `uprightKind`; the base tile's `side` and `span` are ignored.
- A base `door.pair` (`door_x_open_S`) is renamed to the alias-facing sibling (`door_x_open_E`) when that tile exists; so are `toggle.off` and `toggle.on`.
- An inherited label gets the side appended in every language (`"Timber Wall (E)"`), unless the alias authors its own.

`--validate-only` then checks the result against the map: each door's closed-leaf default must have the door's own side and open leaf, and each wall tile's `side` must match how the map places it.

```json
{
  "id": "prop_brazier_lit",
  "group": "props-overlays",
  "sheet": "props",
  "tileset": {
    "label": { "en": "Lit Brazier", "pt-BR": "Braseiro Aceso" },
    "tags": ["light", "fire"],
    "prop": { "move": true },
    "lights": [
      { "offset": [0, 0], "height": 34, "radius": 6.0, "color": [1.0, 0.62, 0.25], "flicker": true,
        "optics": { "bright": 2.0 } }
    ]
  }
}
```

- **`label`** takes `en` and `pt-BR`. Without one the compiler derives an English label from the tile name and prints how many tiles lack `pt-BR`.
- **`tags`** feed palette search. Default: the manifest `category` and `layer`.
- **`lights[]`** attach a point light to the tile. Author `height` at `1×` like plan lights; the compiler scales it. Ranges: `radius` `(0, 10000]`, colour channels `[0, 16]`, `haloRadius` `(0, 100]`, plus optional `optics`.
- **`toggle`** pairs an OFF and an ON tile with per-state collision and lights (`off`, `on`, `defaultState`, `offState`, `onState`); mark the ON tile `role: "toggleOn"`.
- **Door pairs must share a sheet.** A door `pair` and a toggle's `off`/`on` are resolved inside one tileset. If the closed and open leaves sit on different sheets the sheet's chunk cannot carry the pair: the compiler writes the closed leaf as a plain wall there, prints a `[tileset]` note, and `--validate-only` raises a warning (`lost its 'door'`). Set the same `sheet` on both base tiles; never ship the downgrade.
- **Three things that look alike are different categories:** a flat decal is a `floor` tile with `floor: false` (ground layer, no support); a corner or column is a `prop` with `piece: "corner-s" | "corner-n" | "column-*"` (not a `wall` with a `side`); a walkable cover over a hole (slats, a hatch) is a `floor` with `terrain: "#"`, while the hole itself is `terrain: "_"`.
- Tileset `category` is one of `floor`, `wall`, `door`, `prop`, `light`; `wall.side` and `door.side` are `n e s w nw ne sw se custom` (`custom` needs a cell-relative `span`); `prop.piece` is `prop`, `pillar`, `corner-s`, `corner-n`, `column-top`, `column-left`, `column-right`; `footprint` is `1..16` per side.

`--validate-only` checks `studio` and every embedded chunk: vocabulary, ranges, door and toggle cross-references, each `rect` inside its sheet, and agreement with `map.json` tiles. `studio.palette` keys must name defined tiles (the editor rejects unknown ones).

The Map Editor may warn `anchor_outside` when importing a sheet whose alias anchors sit outside the crop (`anchorShift` linkers, `_halfB` floors). That is expected and non-blocking.

---

## 4. Ground painter's order `(x + y, y, x)`

The runtime draws ground tiles sorted stably by `(band, floor-before-decal, lift)` and keeps file order on ties, so file order decides which of two overlapping flats at the same lift draws on top. The Map Editor inserts painted tiles in `(x + y, y, x)` order and reports a `painter_order` warning when a non-additive ground layer has a tile listed after a tile that sits in front of it.

- The compiler stably sorts every ground layer whose `blend` is not `"additive"` by `(x + y, y, x)`. Tiles stacked on one cell keep their authored order.
- `--validate-only` counts inversions with the editor's own partial-order test and warns per layer. Row-major and column-major orders also pass.
- Consequence for art: skirts and thick slab edges overlap the tile behind them, never the tile in front. If a deck needs the opposite overlap, put the overlapping pieces on their own layer rather than fighting the order.

---

## 5. Headless verification with `isomap-editor --mcp`

`~/.local/titan/bin/isomap-editor --mcp --root <dir>` is a Model Context Protocol server over stdio: 24 tools, no window, no network port, no Foundry. It loads the bundle with the same codecs, validator, lighting, and GPU renderer as the module, so it is the authoritative check after the offline compiler. `scripts/verify_mcp.py` drives it.

```bash
# Open + validate (fail on any warning) + whole-map capture + two region captures
python3 scripts/verify_mcp.py map build/<slug>.isomap.webp --strict \
  --capture build/qc/full.png \
  --region 4,4,14,10:build/qc/gatehouse.png \
  --region 20,6,10,10:build/qc/hall_lit.png --overlays switches,doors,lights

# Judge authored lighting instead of full illumination
python3 scripts/verify_mcp.py map build/<slug>.isomap.webp --no-global-light --darkness 0.8 --capture build/qc/night.png

# Preview a feature and a door state without changing the file; view the lower plane
python3 scripts/verify_mcp.py map build/<slug>.isomap.webp --feature bridge_north=true --door gate=open \
  --plane base --capture build/qc/bridge_base.png

# Link reachability from a start cell (map_validate checks links only)
python3 scripts/verify_mcp.py map build/<slug>.isomap.webp --reach-from 12,8,base

# Real routes: place a test token and let the engine path it (walls, doors, steps, links, footprint)
python3 scripts/verify_mcp.py map build/<slug>.isomap.webp \
  --walk '2,8>20,9' --walk '!2,8>31,5' --walk '6,14>12,18@swim' --walk '12,18>15,18#2'
python3 scripts/verify_mcp.py map build/<slug>.isomap.webp --feature bridge_w_cut=true --walk '!12,18>15,18'

# What a token really sees
python3 scripts/verify_mcp.py map build/<slug>.isomap.webp --viewer 9,8 --mode sight --no-global-light --region 1,1,19,13:build/qc/r1_sight.png

# A self-describing sheet on its own
python3 scripts/verify_mcp.py tileset build/sheets/terrain.webp
```

| Step | Tool | Pass criteria |
|---|---|---|
| Load | `map_open` | No error; `tiles`, `walls`, `doors`, `lights`, `switches`, `surfaces` match the plan. `owned` > 0 shows wall art was adopted onto its collision segments. |
| Validate | `map_validate` | No `issues`. Codes to expect when something is wrong: `painter_order`, `unlinked_toggle`, `light_budget`, `no_support`, `blocked_link`, `unreachable`, `inactive_switch`, `covered_switch`. `--feature` / `--door` overrides are applied first, so this validates the previewed state. |
| Route | `token_edit` (`--walk`) | Every keyed route exists and every keyed barrier blocks, in the default state and in each feature state that changes it. `FROM>TO` must route; `!FROM>TO` must not. `@swim`, `@jump`, `@fly` pick the movement mode, `#2` a 2×2 footprint. A link does not pass a blocking wall: prove each one with a walk across it. |
| See | `token_edit` + `map_capture` (`--viewer`, `--mode sight`) | Areas meant to be hidden from each other stay hidden. Void cells do not block sight; only `sight: true` walls do. |
| Look | `map_capture` | Whole map with `fit`, then one region per keyed area. Check wall joins, door leaves, deck skirts over water, light colour and reach, and switch markers (`overlays: ["switches"]`). |
| Probe | `map_preview` | Toggle each feature and door once and capture again. Nothing is written unless `applyInitial` is set. |
| Tileset | `map_tileset` | Categories and door pairs match the manifest; only `anchor_outside` warnings. |
| Export | `map_export` | Two unchanged exports are byte-identical `.isomap.webp` files. The helper checks this before route probes or viewer edits. |
| Extract | `tileset_export` | Export `.webp`; pass the entry path in `sheet` when several sheets exist. The helper exports each sheet with the selector. |

`map_export`, `tileset_export`, and `sheet_export` never re-encode pixels or accept quality options. `map_capture` and `sheet_capture` remain PNG. The helper stages exports in a private temporary directory under the MCP root and removes it on completion.

Server rules that bite:

- Paths are relative to `--root`. Absolute paths, `..`, dot-directories, and **all symlinks** are refused. `verify_mcp.py` roots the server at the input file's folder and moves captures out afterwards.
- Captures are `64..4096` px per side and at most `8,388,608` px; above `2,097,152` px they must go to a file.
- `map_open` accepts `version: 2` only. Convert v1 with `isomap-editor --upgrade-v1 in.zip out.isomap.webp`.
- Linux 5.6+ only. The browser editor and `isomap-token-editor` have no MCP server.

Run it after every compile. Deploy to Foundry only when the compiler reports `0` errors and `0` warnings **and** `map_validate` reports no issues.
