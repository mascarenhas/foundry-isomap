---
{"title":"Visual Gallery","description":"Unedited hardware WebGL2 screenshots of Isometric Maps in Foundry VTT V14: Sci-Fi Dungeon v2, Arcane Library, soft shadows, cutaway, sightlines, templates, and 200×200 scale."}
---

Every screenshot below is captured live in Foundry VTT V14 using hardware WebGL2. Click or press `Enter` on any image to inspect it full-size with keyboard navigation.

## Sci-Fi Dungeon (Map Format v2)

Built as a complete CC0 1.0 reference project: a `76 × 54` HiDPI map with stacked walk-under catwalks, 29 lights, 13 in-world GM switches, 10 toggleable features, additive laser barriers, 12 two-sided doors (including 3 secret vents), and 7 multi-facing character spritesheets. [Open Sci-Fi Dungeon in the Map Editor](/editor/?sample=scifi).

![Full 76 by 54 Sci-Fi Dungeon map with central catwalks over the flooded lake, glowing green pod-bay lasers, and gold secret-door markers](/shots/55-scifi-overview.png)

![Three adventurers standing on an elevated steel catwalk above a flooded subterranean lake lit by a 2 by 2 creature token light](/shots/55-scifi-catwalk.png)

![Intersecting additive green laser curtains around a central boulder, cryopods, and two figures in the pod bay](/shots/55-scifi-pod-bay.png)

![GM Map Features and Secret Doors dialog deploying a modular bridge override and toggling a revealed secret vent](/shots/55-scifi-features.png)

## Arcane Library & core rendering

The bundled CC0 v2 `.isomap.webp` sample map built from [Kenney](https://www.kenney.nl) Isometric Dungeon and Library packs with an embedded self-describing `sheets/kenney.webp` tileset. [Open Arcane Library in the Map Editor](/editor/?sample=library).

![Gamemaster overview of the full Arcane Library isometric map with warm candlelight and stone walls](/shots/01-gm-full-map.png)

![Hero token using the isometric spritesheet standing beside a hostile red directional placeholder pawn](/shots/03-placeholder-and-sprite.png)

![Goblin token updated live after assigning an isometric spritesheet](/shots/03-goblin-with-spritesheet.png)

![Ruler tool measuring 15 ft across three square grid cells with only the Tokens control group active](/shots/05-measure-15ft.png)

## Linear lighting & soft penumbra shadows

Map lights and token lights render in linear light with disc-sampled penumbras and matching visibility shadows.

![Stone pillar under uniform global illumination serving as a lighting reference](/shots/12-soft-shadow-albedo.png)

![Soft-edged candle shadow cast by a stone pillar with sharp umbra widening into penumbra](/shots/12-soft-shadow.png)

![Soft-edged token sightline shadow cast behind a stone pillar](/shots/12-soft-sightline.png)

![Scene with global illumination disabled showing unlit corridors outside map light radii](/shots/04-global-light-off.png)

## Wall cutaway & pixel-exact silhouettes

Foreground walls near selected tokens fade smoothly with distance; hidden tokens behind solid walls remain visible as stencil silhouettes in their disposition color.

![Solid foreground walls with no token selected](/shots/10-wall-solid.png)

![Foreground wall faded via cutaway when the Hero behind it is selected](/shots/10-wall-cut-away.png)

![Distance-based cutaway fading pillars near the Hero while keeping walls six cells away solid](/shots/10-cutaway-falloff.png)

![Selected Goblin behind a solid wall rendered as a pixel-exact red stencil silhouette with cutaway disabled](/shots/17-selected-silhouette-cutaway-off.png)

## Token vision, perspectives & fog exploration

Players see strictly through controlled token sightlines with zero outline leakage into unseen rooms; explored ground persists in Foundry's `FogExploration`.

![Gamemaster view with the Hero selected dimming unseen rooms while keeping full brightness inside sightlines](/shots/09-gm-hero-selected.png)

![Player view through the selected Hero with unseen rooms pure black and zero outline leakage](/shots/09-player-hero-selected.png)

![Goblin token restricted to a 15 ft, 120-degree directional vision cone](/shots/04-goblin-cone-15ft.png)

![Previously explored shrine remembered dimly while the Goblin inside remains hidden](/shots/14-explored-remembered.png)

## Movement, HUD, conditions, bloodsplats & templates

Tactile table tools built directly into the isometric stage while keeping Foundry documents authoritative.

![Routed A-star movement drag preview curving around interior obstacles and walls](/shots/06-routed-drag.png)

![Simplified right-click Token HUD with the Status Effects palette open and Prone and Stunned active](/shots/29-token-hud-conditions.png)

![Hero token displaying tinted top-left Burning and Shielded condition badges](/shots/28-condition-icons.png)

![Living Scout token standing above a settled Tier 1 dead Hero bloodsplat on the same cell](/shots/30-living-over-bloodsplat.png)

![Circle, 90-degree Cone, and 2-cell-wide Line spell area templates with grid-unit measurement pills in GM view](/shots/35-templates-full.png)

![Green circular spell templates clipped cell-by-cell strictly to seen corridor cells at a closed door](/shots/35-templates-fog-clipped.png)

## Maximum scale (`200 × 200`)

![Full 200 by 200 isometric map rendering 40,000 floor tiles end-to-end with dynamic vertex-buffer batching](/shots/22-huge-map.png)
