// The bridge between the isometric renderer (Titan, WebAssembly) and Foundry VTT (module
// `isomap.bridge`). Foundry stays the source of truth: the renderer reads the viewed Scene as a
// JSON snapshot and asks Foundry to change it with the commands below; it never keeps Scene or
// Token state of its own. The JavaScript side is module/scripts/bridge.mjs.

/**
 * The viewed Scene as JSON: userId, levelId, levelBase, mapVersion, defaultAction, paused,
 * hudTokenId, settings, grid, environment, active tool, flags (v1 doors + doorsEncoded or
 * v2 doorStates + features, and Level-filtered templates), visible V14 Regions with raw
 * shape coordinates, and every Token (position, size, elevation, surface, rotation,
 * disposition, sight, spritesheet, semiGhost, movementAction, committed move correlation,
 * effects, statuses, dead, ownership, lock, control, moved, lightAngle, inStartedCombat,
 * combatHidden, combatDefeated, moveSelf, moveFrom, moveKind, cancelPending, cancelOf, restOf).
 * Root combatId identifies the active started encounter. showCursor, showRuler, canPing
 * and reduceMotion drive transient activity, which is never part of this snapshot.
 */
declare function snapshot(): string;

/**
 * Subscribes to the page's events:
 * - `event("change", reason)` after each change of what `snapshot` returns
 * - `event("moveKey", "down:<direction>" | "up:<direction>" | "reset")` for movement keys
 * - `event("hud", "refresh")` when opening a HUD, even if the same token was just closed
 * - `event("rotate", "-1" | "1")` when the user cycles controlled Token facings with Ctrl+Left/Right
 * - `event("clipboard", "cut" | "paste")` when the user cuts tokens or pastes the cut ones
 * - `event("clipboard", "copy:" + json | "paste:" + json)` when the user copies tokens, or pastes
 *   the copied ones; `[{x,y,width,height,surface}]` are Foundry's copied Tokens, centers in cells
 * - `event("templateConfig", json)` when template tool options (`coneAngle`, `lineWidth`) change
 * - `event("cancel", "escape" | "secondary" | "walk")` to cancel a gesture, chord or own walk
 * - `event("pointKey", "down" | "up" | "reset")` for the intentional pointer
 * - `event("alt", "down" | "up")` for hover when the canvas lacks keyboard focus
 * - `event("tracker", json)` with `{action:"hover"|"out"|"center"|"ping",id}` (Token id)
 * - `event("presence", json)` with `{userId,name,rgb,canPing,frame}`; null frame clears
 *   geometry, not a brief tracker pulse. `{userId,drop:true,frame:null}` removes the peer.
 * - `event("surface", bandName)` when the client-local View surface selector changes ("" = Top)
 * - `event("traverse", bandName)` when the user triggers an explicit same-cell link transfer
 * - `event("drop", json)` (`{request, x, y, shift}` canvas points) to invert a v2 Actor drop point
 * - `event("pointer", "enter" | "leave")` as the pointer enters and leaves the map
 * - `event("view", "fit")` to show the whole map again
 * - `event("pullView", json)` with `{camX,camY,zoom}` in iso pixels and local scale.
 *   Returns true when queued, false if unavailable, busy, blank or invalid. Never changes planes.
 * - `event("camera", json)` with the same camera for a Gamemaster's own view (`pullView` never
 *   moves one); false for players, during a gesture or when invalid
 * - `event("frame", "")` to draw a frame and answer with `frameDrawn`
 * - `event("fog", ...)` about the stored exploration ("load", "reset", "saved N", "failed N", "flush").
 * Other events return true. One subscriber lives until the page disposes the program.
 */
declare function watch(/** @titan-async-callback */ event: (name: string, payload: string) => boolean): void;

/**
 * Controls Token `id` (`Token#control`). `additive` (Shift) keeps the other controlled Tokens,
 * and releases Token `id` instead when it is controlled already.
 */
declare function controlToken(id: string, additive: boolean): void;

/**
 * Controls a batch of Tokens from a JSON array of Token IDs (box-select marquee).
 * When `additive` (Shift) is false, replaces the current selection (releasing all for GM if empty;
 * keeping selection for non-GM players if empty). When `additive` is true, adds all listed owned
 * Tokens without toggling already-controlled ones off.
 */
declare function controlTokens(idsJson: string, additive: boolean): void;

/** Releases every controlled Token (`TokenLayer#releaseAll`). */
declare function releaseTokens(): void;


/**
 * Moves Token `id` so that its top-left corner is at (`x`, `y`) Scene pixels, facing `rotation`
 * degrees (`TokenDocument#move` for position changes, `TokenDocument#update` for same-XY vertical
 * support transfers or rotation-only updates). `rotation` < 0 keeps the Token's rotation. When
 * `moved` > 0 and position or support changed, adds `moved` (measured in the Scene's grid units)
 * to the Token's movement tally flag. When `teleport` is true, dispatches position moves as a
 * Foundry V14 `"blink"` teleport action correlated on all clients. On v2 maps, non-empty `surface`
 * commits Level-qualified `flags.foundry-isomap.surface` atomically; pass `""` on every v1 or
 * rotation-only call to leave support unchanged. `action` is the chosen Foundry action ID,
 * or "" for a rotation or same-cell transfer.
 */
declare function moveToken(
  id: string,
  x: number,
  y: number,
  rotation: number,
  moved: number,
  teleport: boolean,
  surface: string,
  action: string,
): void;

/**
 * Teleports a cut formation in one Foundry operation (`Scene#moveTokens`), adding nothing to the
 * movement tallies: JSON `[{id,x,y,surface}]` with top-left corners in Scene pixels and `surface`
 * as in `moveToken`. Returns false, moving nobody and saying why, when one of them cannot move now.
 */
declare function moveTokens(movesJson: string): boolean;

/**
 * Pastes Foundry's copied Tokens (`TokenLayer#pasteObjects`) at JSON `[{x,y,surface}]`, one place
 * per copied Token in the order of the clipboard event.
 */
declare function pasteTokens(placesJson: string): void;

/** Retires this live walk. A nonnegative rest is the authorized combat arrival rotation. */
declare function finishWalk(id: string, moveId: string, rest: number, combatId: string): void;

/** Transient `{cursor,big,halo,path,ping}` JSON, or "" to clear; host scopes and throttles. */
declare function sendPresence(frameJson: string, immediate: boolean): void;

/** GM-only map action. expected is a JSON-encoded boolean or secret-door state string. */
declare function useSwitch(id: string, expected: string): void;

/**
 * Clears the movement tally flag on Token `id`, or on the controlled Tokens (or all Tokens on the
 * Scene for a Gamemaster when none are controlled) when `id` is "".
 */
declare function resetMovement(id: string): void;

/** Opens (or toggles closed) the simplified Token HUD for Token `id`, or closes it when `id` is "". */
declare function openTokenHud(id: string): void;

/** Opens the sheet of the Actor of Token `id`, if it has one. */
declare function openActorSheet(id: string): void;

/** Opens the Token configuration sheet of Token `id`. */
declare function openTokenSheet(id: string): void;

/**
 * Answers `event("frame", "")` while the new frame is being drawn. The page can read the canvas
 * once the running script ends, but no later than this animation frame: WebGL then clears it.
 */
declare function frameDrawn(): void;

/**
 * Fetches and rasterizes a status-effect icon (SVG, WebP, PNG, etc.) into a `size` x `size`
 * straight RGBA byte buffer (`size * size * 4` bytes, or empty on failure). Cached by URL and size.
 */
declare function loadIcon(url: string, size: TitanInt): Promise<Uint8Array>;

/**
 * Places a spell area template (JSON `{kind, x, y, distance, angle, width, rotation, color?, surface?}`).
 */
declare function addTemplate(templateJson: string): void;

/** Removes a placed spell area template by `id` (GM: any; player: own only). */
declare function removeTemplate(id: string): void;

/** Clears placed spell area templates on the viewed Level (GM: all; player: own only). */
declare function clearTemplates(): void;

/**
 * Asks the active GM (`foundry-isomap.mapAction`) to change door `id` to `state`
 * ("open", "closed", "locked", or GM-only "secret"), checked against `expected` current state
 * (`""` if unspecified; GM reveal sends `state="closed"`, `expected="secret"`).
 */
declare function setDoor(id: string, state: string, expected: string): void;

/**
 * `BaseGrid#measurePath` length in Scene grid units. The JSON array contains Scene pixel
 * points `{x, y}` and on v2 an `elevation` in grid distance units on every point including 0.
 */
declare function measurePath(pointsJson: string): number;

/** Private live GM policy `{ok:true,policy:{version,bands,doors,features}}`; never public state. */
declare function setMapPolicy(json: string): void;

/** V2 Actor drop result in Scene pixels, before applying the native token pivot. */
declare function resolveDrop(request: TitanInt, sceneX: number, sceneY: number, band: string, ok: boolean): void;

/** HUD anchor in canvas points, hidden while the Token is unseen or covered by another surface. */
declare function setHudAnchor(id: string, canvasX: number, canvasY: number, visible: boolean): void;

/**
 * Updates the client-local View surface selector UI on stacked v2 maps with JSON
 * `{stacked, selected, choices: [{id, label?}], traverse?: [{band, label?}]}` (or `""` to hide).
 */
declare function setSurfaceChoices(json: string): void;

/**
 * What the user's Tokens have explored of the viewed Scene, as the renderer last stored it with
 * `saveExplored` ("" when nothing is stored, or not loaded yet: `event("fog", "load")` follows).
 */
declare function explored(): string;

/**
 * Stores what the user's Tokens have explored of the viewed Scene (the user's FogExploration);
 * `event("fog", "saved REVISION")` or `"failed REVISION"` answers.
 */
declare function saveExplored(record: string, revision: number): void;

/** The localized text `ISOMAP.<key>`, with `{name}` placeholders filled from `data` (a JSON object). */
declare function localize(key: string, data: string): string;

/** Shows a Foundry notification; `level` is "info", "warn" or "error". */
declare function notify(level: string, message: string): void;

/**
 * Publishes renderer state to the page as JSON under `topic`: "phase" (loading progress and
 * failures), "map" (the bundle's name and size) and "view" (the projection, for mapping page
 * coordinates to Scene coordinates). "walkLive" is a private [{id,moveId}] replacement
 * for the local move owner, not a public status report.
 */
declare function publish(topic: string, payload: string): void;
