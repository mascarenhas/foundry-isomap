# Foundry Isometric Maps (`foundry-isomap`) — Agent Guide

`foundry-isomap` is a Foundry VTT V14 module whose map renderer is written in **Titan** (`0.6.5+`), compiled to WebAssembly (`--target browser`) against **`titan-cui-browser`** (`0.3.0+`) and **`titan-gpu-browser`** (`0.1.0+`), and mounted over Foundry's canvas (`#board`).

Before writing or editing `.titan` code here, load the Titan skills if available (`titan-programmer`, `titan-dts-bindings`, `titan-ffi`, `titan-cui`, `titan-gpu`).

## Architecture and Source-of-Truth Invariant

Foundry VTT stays the **single source of truth** for Scenes, Levels, Tokens, Actors, Doors, Combat, and Fog of War. The WebAssembly renderer never owns or persists game state:

1. `module/scripts/bridge.mjs` serializes Foundry's live state into a JSON snapshot (`Bridge#snapshot()`) and notifies Wasm on Foundry hooks (`Bridge#changed()`).
2. `src/main/` + `src/isomap/` render the isometric WebGL2 frame, compute dynamic lighting/sightlines/cutaway, and interpret pointer/keyboard gestures.
3. User intents cross back to Foundry strictly through typed functions declared in `src/isomap/bridge.d.ts` (generated into `src/isomap/bridge.browser.titan` and `src/isomap/bridge.bindings.mjs` via `titan-dts-gen`), which invoke Foundry's own document/layer APIs (`TokenDocument#move`, `TokenDocument#update`, `Token#control`, `Scene#update`, `CONFIG.queries["foundry-isomap.mapAction"]`, `CONFIG.queries["foundry-isomap.template"]`, `BaseGrid#measurePath`, `FogExploration`).

### Repository Map

| Path | Ownership |
|---|---|
| `src/isomap/` | Pure-Titan map model, geometry & terrain (`model.titan`, `geometry.titan`, `terrain.titan`), shared tilesheets & 3–5-level map atlas (`tilesheet.titan`, `atlas.titan`), persistent OPFS atlas cache & `ISOC` v1 codec (`cache.titan`, `atlascodec.titan`), ZIP/PNG/DEFLATE decoders, visibility, lighting & quality presets (`sight.titan`, `lighting.titan`, `explored.titan`), spritesheets, resampler, bloodsplats & placeholder pawns (`sheet.titan`, `resample.titan`, `bloodsplat.titan`, `pawn.titan`), snapshot parser (`state.titan`), WebGL2 renderer (`renderer/`), and generated JS bridge (`bridge.d.ts` → `bridge.browser.titan`, `bridge.bindings.mjs`). |
| `src/main/` | Folder module for the live view: `main.titan` (state/lifecycle + pre-`app.create` `--policy` service), `scene.titan` (snapshots, events, concurrent spritesheet preload, walk/teleport/bloodsplat animation, quality/flame clock, frame loop), `draw.titan` (scene composition, DPR-capped GPU frame, templates, condition icons, CUI overlay pills), `input.titan` (pointer, keyboard, drag/right-click/teleport/template/surface gestures), `camera.titan` (projection, zoom/pan, Foundry rotation math), `load.titan` (bundle fetch, map atlas OPFS cache & tilesheet packing), `report.titan` (secret/privacy-filtered state & GM diagnostics published to JS). |
| `module/` | The shippable Foundry module: `module.json`, `scripts/{isomap,stage,bridge,scene,hud,map-actions,wasm-runtime,token-config}.mjs` (`wasm-runtime.mjs` owns Wasm binding composition, OPFS mount, 2 s startup watchdog & ephemeral fallback), `styles/isomap.css`, `lang/en.json`, sample `maps/arcane-library.zip` and `tokens/kenney-adventurer.png`, and staged runtime `wasm/` artifacts (including `isomap.worker.mjs`). |
| `tests/` | Real Foundry VTT V14 + headless Chromium HW-GPU Playwright E2E suite (**61 tests**: 46 in `tests/run.mjs` + 9 in `tests/lib/v2-tests.mjs` using `tests/lib/v2-fixtures.mjs` + 6 in `tests/lib/cache-tests.mjs` invoking native `tests/cache_unit_test.titan`) with a minimal test system (`tests/fixtures/isomap-test-system/`). |
| `tools/` | `make_sample_map.py`, `make_sample_token.py`, `strip_source_map.py`. |
| `doc/map-format.md`, `doc/spritesheet-format.md`, `README.md`, `shots/README.md` | Map bundle v1/v2 spec, spritesheet spec, user manual, and screenshot gallery (70 PNGs). |

## Build, Lint, Test, and Release Commands

Requires the Titan `0.6.5+` browser SDK (`titanc`, `titan-dts-gen`, `wasi-sdk` 34, Binaryen 133) with `titan-cui-browser` and `titan-gpu-browser` installed (default: `~/.local/titan/bin` on `PATH`), plus Node 26+ and Chromium/Chrome.

```sh
make gen          # Regenerate src/isomap/bridge.{browser.titan,bindings.mjs} after editing bridge.d.ts
make gen-check    # Verify generated bridge files match bridge.d.ts
make build        # Compile build/wasm/isomap.* and stage runtime-only files into module/wasm/
make lint         # Strict Titan browser lint (--lint-enable=all --lint-deny=warnings --lint-deny=hints)
make check-js     # node --check on module/scripts/*.mjs and tests/**/*.mjs
make test         # Build and run all 61 Foundry VTT V14 HW-GPU E2E tests (or: node tests/run.mjs "16.")
make package      # Build build/release/foundry-isomap.zip and build/release/module.json
```

### E2E Test Harness (`tests/run.mjs`)

- `tests/lib/foundry-data.mjs` creates a clean scratch Foundry user-data directory at `build/foundry-data` (port `30614`, copying only `~/foundrydata/Config/license.json`, never touching live worlds) and symlinks `module/` and `tests/fixtures/isomap-test-system/`.
- `tests/lib/server.mjs` launches `~/foundryvtt/main.js` automatically if port `30614` is not listening, and tears it down when finished. Always verify port `30614` is free after interrupted runs (`ss -tlnp | grep 30614`).
- Filter individual tests by substring: `node tests/run.mjs "9b."` or `node tests/run.mjs "16."`. Note that `"6."` matches `"16."`, `"26."`, `"36."`, and `"46."` (not `"6a."` or `"6b."`).
- Set `ISOMAP_TEST_WEBGL=software` to exercise SwiftShader software WebGL2.
- Most tests call `reset()` (`tests/run.mjs`), which resets client settings `flicker`, `gmGlobalLight`, and `graphicsQuality` (not `cutaway`; cutaway tests restore it themselves), `core.gridDiagonals`, scene darkness/grid/fog, all Scene flags (`doors`, `doorsEncoded`, `doorStates`, `features`, `templates`), and token state (`light`, `elevation`, `movementAction`, `flags.foundry-isomap.moved`, `flags.foundry-isomap.semiGhost`, `flags.foundry-isomap.surface`). Keep `reset()` updated whenever adding new persistent Scene or Token flags.

---

## Hard-Earned Foundry VTT V14 Lessons

These are concrete traps we hit and solved against Foundry VTT V14 (build 14.369). Check `~/foundryvtt/client/` whenever uncertain about a V14 API instead of assuming V11/V12 conventions.

### 1. Multi-Level Scenes (`Scene.levels`, `canvas.level`)
- V14 Scenes are multi-level. Background images live on each `Level` (`canvas.level.background?.src`), not just on a flat scene root. Always check `canvas.level` when `scene.isView`, and hook **both** `renderSceneConfig` and `renderLevelConfig`.
- Filter tokens in `Bridge#snapshot()` by `document.includedInLevel(level)`, and track `located: !level || document.locatedInLevel(level)` separately: tokens visible from another level still render, but only `located` tokens cast sightlines on the viewed Level.
- Pin `this.sceneId = scene.id` and `this.levelId = scene._view ?? null` when constructing `Bridge` so async FogExploration flushes write to the exact Level the renderer started on, even if the user switched Levels during teardown.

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

### 5. Document Flags, `TokenDocument#move`, and Authenticated Queries
- **Module flags:**
  - Scene: v1 doors (`flags.foundry-isomap.doors` flat verbatim + sibling `flags.foundry-isomap.doorsEncoded` using `k_<percent-encoded>` keys for non-flat legacy IDs), v2 level-scoped doors (`flags.foundry-isomap.doorStates.<levelKey>.<id>`), v2 level-scoped features (`flags.foundry-isomap.features.<levelKey>.<id>`), and level-scoped templates (`flags.foundry-isomap.templates.<id>`, each storing `levelId`).
  - Token & Prototype Token: `flags.foundry-isomap.spritesheet`, `flags.foundry-isomap.semiGhost`.
  - Placed Token: `flags.foundry-isomap.moved`, v2 level-qualified `flags.foundry-isomap.surface` (`{ levelId, band }`).
  - FogExploration: `flags.foundry-isomap.explored`.
- Delete flags in V14 via `document.unsetFlag(MODULE_ID, key)` or `new foundry.data.operators.ForcedDeletion()` in batch `updateEmbeddedDocuments` / `scene.update` calls.
- Position changes go through `TokenDocument#move({ x, y, action, snapped: true, ...extra }, { animate: false, autoRotate: false, showRuler: false, constrainOptions: { ignoreWalls: true, ignoreCost: true }, isomapMove })`, piggybacking `rotation` (persisted even when `lockRotation: true`), `flags.foundry-isomap.moved`, and v2 `flags.foundry-isomap.surface` on the same atomic write; same-XY vertical transfers (`{ isomapMove: "transfer" }`) and rotation-only updates use `TokenDocument#update`.
- All door and feature mutations route through a single authenticated active-GM `User#query` handler **`CONFIG.queries["foundry-isomap.mapAction"]`** (`module/scripts/map-actions.mjs`, replacing the legacy socket door writer); spell template mutations use **`CONFIG.queries["foundry-isomap.template"]`**. On `game.users.activeGM`, v1 door mutations serialize Scene-wide while v2 map actions and spell templates serialize per `(sceneId, levelId)` with Scene/Level access checks. For off-scene Scenes/Levels, `map-actions.mjs` runs one lazy, reusable GM-only `--policy` Wasm instance (pre-`app.create`, detached roots with zero WebGL context, single-flight + 8-entry LRU, 6 s read budget outside the mutation lock) to validate authored door/feature/band policies.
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

### 8. Player Permissions, Queries, Pause, and Selection
- Non-GM players cannot update Scene flags (doors, features, templates). Route player requests over authenticated `User#query` (`CONFIG.queries["foundry-isomap.mapAction"]` and `CONFIG.queries["foundry-isomap.template"]`) to `game.users.activeGM` (never an unauthenticated module socket listener), and **re-validate on the GM side**: reject while `game.paused`, enforce Scene/Level access, forbid non-GMs from feature toggles, secret reveal/conceal, or door lock/unlock, and require `open ↔ closed` against current effective state for players.
- Enforce `game.paused && !game.user.isGM` on token moves too (`GAME.PausedWarning`).
- Non-GM players should never see the map disappear on an accidental floor click (`Option A`): `Bridge#ensurePlayerSelection()` auto-selects an owned token on load (preferring `lastOwnedTokenId`, then a sighted `game.user.character`, then any sighted owned token, then `game.user.character`, then the first owned token), ignores empty-floor clicks and single-token `Shift`-clicks for players, and re-selects on external `releaseAll()` using a re-entrancy guard (`this.selecting`) and `queueMicrotask`. GMs keep unrestricted release to view the full map.

### 9. Keybindings and Pointer Interop
- Left-drag on empty floor in Select draws a marquee; Shift adds, Escape cancels through release, and only middle/right drag pans. Use visible, uncovered figures for selection. For picking, sample stationary sprites at idle frame 0, then test the same full footprint the hover outline shows, yielding to doors.
- The fifth Token HUD button toggles `TokenDocument.hidden` for GMs only. Keep the four owner controls available to players.
- `Ctrl+ArrowLeft/Right` steps through authored poses in angular order, not PNG row order. Save rotation even for locked tokens; use only committed angles for sight and light.
- Register module keybindings with `precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY` and `editable` arrays (never `uneditable`), returning `false` when no isometric stage is mounted so normal Scenes pass through to Foundry.
- Check `~/foundryvtt/client/helpers/interaction/client-keybindings.mjs` before choosing defaults: Foundry already claims `Backspace`/`Delete` (delete token!), `R` (ruler), `U` (unconstrained movement), `T` (target), `C` (character sheet), and `Ctrl+A/Z/X/C/V`. `M`, `0`, and `Home` are free; `cutToken`/`pasteToken` (`Ctrl+X`/`Ctrl+V`) yield when browser text is selected, and `dismissHud` (`Escape`) yields to open Foundry menus/context menus/tours first, closes the isometric Token HUD if open, and otherwise yields to open framed Foundry windows before cancelling active isometric gestures.
- Always clear held movement keys on `window.blur` and stage unmount (`releaseKeys()` in `stage.mjs`) so keys never stick when switching windows or typing in chat/dialogs.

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
- **Kenney corner walls (`tools/make_sample_map.py`):** Straight Kenney wall tiles extend ~31–32 px past the tile centerline; emit `stoneWallCorner_S` at **every** closed back corner (including bookcase walls, not just stone regions) to avoid protruding corner overlap.

### WebGL2 Renderer & CUI Overlay Invariants
- Accumulate lighting in **linear light** (`v ^ 2.2`) and multiply in a single pass — a second multiply squares alpha on translucent tiles and cutaway walls.
- Flush/separate main-pass batch runs before drawing occluded-token silhouettes (`SILHOUETTE_FS` + D24S8 stencil) so map quads never merge into the silhouette shader.
- Grow vertex buffers dynamically rather than capping chunk counts (200 × 200 maps exceed 16k quads).
- `View:overlay()` (`src/main/draw.titan`) paints at `cui_end_frame` *after* `View:input()`. Storing screen hitboxes (`tally_pills`, `template_pills`) during `overlay()` gives exact pixel hit-testing against what the user actually saw on screen. When stacking pills above a token, offset the hover name label (`y - 40.0`) whenever a movement tally pill (`y - 14.0`) is present.
- Create and close CUI status-effect `draw.Image` textures outside `paint` callbacks (`View:prepare_icons` in `src/main/draw.titan`) to avoid `callback.reentry`, and retain the rasterized straight RGBA bytes so icons rebuild after WebGL2 context loss.
- Client **Graphics quality** (`foundry-isomap.graphicsQuality`: `low` / `medium` [default] / `high`, mapped to `0/1/2` in `Bridge#snapshot()`) caps only the 3D `Viewport:target_for` backing DPR (`0.85` / `1.0` / `2.0`), swaps `GroundMaps` transactionally (`1,024` / `1,280` / `2,048` px long-side cap), scales v2 light (`256` / `480` / `640`) and viewer (`6` / `8` / `12`) budgets, and pauses `flame_time` during active pan/drag on `Low`/`Medium` while keeping CUI overlays HiDPI-native.

### Titan `0.6.5` Compiler & Browser Packaging Rules
- **`value is boolean` coerces non-booleans in Titan `0.6.5`:** `nil is boolean` (and string/int `is boolean`) evaluates to `true` on `value`s. Always write exact `v == true` / `v == false` when validating strict JSON booleans (and `v ~= nil` before nullable checks).
- **Avoid Wasm SjLj spill bloat:** In `--target browser` (`wasm-exnref` / SjLj), large functions containing many `catch` or `defer` blocks blow up generated Wasm size. Keep `catch`/`defer` inside small leaf helpers.
- **Never edit generated bridge files by hand:** Edit `src/isomap/bridge.d.ts`, then run `make gen && make gen-check`.
- **Unified Titan OPFS atlas cache & preload (`src/isomap/{cache,atlascodec}.titan`, `module/scripts/wasm-runtime.mjs`):**
  - Live `Stage` passes `atlasCache: true` to mount `/cache` → OPFS `"foundry-isomap.cache"` (`maxHydratedBytes: 160 MiB`, no JS IndexedDB/SQLite/COOP/COEP). Off-scene `--policy` always passes `atlasCache: false` (never spawns `isomap.worker.mjs` or acquires OPFS locks).
  - Hard-partitioned **124 MiB** LRU (`ISOC` v1 premultiplied RGBA8 base slots stored per slot as raw or transparent-zero RLE, whichever is smaller; 64-bit FNV-1a key + independent fingerprint + payload checksum): `sheet` `96 MiB` (`16 MiB` cap, `256` max), `map` `24 MiB` (`16 MiB` cap, `32` max; `map.json` always parsed fresh), `blood` `4 MiB` (`2 MiB` cap, `6` max across tiers `1..3`). Reduced GPU mipmaps stay on `HALVE_FS` (never ship `gpu/capture.bindings.mjs`).
  - Preload-before-`ready` uses up to `4` cooperative Titan Tasks (`2,250 ms` bounded preload wait, `8 ms` yield tranches in `inflate`/`png`/`resample`) over a shared array worklist + `async.ResumeToken` gate (never `async.channel`, which allows at most 1 waiter per direction). Ineligible contexts (insecure non-`localhost` HTTP contexts or missing Worker/OPFS APIs; note HTTP `localhost` *is* a secure context where Chromium exercises real OPFS) skip VFS outright; in eligible contexts, storage-start failures (`OPFSStoreBusyError`, `TypeMismatchError`, `RangeError`, CSP/worker error, or `2 s` startup watchdog) retry silently once without VFS. Same-tab scene switches release the OPFS lock via `await instance.dispose()`.
  - Privacy: `stats` publishes `cachePersistent`, `firstFrameSheetCount`, `firstFramePendingPawns` to all clients and gates all 11 cache/preload diagnostic counters to GM-only; non-GM clients skip hidden unowned tokens during preload/refresh and emit sanitized (`"unavailable"`) sheet notices only for currently visible, live, owned tokens.
- **Keep `module/wasm/` runtime-only:** Compile into `build/wasm/`, strip `sourceMappingURL` with `tools/strip_source_map.py`, and copy only `isomap.{mjs,wasm,wasm.trace,worker.mjs}` plus `*.bindings.mjs` into `module/wasm/`. Never ship `.wasm.map`, `.titan-build.lock`, `.sqlite3.wasm`, or `capture.bindings.mjs` inside `module/wasm/`, installed Foundry data directories, or `foundry-isomap.zip`.
- **WebGL2 context loss during startup:** Guard pipeline/shader creation (`try_draw` / `is_loss`) so `WEBGL_lose_context` before the first frame triggers clean retry rather than terminating `main`.

## Packaging and Local Deployment Checklist

Before pushing or cutting a release:
1. Run `make gen-check && make build && make lint && make check-js && make test` (confirm `61 passed, 0 failed` and port `30614` free).
2. Run `make package` and confirm `build/release/foundry-isomap.zip` includes `wasm/isomap.worker.mjs` and contains no `.wasm.map`, `.titan-build.lock`, `.sqlite3.wasm`, or `capture.bindings.mjs`.
3. Update `README.md`, `doc/map-format.md`, `doc/spritesheet-format.md`, and `shots/README.md` if controls, formats, or screenshots changed.
4. For local testing against Foundry data directories (e.g. `~/foundrydata` and `~/foundrydata-polis`), copy `module/.` into `<foundrydata>/Data/modules/foundry-isomap/` (without `.titan-build.lock` or `.wasm.map`).
