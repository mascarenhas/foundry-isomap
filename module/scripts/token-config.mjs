// Token isometric flags on TokenDocument and Actor#prototypeToken: spritesheet and semi-ghost,
// injected into the Appearance tab of both TokenConfig and PrototypeTokenConfig, with a button
// that opens the embedded Token Editor for users who may upload files.
import { MODULE_ID } from "./scene.mjs";
import { openTokenEditor } from "./token-editor-app.mjs";

export const SPRITESHEET_FLAG = "spritesheet";
export const SEMI_GHOST_FLAG = "semiGhost";

/** The spritesheet path of a TokenDocument or prototype token ("" when it has none). */
export function spritesheetOf(token) {
  const value = foundry.utils.getProperty(token, `flags.${MODULE_ID}.${SPRITESHEET_FLAG}`);
  return typeof value === "string" ? value : "";
}

/** Whether a TokenDocument or prototype token ignores interior props and narrow passages. */
export function semiGhostOf(token) {
  return foundry.utils.getProperty(token, `flags.${MODULE_ID}.${SEMI_GHOST_FLAG}`) === true;
}

/**
 * Adds the isometric spritesheet and semi-ghost fields to a TokenConfig or PrototypeTokenConfig
 * (their `render` hooks). Both are ordinary form inputs named after their flags, so the sheet's
 * own submission stores them on the TokenDocument or in `Actor#prototypeToken`.
 */
export function addSpritesheetField(app, element) {
  const tab = element.querySelector('.tab[data-tab="appearance"]');
  if (!tab) return;
  const doc = app.token ?? app.document;

  let sheetGroup = tab.querySelector(".isomap-spritesheet");
  if (!sheetGroup) {
    const name = `flags.${MODULE_ID}.${SPRITESHEET_FLAG}`;
    const input = foundry.applications.elements.HTMLFilePickerElement.create({
      name, type: "image", value: spritesheetOf(doc) });
    sheetGroup = foundry.applications.fields.createFormGroup({
      input,
      label: game.i18n.localize("ISOMAP.Spritesheet.Label"),
      hint: game.i18n.localize("ISOMAP.Spritesheet.Hint"),
    });
    sheetGroup.classList.add("isomap-spritesheet");
    if (game.user.can("FILES_UPLOAD")) {
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "isomap-edit-sheet icon fa-solid fa-pen-ruler";
      edit.dataset.tooltip = game.i18n.localize("ISOMAP.Editor.Edit");
      edit.setAttribute("aria-label", edit.dataset.tooltip);
      edit.addEventListener("click", () => openTokenEditor(app));
      (sheetGroup.querySelector(".form-fields") ?? sheetGroup).append(edit);
    }
    // A spritesheet is a WebP or legacy PNG with embedded frame metadata.
    let accepted = input.value;
    input.addEventListener("change", () => {
      if (!input.value || /\.(?:webp|png)(\?.*)?$/i.test(input.value)) {
        accepted = input.value;
        return;
      }
      ui.notifications.warn(game.i18n.localize("ISOMAP.Spritesheet.NotSheet"));
      input.value = accepted;
    });
    const after = tab.querySelector(".token-image-group") ?? tab.firstElementChild;
    if (after) after.after(sheetGroup);
    else tab.prepend(sheetGroup);
  }

  if (!tab.querySelector(".isomap-semi-ghost")) {
    const input = foundry.applications.fields.createCheckboxInput({
      name: `flags.${MODULE_ID}.${SEMI_GHOST_FLAG}`,
      value: semiGhostOf(doc),
    });
    const group = foundry.applications.fields.createFormGroup({
      input,
      label: game.i18n.localize("ISOMAP.SemiGhost.Label"),
      hint: game.i18n.localize("ISOMAP.SemiGhost.Hint"),
    });
    group.classList.add("isomap-semi-ghost");
    sheetGroup.after(group);
  }
}

