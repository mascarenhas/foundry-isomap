// Where the embedded editors store what they save: a data-relative world folder (the
// `assetFolder` world setting, default `worlds/<world-id>/isomap`) with `maps/` and `tokens/`
// subfolders that the active Gamemaster creates. Saved files are content-addressed
// (`<slug>-<sha8>.isomap.webp`, `<slug>-<sha8>.webp`), so an upload never replaces other content.
import { MODULE_ID } from "./scene.mjs";

export const ASSET_FOLDER = "assetFolder";
export const MAPS = "maps";
export const TOKENS = "tokens";

const SHA256 = /^[0-9a-f]{64}$/;
const SAVED_SUFFIX = /(?:\.(?:isomap\.webp|webp|png|zip))+$/i;

/**
 * The decoded form of a data path: Foundry's folder picker stores its URL-encoded target
 * (`My%20Maps`), a typed value is plain, and the server decodes either before using it.
 */
export function decodedPath(path) {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/**
 * The folder the editors save into for setting `value` in world `worldId`, decoded. An invalid
 * value (not relative to Foundry's data directory) falls back to the default and is reported as `invalid`.
 * @returns {{path: string, invalid: boolean}}
 */
export function effectiveFolder(value, worldId) {
  const fallback = `worlds/${worldId}/isomap`;
  if (typeof value !== "string" || !value.trim()) return { path: fallback, invalid: false };
  const path = decodedPath(value.trim()).replace(/\/+$/, "");
  const parts = path.split("/");
  const invalid = /[\\#?]/.test(path) || parts.some(part => !part || part === "." || part === "..");
  return invalid ? { path: fallback, invalid: true } : { path, invalid: false };
}

/** Every directory to create for (decoded) `folder`, parents first, then its `maps/` and `tokens/`. */
export function folderTree(folder) {
  const parts = folder.split("/");
  const tree = parts.map((_, i) => parts.slice(0, i + 1).join("/"));
  return [...tree, `${folder}/${MAPS}`, `${folder}/${TOKENS}`];
}

/** The file stem of an editor's suggested name, without its folders and every saved-format suffix. */
function stemOf(name) {
  return String(name ?? "").split(/[\\/]/).at(-1).replace(SAVED_SUFFIX, "");
}

/**
 * The stored name of a WebP save: `<slug>-<sha8>.isomap.webp` for a map, `<slug>-<sha8>.webp` for
 * a spritesheet.
 * @param {"map"|"sheet"} kind
 * @param {string} mime     Must be `image/webp`: the editors save nothing else.
 * @param {string} name     The editor's suggested file name.
 * @param {string} sha256   The saved bytes' SHA-256, 64 lowercase hex digits.
 */
export function assetName(kind, mime, name, sha256) {
  if (typeof sha256 !== "string" || !SHA256.test(sha256)) throw new Error("Invalid content hash");
  const ext = mime !== "image/webp" ? null : kind === "map" ? ".isomap.webp" : kind === "sheet" ? ".webp" : null;
  if (!ext) throw new Error(`Unsupported export type: ${kind} ${mime}`);
  const slug = stemOf(name).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/, "")
    || (kind === "map" ? "map" : "token");
  return `${slug}-${sha256.slice(0, 8)}${ext}`;
}

/** The name of a local WebP tileset download: the editor's stem, made safe. */
export function downloadName(name, mime) {
  if (mime !== "image/webp") throw new Error(`Unsupported export type: ${mime}`);
  const stem = stemOf(name).replace(/[^\p{L}\p{N} _.-]/gu, "_").replace(/^\.+/, "").trim().slice(0, 120);
  return `${stem || "tileset"}.webp`;
}

/** Folder creation runs one at a time; GM uploads wait for the latest run. */
let provisioning = Promise.resolve();
let warnedInvalid = null;

/** Registers the `assetFolder` world setting (`init`). */
export function registerAssetSettings() {
  game.settings.register(MODULE_ID, ASSET_FOLDER, {
    name: "ISOMAP.Settings.AssetFolder.Name",
    hint: "ISOMAP.Settings.AssetFolder.Hint",
    scope: "world", config: true, restricted: true, type: String, default: "", filePicker: "folder",
    // Fires when the first custom value creates the Setting document as well as on later updates.
    onChange: () => provisionAssetFolder(),
  });
}

/** The effective asset folder of this world (warns once per invalid value). */
export function assetFolder() {
  const value = game.settings.get(MODULE_ID, ASSET_FOLDER);
  const { path, invalid } = effectiveFolder(value, game.world.id);
  if (invalid && warnedInvalid !== value) {
    warnedInvalid = value;
    ui.notifications.warn(game.i18n.localize("ISOMAP.Settings.AssetFolder.Invalid"));
  }
  return path;
}

/**
 * Creates the asset folder and its subfolders on the active Gamemaster's client (`ready` and the
 * setting's `onChange`). Existing directories are fine: another Gamemaster may race this one.
 */
export function provisionAssetFolder() {
  if (!game.user?.isGM || game.user !== game.users.activeGM) return provisioning;
  const folder = assetFolder();
  const FP = foundry.applications.apps.FilePicker.implementation;
  provisioning = provisioning.then(async () => {
    for (const path of folderTree(folder)) {
      try {
        await FP.createDirectory("data", foundry.utils.encodeURL(path), {});
      } catch (error) {
        if (!/EEXIST/.test(String(error?.message))) throw error;
      }
    }
  }).catch(error => {
    ui.notifications.warn(game.i18n.format("ISOMAP.Settings.AssetFolder.ProvisionFailed",
      { message: String(error?.message ?? error) }));
  });
  return provisioning;
}

/**
 * Uploads `file` into the asset folder's `sub` folder and returns the stored path exactly as
 * Foundry reports it (URL-encoded). Users who may only upload never create or browse directories.
 * @param {"maps"|"tokens"} sub
 * @param {File} file
 * @returns {Promise<string>}
 */
export async function uploadAsset(sub, file) {
  const dir = `${assetFolder()}/${sub}`;
  if (game.user.isGM) await provisioning;
  const FP = foundry.applications.apps.FilePicker.implementation;
  const response = await FP.upload("data", foundry.utils.encodeURL(dir), file, {}, { notify: false });
  const path = response?.path;
  if (typeof path !== "string" || !path) {
    throw new Error(game.user.isGM ? game.i18n.format("ISOMAP.Settings.AssetFolder.ProvisionFailed",
      { message: dir }) : game.i18n.localize("ISOMAP.Editor.NoFolder"));
  }
  if (!storedAs(path, dir, file.name)) throw new Error(`Unexpected upload path: ${path}`);
  return path;
}

/** Whether the path Foundry returned for an upload names exactly `name` in (decoded) folder `dir`. */
export function storedAs(path, dir, name) {
  return decodedPath(path) === `${dir}/${name}`;
}
