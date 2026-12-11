// The token spritesheet: a module flag on TokenDocument and on an Actor's prototype token, with a
// field in the Appearance tab of both configuration sheets.
import { MODULE_ID } from "./scene.mjs";

export const SPRITESHEET_FLAG = "spritesheet";

/** The spritesheet path of a TokenDocument or prototype token ("" when it has none). */
export function spritesheetOf(token) {
  const value = foundry.utils.getProperty(token, `flags.${MODULE_ID}.${SPRITESHEET_FLAG}`);
  return typeof value === "string" ? value : "";
}

/**
 * Adds the spritesheet field to a TokenConfig or PrototypeTokenConfig (their `render` hooks).
 * The field is an ordinary form input named after the flag, so the sheet's own submission
 * stores it: on the TokenDocument, or in `Actor#prototypeToken`.
 */
export function addSpritesheetField(app, element) {
  const tab = element.querySelector('.tab[data-tab="appearance"]');
  if (!tab || tab.querySelector(".isomap-spritesheet")) return;
  const name = `flags.${MODULE_ID}.${SPRITESHEET_FLAG}`;
  const input = foundry.applications.elements.HTMLFilePickerElement.create({
    name, type: "image", value: spritesheetOf(app.token ?? app.document) });
  const group = foundry.applications.fields.createFormGroup({
    input,
    label: game.i18n.localize("ISOMAP.Spritesheet.Label"),
    hint: game.i18n.localize("ISOMAP.Spritesheet.Hint"),
  });
  group.classList.add("isomap-spritesheet");
  // A spritesheet is a PNG (its frame layout is a PNG text chunk).
  let accepted = input.value;
  input.addEventListener("change", () => {
    if (!input.value || /\.png(\?.*)?$/i.test(input.value)) {
      accepted = input.value;
      return;
    }
    ui.notifications.warn(game.i18n.localize("ISOMAP.Spritesheet.NotPng"));
    input.value = accepted;
  });
  const after = tab.querySelector(".token-image-group") ?? tab.firstElementChild;
  if (after) after.after(group);
  else tab.prepend(group);
}
