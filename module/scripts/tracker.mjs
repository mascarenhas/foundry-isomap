// Combat Tracker intent, not PIXI visibility: a bundle can have walls or light where
// native Foundry has none. Titan alone decides whether the indicated figure is visible.
const ROW = ".combatant[data-combatant-id]";

export function watchTracker(bridge) {
  const roots = new Map();
  let hovered, pan;
  const send = (action, id) => bridge.send("tracker", JSON.stringify({ action, id }));
  const clear = app => {
    if (hovered?.app !== app) return;
    send("out", hovered.id);
    hovered = null;
  };
  function remove(app) {
    clear(app);
    roots.get(app)?.abort();
    roots.delete(app);
  }
  function resolve(app, row) {
    if (!row || !bridge.isCurrent()) return;
    const c = app.viewed?.combatants.get(row.dataset.combatantId);
    const doc = c?.token;
    if (!doc || !c.visible || c.sceneId !== bridge.sceneId || doc.parent !== bridge.scene
        || (bridge.level && !doc.locatedInLevel(bridge.level))) return;
    if (!game.user.isGM && (doc.hidden || doc.isSecret || c.hidden)) return;
    return doc;
  }
  function mount(app) {
    remove(app);
    if (!app?.rendered || !app.element) return;
    const ctrl = new AbortController();
    roots.set(app, ctrl);
    const options = { signal: ctrl.signal, capture: true };
    app.element.addEventListener("pointerover", event => {
      const row = event.target.closest(ROW);
      if (!row || row.contains(event.relatedTarget)) return;
      const doc = resolve(app, row);
      if (!doc || hovered?.id === doc.id) return;
      hovered = { app, id: doc.id };
      send("hover", doc.id);
    }, options);
    app.element.addEventListener("pointerout", event => {
      const row = event.target.closest(ROW);
      if (row && !row.contains(event.relatedTarget)) clear(app);
    }, options);
    app.element.addEventListener("click", event => {
      if (event.button !== 0 || !bridge.isCurrent()) return;
      const action = event.target.closest("[data-action]")?.dataset.action;
      const row = event.target.closest(ROW);
      if (!row) return;
      if (action === "panToCombatant" || action === "pingCombatant") {
        // Do not let core send a second world-coordinate ping or reject a native-invisible
        // figure which is actually visible on the bundle.
        event.stopImmediatePropagation();
        event.preventDefault();
        const doc = resolve(app, row);
        if (!doc) return;
        if (action === "panToCombatant") send("center", doc.id);
        else if (game.user.hasPermission("PING_CANVAS")) send("ping", doc.id);
      } else if (action === "activateCombatant" && event.detail < 2 && !event.target.closest("input,button")) {
        // Let Foundry do the real control and wait until its click handlers have run.
        const doc = resolve(app, row);
        if (!doc) return;
        clearTimeout(pan);
        pan = setTimeout(() => {
          if (roots.has(app) && doc === resolve(app, row) && doc.object?.controlled) send("center", doc.id);
        }, 0);
      }
    }, options);
  }
  const hooks = [
    ["renderCombatTracker", Hooks.on("renderCombatTracker", mount)],
    ["closeCombatTracker", Hooks.on("closeCombatTracker", remove)],
    // A row over a native-invisible Token has no hoverToken hook; the DOM owns hover-in.
    ["hoverToken", Hooks.on("hoverToken", (token, active) => {
      if (!active && hovered?.id === token.id && !hovered.app.element?.querySelector(`${ROW}:hover`)) clear(hovered.app);
    })],
  ];
  if (ui.combat) {
    mount(ui.combat);
    if (ui.combat.popout) mount(ui.combat.popout);
  }
  return () => {
    clearTimeout(pan);
    for (const c of roots.values()) c.abort();
    roots.clear();
    for (const [hook, id] of hooks) Hooks.off(hook, id);
  };
}
