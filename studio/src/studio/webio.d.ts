// Only local files and display state cross this boundary. Bytes are raw, not UTF-8.
// The embedding host sends its initial document under batch key "preload"; the editor drops it
// once any other batch has arrived or a document is open, and only it can publish preload-failed.
declare function connect(/** @titan-async-callback */ receive:
  (action: string, batch: string, name: string, bytes: Uint8Array, last: boolean) => boolean): void;
declare function chooseFiles(action: string): void;
// The host replies through receive outside this binding.
declare function saveFile(ticket: string, name: string, mime: string, bytes: Uint8Array, facts: string): void;
declare function publishStatus(topic: string, json: string): void;
declare function setLocale(lang: string): void;
declare function openUrl(path: string): void;
declare function loadSample(id: string): void;
