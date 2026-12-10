// A minimal game system for the foundry-isomap end-to-end tests: two Actor types and one Actor
// sheet, so that opening a Token's Actor sheet has something to open.
const { HandlebarsApplicationMixin } = foundry.applications.api;

class TestActorSheet extends HandlebarsApplicationMixin(foundry.applications.sheets.ActorSheetV2) {
  static DEFAULT_OPTIONS = { classes: ["isomap-test-actor"], position: { width: 360, height: 220 } };
  static PARTS = { body: { template: "systems/isomap-test-system/actor-sheet.hbs" } };

  async _prepareContext(options) {
    return { ...(await super._prepareContext(options)), actor: this.document };
  }
}

Hooks.once("init", () => {
  foundry.documents.collections.Actors.registerSheet("isomap-test-system", TestActorSheet, { makeDefault: true });
});
