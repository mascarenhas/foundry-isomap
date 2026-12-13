// Private to the GM's live Stage and its headless --policy reader. No UI or VFS grants are
// necessary to register this callable. The host releases it with its owning Wasm instance.
/** Receives one JSON job and returns one JSON reply; use callTask for cancellable bundle loads. */
declare function registerAuthority(/** @titan-async-callback */ dispatch: (job: string) => string): void;
