// The bridge between the isometric renderer (Titan, WebAssembly) and Foundry VTT (module
// `isomap.bridge`). Foundry stays the source of truth: the renderer reads the viewed Scene as a
// JSON snapshot and asks Foundry to change it with the commands below; it never keeps Scene or
// Token state of its own. The JavaScript side is module/scripts/bridge.mjs.

/**
 * The viewed Scene as JSON: user, settings, grid, environment, active tool, door states,
 * level-scoped spell templates (plus visible V14 Region templates), and every Token
 * (position, size, rotation, disposition, sight, spritesheet, semiGhost, movementAction,
 * committed move correlation, effects, statuses, dead, ownership, control, moved).
 */
declare function snapshot(): string;

/**
 * Subscribes to the page's events:
 * - `event("change", reason)` after each change of what `snapshot` returns
 * - `event("nudge", "dx,dy")` when the user steps controlled Tokens with the keyboard
 * - `event("rotate", "-1" | "1")` when the user cycles controlled Token facings with Ctrl+Left/Right
 * - `event("clipboard", "cut" | "paste")` when the user triggers Cut/Paste teleport
 * - `event("templateConfig", json)` when template tool options (`coneAngle`, `lineWidth`) change
 * - `event("mods", payload)` when live modifier keys (`"0"`..`"3"`: `1` = Ctrl/Meta, `2` = Shift)
 *   change on the page, or `"up:<mask>"` on left-button `pointerup` to latch release-time modifiers
 * - `event("cancel", reason)` when Escape cancels an active drag, measurement, template tool, or cut buffer
 * - `event("pointer", "enter" | "leave")` as the pointer enters and leaves the map
 * - `event("view", "fit")` to show the whole map again
 * - `event("fog", ...)` about the stored exploration ("load", "reset", "saved N", "failed N", "flush").
 * There is one subscriber; it lives until the page disposes the program.
 */
declare function watch(/** @titan-async-callback */ event: (name: string, payload: string) => void): void;

/**
 * Controls Token `id` (`Token#control`). `additive` (Shift) keeps the other controlled Tokens,
 * and releases Token `id` instead when it is controlled already.
 */
declare function controlToken(id: string, additive: boolean): void;

/** Releases every controlled Token (`TokenLayer#releaseAll`). */
declare function releaseTokens(): void;

/**
 * Moves Token `id` so that its top-left corner is at (`x`, `y`) Scene pixels, facing `rotation`
 * degrees (`TokenDocument#move` for position changes, `TokenDocument#update` for rotation-only).
 * `rotation` < 0 keeps the Token's rotation. When `moved` > 0, adds `moved` (measured in the
 * Scene's grid units) to the Token's movement tally flag. When `teleport` is true, dispatches
 * the move as a Foundry V14 `"blink"` teleport action correlated on all clients.
 */
declare function moveToken(id: string, x: number, y: number, rotation: number, moved: number, teleport: boolean): void;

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
 * Fetches and rasterizes a status-effect icon (SVG, WebP, PNG, etc.) into a `size` x `size`
 * straight RGBA byte buffer (`size * size * 4` bytes, or empty on failure). Cached by URL and size.
 */
declare function loadIcon(url: string, size: TitanInt): Promise<Uint8Array>;

/** Places a spell area template (JSON `{kind, x, y, distance, angle, width, rotation, color?}`). */
declare function addTemplate(templateJson: string): void;

/** Removes a placed spell area template by `id` (GM: any; player: own only). */
declare function removeTemplate(id: string): void;

/** Clears placed spell area templates on the viewed Level (GM: all; player: own only). */
declare function clearTemplates(): void;

/** Asks for door `id` of the map to become `state` ("open", "closed" or "locked"). */
declare function setDoor(id: string, state: string): void;

/**
 * The length, in the Scene's grid units, of the path through `waypoints`: a JSON array
 * [x0, y0, x1, y1, ...] of Scene pixel coordinates (`BaseGrid#measurePath`).
 */
declare function measurePath(waypoints: string): number;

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
 * coordinates to Scene coordinates).
 */
declare function publish(topic: string, payload: string): void;
