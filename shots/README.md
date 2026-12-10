# Gallery

Screenshots taken by the end-to-end tests (`node tests/run.mjs`): the module running in Foundry VTT
V14 in headless Chromium, drawing the sample map `maps/arcane-library.zip` with the sample
spritesheet `tokens/kenney-adventurer.png`. Each run rewrites them. The art is Kenney's
(www.kenney.nl), CC0 1.0.

## 1. WebGL2 renderer, mounted and torn down

**The sample map on an isometric Scene, as the Gamemaster sees it with nothing selected.**

![The sample map on an isometric Scene, as the Gamemaster sees it with nothing selected.](01-gm-full-map.png)

**Back on a normal Scene: the renderer is gone and Foundry's canvas shows.**

![Back on a normal Scene: the renderer is gone and Foundry's canvas shows.](01-normal-scene.png)

**Graphics acceleration off: the map is drawn on the CPU, with a warning that says how to turn acceleration on in Chrome.**

![Graphics acceleration off: the map is drawn on the CPU, with a warning that says how to turn acceleration on in Chrome.](01-software-webgl-warning.png)

**No WebGL2: the Scene is not drawn, and the notice says why and how to fix it.**

![No WebGL2: the Scene is not drawn, and the notice says why and how to fix it.](01-no-webgl2-notice.png)

## 2. Map bundles

**A Scene whose background is `#modules/foundry-isomap/maps/arcane-library.zip`.**

![A Scene whose background is `#modules/foundry-isomap/maps/arcane-library.zip`.](02-bundle-map.png)

**A bundle that cannot be loaded: a notice instead of a map.**

![A bundle that cannot be loaded: a notice instead of a map.](02-missing-bundle.png)

**The Scene configuration accepts a `.zip` as the background.**

![The Scene configuration accepts a `.zip` as the background.](13-scene-config-bundle.png)

**A new Scene sized to its map; an actor dropped on it lands on a cell.**

![A new Scene sized to its map; an actor dropped on it lands on a cell.](13-dropped-actor.png)

## 3. Token spritesheets and placeholders

**The Hero and the Scout with the sample spritesheet; the Goblin, without one, as a pawn in its disposition color.**

![The Hero and the Scout with the sample spritesheet; the Goblin, without one, as a pawn in its disposition color.](03-placeholder-and-sprite.png)

**The pawn shows the token's facing.**

![The pawn shows the token's facing.](03-placeholder-turned.png)

**The *Isometric Spritesheet* field in the Token configuration.**

![The *Isometric Spritesheet* field in the Token configuration.](03-token-config-field.png)

**The same field on a Prototype Token.**

![The same field on a Prototype Token.](03-prototype-token-field.png)

**The Goblin after it was given the spritesheet.**

![The Goblin after it was given the spritesheet.](03-goblin-with-spritesheet.png)

## 4. Foundry's own data: sight, grid, global illumination

**Sight from `TokenDocument.sight`: 30 ft in the dark, all around.**

![Sight from `TokenDocument.sight`: 30 ft in the dark, all around.](04-goblin-circle-30ft.png)

**15 ft in the dark and a 120° angle.**

![15 ft in the dark and a 120° angle.](04-goblin-cone-15ft.png)

**The same cone after the token turned.**

![The same cone after the token turned.](04-goblin-cone-turned.png)

**`scene.grid` at 5 ft a cell: 15 ft of sight in the dark reaches three cells.**

![`scene.grid` at 5 ft a cell: 15 ft of sight in the dark reaches three cells.](04-grid-5ft.png)

**At 10 ft a cell the same 15 ft reach one and a half.**

![At 10 ft a cell the same 15 ft reach one and a half.](04-grid-10ft.png)

**Global illumination off: only the map's lights.**

![Global illumination off: only the map's lights.](04-global-light-off.png)

**Global illumination on: the whole map is lit.**

![Global illumination on: the whole map is lit.](04-global-light-on.png)

**Global illumination on with a token selected: its sightlines still apply.**

![Global illumination on with a token selected: its sightlines still apply.](04-global-light-hero-selected.png)

## 5. Tools

**Wall, light and region tools are gone; the ruler measures along the map in grid units.**

![Wall, light and region tools are gone; the ruler measures along the map in grid units.](05-measure-15ft.png)

## 6. Moving tokens

**Right-click where the token should go: the path goes around walls.**

![Right-click where the token should go: the path goes around walls.](06-click-to-move.png)

**Dragging a token shows its path and the distance.**

![Dragging a token shows its path and the distance.](06-drag-path.png)

**A closed door is in the way.**

![A closed door is in the way.](06-blocked-by-closed-door.png)

**Opened, it is not.**

![Opened, it is not.](06-through-open-door.png)

**Arrow keys step the token along the map's axes.**

![Arrow keys step the token along the map's axes.](06-arrow-keys.png)

## 7. Selection and sheets

**A click selects the token, in Foundry's own selection.**

![A click selects the token, in Foundry's own selection.](07-hero-selected.png)

**Double-click: the actor sheet.**

![Double-click: the actor sheet.](07-double-click-actor-sheet.png)

**Right-click: the token configuration.**

![Right-click: the token configuration.](07-right-click-token-sheet.png)

## 8. Camera

**The wheel zooms toward the pointer.**

![The wheel zooms toward the pointer.](08-zoomed-at-cursor.png)

**Dragging the floor pans.**

![Dragging the floor pans.](08-panned.png)

## 9. Gamemaster and players

**Gamemaster, nothing selected: the whole map, no sightlines.**

![Gamemaster, nothing selected: the whole map, no sightlines.](09-gm-nothing-selected.png)

**Gamemaster, the Hero selected: what the Hero sees, and faintly the rest.**

![Gamemaster, the Hero selected: what the Hero sees, and faintly the rest.](09-gm-hero-selected.png)

**A player with nothing selected: nothing of the map, only their own token, to select it.**

![A player with nothing selected: nothing of the map, only their own token, to select it.](09-player-nothing-selected.png)

**The player selects their Hero and sees through its eyes. What it does not see is black.**

![The player selects their Hero and sees through its eyes. What it does not see is black.](09-player-hero-selected.png)

**Released again.**

![Released again.](09-player-released.png)

## Wall cutaway and hidden tokens

**Nothing selected: walls are solid.**

![Nothing selected: walls are solid.](10-wall-solid.png)

**A token selected: walls in front of what it sees turn translucent.**

![A token selected: walls in front of what it sees turn translucent.](10-wall-cut-away.png)

**The cutaway fades with distance: the pillars next to the token are cut away, the far wall is not.**

![The cutaway fades with distance: the pillars next to the token are cut away, the far wall is not.](10-cutaway-falloff.png)

**The same view with the *Wall cutaway* setting off.**

![The same view with the *Wall cutaway* setting off.](10-cutaway-off.png)

**A token hidden behind a wall shows as a silhouette in its disposition color.**

![A token hidden behind a wall shows as a silhouette in its disposition color.](11-occluded-token-gm.png)

**The same from a selected token that sees it.**

![The same from a selected token that sees it.](11-occluded-token-from-hero.png)

## Soft shadows

**A pillar under global illumination, for reference.**

![A pillar under global illumination, for reference.](12-soft-shadow-albedo.png)

**The pillar's shadow from a candle: sharp at its foot, softer farther away.**

![The pillar's shadow from a candle: sharp at its foot, softer farther away.](12-soft-shadow.png)

**Sightlines have the same soft edge.**

![Sightlines have the same soft edge.](12-soft-sightline.png)

## Explored ground

**With fog exploration on, the Hero looks around the shrine.**

![With fog exploration on, the Hero looks around the shrine.](14-exploring.png)

**Later, in the hall: the shrine and the passage stay dimly visible. The Goblin in the shrine does not.**

![Later, in the hall: the shrine and the passage stay dimly visible. The Goblin in the shrine does not.](14-explored-remembered.png)

**The same after reloading the page: it is stored in the user's FogExploration.**

![The same after reloading the page: it is stored in the user's FogExploration.](14-explored-after-reload.png)

**After *Reset Fog*: forgotten.**

![After *Reset Fog*: forgotten.](14-explored-reset.png)
