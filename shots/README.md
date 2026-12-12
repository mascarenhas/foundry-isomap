# Visual Gallery

All 70 screenshots captured by the end-to-end suite (`node tests/run.mjs`) against Foundry VTT
V14 in headless Chrome (hardware WebGL2 by default, plus dedicated SwiftShader software-WebGL2
and no-WebGL2 cases), rendering `modules/foundry-isomap/maps/arcane-library.zip`,
`modules/foundry-isomap/tokens/kenney-adventurer.png`, and synthetic `version: 1` and `version: 2`
test bundles. Each full, unfiltered test run refreshes every image.
Sample art is from [Kenney](https://www.kenney.nl) (CC0 1.0).

## 1. WebGL2 renderer lifecycle and acceleration notices

The Arcane Library map on an isometric Scene, as the Gamemaster sees it with nothing selected.

![Gamemaster view of the full Arcane Library map](01-gm-full-map.png)

Switching to a normal Scene unmounts the WebAssembly renderer and restores Foundry's canvas.

![Normal non-isometric Foundry Scene with the renderer unmounted](01-normal-scene.png)

With graphics acceleration disabled, Chrome falls back to SwiftShader CPU rendering and displays
a one-per-page warning explaining how to turn acceleration on.

![Software WebGL warning banner over the rendered isometric map](01-software-webgl-warning.png)

Without WebGL2, the map does not mount and a single selectable error card explains how to enable
graphics acceleration in Chrome.

![Single selectable error card shown when WebGL2 is unavailable](01-no-webgl2-notice.png)

## 2. Map bundles and Scene setup

A Scene whose background points to `#modules/foundry-isomap/maps/arcane-library.zip`.

![Isometric Scene rendered from the Arcane Library zip bundle](02-bundle-map.png)

When a bundle cannot be fetched, a single selectable error card replaces the map with the load
error.

![Single selectable error card for a missing map bundle](02-missing-bundle.png)

Scene configuration accepts a `.zip` bundle via the cube browse button or direct typing and
automatically prefixes `#`.

![Scene configuration background field showing the # virtual zip path and cube browse button](13-scene-config-bundle.png)

A newly configured Scene automatically resizes to the map's grid dimensions, and Actors dropped
from the sidebar snap to the cell under the pointer.

![New Scene sized to 24 by 24 cells with a dropped Goblin token](13-dropped-actor.png)

## 3. Token spritesheets and placeholder pawns

The Hero rendered with the sample spritesheet beside the Goblin rendered as a hostile red
placeholder pawn (neither the Goblin nor the Scout has a spritesheet yet).

![Hero spritesheet beside the hostile red Goblin placeholder pawn](03-placeholder-and-sprite.png)

Turning the placeholder token updates its directional visor and base arrow.

![Goblin placeholder pawn rotated to face a new direction](03-placeholder-turned.png)

The **Isometric Spritesheet** picker inside a Token's **Appearance** tab.

![Isometric Spritesheet field in the Token configuration Appearance tab](03-token-config-field.png)

The same **Isometric Spritesheet** picker on an Actor's Prototype Token configuration.

![Isometric Spritesheet field in the Prototype Token configuration Appearance tab](03-prototype-token-field.png)

The Goblin updated live after assigning the sample PNG spritesheet.

![Goblin rendered using the assigned isometric PNG spritesheet](03-goblin-with-spritesheet.png)

## 4. Token sight, grid units, and global illumination

Goblin sight from `TokenDocument.sight`: 30 ft all-around vision in darkness.

![Goblin with 30 ft 360-degree vision in darkness](04-goblin-circle-30ft.png)

Narrowed to a 15 ft, 120° vision cone.

![Goblin with a 15 ft 120-degree vision cone](04-goblin-cone-15ft.png)

Rotating the token turns its vision cone.

![Goblin vision cone rotated to face the opposite direction](04-goblin-cone-turned.png)

With `scene.grid.distance` at 5 ft per cell, 15 ft of sight spans three cells.

![15 ft vision covering three cells on a 5 ft grid](04-grid-5ft.png)

At 10 ft per cell, the same 15 ft of sight spans one and a half cells.

![15 ft vision covering one and a half cells on a 10 ft grid](04-grid-10ft.png)

Global illumination disabled: unlit corridors stay dark outside map light radii.

![Scene with global illumination off showing dark unlit corridors](04-global-light-off.png)

Global illumination enabled: the entire map is evenly lit for the Gamemaster.

![Scene with global illumination on lighting the whole map](04-global-light-on.png)

With global illumination on and the Hero selected, sightlines still restrict visibility to what
the Hero can see.

![Global illumination on with Hero selected showing only Hero sightlines](04-global-light-hero-selected.png)

## 5. Scene controls and Ruler measurement

Only the Tokens control group stays active; dragging with the Ruler measures distance in the
Scene's grid units (`15 ft`).

![Ruler measuring 15 ft across three cells with only the Tokens toolbar active](05-measure-15ft.png)

Measuring from a token with the Ruler does not select or move it; right-click or switching tools
clears the measurement.

![Ruler drag starting from a token without moving or selecting it](18-ruler-from-token.png)

## 6. Token movement, doors, and pause enforcement

Left-dragging a token previews the routed path around obstacles and its distance in grid units.

![Token drag showing a green routed path and measured distance](06-drag-path.png)

Right-clicking open floor walks the selected token around pillars and walls.

![Hero walked around a pillar via right-click movement](06-click-to-move.png)

Dragging across a closed door marks the path red and displays `blocked`.

![Red blocked path preview stopped by the closed library door](06-blocked-by-closed-door.png)

After clicking the door open, the token routes cleanly through the doorway.

![Hero routed into the library after opening the door](06-through-open-door.png)

Arrow keys, `WASD`, and numpad keys step the selected token along the isometric axes and turn it
against blocking walls.

![Hero stepped along the isometric axes and facing a wall](06-arrow-keys.png)

While the game is paused, players cannot open doors or move tokens; both the UI click and direct
socket attempts are refused.

![Paused warning shown when a player attempts to open a door while paused](19-paused-door-refused.png)

## 7. Selection, multi-selection, and sheets

Left-clicking a token selects it in Foundry's selection and draws a gold ring beneath it.

![Hero selected with Foundry token control active](07-hero-selected.png)

Double-clicking a token opens its Actor sheet above the isometric stage.

![Actor sheet opened by double-clicking the Hero token](07-double-click-actor-sheet.png)

Right-clicking a token opens the simplified Token HUD; pressing its **Token Configuration** button
opens the Token configuration sheet.

![Token configuration sheet opened from the simplified right-click Token HUD on the Goblin token](07-right-click-token-sheet.png)

With multiple tokens selected via `Shift`-click, one right-click on the floor walks every
selected token there while keeping both selected and showing each token's floating movement tally
pill (`15 ft ×` / `30 ft ×`) above it.

![Hero and Goblin both moved together by a single right-click](16-right-click-moves-both.png)

## 8. Camera zoom and panning

Scrolling the mouse wheel zooms smoothly toward the cell under the cursor.

![Map zoomed in toward the cell under the cursor](08-zoomed-at-cursor.png)

Dragging empty floor pans the map smoothly across the viewport.

![Map panned by dragging the floor](08-panned.png)

Right-dragging or middle-dragging pans from anywhere—even starting on a selected token—without
changing the selection or opening a sheet.

![Map panned via right-drag from the selected Hero while keeping Hero selected](15-right-drag-pan-keeps-selection.png)

## 9. Gamemaster and player perspectives

Gamemaster with nothing selected: the entire map and all tokens are visible.

![Gamemaster view with no token selected showing all rooms and tokens](09-gm-nothing-selected.png)

Gamemaster with the Hero selected: full brightness inside Hero's sightlines and a faint preview
of unseen rooms.

![Gamemaster view with Hero selected dimming unseen rooms](09-gm-hero-selected.png)

Player on an isometric Scene: their owned Hero is automatically selected on load and sees only
through its own sightlines, with unseen areas pure black and zero map outline leakage.

![Player view through the selected Hero with unseen rooms pure black](09-player-hero-selected.png)

Clicking empty floor, Shift-clicking their only token, or an external release keeps the player's
owned token selected so the map never blanks out.

![Player view staying visible with Hero kept selected after release](09-player-released.png)

## 10. Wall cutaway, selection rings, and occlusion silhouettes

With nothing selected, foreground walls remain solid.

![Solid foreground walls with no token selected](10-wall-solid.png)

Selecting a token behind a wall fades the foreground wall so the token and lit floor show
through.

![Foreground wall faded via cutaway when the Hero behind it is selected](10-wall-cut-away.png)

Cutaway tapers smoothly with distance: pillars beside the Hero fade while walls six cells away
stay solid.

![Distance-based cutaway fading near pillars while keeping far walls solid](10-cutaway-falloff.png)

The same scene with the client **Wall cutaway** setting switched off.

![Same scene with the Wall cutaway client setting disabled](10-cutaway-off.png)

Unselected Goblin standing in the open without a selection ring.

![Unselected Goblin without a selection ring](17-goblin-not-selected.png)

Selecting the Goblin draws a gold selection ring beneath it.

![Selected Goblin standing on a gold selection ring](17-goblin-selected-ring.png)

With **Wall cutaway** disabled, the selected Goblin behind a solid wall still displays a
pixel-exact stencil silhouette confined strictly to the wall pixels that hide it.

![Selected Goblin behind a solid wall rendered with a pixel-exact red silhouette](17-selected-silhouette-cutaway-off.png)

Gamemaster view with nothing selected: an unselected Goblin hidden behind a wall shows as a
hostile red silhouette.

![Occluded Goblin behind a wall shown as a red silhouette in Gamemaster view](11-occluded-token-gm.png)

The same occluded Goblin seen from the selected Hero's perspective.

![Occluded Goblin silhouette visible while looking through the selected Hero](11-occluded-token-from-hero.png)

## 11. Linear lighting and soft shadows

Reference view of a stone pillar under uniform global illumination.

![Pillar under global illumination for shadow reference](12-soft-shadow-albedo.png)

The same pillar lit by a candle: sharp umbra near the base widening into a soft penumbra farther
out.

![Soft-edged shadow cast by a pillar from a candle light](12-soft-shadow.png)

Token sightlines cast matching soft-edged visibility shadows around pillars.

![Soft-edged sightline shadow cast behind a pillar](12-soft-sightline.png)

Linear-light verification tile under full white global light: 50%-alpha red blends to exact
sRGB `128` without alpha-squaring darkening.

![Half-coverage red and sRGB gray test tiles under full white light](21-linear-light-white.png)

The same test tiles under `0.5` linear ambient light: sRGB `128` gray renders at `92–93`
(linear `0.108`) rather than naive display-space `64`.

![Test tiles under 0.5 linear ambient light verifying sRGB linear lighting](21-linear-light-half.png)

## 12. Explored ground (fog exploration)

With *Fog Exploration* enabled, the Hero explores the shrine while seeing the Goblin inside it.

![Hero exploring the shrine with Fog Exploration enabled](14-exploring.png)

After moving to the hall, the previously seen shrine stays dimly visible while the Goblin in the
shrine is hidden.

![Previously explored shrine remembered dimly while the Goblin is hidden](14-explored-remembered.png)

After reloading the page, the explored region persists from the user's `FogExploration`
document.

![Remembered shrine exploration restored after a full page reload](14-explored-after-reload.png)

Running Foundry's *Reset Fog* clears the stored exploration.

![Shrine forgotten after running Reset Fog](14-explored-reset.png)

## 13. Maximum map scale (`200 × 200`)

A full `200 × 200` map (`40,000` floor tiles) rendered end-to-end with dynamically grown vertex-buffer
batching and every tile visible.

![Full 200 by 200 isometric map showing all 40,000 floor tiles](22-huge-map.png)

## 14. Top-left condition and status icons

Baseline Hero token with no active status-effect icons.

![Hero token zoomed in with no condition icons](28-no-icons.png)

Active Foundry status effects matching `Token#_drawEffects` render as tinted badges at the token's
top-left corner (`Burning` and `Shielded`).

![Hero token showing tinted Burning and Shielded condition badges at the top-left corner](28-condition-icons.png)

## 15. Simplified right-click Token HUD

Right-clicking a token opens the lightweight isometric Token HUD anchored beside it; opening the
**Status Effects** panel toggles conditions live (`Prone` and `Stunned` active).

![Simplified Token HUD beside the Hero with the Status Effects palette open and Prone and Stunned toggled on](29-token-hud-conditions.png)

## 16. Integrated animated dead bloodsplats

Marking a token dead plays a 7-frame procedural splash that settles into a grounded Tier 1
(`<= 1` cell) bloodsplat on the floor.

![Dead Hero token rendered as a settled Tier 1 crimson bloodsplat on the floor](30-bloodsplat-tier1.png)

Living tokens render above dead bloodsplats on the same cell and win click priority.

![Living Scout token standing above the dead Hero bloodsplat on the same cell](30-living-over-bloodsplat.png)

## 17. Spell area templates and fog clipping

Circle, 90° Cone, and 2-cell-wide Line spell area templates placed from the Tokens toolbar in
Gamemaster view (`MODE_FULL`), each showing its grid-unit measurement pill.

![Placed Circle, 90-degree Cone, and 2-cell-wide Line spell templates in full map view](35-templates-full.png)

Under player Token Vision (`MODE_SIGHT`), templates straddling a closed door are clipped
cell-by-cell to known (seen or explored) cells with inward screen margins so zero pixels leak
into unseen fog.

![Green circular spell templates clipped strictly to seen corridor cells at a closed door](35-templates-fog-clipped.png)

## 18. Multi-elevation stacked surfaces (`version: 2`)

A `version: 2` stacked dungeon showing a `+1.5`-cell `passUnder` catwalk suspended over a `-1.5`-cell
sunken blue lake, with the Hero standing on the catwalk above the Goblin on the base surface,
signed-elevation stairs/dais/cistern, and the client-local **Surface** selector bar.

![Multi-elevation v2 stacked catwalk over sunken lake with Hero above Goblin and Surface selector](37-stacked-dungeon.png)

## 19. Emissive, unlit, and premultiplied additive materials (`version: 2`)

Zoomed Gamemaster view of a dark room under Token Vision with zero local lights: an ordinary
beacon stays dark beside `emissive: 0.5` and `unlit: true` beacons and premultiplied
`blend: "additive"` white and green energy strips (the GM retains faint ghost illumination
outside the room, while the separate player sight test verifies byte-black occlusion behind the
sight wall).

![Dark room comparing ordinary, emissive, unlit beacons and additive energy strips under Token Vision](39-bevel-emissive.png)

## 20. Secret doors and GM Map Features (`version: 2`)

The Gamemaster's **Map Features & Secret Doors** dialog toggling `bridgeSwitch` active—extending
the green retractable bridge over the pit at `(11, 6)` so the Hero stands on it, swapping the
console sprite, activating the feature-gated door, and managing the revealed secret door.

![GM Map Features and Secret Doors dialog open with active retractable bridge and revealed secret door](40-secret-features.png)

## 21. Large-map stress and adaptive lighting (`76 × 54`, `version: 2`)

A `76 × 54` `version: 2` multi-room dungeon with 448 walls, 12 doors, and 40 dynamic lights
rendered at the default **Medium** Graphics quality preset (12 soft-shadow samples per light,
16 texels per cell, and 5-level map mipmaps).

![76 by 54 version 2 dungeon with 448 walls, 12 doors, and 40 dynamic lights](43-stress-76x54.png)
