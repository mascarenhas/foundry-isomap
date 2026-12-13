// Lightweight DOM overlays mounted inside #isomap-stage:
// 1. Simplified Token HUD (right-click on a token): Token Config, Actor Sheet, Status Effects
//    palette, Movement Mode (including Default / inferred), combat and GM visibility toggles.
// 2. Floating Spell Template options pill (Cone angle / Line width) when placing cones or lines.
// 3. Top floating bar: local performance metrics, Surface selector and GM Global Light toggle.
import { MODULE_ID } from "./scene.mjs";

const CONE_ANGLES = [
  { value: 53.13, label: "53°" },
  { value: 60, label: "60°" },
  { value: 90, label: "90°" },
];

const LINE_WIDTHS = [
  { value: 1, label: "1" },
  { value: 2, label: "2" },
];

const HUD_MARGIN = 10;

/** Returns an element's visible bounding rect if mounted and non-empty, else null. */
function visibleRect(id) {
  const el = document.getElementById(id);
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  if (typeof getComputedStyle === "function" && getComputedStyle(el).visibility === "hidden") return null;
  return rect;
}

/** Computes the unobstructed safe region inside `#isomap-stage` relative to `stageRect`. */
export function safeStageBounds(stageRect, margin = HUD_MARGIN) {
  let left = margin;
  let right = stageRect.width - margin;
  const top = margin;
  const bottom = stageRect.height - margin;

  const sidebar = visibleRect("sidebar");
  if (sidebar) right = Math.min(right, sidebar.left - stageRect.left - margin);

  const controls = visibleRect("scene-controls");
  if (controls) left = Math.max(left, controls.right - stageRect.left + margin);

  const hotbar = visibleRect("hotbar");
  const hotbarBox = hotbar ? {
    left: hotbar.left - stageRect.left,
    right: hotbar.right - stageRect.left,
    top: hotbar.top - stageRect.top,
  } : null;

  if (right < left) right = left;
  return { left, right, top, bottom, hotbar: hotbarBox };
}

/** Whether a Foundry V14 movement action config may be selected for `document`. */
function canSelectMovement(config, document) {
  if (!config) return false;
  if (typeof config.canSelect === "function") return Boolean(config.canSelect(document));
  return config.canSelect !== false;
}

/** Localized label helper compatible with V14 (`game.i18n.localize`). */
function loc(key) {
  return key ? game.i18n.localize(key) : "";
}

/**
 * Computes Foundry V14 status-effect choices for `document`, matching `TokenHUD#_getStatusEffectChoices`.
 */
function statusEffectChoices(document) {
  const actor = document.actor;
  const list = [];
  for (const status of foundry.utils.iterateValues(CONFIG.statusEffects)) {
    if (!status?.id) continue;
    if ((status.hud === false) || (status.hud?.actorTypes?.includes(actor?.type) === false)) continue;
    list.push({
      _id: status._id,
      id: status.id,
      title: loc(status.name ?? status.id),
      src: status.img ?? "",
      order: status.order ?? 0,
      isActive: false,
      isOverlay: false,
    });
  }
  list.sort((a, b) => (a.order - b.order) || a.title.localeCompare(b.title, game.i18n.lang));
  const byId = new Map(list.map(c => [c.id, c]));
  for (const effect of actor?.effects ?? []) {
    for (const statusId of effect.statuses ?? []) {
      const choice = byId.get(statusId);
      if (!choice) continue;
      if (choice._id) {
        if (choice._id !== effect.id) continue;
      } else if (effect.statuses.size !== 1) {
        continue;
      }
      choice.isActive = true;
      if (effect.getFlag("core", "overlay")) choice.isOverlay = true;
      break;
    }
  }
  return list;
}

/**
 * Computes Foundry V14 movement-action choices for `document`, matching `TokenHUD#_getMovementActionChoices`
 * (including the native Default / inferred entry when `_source.movementAction === null`).
 */
function movementActionChoices(document) {
  const actions = CONFIG.Token.movement?.actions ?? {};
  const currentAction = document._source?.movementAction ?? null;
  const inferred = !currentAction
    ? (document.movementAction ?? CONFIG.Token.movement?.defaultAction ?? "walk")
    : (typeof document._inferMovementAction === "function"
      ? document._inferMovementAction()
      : (CONFIG.Token.movement?.defaultAction ?? "walk"));
  const defaultCfg = actions[inferred] ?? actions.walk ?? {};
  const choices = [{
    id: "",
    label: `${loc("COMMON.Default")} (${loc(defaultCfg.label ?? inferred)})`,
    icon: defaultCfg.icon ?? "fa-solid fa-person-walking",
    img: defaultCfg.img ?? "",
    isActive: currentAction === null,
  }];
  const entries = Object.entries(actions).sort(([, a], [, b]) => (a?.order ?? 0) - (b?.order ?? 0));
  for (const [id, cfg] of entries) {
    if (!canSelectMovement(cfg, document) && (id !== currentAction)) continue;
    choices.push({
      id,
      label: loc(cfg.label ?? id),
      icon: cfg.icon ?? "",
      img: cfg.img ?? "",
      isActive: id === currentAction,
    });
  }
  return {
    effective: document.movementAction ?? inferred,
    effectiveCfg: actions[document.movementAction ?? inferred] ?? defaultCfg,
    choices,
  };
}

/** Creates an icon node (`<i>` FontAwesome or `<img>` fallback) for a movement action config. */
function makeActionIcon(cfg) {
  if (cfg?.icon) {
    const i = document.createElement("i");
    i.className = cfg.icon;
    i.setAttribute("aria-hidden", "true");
    return i;
  }
  if (cfg?.img) {
    const img = document.createElement("img");
    img.src = cfg.img;
    img.alt = "";
    return img;
  }
  const i = document.createElement("i");
  i.className = "fa-solid fa-person-walking";
  i.setAttribute("aria-hidden", "true");
  return i;
}

/** Stops canvas gesture bleed-through on HUD DOM controls. */
function isolatePointerEvents(el, signal) {
  for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "wheel"]) {
    el.addEventListener(type, event => event.stopPropagation(), { signal });
  }
  el.addEventListener("contextmenu", event => {
    event.preventDefault();
    event.stopPropagation();
  }, { signal });
}

export class IsomapHud {
  #combatPending = false;

  #addPill(className, role) {
    const pill = document.createElement("div");
    pill.className = className;
    pill.hidden = true;
    pill.setAttribute("role", role);
    // Also works when an older cached stylesheet only enables specific pill classes.
    pill.style.pointerEvents = "auto";
    isolatePointerEvents(pill, this.listeners.signal);
    this.topBarEl.append(pill);
    return pill;
  }

  /**
   * @param {import("./stage.mjs").Stage} stage
   * @param {((cfg: {coneAngle: number, lineWidth: number}) => void) | {
   *   onTemplateConfig?: (cfg: {coneAngle: number, lineWidth: number}) => void,
   *   onSurfaceSelect?: (band: string) => void,
   *   onTraverse?: (band: string) => void,
   *   onHudVisibilityChange?: () => void,
   * }} [callbacks]
   */
  constructor(stage, callbacks = {}) {
    const cbs = typeof callbacks === "function" ? { onTemplateConfig: callbacks } : (callbacks ?? {});
    this.stage = stage;
    this.onTemplateConfig = cbs.onTemplateConfig ?? null;
    this.onSurfaceSelect = cbs.onSurfaceSelect ?? null;
    this.onTraverse = cbs.onTraverse ?? null;
    this.onHudVisibilityChange = cbs.onHudVisibilityChange ?? null;
    this.tokenId = null;
    this.openPanel = null; // null | "effects" | "movement"
    this.tool = "select";
    this.templateConfig = { coneAngle: 53.13, lineWidth: 1 };
    /** Canvas-space anchor supplied by Titan after visibility and deck occlusion checks. */
    this.anchor = null;
    /** Latest stacked-surface selector state from Titan `setSurfaceChoices`. */
    this.surfaceData = null;
    this.listeners = new AbortController();
    this.collapseHook = null;
    this.resizeObserver = null;

    const signal = this.listeners.signal;

    // 1. Simplified Token HUD root.
    this.root = document.createElement("div");
    this.root.className = "isomap-token-hud";
    this.root.hidden = true;
    this.root.setAttribute("role", "toolbar");
    isolatePointerEvents(this.root, signal);
    stage.element.append(this.root);

    // 2. Floating spell template options pill (Cone angle / Line width).
    this.optionsEl = document.createElement("div");
    this.optionsEl.className = "isomap-template-options";
    this.optionsEl.hidden = true;
    isolatePointerEvents(this.optionsEl, signal);
    stage.element.append(this.optionsEl);

    // 3. Individual pills use the same safe placement as the rest of the top bar.
    this.topBarEl = document.createElement("div");
    this.topBarEl.className = "isomap-top-bar";
    this.topBarEl.hidden = true;
    stage.element.append(this.topBarEl);

    this.perfEl = this.#addPill("isomap-perf-bar", "region");
    this.perfEl.setAttribute("aria-label", loc("ISOMAP.Settings.PerfMetrics.Name"));
    this.perfToggleBtn = document.createElement("button");
    this.perfToggleBtn.type = "button";
    this.perfToggleBtn.className = "isomap-perf-toggle";
    this.perfToggleBtn.append(makeActionIcon({ icon: "fa-solid fa-gauge-high" }));
    this.perfToggleBtn.addEventListener("click", () => {
      game.settings.set(MODULE_ID, "perfMetrics", !game.settings.get(MODULE_ID, "perfMetrics"));
    }, { signal });
    this.perfReadout = document.createElement("span");
    this.perfReadout.className = "isomap-perf-readout";
    this.perfReadout.title = loc("ISOMAP.Perf.Readout");
    this.perfCopyBtn = document.createElement("button");
    this.perfCopyBtn.type = "button";
    this.perfCopyBtn.className = "isomap-perf-copy";
    this.perfCopyBtn.setAttribute("aria-label", loc("ISOMAP.Perf.CopyTooltip"));
    this.perfCopyBtn.append(makeActionIcon({ icon: "fa-solid fa-copy" }));
    this.perfCopyBtn.addEventListener("click", () => this.copyPerf(), { signal });
    this.perfEl.append(this.perfToggleBtn, this.perfReadout, this.perfCopyBtn);

    this.surfaceEl = this.#addPill("isomap-surface-bar", "toolbar");
    this.gmLightEl = this.#addPill("isomap-gm-light-bar", "toolbar");
    this.gmLightBtn = document.createElement("button");
    this.gmLightBtn.type = "button";
    this.gmLightBtn.className = "isomap-gm-light-btn";
    this.gmLightBtn.title = loc("ISOMAP.GmLight.Tooltip");
    this.gmLightBtn.setAttribute("aria-pressed", "false");
    const sunIcon = document.createElement("i");
    sunIcon.className = "fa-solid fa-sun";
    sunIcon.setAttribute("aria-hidden", "true");
    const sunLabel = document.createElement("span");
    sunLabel.textContent = loc("ISOMAP.GmLight.Label");
    this.gmLightBtn.append(sunIcon, sunLabel);
    this.gmLightBtn.addEventListener("click", () => {
      if (!game.user?.isGM) return;
      const next = !Boolean(game.settings.get(MODULE_ID, "gmGlobalLight"));
      game.settings.set(MODULE_ID, "gmGlobalLight", next);
    });
    this.gmLightEl.append(this.gmLightBtn);

    // Keep overlays clear of Foundry chrome when the viewport resizes or sidebar toggles.
    const onLayout = () => this.reposition();
    window.addEventListener("resize", onLayout, { signal });
    this.collapseHook = Hooks.on("collapseSidebar", onLayout);
    const sidebarEl = document.getElementById("sidebar");
    sidebarEl?.addEventListener("transitionend", onLayout, { signal });
    if (typeof ResizeObserver === "function") {
      this.resizeObserver = new ResizeObserver(onLayout);
      for (const id of ["sidebar", "scene-controls", "scene-navigation", "hotbar"]) {
        const el = document.getElementById(id);
        if (el) this.resizeObserver.observe(el);
      }
    }
  }

  dispose() {
    this.listeners.abort();
    clearTimeout(this.perfCopyTimer);
    if (this.collapseHook !== null) {
      Hooks.off("collapseSidebar", this.collapseHook);
      this.collapseHook = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.tokenId = null;
    this.openPanel = null;
    this.anchor = null;
    this.surfaceData = null;
    this.root?.remove();
    this.optionsEl?.remove();
    this.topBarEl?.remove();
  }

  /** Repositions whichever HUD overlays are currently visible. */
  reposition() {
    this.position();
    this.positionTemplateOptions();
    this.positionTopBar();
  }

  /** Returns the open authorized Token ID (for `snapshot.hudTokenId`), or "". */
  authorizedTokenId() {
    return this.activeDocument()?.id ?? "";
  }

  /** Returns the current TokenDocument if open and still valid/authorized on this Level. */
  activeDocument() {
    if (!this.tokenId) return null;
    const doc = this.stage.scene?.tokens.get(this.tokenId) ?? null;
    if (!doc) return null;
    if (!doc.isOwner && !game.user.isGM) return null;
    const level = this.stage.bridge?.level;
    if (level && !doc.includedInLevel(level)) return null;
    return doc;
  }

  /** Toggles the Token HUD for `id`; passing "" or the already-open token closes it. */
  toggle(id) {
    if (!id || id === this.tokenId) {
      this.close();
      return;
    }
    this.open(id);
  }

  /** Opens the Token HUD for Token `id` if the user owns it or is GM. */
  open(id) {
    if (!id) {
      this.close();
      return;
    }
    const doc = this.stage.scene?.tokens.get(id) ?? null;
    if (!doc || (!doc.isOwner && !game.user.isGM)) {
      this.close();
      return;
    }
    const level = this.stage.bridge?.level;
    if (level && !doc.includedInLevel(level)) {
      this.close();
      return;
    }
    const changed = this.tokenId !== id;
    this.tokenId = id;
    this.openPanel = null;
    if (changed) this.anchor = null;
    this.render();
    this.position();
    if (changed) this.onHudVisibilityChange?.();
  }

  close() {
    if (!this.tokenId && this.root.hidden) return;
    const hadToken = this.tokenId !== null;
    this.tokenId = null;
    this.openPanel = null;
    this.anchor = null;
    this.root.hidden = true;
    this.root.replaceChildren();
    delete this.root.dataset.tokenId;
    if (hadToken) this.onHudVisibilityChange?.();
  }

  /**
   * Applies Titan's surface-aware HUD anchor (`setHudAnchor`) for the currently open authorized
   * Token HUD. Suppresses visual rendering and clicks when `visible` is false (behind a deck).
   */
  setAnchor(id, x, y, visible) {
    if (id !== this.tokenId) return;
    if (!this.activeDocument()) return this.close();
    this.anchor = visible && Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
    this.root.hidden = !this.anchor;
    if (this.anchor) this.position();
  }

  /** Refreshes the open HUD when its documents or the viewed encounter change. */
  refresh() {
    if (!this.tokenId) return;
    if (!this.activeDocument()) {
      this.close();
      return;
    }
    this.render();
    this.position();
  }

  /** Updates the active toolbar tool so the template options pill shows/hides accurately. */
  setTool(tool) {
    const next = tool ?? "select";
    const wantsVisible = next === "templateCone" || next === "templateLine";
    if (next === this.tool && this.optionsEl.hidden !== wantsVisible) return;
    this.tool = next;
    this.renderTemplateOptions();
  }

  /** Renders the simplified Token HUD DOM for `this.activeDocument()`. */
  render() {
    const doc = this.activeDocument();
    if (!doc) {
      this.close();
      return;
    }
    this.root.hidden = !this.anchor;
    this.root.dataset.tokenId = doc.id;
    this.root.replaceChildren();

    const bar = document.createElement("div");
    bar.className = "isomap-hud-bar";

    // 1. Token Configuration
    const configBtn = this.#makeBarButton("config", "ISOMAP.Hud.TokenConfig", "fa-solid fa-gear");
    configBtn.addEventListener("click", () => {
      const target = this.activeDocument();
      this.close();
      if (target && (target.isOwner || game.user.isGM)) target.sheet?.render(true);
    });
    bar.append(configBtn);

    // 2. Actor Sheet (shown when actor exists and user has LIMITED+ permission)
    const canViewActor = doc.actor?.testUserPermission(game.user, CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED) === true;
    if (canViewActor) {
      const sheetBtn = this.#makeBarButton("sheet", "ISOMAP.Hud.ActorSheet", "fa-solid fa-id-card");
      sheetBtn.addEventListener("click", () => {
        const target = this.activeDocument();
        this.close();
        if (target?.actor?.testUserPermission(game.user, CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED)) {
          target.actor.sheet?.render(true);
        }
      });
      bar.append(sheetBtn);
    }

    // 3. Status Effects / Conditions palette
    const effectsBtn = this.#makeBarButton("effects", "ISOMAP.Hud.Conditions", "fa-solid fa-sparkles");
    effectsBtn.classList.toggle("active", this.openPanel === "effects");
    effectsBtn.setAttribute("aria-expanded", String(this.openPanel === "effects"));
    effectsBtn.addEventListener("click", () => {
      this.openPanel = (this.openPanel === "effects") ? null : "effects";
      this.render();
      this.position();
    });
    bar.append(effectsBtn);

    // 4. Movement Mode picker
    const moveInfo = movementActionChoices(doc);
    const moveBtn = document.createElement("button");
    moveBtn.type = "button";
    moveBtn.className = "isomap-hud-btn";
    moveBtn.dataset.action = "movement";
    moveBtn.dataset.movementAction = moveInfo.effective;
    const moveTitle = `${loc("ISOMAP.Hud.MovementMode")}: ${loc(moveInfo.effectiveCfg?.label ?? moveInfo.effective)}`;
    moveBtn.title = moveTitle;
    moveBtn.setAttribute("aria-label", moveTitle);
    moveBtn.classList.toggle("active", this.openPanel === "movement");
    moveBtn.setAttribute("aria-expanded", String(this.openPanel === "movement"));
    moveBtn.append(makeActionIcon(moveInfo.effectiveCfg));
    moveBtn.addEventListener("click", () => {
      this.openPanel = (this.openPanel === "movement") ? null : "movement";
      this.render();
      this.position();
    });
    bar.append(moveBtn);

    // 5. Like V14's TokenHUD, owners can join a viewed encounter; only GMs can create one.
    if (ui.combat !== null) {
      const active = doc.inCombat;
      const combat = this.#makeBarButton("combat", active ? "HUD.ExitCombat" : "HUD.EnterCombat", "fa-solid fa-swords");
      combat.classList.toggle("active", active);
      combat.setAttribute("aria-pressed", String(active));
      combat.disabled = this.#combatPending;
      combat.addEventListener("click", () => this.#toggleCombat(doc, combat));
      bar.append(combat);
    }

    // 6. GM-only Token Visibility (`hidden`) toggle, matching Foundry's native Token HUD.
    if (game.user?.isGM) {
      const visBtn = this.#makeBarButton("visibility", "ISOMAP.Hud.Visibility", "fa-solid fa-eye-slash");
      visBtn.classList.toggle("active", doc.hidden === true);
      visBtn.setAttribute("aria-pressed", String(doc.hidden === true));
      visBtn.addEventListener("click", () => {
        const target = this.activeDocument();
        if (!target || !game.user?.isGM) return;
        target.update({ hidden: !target.hidden });
      });
      bar.append(visBtn);
    }

    this.root.append(bar);

    // Expandable submenu panels
    if (this.openPanel === "effects") {
      this.root.append(this.#buildEffectsPanel(doc));
    } else if (this.openPanel === "movement") {
      this.root.append(this.#buildMovementPanel(doc, moveInfo));
    }
  }

  async #toggleCombat(doc, button) {
    const { stage } = this;
    if (this.#combatPending || ui.combat === null || !button.isConnected || this.root.hidden
        || this.activeDocument() !== doc || stage !== game.modules.get(MODULE_ID).api.stage
        || !canvas.ready || canvas.scene !== stage.scene || (canvas.level?.id ?? null) !== stage.bridge.levelId
        || !stage.isSourceCurrent()) return;
    // The clicked document determines the direction for the entire selection, not each token.
    const level = stage.bridge.level;
    const tokens = canvas.tokens.controlled.map(token => token.document).filter(t =>
      t.parent === stage.scene && (game.user.isGM || t.isOwner) && (!level || t.includedInLevel(level)));
    if (!tokens.includes(doc)) tokens.push(doc);
    const Token = foundry.documents.TokenDocument.implementation;
    this.#combatPending = button.disabled = true;
    try {
      if (doc.inCombat) await Token.deleteCombatants(tokens);
      else await Token.createCombatants(tokens);
    } catch (err) {
      ui.notifications.warn(err.message);
    } finally {
      this.#combatPending = false;
      this.refresh();
    }
  }

  #makeBarButton(action, labelKey, iconClass) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "isomap-hud-btn";
    btn.dataset.action = action;
    const label = loc(labelKey);
    btn.title = label;
    btn.setAttribute("aria-label", label);
    const icon = document.createElement("i");
    icon.className = iconClass;
    icon.setAttribute("aria-hidden", "true");
    btn.append(icon);
    return btn;
  }

  #buildEffectsPanel(doc) {
    const panel = document.createElement("div");
    panel.className = "isomap-hud-panel isomap-hud-effects";
    panel.dataset.panel = "effects";
    const choices = statusEffectChoices(doc);
    for (const status of choices) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "isomap-hud-status";
      if (status.isActive) btn.classList.add("active");
      if (status.isOverlay) btn.classList.add("overlay");
      btn.dataset.statusId = status.id;
      btn.title = status.title;
      btn.setAttribute("aria-label", status.title);
      btn.setAttribute("aria-pressed", String(status.isActive));
      if (status.src) {
        const img = document.createElement("img");
        img.src = status.src;
        img.alt = status.title;
        btn.append(img);
      } else {
        btn.textContent = status.title.slice(0, 2);
      }
      const toggle = async overlay => {
        const target = this.activeDocument();
        if (!target) return;
        if (!target.actor) {
          ui.notifications.warn(loc("HUD.WarningEffectNoActor"));
          return;
        }
        try {
          await target.actor.toggleStatusEffect(status.id, { active: !status.isActive, overlay });
          if (this.activeDocument() === target) this.refresh();
        } catch (error) {
          console.error("foundry-isomap |", error);
          ui.notifications.warn(String(error?.message ?? error));
        }
      };
      btn.addEventListener("click", () => toggle(false));
      btn.addEventListener("contextmenu", event => {
        event.preventDefault();
        toggle(true);
      });
      panel.append(btn);
    }
    return panel;
  }

  #buildMovementPanel(doc, moveInfo) {
    const panel = document.createElement("div");
    panel.className = "isomap-hud-panel isomap-hud-movement";
    panel.dataset.panel = "movement";
    for (const choice of moveInfo.choices) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "isomap-hud-mode";
      if (choice.isActive) btn.classList.add("active");
      btn.dataset.movementAction = choice.id;
      btn.setAttribute("aria-pressed", String(choice.isActive));
      btn.append(makeActionIcon(choice));
      const span = document.createElement("span");
      span.textContent = choice.label;
      btn.append(span);
      btn.addEventListener("click", async () => {
        const target = this.activeDocument();
        if (!target || !target.canUserModify(game.user, "update")) return;
        this.openPanel = null;
        try {
          await target.update({ movementAction: choice.id || null });
        } catch (error) {
          console.error("foundry-isomap |", error);
          ui.notifications.warn(String(error?.message ?? error));
        }
        this.refresh();
      });
      panel.append(btn);
    }
    return panel;
  }

  /** Anchors the open Token HUD beside the token in `#isomap-stage`, clear of Foundry chrome. */
  position() {
    if (!this.anchor || this.root.hidden || !this.stage.element || !this.activeDocument()) return;
    const stageRect = this.stage.element.getBoundingClientRect();
    // Measure natural size without right-edge shrink-wrapping from a prior position.
    this.root.style.left = "0px";
    this.root.style.top = "0px";
    const hudRect = this.root.getBoundingClientRect();
    const w = hudRect.width || 160;
    const h = hudRect.height || 44;
    const margin = HUD_MARGIN;
    const safe = safeStageBounds(stageRect, margin);
    const { x: localX, y: localY } = this.anchor;
    // Place just right of token; flip left if that would cross safe.right (e.g. #sidebar).
    let left = localX + 28;
    if (left + w > safe.right) left = localX - w - 28;
    left = Math.max(safe.left, Math.min(Math.max(safe.left, safe.right - w), left));
    let safeBottom = safe.bottom;
    if (safe.hotbar && left < safe.hotbar.right && left + w > safe.hotbar.left) {
      const aboveHotbar = safe.hotbar.top - margin;
      if (aboveHotbar - safe.top >= h) safeBottom = Math.min(safeBottom, aboveHotbar);
    }
    let top = localY - h * 0.5;
    top = Math.max(safe.top, Math.min(Math.max(safe.top, safeBottom - h), top));
    this.root.style.left = `${Math.round(left)}px`;
    this.root.style.top = `${Math.round(top)}px`;
  }

  /** Keeps the floating template options pill inside the unobstructed horizontal safe bounds. */
  positionTemplateOptions() {
    if (this.optionsEl.hidden || !this.stage.element) return;
    const stageRect = this.stage.element.getBoundingClientRect();
    if (stageRect.width <= 0) return;
    this.optionsEl.style.transform = "none";
    this.optionsEl.style.left = "0px";
    const w = this.optionsEl.getBoundingClientRect().width || this.optionsEl.offsetWidth || 0;
    const safe = safeStageBounds(stageRect);
    const centered = (stageRect.width - w) * 0.5;
    const maxLeft = Math.max(safe.left, safe.right - w);
    const left = Math.max(safe.left, Math.min(maxLeft, centered));
    this.optionsEl.style.left = `${Math.round(left)}px`;
  }

  /** Renders the floating options pill when `templateCone` or `templateLine` is active. */
  renderTemplateOptions() {
    const showCone = this.tool === "templateCone";
    const showLine = this.tool === "templateLine";
    if (!showCone && !showLine) {
      this.optionsEl.hidden = true;
      this.optionsEl.replaceChildren();
      this.positionTopBar();
      return;
    }
    this.optionsEl.hidden = false;
    this.optionsEl.replaceChildren();

    const title = document.createElement("span");
    title.className = "isomap-template-options-label";
    title.textContent = loc(showCone ? "ISOMAP.Templates.ConeAngle" : "ISOMAP.Templates.LineWidth");
    this.optionsEl.append(title);

    const choices = showCone ? CONE_ANGLES : LINE_WIDTHS;
    for (const opt of choices) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "isomap-template-opt";
      const active = showCone
        ? Math.abs(this.templateConfig.coneAngle - opt.value) < 0.05
        : this.templateConfig.lineWidth === opt.value;
      if (active) btn.classList.add("active");
      btn.dataset.value = String(opt.value);
      btn.textContent = showCone ? opt.label : game.i18n.format("ISOMAP.Templates.CellsUnit", { n: opt.label });
      btn.addEventListener("click", () => {
        if (showCone) this.templateConfig = { ...this.templateConfig, coneAngle: opt.value };
        else this.templateConfig = { ...this.templateConfig, lineWidth: opt.value };
        this.renderTemplateOptions();
        this.onTemplateConfig?.(this.templateConfig);
      });
      this.optionsEl.append(btn);
    }
    this.positionTemplateOptions();
    this.positionTopBar();
  }

  /**
   * Updates the client-local View surface selector (and optional same-cell link traverse actions)
   * on stacked v2 maps. Never clears Foundry token selection or writes Scene documents.
   */
  setSurfaceChoices(data) {
    this.surfaceData = data ?? null;
    const choices = Array.isArray(data?.choices) ? data.choices : [];
    if (!data?.stacked || choices.length === 0) {
      this.surfaceEl.hidden = true;
      this.surfaceEl.replaceChildren();
      this.positionTopBar();
      return;
    }
    const selected = typeof data.selected === "string" ? data.selected : "";
    this.surfaceEl.hidden = false;
    this.surfaceEl.replaceChildren();

    const title = document.createElement("span");
    title.className = "isomap-surface-label";
    title.textContent = loc("ISOMAP.Surface.Label");
    this.surfaceEl.append(title);

    const labelOf = (id, label) => {
      if (typeof label === "string" && label) return label;
      if (id === "") return loc("ISOMAP.Surface.Top");
      if (id === "base") return loc("ISOMAP.Surface.Base");
      return id;
    };

    for (const choice of choices) {
      if (!choice || typeof choice.id !== "string") continue;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "isomap-surface-btn";
      const isActive = choice.id === selected;
      if (isActive) btn.classList.add("active");
      btn.dataset.surface = choice.id;
      btn.setAttribute("aria-pressed", String(isActive));
      btn.textContent = labelOf(choice.id, choice.label);
      btn.addEventListener("click", () => {
        this.onSurfaceSelect?.(choice.id);
      });
      this.surfaceEl.append(btn);
    }

    const traverse = Array.isArray(data.traverse) ? data.traverse : [];
    const validTraverse = traverse.filter(item => item && typeof item.band === "string" && item.band !== "");
    if (validTraverse.length > 0) {
      const divider = document.createElement("span");
      divider.className = "isomap-surface-divider";
      divider.setAttribute("aria-hidden", "true");
      this.surfaceEl.append(divider);

      for (const item of validTraverse) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "isomap-surface-traverse";
        btn.dataset.traverse = item.band;
        const icon = document.createElement("i");
        icon.className = "fa-solid fa-up-down";
        icon.setAttribute("aria-hidden", "true");
        const span = document.createElement("span");
        span.textContent = game.i18n.format("ISOMAP.Surface.TraverseTo", {
          target: labelOf(item.band, item.label),
        });
        btn.append(icon, span);
        btn.addEventListener("click", () => {
          this.onTraverse?.(item.band);
        });
        this.surfaceEl.append(btn);
      }
    }

    this.positionTopBar();
  }

  syncPerf(ready, enabled) {
    this.perfEl.hidden = !ready || (!enabled && !game.user.isGM);
    this.perfToggleBtn.classList.toggle("active", enabled);
    this.perfToggleBtn.setAttribute("aria-pressed", String(enabled));
    this.perfToggleBtn.title = loc(enabled ? "ISOMAP.Perf.HideTooltip" : "ISOMAP.Perf.Tooltip");
    this.perfToggleBtn.setAttribute("aria-label", this.perfToggleBtn.title);
    this.perfReadout.hidden = this.perfCopyBtn.hidden = !enabled;
    if (!enabled) {
      this.perfHost = null;
      this.perfReadout.textContent = "";
      clearTimeout(this.perfCopyTimer);
      this.showCopied(false);
    }
    this.perfCopyBtn.disabled = !this.perfHost;
    this.positionTopBar();
  }

  updatePerf(perf, host) {
    this.perfHost = host;
    if (this.perfCopyBtn.disabled) this.perfCopyBtn.disabled = false;
    const { activeFps, dtP50, dtMax, workP50, inMs, emitMs, gpuMs, ovlMs, targetW, targetH, quads } = perf;
    const q = quads >= 1000 ? `${(quads / 1000).toFixed(1)}k` : quads;
    const text = `${Math.round(activeFps)} fps · ${Math.round(dtP50)}ms max ${Math.round(dtMax)}`
      + ` · cpu ${workP50} [i${inMs} e${emitMs} g${gpuMs} o${ovlMs}] · ${targetW}×${targetH} · ${q} q`
      + ` · rAF ${Math.round(host.rafFps)}/${Math.round(host.rafMax)}ms`;
    if (this.perfReadout.textContent !== text) this.perfReadout.textContent = text;
  }

  showCopied(copied) {
    this.perfCopyBtn.firstElementChild.className = copied ? "fa-solid fa-check" : "fa-solid fa-copy";
    this.perfCopyBtn.title = loc(copied ? "ISOMAP.Perf.Copied" : "ISOMAP.Perf.CopyTooltip");
  }

  async copyPerf() {
    if (!this.perfHost) return;
    const text = JSON.stringify({ ...this.stage.state.perf, ...this.perfHost }, null, 2);
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else await game.clipboard.copyPlainText(text);
    } catch {
      ui.notifications.warn(loc("ISOMAP.Perf.CopyFailed"));
      return;
    }
    if (this.listeners.signal.aborted || !this.perfHost) return;
    this.showCopied(true);
    clearTimeout(this.perfCopyTimer);
    this.perfCopyTimer = setTimeout(() => this.showCopied(false), 1200);
  }

  /** Syncs the GM Global Light button state with the client setting and repositions the top bar. */
  syncGmLight() {
    const show = this.stage.state.phase.state === "ready" && game.user.isGM;
    this.gmLightEl.hidden = !show;
    if (show) {
      const active = Boolean(game.settings.get(MODULE_ID, "gmGlobalLight"));
      this.gmLightBtn.classList.toggle("active", active);
      this.gmLightBtn.setAttribute("aria-pressed", String(active));
    }
    this.positionTopBar();
  }

  /** Keep all visible pills centered in the gap between controls and sidebar. */
  positionTopBar() {
    const hasAny = !this.perfEl.hidden || !this.surfaceEl.hidden || !this.gmLightEl.hidden;
    this.topBarEl.hidden = !hasAny;
    if (!hasAny || !this.stage.element) return;
    const stageRect = this.stage.element.getBoundingClientRect();
    if (stageRect.width <= 0) return;
    const safe = safeStageBounds(stageRect);
    const top = this.optionsEl.hidden ? 14 : this.optionsEl.getBoundingClientRect().bottom - stageRect.top + 6;
    // V14 navigation occupies a second column to the right of #scene-controls. Its scene
    // rows and expand button intercept clicks through the top bar, even when the UI fades.
    const nav = visibleRect("scene-navigation");
    const leftEdge = nav && nav.bottom > stageRect.top + top
      ? Math.max(safe.left, nav.right - stageRect.left + HUD_MARGIN) : safe.left;
    this.topBarEl.style.maxWidth = `${Math.max(0, safe.right - leftEdge)}px`;
    const w = this.topBarEl.getBoundingClientRect().width;
    const left = Math.max(leftEdge, (safe.left + safe.right - w) * 0.5);
    this.topBarEl.style.left = `${Math.round(left)}px`;
    this.topBarEl.style.top = `${top}px`;
  }
}
