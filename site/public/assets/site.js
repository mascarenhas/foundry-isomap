/* Progressive enhancements for static documentation and gallery pages.
 * Zero inline JS, zero external requests, textContent/DOM APIs only. */
import { normalizeLang, t } from "/assets/i18n-catalog.mjs";

const lang = normalizeLang(document.documentElement.lang || document.body?.dataset?.lang || "en");

const labels = lang === "pt-BR"
  ? {
      copied: "Copiado",
      prev: "Anterior",
      next: "Próxima",
      close: t("pt-BR", "app.action.close"),
      inspect: "Inspecionar captura em tamanho real: ",
      galleryImage: "Imagem da galeria",
      lightboxLabel: "Visualização da captura em tamanho real",
    }
  : {
      copied: "Copied",
      prev: "Prev",
      next: "Next",
      close: t("en", "app.action.close"),
      inspect: "Inspect full screenshot: ",
      galleryImage: "Gallery image",
      lightboxLabel: "Full-size screenshot preview",
    };

function preferredBrowserLang() {
  const list = Array.isArray(navigator.languages) && navigator.languages.length
    ? navigator.languages
    : (navigator.language ? [navigator.language] : []);
  for (const entry of list) {
    const lower = String(entry || "").trim().toLowerCase();
    if (lower.startsWith("pt")) return "pt-BR";
    if (lower.startsWith("en")) return "en";
  }
  return "en";
}

// 0. Unified locale precedence on first-entry root `/` only (never hijacks deep links or /pt-br/).
if (location.pathname === "/") {
  let saved = null;
  try { saved = localStorage.getItem("isomap.lang"); } catch {}
  const target = (saved === "en" || saved === "pt-BR") ? saved : preferredBrowserLang();
  if (target === "pt-BR") {
    location.replace("/pt-br/" + location.search + location.hash);
  }
}

// 1. Language switcher persistence (preserves hash/query across `/` <-> `/pt-br/`).
for (const link of document.querySelectorAll("a[data-set-lang]")) {
  link.addEventListener("click", event => {
    const next = link.getAttribute("data-set-lang");
    if (next !== "en" && next !== "pt-BR") return;
    try { localStorage.setItem("isomap.lang", next); } catch {}
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    if (location.hash || location.search) {
      event.preventDefault();
      location.assign(link.getAttribute("href") + location.search + location.hash);
    }
  });
}

// 2. Mobile navigation toggle
const header = document.querySelector(".site-header");
const toggle = document.querySelector(".nav-toggle");
if (header && toggle) {
  header.classList.add("has-js");
  toggle.addEventListener("click", () => {
    const open = header.classList.toggle("nav-open");
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
  });
  document.addEventListener("keydown", ev => {
    if (ev.key === "Escape" && header.classList.contains("nav-open")) {
      header.classList.remove("nav-open");
      toggle.setAttribute("aria-expanded", "false");
      toggle.focus();
    }
  });
}

// 3. Copy manifest URL button
for (const btn of document.querySelectorAll(".copy-btn[data-copy]")) {
  const defaultLabel = btn.textContent || "Copy";
  let timer = null;
  btn.addEventListener("click", () => {
    const value = btn.getAttribute("data-copy") || "";
    if (!value || !navigator.clipboard || !navigator.clipboard.writeText) return;
    navigator.clipboard.writeText(value).then(() => {
      btn.textContent = labels.copied;
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => { btn.textContent = defaultLabel; }, 1800);
    }).catch(() => {});
  });
}

// 4. Gallery card grouping and accessible keyboard lightbox
const gallery = document.querySelector(".gallery-content");
if (gallery) {
  const children = Array.from(gallery.children);
  let grid = null;
  const items = [];

  for (const node of children) {
    const img =
      node.tagName === "P" &&
      node.children.length === 1 &&
      node.firstElementChild.tagName === "IMG"
        ? node.firstElementChild
        : null;

    if (img) {
      if (!grid) {
        grid = document.createElement("div");
        grid.className = "gallery-grid";
        gallery.insertBefore(grid, node);
      }
      const fig = document.createElement("figure");
      fig.className = "gallery-card";
      img.setAttribute("tabindex", "0");
      img.setAttribute("role", "button");
      img.setAttribute("aria-label", labels.inspect + (img.alt || labels.galleryImage));
      fig.appendChild(img);

      if (img.alt) {
        const cap = document.createElement("figcaption");
        cap.textContent = img.alt;
        fig.appendChild(cap);
      }

      grid.appendChild(fig);
      node.remove();
      items.push(img);
    } else {
      grid = null;
    }
  }

  if (items.length > 0 && typeof HTMLDialogElement === "function") {
    const dialog = document.createElement("dialog");
    dialog.className = "lightbox-dialog";
    dialog.setAttribute("aria-label", labels.lightboxLabel);

    const bar = document.createElement("div");
    bar.className = "lightbox-bar";
    const countEl = document.createElement("span");
    countEl.className = "lightbox-count";

    const controls = document.createElement("div");
    controls.className = "lightbox-controls";
    const prevBtn = document.createElement("button");
    prevBtn.type = "button";
    prevBtn.className = "lightbox-btn";
    prevBtn.textContent = labels.prev;
    const nextBtn = document.createElement("button");
    nextBtn.type = "button";
    nextBtn.className = "lightbox-btn";
    nextBtn.textContent = labels.next;
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "lightbox-btn";
    closeBtn.textContent = labels.close;

    controls.appendChild(prevBtn);
    controls.appendChild(nextBtn);
    controls.appendChild(closeBtn);
    bar.appendChild(countEl);
    bar.appendChild(controls);

    const stage = document.createElement("div");
    stage.className = "lightbox-stage";
    const fullImg = document.createElement("img");
    stage.appendChild(fullImg);

    const captionEl = document.createElement("p");
    captionEl.className = "lightbox-caption";

    dialog.appendChild(bar);
    dialog.appendChild(stage);
    dialog.appendChild(captionEl);
    document.body.appendChild(dialog);

    let currentIdx = 0;
    let lastTrigger = null;

    const showIndex = idx => {
      currentIdx = (idx + items.length) % items.length;
      const target = items[currentIdx];
      fullImg.src = target.currentSrc || target.src;
      fullImg.alt = target.alt || "";
      captionEl.textContent = target.alt || "";
      countEl.textContent = `${currentIdx + 1} / ${items.length}`;
    };

    const openLightbox = (idx, trigger) => {
      lastTrigger = trigger;
      showIndex(idx);
      if (!dialog.open) dialog.showModal();
      closeBtn.focus();
    };

    items.forEach((el, idx) => {
      el.addEventListener("click", () => openLightbox(idx, el));
      el.addEventListener("keydown", ev => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          openLightbox(idx, el);
        }
      });
    });

    prevBtn.addEventListener("click", () => showIndex(currentIdx - 1));
    nextBtn.addEventListener("click", () => showIndex(currentIdx + 1));
    closeBtn.addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", ev => { if (ev.target === dialog) dialog.close(); });
    dialog.addEventListener("keydown", ev => {
      if (ev.key === "ArrowLeft") { ev.preventDefault(); showIndex(currentIdx - 1); }
      else if (ev.key === "ArrowRight") { ev.preventDefault(); showIndex(currentIdx + 1); }
    });
    dialog.addEventListener("close", () => {
      if (lastTrigger && typeof lastTrigger.focus === "function") lastTrigger.focus();
    });
  }
}

// 5. Lightweight TOC active highlight on docs pages
const tocLinks = document.querySelectorAll('.doc-toc a[href^="#"]');
if (tocLinks.length > 0 && "IntersectionObserver" in window) {
  const linkById = Object.create(null);
  const headings = [];
  for (const link of tocLinks) {
    const hash = link.getAttribute("href").slice(1);
    const heading = document.getElementById(hash);
    if (heading) {
      linkById[hash] = link;
      headings.push(heading);
    }
  }
  if (headings.length > 0) {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          for (const a of tocLinks) a.classList.remove("is-active");
          linkById[entry.target.id]?.classList.add("is-active");
          break;
        }
      }
    }, { rootMargin: "-15% 0px -75% 0px", threshold: 0 });
    for (const h of headings) observer.observe(h);
  }
}
