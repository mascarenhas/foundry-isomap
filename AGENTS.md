# Foundry Isometric Maps (`foundry-isomap`) — Agent Guide

`foundry-isomap` is a Foundry VTT V14 module whose map renderer is written in **Titan** (`0.6.7+`), compiled to WebAssembly (`--target browser`) against **`titan-cui-browser`** (`0.4.0+`) and **`titan-gpu-browser`** (`0.2.1+`), and mounted over Foundry's canvas (`#board`). The standalone Studio also uses matching native `titan-cui` and `titan-gpu`.

Before writing or editing `.titan` code here, load the Titan skills if available (`titan-programmer`, `titan-dts-bindings`, `titan-ffi`, `titan-cui`, `titan-gpu`).

## Architecture and Source-of-Truth Invariant

Foundry VTT stays the **single source of truth** for Scenes, Levels, Tokens, Actors, Doors, Combat, and Fog of War. The WebAssembly renderer never owns or persists game state:

1. `module/scripts/bridge.mjs` filters native documents by Level and permissions, serializes raw Scene facts into `Bridge#snapshot()`, and notifies Wasm via `Bridge#changed()`. Keep synchronous player auto-selection, native snapping, and document writes in the JS host.
2. `src/isomap/state.titan` converts Scene units, light ranges, and visible Region shapes. `src/main/` interprets input and renders lighting, sightlines, cutaway, and overlays. `src/isomap/bridge.d.ts` declares 28 live bindings, including `measurePath` for both v1 XY and v2 XYZ waypoints. Supply `elevation` on every v2 waypoint, including the first.
3. `src/isomap/authority_host.d.ts` declares a single private `registerAuthority` binding. The GM's Titan planner returns proposed flag changes, not arbitrary document paths. `module/scripts/map-actions.mjs` authenticates the caller, checks access, serializes writes, and rechecks live facts before `Scene#update`. Never publish policy data or callable handles in stage reports.

### Repository Map

| Path | Ownership |
|---|---|
| `packages/titan-archive/` | Standalone source rock for byte buffers, ZIP, DEFLATE, and zlib. Keep `archive.zip_writer` and `archive.deflate_writer` out of the runtime import graph. |
| `packages/titan-image/` | Standalone source rock for premultiplied RGBA, PNG, and Lanczos/Mitchell filtering. Depends on `titan-archive`. Only tools and tests import `image.png_writer`. |
| `packages/titan-visibility/` | Standalone source rock for `visibility.segments.split`, `visibility.Scratch`, visibility polygons, and containment. Keep camera conventions and map-specific geometry in the app. |
| `src/isomap/` | Map model, geometry, terrain, lighting, exploration, and WebGL2 renderer (`renderer/`); texture packing (`tilesheet.titan`, `atlas.titan`), OPFS store and codec (`cache.titan`, `atlascodec.titan`), spritesheet metadata and sizing (`sheet.titan`, `sheetfit.titan`), bloodsplats, and pawns. |
| `src/isomap/{state,flags,keys,pose,presence,authority}.titan` | Snapshot conversion, shared flag and color codecs, movement chords and repeat timing, arrival facing, bounded activity decoding and geometry, and GM policy decisions for map actions and templates. |
| `src/main/` | Folder module for the live view: `main.titan` (state/lifecycle + pre-`app.create` `--policy` service), `scene.titan` (snapshots, events, concurrent spritesheet preload, walk/teleport/bloodsplat animation, quality/flame clock, frame loop), `draw.titan` (scene composition, DPR-capped GPU frame, templates, condition icons, CUI overlay pills), `input.titan` (pointer, keyboard, drag/right-click/teleport/template/surface gestures), `camera.titan` (projection, zoom/pan, Foundry rotation math), `load.titan` (bundle fetch, map atlas OPFS cache & tilesheet packing), `report.titan` (privacy-filtered stats and GM diagnostics), `walk.titan` (movement correlation and arrival), `tracker.titan` (visible figure targeting), `presence.titan` (transient overlays), and `switches.titan` (GM tile controls). |
| `module/` | The shippable Foundry module: `module.json`, `scripts/{isomap,stage,bridge,scene,hud,map-actions,map-actions-patch,pull-view,wasm-runtime,token-config,movement,movement-reducer,presence,presence-reducer,tracker}.mjs` (`wasm-runtime.mjs` owns Wasm binding composition, OPFS mount, 2 s startup watchdog & ephemeral fallback), `styles/isomap.css`, `lang/en.json`, sample `maps/arcane-library.zip` and `tokens/kenney-adventurer.png`, and staged runtime `wasm/` artifacts (including `isomap.worker.mjs`). |
| `tests/` | Foundry VTT V14 + Chromium Playwright runner (**76 cases**): 46 in `tests/run.mjs`, nine in `tests/lib/v2-tests.mjs`, one in `tests/lib/scifi-tests.mjs`, six in `tests/lib/cache-tests.mjs`, two in `tests/lib/reload-tests.mjs`, one each in `tests/lib/{frame,combat,pull,condition,switch,tracker,pose,studio}-tests.mjs`, and two each in `tests/lib/{walk,presence}-tests.mjs`. Cache case 45 invokes the seven native `cache_unit_test.titan` tests. |
| `studio/` | Two separate pure-`titan-cui` authoring apps (`studio/src/studio/`): shared leaf boundary (`core`, `history`, `i18n*`, `platform_cui`, `prefs.native`), isolated Token Editor (`tuner`, `analysis`, `sheet_view`, `sheet_preview`, `token_app`, `token_editor.{native,browser}`), isolated Map Editor (`types`, `tilesets`, `edits`, `maps`, `diagnostics`, `simulation`, `projection`, `guides`, `views`, `preview`, `session`, `upgrade`, `map_{app,canvas,chrome,decks,import,inspector,layers,palette,summary}`, `map_editor.{native,browser}`), single-source `en`/`pt-BR` catalog (`studio/i18n/catalog.json`), native MCP/file/EGL shims (`studio/native/`), browser loader (`studio/web/boot.mjs`), and tests (`studio/tests/`). |
| `site/` | Bilingual static site (`/` + `/pt-br/`, 28 routes in `site/content/nav.json` from `site/content/{en,pt-br}/*.md`). `site/scripts/build.mjs` appends the five `doc/*.md` references onto the English doc pages (Portuguese doc pages are self-contained with no `reference` frontmatter), stages isolated `/apps/{map,token}/<hash>/` runtimes with `0 B` cold `.wasm.trace.bin` (`?debug=trace` opt-in), `/tuner/` `301 -> /tokens/` redirects, and deduplicated samples/shots into `build/site/`. |
| `examples/scifi-dungeon/` | CC0 1.0 v2 map (13 in-world GM switches, 10 features, 12 doors, 29 lights) and seven token sheets for Test 55. Keep only the playable ZIP and seven PNGs under the example's `build/` directories in Git. Never ship `examples/` in the module archive. |
| `tools/` | Native Titan `strip_source_map.titan`, `upgrade_v1_map.titan` (v1→v2 CLI converter), `attach_tile_defaults.titan` (attaches curated `studio.tileDefaults`/`studio.palette` and losslessly embeds `isomap.tileset` v2 `tEXt` chunks into a v2 bundle's sheet PNGs; wired to `make scifi-studio`), `make_sample_map.titan` (builds v2 `module/maps/arcane-library.zip` embedding self-describing `sheets/kenney.png`), and `make_sample_token.titan`. The two sample generators share CLI, cropping, and byte-space Lanczos code in `sample_art.titan`; runtime filtering stays linear. |
| `doc/{map,tileset,spritesheet}-format.md`, `doc/{studio,mcp}.md`, `README.md`, `shots/README.md` | Map v1/v2 & `studio` v2 spec, `isomap.tileset` v2 spec, spritesheet spec, two-app Editors & CLI guide, 23-tool MCP reference, user manual, and screenshot gallery (70 PNGs). |

## Build, Lint, Test, and Release Commands

Use the matching Titan native and browser SDKs, WASI SDK 34, Binaryen 133, and Node.js 26+. Put `titanc` and `titan-dts-gen` on `PATH`. For the Foundry tests, run `npm install` and set `TITAN_CHROME` to Chrome or `chrome-headless-shell`. Packaging needs `zip`.

```sh
make gen                    # Regenerate the live and authority bindings
make gen-check              # Check both pairs of generated files against their declarations
make build                  # Compile in build/wasm/ and stage runtime files in module/wasm/
make lint                   # Strict Titan lint for the app, packages, tools, and tests
make check-js               # node --check on host and test scripts
make test-packages          # 22 native cases: 6 archive, 7 image, 9 visibility
make test-packages-browser  # The same 22 cases on browser-target Wasm in Node
make test-unit              # Node host-policy tests, then native authority, input, pose, presence and tools
make test-scifi             # Build and run only Foundry Test 55
make test                   # Build, test-packages, test-unit, then all 76 Foundry runner cases
make assets                 # Explicitly regenerate the two checked-in Kenney samples
make package                # Build build/release/foundry-isomap.zip and build/release/module.json
```

The Makefile uses repeated `-t` source trees. Each package must build and test independently without `src/`, `isomap.*`, or `main.*`; its LuaRocks 3.0 rockspec stages source in `dist/modules` for both targets. No separate rock installation is required for in-tree builds. `titanc --lint` checks named roots, not every imported module. Name folder modules `main` and `isomap.renderer` once each and retain `--lint-enable=all --lint-deny=warnings --lint-deny=hints`.

Only `make assets` needs the unpacked `kenney_isometricDungeon` and `kenney_isometricLibrary` packs under `KENNEY_DIR` (default `~/Downloads`). Build, asset generation, tests, and packaging need no Python. The Python authoring utilities in `.agent/skills/` are separate from this workflow.

### Standalone editors and bilingual static site

- Use `npm ci` before the site or Playwright checks. Keep target-specific build directories separate. After provider upgrades run `make clean clean-studio` before the joined build. Regenerate `studio/src/studio/webio.d.ts` bindings and `en`/`pt-BR` i18n outputs (`studio/src/studio/i18n_data.titan` + `site/public/assets/i18n-catalog.mjs` from `studio/i18n/catalog.json`) with `make studio-gen`; never edit generated files by hand.
- `make studio-gen-check studio-isolation studio-lint test-studio-unit test-studio-unit-browser` checks declarations, i18n parity, strict cross-app dependency isolation (`STUDIO_FORBIDDEN`, `MAP_WEB_FORBIDDEN`, `TOKEN_FORBIDDEN`, `TOKEN_WEB_FORBIDDEN`), strict native/browser lint, and CPU behavior. `native_*` suites use the Linux shims only on native. Browser CPU suites run under `titan-browser-run --engine node` without a window.
- `make studio-native studio-browser site` builds both native executables (`build/studio/native/{isomap-editor,isomap-token-editor}`), both isolated browser Wasm apps (`map-editor.wasm.bin`, `token-editor.wasm.bin`, using `cui-page.bindings.mjs` and `0 B` cold `.wasm.trace.bin`), and the bilingual static site in `build/site/`. `make studio-install PREFIX=...` installs both binaries and provider notices only on explicit request. `make test-studio-mcp test-studio-desktop` needs Mesa surfaceless EGL, Xvfb, and xdotool.
- `make test-studio-browser test-site site-dry` checks the static output (28 bilingual routes, reciprocal `hreflang`, `_headers`, `_redirects`), privacy scanning, and Cloudflare assets-only dry run. Browser apps must contain zero MCP, worker, persistent storage, capture grant, Foundry, or cross-app symbols, and local imports/exports must never produce network uploads.
- All four Studio linked artifacts check for forbidden symbols, including transitive dependencies. `site/scripts/privacy.mjs` pins the five audited browser SDK literals to Titan browser `0.6.7-1`. SDK upgrades fail closed: inspect the new binary's strings and update the exact exceptions and their tests, never allow arbitrary local paths.
- Keep `serverInfo.version` in `studio/src/studio/mcp.native.titan` synchronized with the release version.
- `make test-studio-interop` drives real native and browser exports into Foundry Test 69. Without `STUDIO_INTEROP_DIR`, that case uses independent JS fixtures instead. With the variable set, missing or malformed artifacts must fail, not fall back.
- Keep editable source separate from the derived model: `studio.session.Session` owns map/sandbox commands, `studio.sheet_view.SheetSession` owns `sheet_*` commands, and native MCP composes both. Do not mark an export saved until the host accepts it. Ground-layer painter's order `(x + y, y, x)` is authoring-only in `studio/src/studio/edits.titan` — never modify runtime `sort_flats_v2` in `src/isomap/model.titan`. Never transcode spritesheet or tilesheet pixels during metadata-only edits (`image.png_writer.replace_text`).
- See [Editors & CLI](doc/studio.md), [MCP](doc/mcp.md), and [Tilesets](doc/tileset-format.md). No deployment is implicit in these targets.

### E2E Test Harness (`tests/run.mjs`)

- `tests/lib/foundry-data.mjs` creates a clean scratch Foundry user-data directory at `build/foundry-data` (port `30614`, copying only `~/foundrydata/Config/license.json`, never touching live worlds) and symlinks `module/` and `tests/fixtures/isomap-test-system/`.
- `tests/lib/server.mjs` launches `~/foundryvtt/main.js` automatically if port `30614` is not listening, and tears it down when finished. Always verify port `30614` is free after interrupted runs (`ss -tlnp | grep 30614`).
- Filter by one or more substrings: `node tests/run.mjs "9b." "16."`. A short filter like `"6."` also matches `"16."`, but not `"6a."` or `"6b."`.
- `make test-scifi` exercises the prebuilt v2 ZIP and all seven spritesheets in a fresh GM context. It checks cold and warm OPFS loads, pose cycling, picking, token lights, swimming under a catwalk, and feature and secret-door changes. It refreshes the four `shots/55-scifi-*.png` images. The full unfiltered run refreshes all 70.
- Set `ISOMAP_TEST_WEBGL=software` to exercise SwiftShader software WebGL2.
- Most tests call `reset()` (`tests/run.mjs`), which clears held input, previews, markers, the tracker hover and open windows, deletes scratch Combats and restores user permissions, Actor ownership, effects, linkage, disposition, Level and selection. It resets client settings `flicker`, `gmGlobalLight`, `perfMetrics`, and `graphicsQuality` (not `cutaway`; cutaway tests restore it themselves), `core.gridDiagonals`, scene darkness/grid/fog, all Scene flags (`doors`, `doorsEncoded`, `doorStates`, `features`, `templates`), and token state (`light`, `elevation`, `movementAction`, `flags.foundry-isomap.moved`, `flags.foundry-isomap.semiGhost`, `flags.foundry-isomap.surface`). Keep `reset()` updated whenever adding new persistent Scene or Token flags.

---

## Hard-Earned Foundry VTT V14 Lessons

These are concrete traps we hit and solved against Foundry VTT V14 (build 14.369). Check `~/foundryvtt/client/` whenever uncertain about a V14 API instead of assuming V11/V12 conventions.

### 1. Multi-Level Scenes (`Scene.levels`, `canvas.level`)
- V14 Scenes are multi-level. Background images live on each `Level` (`canvas.level.background?.src`), not just on a flat scene root. Always check `canvas.level` when `scene.isView`, and hook **both** `renderSceneConfig` and `renderLevelConfig`.
- Filter tokens in `Bridge#snapshot()` by `document.includedInLevel(level)`, and track `located: !level || document.locatedInLevel(level)` separately: tokens visible from another level still render, but only `located` tokens cast sightlines on the viewed Level.
- Pin `scene.id` and the viewed Level ID when constructing `Bridge` (use `canvas.level.id` when it belongs to the Scene, otherwise `scene._view ?? null`). Async fog flushes must write to the original Level even if the user switches during teardown.

### 2. Virtual `#` Background Sources for `.zip` Bundles
- Foundry's background field rejects non-image extensions unless prefixed with `#` (virtual source). Map bundles are stored as `#path/to/map.zip`.
- `enhanceBackgroundField` (`module/scripts/scene.mjs`) appends a custom browse button (`FilePicker` with `type: "any"`) and normalizes bare `.zip` paths to `#...` on both `change` **and** form `submit` (typing a path and hitting Enter fires `submit` without `change`).

### 3. ApplicationV2 Form Injection (No jQuery)
- V14 render hooks (`renderSceneConfig`, `renderLevelConfig`, `renderTokenConfig`, `renderPrototypeTokenConfig`) pass a native `HTMLElement`, not jQuery.
- Inject native V14 inputs with `foundry.applications.elements.HTMLFilePickerElement.create(...)` and `foundry.applications.fields.createFormGroup(...)` named `flags.foundry-isomap.<key>`. Foundry's own form handler persists them automatically for both `TokenDocument` and `Actor#prototypeToken`.
- Guard every injection with a DOM check (e.g. `if (tab.querySelector(".isomap-spritesheet")) return;`) because ApplicationV2 re-renders parts/tabs incrementally.

### 4. Scene Controls (`getSceneControlButtons`) Are Keyed Objects, Not Arrays
- In V14, `controls` is an **object keyed by control name** (`controls.tokens.tools.select`), not an array.
- Deleting `controls.lighting` also deletes Foundry's native **Reset Fog of War** tool (`controls.lighting.tools.reset`, which shows `DialogV2.confirm` and triggers `canvas.fog.reset()`). Capture `controls.lighting?.tools?.reset` **before** pruning `controls` and graft it onto `controls.tokens.tools.resetFog` for GMs (`module/scripts/scene.mjs`).
- Action buttons need `button: true`, numeric `order`, `visible: true` (when copied from a hidden control), and `onChange: () => ...`.
- GM **Pull Players to View** is `tools.isomapPull`, not Foundry's Scene-changing `pullUsers` or PIXI pull ping. `pull-view.mjs` sends one `foundry-isomap.pullView` query per matching non-GM. Authenticate `context.user` and recheck ready Scene, Level, bundle source and non-blank sight. Only pass `{camX,camY,zoom}` to the `watch` callback; its boolean means queued, not guaranteed applied. Never send a surface, follow the GM, or grant sight.

### 5. Document Flags, `TokenDocument#move`, and Authenticated Queries
- **Module flags:**
  - Scene: v1 doors (`flags.foundry-isomap.doors` flat verbatim + sibling `flags.foundry-isomap.doorsEncoded` using `k_<percent-encoded>` keys for non-flat legacy IDs), v2 level-scoped doors (`flags.foundry-isomap.doorStates.<levelKey>.<id>`), v2 level-scoped features (`flags.foundry-isomap.features.<levelKey>.<id>`), and level-scoped templates (`flags.foundry-isomap.templates.<id>`, each storing `levelId`).
  - Token & Prototype Token: `flags.foundry-isomap.spritesheet`, `flags.foundry-isomap.semiGhost`.
  - Placed Token: `flags.foundry-isomap.moved`, v2 level-qualified `flags.foundry-isomap.surface` (`{ levelId, band }`).
  - FogExploration: `flags.foundry-isomap.explored`.
- Delete flags in V14 via `document.unsetFlag(MODULE_ID, key)` or `new foundry.data.operators.ForcedDeletion()` in batch `updateEmbeddedDocuments` / `scene.update` calls.
- Position changes go through `TokenDocument#move({ x, y, action, snapped: true, ...extra }, { animate: false, autoRotate: false, showRuler: false, constrainOptions: { ignoreWalls: true, ignoreCost: true }, isomapMove })`, piggybacking `rotation` (persisted even when `lockRotation: true`), `flags.foundry-isomap.moved`, and v2 `flags.foundry-isomap.surface` on the same atomic write; same-XY vertical transfers (`{ isomapMove: "transfer" }`) and rotation-only updates use `TokenDocument#update`.
- Use the authenticated `User#query` context for remote requests and `game.user` for direct active-GM actions. `map-actions.mjs` handles `foundry-isomap.mapAction` and `foundry-isomap.template`. Serialize v1 door writes per Scene and v2 map and template writes per `(sceneId, levelId)`. Translate only allowed flag buckets and key depths from Titan's `changes` list. Recheck the caller, permissions, bundle source, and current flags after awaiting the plan and before updating the Scene.
- Prefer the matching live GM policy. Off-scene reads share duplicate requests and an eight-entry LRU, with a 6 s read budget outside the write queue. The GM-only `--policy` instance registers its callable and returns before `app.create()`; it has no DOM roots, CUI, WebGL, or OPFS grants. Call `.callTask()` for cancellable bundle loads and `.call()` for non-yielding plans. Always cross a microtask boundary before calling back from a binding to avoid `TITAN_BROWSER_REENTRY`; release the callable when disposing its owner.
- Foundry V14's built-in `TokenDocument#_shouldRecordMovementHistory()` only records while `combat.started` is `true`. Tracking movement during exploration requires a module flag; hooking `updateCombat` (`"turn" in changed || "round" in changed`) and `deleteCombat` clears it automatically during combat. Gate scene-wide clears on **`game.users.activeGM === game.user`** so multiple connected clients never race to write the same tokens.

### 6. Fog Exploration Persistence & Races
- Foundry's underlying canvas still manages `FogExploration` documents and may create a newer record without our flag. Always search `game.collections.get("FogExploration")` for an existing record matching `(userId, sceneId, levelId)` carrying `flags.foundry-isomap.explored` before falling back to `FogExploration.load({ scene })`.
- **Never save explored data before `loadExplored()` has resolved and merged into the renderer's grid** (`fogLoaded` / `deliverLoad()` handshake in `bridge.mjs` and `scene.titan`), and fail closed (`fogUnreadable = true`) if reading fails — otherwise a slow database read overwrites previously explored rooms.
- Listen to `game.socket.on("resetFog", ({ sceneId }) => ...)` and increment a monotonic `generation` counter so any queued `fogQueue` save started before the reset is dropped.

### 7. Effective Vision, Blindness, and `sightRefresh`
- Checking `document.sight.enabled` alone misses status-effect blindness and system/module vision overrides. Check all three (`sightOf` / `blinded` in `module/scripts/bridge.mjs`):
  1. `sight.visionMode !== "blindness"`
  2. `CONFIG.specialStatusEffects` (`BLIND`, `BURROW`) via `document.hasStatusEffect(...)`
  3. Prepared vision source state: `document.object?.vision` (`isBlinded || suppressed || data?.disabled === true`).
- Foundry computes prepared vision sources *after* document update hooks, so hook `sightRefresh` and diff a compact blindness key (`checkBlindness()`) to notify Wasm only when effective blindness actually changes.
- `TokenDocument.light` follows the same radius convention as sight. Check `lightingRefresh` for prepared-source changes. Keep light fans, token visibility, and explored ground in sync when an emitter moves, turns, or disappears.
- The GM's top-bar **Global Light** is a client setting, not Scene light. Apply it only in full-map mode, never to sight or fog. Expose `gmGlobalLight` and `tokenLights` stats only to GMs.
- **Performance metrics** (`foundry-isomap.perfMetrics`, client, default off): the gauge sits left of Surface; players opt in through settings. Use the separate `perf` topic, never `stats`. Sample only when enabled, at most four reports per second over 32 rendered frames; `gpuMs` averages sprite upload and command submission, not GPU completion. Only GMs receive `lightRebuilds`, `activeLights`, `tokenLights`, `mapTexels`, `spriteEmits`, `spriteUploads` and `spriteHits`.

### 8. Player Permissions, Queries, Pause, and Selection
- Non-GM players cannot update Scene flags (doors, features, templates). Route player requests over authenticated `User#query` (`CONFIG.queries["foundry-isomap.mapAction"]` and `CONFIG.queries["foundry-isomap.template"]`) to `game.users.activeGM` (never an unauthenticated module socket listener), and **re-validate on the GM side**: reject while `game.paused`, enforce Scene/Level access, forbid non-GMs from feature toggles, secret reveal/conceal, or door lock/unlock, and require `open ↔ closed` against current effective state for players.
- Enforce `game.paused && !game.user.isGM` on token moves too (`GAME.PausedWarning`).
- Non-GM players should never see the map disappear on an accidental floor click (`Option A`): `Bridge#ensurePlayerSelection()` auto-selects an owned token on load (preferring `lastOwnedTokenId`, then a sighted `game.user.character`, then any sighted owned token, then `game.user.character`, then the first owned token), ignores empty-floor clicks and single-token `Shift`-clicks for players, and re-selects on external `releaseAll()` using a re-entrancy guard (`this.selecting`) and `queueMicrotask`. GMs keep unrestricted release to view the full map.

### 9. Keybindings and Pointer Interop
- Left-drag on empty floor in Select draws a marquee; Shift adds, Escape cancels through release, and only middle/right drag pans. Use visible, uncovered figures for selection. For picking, sample stationary sprites at idle frame 0, then test the same full footprint the hover outline shows, without consulting doors. In Select, only Alt targets a switch (GM) or door. Floor right-click closes the HUD but never moves a token.
- **Toggle Combat** (`data-action="combat"`) is available to owners and GMs when `ui.combat !== null`. Match native V14: the clicked token's `inCombat` selects the action for controlled tokens plus the target. Use the configured TokenDocument class's bulk Combatant methods; only GMs create a missing encounter. Keep the GM-only visibility toggle separate. Refresh the open HUD on Combatant, Combat and tracker changes.
- The top-bar wrapper uses `pointer-events: none`, its direct child pills `auto` (including inline for stale stylesheets). Leave gaps click-through, `[hidden]` pills hidden, and test reachability with the sidebar and scene navigation open.
- `Ctrl+ArrowLeft/Right` steps through authored poses in angular order, not PNG row order. Save rotation even for locked tokens; use only committed angles for sight and light.
- Register module keybindings with `precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY` and `editable` arrays (never `uneditable`), returning `false` when no isometric stage is mounted so normal Scenes pass through to Foundry.
- Check `~/foundryvtt/client/helpers/interaction/client-keybindings.mjs` before choosing defaults: Foundry already claims `Backspace`/`Delete` (delete token!), `R` (ruler), `U` (unconstrained movement), `T` (target), `C` (character sheet), and `Ctrl+A/Z/X/C/V`. `M`, `0`, and `Home` are free; `cutToken`/`pasteToken` (`Ctrl+X`/`Ctrl+V`) yield when browser text is selected, and `dismissHud` (`Escape`) yields to open menus/context menus/tours. Cancel held gestures before live own walks, then close the HUD, yield to framed windows, and only then clear an idle tool or marker. The short post-arrival grace consumes Escape but cannot undo a completed move.
- `stage.mjs` forwards `moveKey` down/up events and resets on blur, visibility changes, and teardown. `isomap.keys` owns the 100 ms chord window and 190 ms held repeats. Keep its next wakeup scheduled even on still or blank frames.
- Read Shift, Ctrl, Alt and Meta (`MOD_SUPER`) from CUI's `ui:key_mods()` on clicks and releases. Window Alt transitions support unfocused hover. Capture a secondary `mousedown` during a primary press: Chromium delivers no second `pointerdown`. Use the trusted `buttons` mask for `leftDown` and discard both releases after cancellation. Listen for the pointing key's physical `keyup` even when modifiers have changed.
- Native `TokenDocument.move` commits before the picture finishes. Correlate a local ticket by id, not by global animation state. Keep the private `walkLive` set and `finishWalk` separate from public reports. Escape restores the previous committed step and its tally/history if still valid. During reversible walks keep sight, carried light and viewer-band access at the rollback point, not at the interpolated sprite or its destination. For omnidirectional arrivals fold 270° into ordinary moves; only the initiator can request the active encounter’s visible opposing centroid. Never use GM omniscience, remembered cells or union sight instead of mover LOS.
- V14.371+ only: use namespaced `User.broadcastActivity` for transient pointers, rulers, previews and pings. Scope by authenticated user, Scene, Level, epoch and sequence; enforce `SHOW_CURSOR`, `SHOW_RULER` and `PING_CANVAS` at both ends. Suppress hidden/secret drags and mixed hidden selections **before transmission**. Other packets are world-visible, not confidential. Reject a whole path if any waypoint or touched cell (including diagonal corners) fails the recipient’s sight, support or upper-deck check. Gate labels, rings and hands at their authorized anchors or figures; do not apply the spell-template pill rectangle test to presence. Keep peer positions out of flags, logs and Stage reports. In BLANK only the owner’s visible tokens, icons and HUD remain interactive. Tracker hover, centering and ping resolve the currently drawn figure, not native PIXI visibility.
- GM switches are authored in [the map format](doc/map-format.md#in-world-gm-switches). A switch request supplies its id and expected state, never the desired patch. Verify the bucket, Level, target and value against the active policy before writing.

### 10. HTTP Caching Under Foundry Express + Reverse Proxies (Cloudflare)
- Foundry V14.369's Express static middleware serves `.mjs` and `.png` with `Cache-Control: no-cache` on `GET` (`no-store` on `HEAD`), and Wasm fetches map bundles and spritesheets via `http.CacheMode.no_cache()` (conditional revalidation) before hashing exact fetched bytes for OPFS cache keys.
- Reverse proxies or CDNs (such as Cloudflare) may still cache `.png` spritesheets or `.zip` bundles; use **`Ctrl+Shift+R`** (hard reload) or purge edge cache when verifying updated assets behind a caching proxy.

---

## Isometric Math, Assets, and Titan WebAssembly Gotchas

### Coordinate Convention & Spritesheet Facings
- **Projection (`src/isomap/model.titan`):** Ground `(x, y)` maps to iso pixels `((x - y) * half_w, (x + y) * half_h)`:
  - `+x` = screen down-right (`se`), `-x` = up-left (`nw`), `+y` = down-left (`sw`), `-y` = up-right (`ne`).
- **Foundry rotation (`src/main/camera.titan`):** `0°` faces `+y` (`sw`), clockwise (`90° = -x / nw`, `180° = -y / ne`, `270° = +x / se`).
- **Kenney `Male_0..7` order is CLOCKWISE from up-right:** `["ne", "e", "se", "s", "sw", "w", "nw", "n"]`. Labeling it counter-clockwise causes 90°/180° crab-walking. Always inspect generated spritesheets visually.
- **Kenney corner walls (`tools/make_sample_map.titan`):** Straight Kenney wall tiles extend ~31–32 px past the tile centerline; emit `stoneWallCorner_S` at **every** closed back corner (including bookcase walls, not just stone regions) to avoid protruding corner overlap.

### WebGL2 Renderer & CUI Overlay Invariants
- Accumulate lighting in **linear light** (`v ^ 2.2`) and multiply in a single pass — a second multiply squares alpha on translucent tiles and cutaway walls.
- Flush/separate main-pass batch runs before drawing occluded-token silhouettes (`SILHOUETTE_FS` + D24S8 stencil) so map quads never merge into the silhouette shader.
- Grow vertex buffers dynamically rather than capping chunk counts (200 × 200 maps exceed 16k quads).
- Keep the last world-space sprite batch and VBOs only for matching ordered immutable figures, map revision, hover, cutaway, mode, plane, zoom, mip and target. Do not reuse during a fade. Pad only camera-only misses. Keep `drawn` and picking boxes aligned; still draw every pass. Skip a uniform upload only when all four vec4s are unchanged. GM-only `perf.spriteEmits`, `spriteUploads` and `spriteHits` count batches since renderer creation, not chunks or GL calls.
- Surface choices depend on committed snapshot inputs, mode, plane and revision. Invalidate on model/permission changes, not visual interpolation. Publish camera `view` independently of `stats`.
- `View:overlay()` (`src/main/draw.titan`) paints at `cui_end_frame` *after* `View:input()`. Storing screen hitboxes (`tally_pills`, `template_pills`) during `overlay()` gives exact pixel hit-testing against what the user actually saw on screen. When stacking pills above a token, offset the hover name label (`y - 40.0`) whenever a movement tally pill (`y - 14.0`) is present.
- Create and close CUI status-effect `draw.Image` textures outside `paint` callbacks (`View:prepare_icons` in `src/main/draw.titan`) to avoid `callback.reentry`, and retain the rasterized straight RGBA bytes so icons rebuild after WebGL2 context loss.
- Client **Graphics quality** (`foundry-isomap.graphicsQuality`: `low` / `medium` [default] / `high`, mapped to `0/1/2` in `isomap.state`) caps only the 3D `Viewport:target_for` backing DPR (`0.85` / `1.0` / `2.0`), swaps `GroundMaps` transactionally (`1,024` / `1,280` / `2,048` px long-side cap), scales v2 light (`256` / `480` / `640`) and viewer (`6` / `8` / `12`) budgets, and pauses `flame_time` during active pan/drag on `Low`/`Medium` while keeping CUI overlays HiDPI-native.

### Titan `0.6.7+` Compiler & Browser Packaging Rules
- **Validate JSON booleans by equality:** `v is boolean` tests convertibility by Lua truthiness, not a boolean tag. Use `v == true` / `v == false` or `jsonutil.flag_or`. Use explicit branches when `a and b or c` could fall through on `false` or `nil`.
- **Avoid Wasm SjLj spill bloat:** In `--target browser` (`wasm-exnref` / SjLj), large functions containing many `catch` or `defer` blocks blow up generated Wasm size. Keep `catch`/`defer` inside small leaf helpers.
- **Never edit generated bindings by hand:** Edit `src/isomap/bridge.d.ts` or `src/isomap/authority_host.d.ts`, then run `make gen && make gen-check` to regenerate and verify both `.browser.titan` and `.bindings.mjs` pairs.
- `wasm-runtime.mjs` shares the result of `compile()` (`wasmModule` and `traceBytes`) across mounts and the headless GM service on a page. Never share mutable instances, handles, or mounts. Precompiled code skips `locateFile` for the image and trace. The `imports` factory marks the end of storage startup in this SDK; do not retry post-storage failures as OPFS errors.
- **Unified Titan OPFS atlas cache & preload (`src/isomap/{cache,atlascodec}.titan`, `module/scripts/wasm-runtime.mjs`):**
  - Live `Stage` passes `atlasCache: true` to mount `/cache` → OPFS `"foundry-isomap.cache"` (`maxHydratedBytes: 160 MiB`, no JS IndexedDB/SQLite/COOP/COEP). The `policy` profile never starts `isomap.worker.mjs` or acquires OPFS locks.
  - Hard-partitioned **124 MiB** LRU (`ISOC` v1 premultiplied RGBA8 base slots stored per slot as raw or transparent-zero RLE, whichever is smaller; 64-bit FNV-1a key + independent fingerprint + payload checksum): `sheet` `96 MiB` (`16 MiB` cap, `256` max), `map` `24 MiB` (`16 MiB` cap, `32` max; `map.json` always parsed fresh), `blood` `4 MiB` (`2 MiB` cap, `6` max across tiers `1..3`). Reduced GPU mipmaps stay on `HALVE_FS` (never ship `gpu/capture.bindings.mjs`).
  - Preload-before-`ready` uses up to `4` cooperative Titan Tasks (`2,250 ms` bounded preload wait, `8 ms` yield tranches in `archive.deflate`, `image.png`, and `image.resample`) over a shared array worklist + `async.ResumeToken` gate (never `async.channel`, which allows at most 1 waiter per direction). Ineligible contexts (insecure non-`localhost` HTTP contexts or missing Worker/OPFS APIs; note HTTP `localhost` *is* a secure context where Chromium exercises real OPFS) skip VFS outright; in eligible contexts, storage-start failures (`OPFSStoreBusyError`, `TypeMismatchError`, `RangeError`, CSP/worker error, or `2 s` startup watchdog) retry silently once without VFS. Same-tab scene switches release the OPFS lock via `await instance.dispose()`.
  - Privacy: `stats` publishes `cachePersistent`, `firstFrameSheetCount`, `firstFramePendingPawns` to all clients and gates all 11 cache/preload diagnostic counters to GM-only; non-GM clients skip hidden unowned tokens during preload/refresh and emit sanitized (`"unavailable"`) sheet notices only for currently visible, live, owned tokens.
- **Keep `module/wasm/` runtime-only:** Compile into `build/wasm/`, strip `sourceMappingURL` with `tools/strip_source_map.titan`, and copy only `isomap.{mjs,wasm,wasm.trace,worker.mjs}` plus required `*.bindings.mjs` into `module/wasm/`. Never ship `.wasm.map`, `.titan-build.lock`, `.sqlite3.wasm`, or `*capture.bindings.mjs` (CUI or GPU) inside `module/wasm/`, installed Foundry data directories, or `foundry-isomap.zip`.
- **WebGL2 context loss during startup:** Guard pipeline/shader creation (`try_draw` / `is_loss`) so `WEBGL_lose_context` before the first frame triggers clean retry rather than terminating `main`.
- **Navigation cleanup ([Titan #481](https://github.com/mascarenhas/titan/issues/481)):** Start `dispose({force:true})` from `beforeunload`, before awaiting any fog flush. `pagehide` alone is too late to retire parked JSPI drives. A cancelled attempt can drop pending OPFS cache writes; restore on a trusted click or fresh keypress, not focus or wheel momentum. V14 `closeOnBeforeunload` closes Socket.IO's transport even on Stay; never patch the socket. Confirm local intent once after Stay, server persistence only after successful reload. Preserve ordinary pinned fog flush and awaited normal disposal on Scene switches. Tests 56 and 60 check forced-GC counters, cancelled navigation, held init, pending writes and policy teardown.

## Packaging and Local Deployment Checklist

Before pushing or cutting a release:
1. Run `make gen-check && make build && make lint && make check-js && make test-packages-browser && make test` (confirm `76 passed, 0 failed` and port `30614` free).
2. Run `make package` and confirm `build/release/foundry-isomap.zip` includes `wasm/isomap.worker.mjs` and `wasm/isomap/{bridge,authority_host}.bindings.mjs`, with no `examples/`, `tools/`, `.wasm.map`, `.titan-build.lock`, `.sqlite3.wasm`, or `*capture.bindings.mjs`.
3. Update `README.md`, `doc/map-format.md`, `doc/spritesheet-format.md`, and `shots/README.md` if controls, formats, or screenshots changed.
4. For local testing against Foundry data directories (e.g. `~/foundrydata` and `~/foundrydata-polis`), copy `module/.` into `<foundrydata>/Data/modules/foundry-isomap/` (without `.titan-build.lock` or `.wasm.map`).
