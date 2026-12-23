---
{"title":"User Guide","description":"Complete Foundry VTT V14 gameplay reference for Isometric Maps: controls, keybindings, diagonal movement, walk cancellation, lighting, doors, switches, spell templates, and limits."}
---

## Pointer controls

Click a token's artwork or any floor cell inside its footprint. Hovering outlines the entire footprint even during idle animation, and living tokens always take click priority over dead bloodsplats. Hold `Alt` in **Select** to target a door or GM switch behind a token.

| Input | Action |
|---|---|
| Left-click a token | Select it and draw a gold selection ring beneath it |
| `Shift` + left-click a token | Add or remove the token from the selection (non-GM players keep at least one owned token selected; never opens the Actor sheet) |
| Left-click empty floor | Gamemaster clears selection (non-GM players keep their selected token so the map never blanks out) |
| Left-click a movement tally pill (`15 ft ×`) | Reset that token's accumulated movement tally |
| Left-click a template pill (`15 ft ×`) | Delete that spell area template (GM: any; player: own only) |
| Double-click a token | Open its Actor sheet (requires *Limited* or higher Actor permission) |
| Right-click a token | Open or close the simplified Token HUD (owners and GM) |
| Left-drag a token | Preview its routed A* path and measured distance; release to walk there and add to its movement tally |
| `Ctrl` + left-drag a token | Preview a violet straight-line teleport to any valid floor cell (or stacked v2 surface on the active view plane); release to teleport, adding `0` to the movement tally |
| Right-click during a left-drag | Cancel the drag preview before releasing either button |
| `Alt` + left-click a door | Open or close an unlocked door; GMs can also unlock a locked door or reveal a secret door (`secret → closed`). Players cannot operate doors while paused |
| `Alt` + right-click a door | Lock or unlock a door (GM only) |
| `Alt` + left-click a switch tile | Toggle a v2 map feature or reveal/re-conceal its secret door (GM only) |
| Hold `X` + left-click | Place or move a shared marker ring without selecting tokens or toggling doors |
| Left-drag empty floor | Marquee-select visible tokens intersecting the box (`Shift` adds to selection; players select owned tokens only) |
| Right-drag or middle-drag anywhere | Pan the camera—even starting on a token or door—without changing selection or opening the HUD |
| Mouse wheel | Zoom smoothly toward the pointer |
| `Shift` + wheel / `Ctrl` + wheel | Rotate selected tokens by `45°` (`Shift`) or `15°` (`Ctrl`), persisted even with `lockRotation` enabled |
| Ruler tool: left-drag | Measure straight-line distance in the Scene's grid units (right-click, `Escape`, or switch tools to clear) |
| Template tools: left-drag | Place a Circle, Cone, or Line spell area template (hold `Shift` to snap origin to grid intersections; right-click a template to delete) |

---

## Keybindings

Every isometric keybinding is customizable under **Configure Controls → Isometric Maps**. When tokens are selected, movement keys route them along the isometric grid axes; with nothing selected, they pan the camera. Single cardinal presses wait **100 ms** so a staggered second orthogonal key combines cleanly into a diagonal step whenever the active diagonal rule permits diagonals. On standard non-isometric Scenes, all keys pass through to Foundry unchanged.

| Action | Default keys | Behavior |
|---|---|---|
| Step up-right (`-y`) | `ArrowUp`, `W`, `Numpad8` | Move toward screen upper-right |
| Step down-left (`+y`) | `ArrowDown`, `S`, `Numpad2` | Move toward screen lower-left |
| Step up-left (`-x`) | `ArrowLeft`, `A`, `Numpad4` | Move toward screen upper-left |
| Step down-right (`+x`) | `ArrowRight`, `D`, `Numpad6` | Move toward screen lower-right |
| Step diagonals | `Numpad7` / `9` / `1` / `3` | Move directly screen up, right, left, or down |
| Rotate facing CCW / CW | `Ctrl+ArrowLeft` / `Ctrl+ArrowRight` | Step one facing pose (`90°` for 4-dir sheets, `45°` for 8-dir sheets or pawns) and save, even with `lockRotation` |
| Cut tokens for teleport | `Ctrl+X` | Capture selected movable tokens on the viewed Level into the teleport buffer (dims to 65% without deleting; yields when text is selected) |
| Copy selected tokens | `Ctrl+C` | Copy selected tokens to Foundry's clipboard for duplication in formation (requires Create Tokens permission; yields when text is selected) |
| Place cut or copied tokens | `Ctrl+V` | Paste whichever of `Ctrl+X` or `Ctrl+C` ran last in rigid formation at the pointer, adding `0` to movement tallies (cuts move once; copies repeat and work across Scenes; yields when text is selected) |
| Point | Hold `X` | Show a shared pointing hand; click while holding `X` to drop a ring (`Ctrl+X` still cuts tokens) |
| Cancel | `Escape` | Cancel an active gesture, cancel an in-progress walk, close the Token HUD, hide a copy landing preview (keeping Foundry's clipboard), or clear a ruler, template tool, cut buffer, or marker |
| Fit whole map | `0`, `Home` | Fit the full map into the viewport |
| Reset movement tally | `M` | Clear movement tallies on controlled tokens (or all tokens for GM when none are selected) |

---

## Movement, routing, and facing

### Foundry V14 diagonal rules

Routing, keyboard chords, and distance measurements honor all seven `CONST.GRID_DIAGONALS` rules:

| Rule | Routing & stepping | Diagonal step cost |
|---|---|---|
| `EQUIDISTANT` | 8-way A* + obstacle-safe LOS smoothing | `1` cell |
| `EXACT` | 8-way A* + smoothing | `√2` cells |
| `APPROXIMATE` | 8-way A* + smoothing | `1.5` cells |
| `ALTERNATING_1` | 8-way 2-parity A* + smoothing | Alternating `1`, `2`, `1`, … cells |
| `ALTERNATING_2` | 8-way 2-parity A* + smoothing | Alternating `2`, `1`, `2`, … cells |
| `RECTILINEAR` | 4-way orthogonal only | Orthogonal only |
| `ILLEGAL` | 4-way orthogonal only | Orthogonal only |

Walls, movement-blocking doors, and void corners always block diagonal corner cuts. Normal walking may step diagonally past a single interior occupied prop (`x`) when the opposite orthogonal neighbor is walkable (`#` or `~`).

### Walk cancellation (`Escape`)

Press `Escape` while controlled tokens are still walking to undo their latest active step sequence. Earlier committed steps remain tallied. Sight and carried token light remain at the preceding committed step until arrival. Cancellation does not undo teleports, already finished walks, or system-triggered moves.

### Arrival posing and Combat Tracker

Tokens turn to face their travel direction while moving. After arriving:
- If both sight and carried light span `360°`, the token settles facing down-right (`se`, `270°`).
- During an active Combat encounter, an eligible combatant instead turns toward the centroid of its visible, undefeated opponents (neutral tokens consider all eligible combatants).
- Tokens with a narrower sight or light cone keep their travel direction.
- Manual rotation (`Ctrl+Arrow` or `Shift`/`Ctrl` + wheel) overrides arrival posing until the next move.

In Foundry's **Combat Tracker**, hovering a row outlines the token's isometric footprint, selecting or clicking **Pan To** centers the camera at the current zoom, and **Ping** briefly marks the token for viewers who can see it on their active surface without moving anyone's camera. Movement tallies clear automatically when a Combat advances a turn or round, or ends.

### Movement modes, semi-ghost, and v2 elevation

- **Semi-Ghost Movement** (`flags.foundry-isomap.semiGhost`, under Token **Appearance**): routes large tokens using a single anchor cell so they squeeze past interior props (`x`) and 1-cell doorways while staying blocked by walls, closed doors, and void. Overrides `fly` and `jump` collision rules.
- **Fly** (`movementAction: "fly"`): passes over interior props (`x`), water (`~`), open drops (`_`), and v2 low railings (`"move": "walk"`) while enforcing full footprint width against walls and doors.
- **Jump** (`movementAction: "jump"`): leaps over `x`, `_`, and `"walk"` railings onto `#` or `~` along an unobstructed line of sight.
- **Swim** (`movementAction: "swim"`): pays zero water penalty on v2 `~` cells (walking applies an internal `+8`-step routing preference toward dry paths without inflating measured distances) and prefers lower water on stacked cells.
- **Stacked v2 decks and vertical links:** Walking tokens climb height changes up to `maxStep` (default `0.5` cells) automatically and cross larger drops or stacked `passUnder` decks through authored `links[]` (stairs, ladders, lifts). Routes measure true 3D XYZ distance via Foundry V14 `BaseGrid#measurePath`. Use the top **Surface** bar to switch client-local visibility between **Top**, **Base**, and named decks; standing on a same-cell vertical link adds **Go: `<target>`** buttons directly to the bar.
- **Teleportation and token clipboard (`Ctrl+Drag`, `Ctrl+C`/`Ctrl+X`/`Ctrl+V`, or HUD `blink`):** XY teleports commit via Foundry V14 `TokenDocument#move` (or a single `Scene#moveTokens` call for a cut group) with `"blink"` and play a two-phase departure/arrival animation (using the sheet's `"teleport"` animation or a `0.22 s` fade fallback). Same-XY band transfers commit via `TokenDocument#update` / `updateEmbeddedDocuments` (`isomapMove: "transfer"`) with a smooth height shift.
  - **`Ctrl+C` / `Ctrl+V` duplication:** Copies controlled tokens to Foundry's native clipboard (requires Foundry's **Create Tokens** / `TOKEN_CREATE` permission, Assistant GM and up by default) and pastes copies in formation repeatedly and across Scenes with an empty movement tally (`moved` cleared), preserving linked/unlinked actor data, art, facing, hidden state, light, and sight.
  - **Last-wins, landing outlines, and group cut safety:** `Ctrl+V` places whichever of `Ctrl+C` or `Ctrl+X` ran last (a cut moves once; a copy persists across pastes and Scene switches). Hovering shows landing outlines in **green** (copy), **purple** (cut), or **red** with `"blocked"` when invalid, without revealing unexplored floor to players. `Escape` hides the copy outline (keeping Foundry's clipboard) or cancels a cut buffer. Tokens from other Levels are skipped on cut; if a cut member still has a step in flight, nothing moves and the cut stays active with a retry warning, and any member held back by another module or Region is reported.
- **Locked tokens (`document.locked`):** Non-GM players cannot move, teleport, rotate, change decks, cut, copy, or paste a locked token, though they can still select it and open its Token HUD. Gamemasters remain unrestricted.

---

## Token HUD, conditions, and bloodsplats

Right-clicking an owned token (or any token as GM) opens the compact **Token HUD** beside the token, clamped cleanly clear of Foundry's sidebar, controls, and hotbar:

- **Token Configuration** and **Actor Sheet** (when *Limited*+ permission applies).
- **Status Effects** (left-click toggles a condition; right-click toggles it as an overlay).
- **Movement Mode** (Foundry V14's **Default** plus all registered `CONFIG.Token.movement.actions`).
- **Toggle Combat** (crossed swords: adds/removes all controlled tokens in the viewed encounter; GMs can create an encounter if none exists).
- **Toggle Visibility** (GM only: crossed-out eye highlights when hidden).

![Simplified Token HUD beside the Hero with the Status Effects palette open and Prone and Stunned toggled on](/shots/29-token-hud-conditions.png)

Up to 16 active effects matching Foundry V14's `Token#_drawEffects` render as tinted badges at the token's top-left corner (8 slots in two rows of 4, with `+N` overflow on slot 8). Tokens marked dead or defeated splash into a procedural 7-frame ground bloodsplat (three size tiers, three deterministic variants) layered beneath upright walls and living tokens, and restore their spritesheet immediately on revive.

---

## Lighting, vision, and GM tools

### GM and player perspectives

- **Gamemaster with nothing selected:** sees the full map and all tokens. Clicking the sun icon (**Global Light**) in the top bar lights your local GM view evenly without modifying the Scene's `environment`, player views, or fog exploration.
- **Gamemaster with a token selected:** views full brightness inside that token's sightlines with a dim preview of unseen rooms.
- **Player on a Token Vision Scene:** sees strictly through controlled token sightlines, with unseen areas pure black and zero silhouette or map-outline leakage.

![Player view through the selected Hero with unseen rooms pure black](/shots/09-player-hero-selected.png)

### Token lights and wall cutaway

Token bright and dim light radii follow the token in real time, cast soft shadows at walls and closed doors, and rotate with the token's facing for directional cones. Color, alpha, luminosity, attenuation, and darkness bounds apply. Hidden or burrowed tokens, disabled sources, and negative lights emit no light.

Tall foreground walls and props near selected tokens fade smoothly with distance when **Wall cutaway** is enabled; occluded tokens behind solid walls still show pixel-exact stencil silhouettes in their disposition color.

### Doors, on-map switches, and Map Features (v2)

- **On-map GM switches:** In **Select**, hold `Alt` to highlight active switch tiles on the map and `Alt+Click` to toggle their linked feature or secret door.
- **Map Features & Secret Doors dialog:** Available in the **Tokens** toolbar on v2 maps declaring `features` or `secret` doors. Lists every feature toggle (**Default** vs. **Override** plus **Reset all to defaults**) and every secret door (**Reveal** / **Re-conceal**).
- **Macro / API scripting (GM):** Toggle features and secret doors programmatically via `game.modules.get("foundry-isomap").api.setFeature(id, active)` and `api.revealDoor(id, conceal)`.
- **Pull Players to View (GM):** Frame your camera and click the crosshairs tool in **Tokens** to send your center and zoom to players viewing the same Scene and Level (their local Surface bar, tokens, and sightlines stay untouched).
- **Edit Map in Foundry (GM):** Click **Edit map** in the **Tokens** toolbar (or **Edit map** / **Create map** in Scene or Level Configuration) to open the fullscreen embedded Map Editor directly over the viewed Level. Saving uploads a content-addressed `.isomap.webp` bundle, clamps out-of-bounds tokens, cleans removed-band `surface` flags, and reloads the live isometric stage automatically (see [Editors & CLI](/docs/studio/)).

![Map Features & Secret Doors dialog with the bridge override checked and Re-conceal available for the vent](/shots/55-scifi-features.png)

---

## Spell area templates

Select **Spell template: Circle**, **Cone**, or **Line** in the **Tokens** toolbar and drag from the origin (`0.5`-cell increments; min `0.5` cells for Circle, `1.0` cell for Cone/Line; max `100` cells). Hold `Shift` to snap the origin to grid intersections. A floating options pill sets **Cone angle** (`53°`, `60°`, `90°`) or **Line width** (`1` or `2` cells).

- **Quotas and permissions:** Up to **32** placed templates per Level (**8** per non-GM player). Non-GM placements and deletions route through Foundry V14's authenticated active-GM `User#query` handler (requires an active GM online and `QUERY_USER` permission; blocked for players while paused).
- **Read-only V14 Regions:** Simple non-behavior Foundry V14 `RegionDocument` shapes (non-`gridBased` circles, round cones, and lines with no restrictions or holes) project read-only onto the floor.
- **Strict fog clipping:** Under Token Vision, placed templates and projected Regions clip cell-by-cell to known (seen or explored) ground with inward pixel margins so zero pixels leak into unseen fog.

![Green circular spell templates clipped strictly to seen corridor cells at a closed door](/shots/35-templates-fog-clipped.png)

---

## Shared pointers and drag previews

On Foundry **14.371+**, players and GMs on the same Scene and Level see live cursors in user colors, `X`-held pointing hands, placed rings, ruler lines, and drag previews subject to Foundry's cursor, ruler, and ping permissions.

- Under Token Vision, live cursors, tracker pings, and drag paths require current visibility (if any cell along a path is unseen, the whole path is omitted); hands, rings, and rulers also appear on explored ground.
- **Privacy note:** Hidden or secret token drags (including mixed selections) are suppressed before transmission. Other pointers travel over Foundry's transient world-wide `userActivity` channel—client filtering hides them visually, not on the wire, so avoid pointing directly at secret locations you must keep strictly confidential.

---

## Remote view and scene capture (`foundry-relay`)

Isometric Maps registers GM-only `isomap-view` and `isomap-image` handlers on the unmodified `foundry-rest-api` module's WebSocket manager (tested with `3.4.1`) so a `foundry-relay` build with `/isomap/*` routes can inspect or frame the isometric camera and capture screenshots from live or headless Gamemaster browsers:

- **`GET /isomap/view`** reads the active isometric camera, surface, and selection.
- **`POST /isomap/view`** sets the view with `cellX`+`cellY`, `fit`, or `tokens` (plus optional `zoom`, `select`, and `surface`) and replies once the result is on screen.
- **`GET /isomap/image`** returns the map without Foundry's UI (`format`: `png`, `jpeg`, or `base64`, plus optional `quality` and `width`). See `docs/api.md` in `foundry-relay` for the complete route reference.
- **Privacy and limits:** Only a connected Gamemaster browser answers. `POST /isomap/view` moves that GM's real view and selection, and `GET /isomap/image` shows everything that GM sees (including hidden tokens—not player-safe). Background/hidden tabs return HTTP `400`, and captures exceeding the relay's `16 MiB` message cap are refused. **Pull Players to View** is unchanged.

---

## Permissions, Levels, vision, and limits

- **Scene Controls:** Isometric Scenes keep only the **Tokens** control group active. Creating Foundry `Wall`, `AmbientLight`, or `Region` documents on an isometric Scene is refused because the map bundle defines geometry and fixed lighting.
- **Levels:** Only the currently viewed Level of a Scene renders isometrically. Stacked v2 `passUnder` decks share the viewed Level's projected XY sight and fog; use separate Foundry Levels when you need completely independent multi-story sight and fog.
- **Fog exploration:** Persists per user in `FogExploration`; Foundry's *Shared* fog mode behaves like *Individual* exploration.
- **Map scale and asset budgets:** Square grids up to **200 × 200** cells (`40,000` floor tiles); projection up to `4,096` px per side (`tileWidth × tileHeight <= 4,194,304` px); up to **4** surface bands per v2 Level; WebP and legacy 8-bit non-interlaced PNG images up to `8,192 × 8,192` px (`16,777,216` px); up to **4,096** frames per spritesheet; `.isomap.webp` bundles up to `64 MiB` total (`16 MiB` `ISOM` manifest, `64 MiB` per `ISOF` entry, `256 MiB` total decoded, `4,096` entries; legacy `.zip` bundles share the same decoded limits).
