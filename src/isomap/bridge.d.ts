// The bridge between the isometric renderer (Titan, WebAssembly) and Foundry VTT (module
// `isomap.bridge`). Foundry stays the source of truth: the renderer reads the viewed Scene as a
// JSON snapshot and asks Foundry to change it with the commands below; it never keeps Scene or
// Token state of its own. The JavaScript side is module/scripts/bridge.mjs.

/**
 * The viewed Scene as JSON: user, settings, grid, environment, active tool, door states, and every Token
 * (position, size, rotation, disposition, sight, spritesheet, ownership, control).
 */
declare function snapshot(): string;

/**
 * Subscribes to the page's events: `event("change", reason)` after each change of what
 * `snapshot` returns, `event("nudge", "dx,dy")` when the user steps the controlled Tokens with
 * the keyboard, and `event("pointer", "enter" | "leave")` as the pointer enters and leaves the
 * map (the page's interface floats over it), `event("view", "fit")` to show the whole map
 * again, and `event("fog", ...)` about the stored exploration: "load" (it arrived), "reset" (it
 * was reset), "saved N" / "failed N" (Foundry stored, or failed to store, revision N sent with
 * `saveExplored`), "flush" (the map goes away: store what is unsaved now). There is one
 * subscriber; it lives until the page disposes the program.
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
 * degrees (`TokenDocument#update`). `rotation` < 0 keeps the Token's rotation. When `moved` > 0,
 * adds `moved` (measured in the Scene's grid units) to the Token's movement tally flag.
 */
declare function moveToken(id: string, x: number, y: number, rotation: number, moved: number): void;

/**
 * Clears the movement tally flag on Token `id`, or on the controlled Tokens (or all Tokens on the
 * Scene for a Gamemaster when none are controlled) when `id` is "".
 */
declare function resetMovement(id: string): void;
/** Opens the sheet of the Actor of Token `id`, if it has one. */
declare function openActorSheet(id: string): void;

/** Opens the Token configuration sheet of Token `id`. */
declare function openTokenSheet(id: string): void;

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
