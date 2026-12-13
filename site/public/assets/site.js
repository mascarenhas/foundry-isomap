/* Progressive enhancements for static documentation and gallery pages.
 * Zero inline JS, zero external requests, textContent/DOM APIs only. */

(function () {
  "use strict";

  // 1. Mobile navigation toggle
  var header = document.querySelector(".site-header");
  var toggle = document.querySelector(".nav-toggle");
  if (header && toggle) {
    header.classList.add("has-js");
    toggle.addEventListener("click", function () {
      var open = header.classList.toggle("nav-open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
    });
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && header.classList.contains("nav-open")) {
        header.classList.remove("nav-open");
        toggle.setAttribute("aria-expanded", "false");
        toggle.focus();
      }
    });
  }

  // 2. Copy manifest URL button
  var copyButtons = document.querySelectorAll(".copy-btn[data-copy]");
  for (var i = 0; i < copyButtons.length; i++) {
    (function (btn) {
      var defaultLabel = btn.textContent || "Copy";
      var timer = null;
      btn.addEventListener("click", function () {
        var value = btn.getAttribute("data-copy") || "";
        if (!value || !navigator.clipboard || !navigator.clipboard.writeText) {
          return;
        }
        navigator.clipboard.writeText(value).then(function () {
          btn.textContent = "Copied";
          if (timer) window.clearTimeout(timer);
          timer = window.setTimeout(function () {
            btn.textContent = defaultLabel;
          }, 1800);
        }).catch(function () {});
      });
    })(copyButtons[i]);
  }

  // 3. Gallery card grouping and accessible keyboard lightbox
  var gallery = document.querySelector(".gallery-content");
  if (gallery) {
    var children = Array.prototype.slice.call(gallery.children);
    var grid = null;
    var items = [];

    for (var c = 0; c < children.length; c++) {
      var node = children[c];
      var img =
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
        var fig = document.createElement("figure");
        fig.className = "gallery-card";
        img.setAttribute("tabindex", "0");
        img.setAttribute("role", "button");
        img.setAttribute("aria-label", "Inspect full screenshot: " + (img.alt || "Gallery image"));
        fig.appendChild(img);

        if (img.alt) {
          var cap = document.createElement("figcaption");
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
      var dialog = document.createElement("dialog");
      dialog.className = "lightbox-dialog";
      dialog.setAttribute("aria-label", "Full-size screenshot preview");

      var bar = document.createElement("div");
      bar.className = "lightbox-bar";
      var countEl = document.createElement("span");
      countEl.className = "lightbox-count";

      var controls = document.createElement("div");
      controls.className = "lightbox-controls";
      var prevBtn = document.createElement("button");
      prevBtn.type = "button";
      prevBtn.className = "lightbox-btn";
      prevBtn.textContent = "Prev";
      var nextBtn = document.createElement("button");
      nextBtn.type = "button";
      nextBtn.className = "lightbox-btn";
      nextBtn.textContent = "Next";
      var closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "lightbox-btn";
      closeBtn.textContent = "Close";

      controls.appendChild(prevBtn);
      controls.appendChild(nextBtn);
      controls.appendChild(closeBtn);
      bar.appendChild(countEl);
      bar.appendChild(controls);

      var stage = document.createElement("div");
      stage.className = "lightbox-stage";
      var fullImg = document.createElement("img");
      stage.appendChild(fullImg);

      var captionEl = document.createElement("p");
      captionEl.className = "lightbox-caption";

      dialog.appendChild(bar);
      dialog.appendChild(stage);
      dialog.appendChild(captionEl);
      document.body.appendChild(dialog);

      var currentIdx = 0;
      var lastTrigger = null;

      function showIndex(idx) {
        currentIdx = (idx + items.length) % items.length;
        var target = items[currentIdx];
        fullImg.src = target.currentSrc || target.src;
        fullImg.alt = target.alt || "";
        captionEl.textContent = target.alt || "";
        countEl.textContent = (currentIdx + 1) + " / " + items.length;
      }

      function openLightbox(idx, trigger) {
        lastTrigger = trigger;
        showIndex(idx);
        if (!dialog.open) {
          dialog.showModal();
        }
        closeBtn.focus();
      }

      for (var k = 0; k < items.length; k++) {
        (function (idx, el) {
          el.addEventListener("click", function () {
            openLightbox(idx, el);
          });
          el.addEventListener("keydown", function (ev) {
            if (ev.key === "Enter" || ev.key === " ") {
              ev.preventDefault();
              openLightbox(idx, el);
            }
          });
        })(k, items[k]);
      }

      prevBtn.addEventListener("click", function () { showIndex(currentIdx - 1); });
      nextBtn.addEventListener("click", function () { showIndex(currentIdx + 1); });
      closeBtn.addEventListener("click", function () { dialog.close(); });

      dialog.addEventListener("click", function (ev) {
        if (ev.target === dialog) {
          dialog.close();
        }
      });

      dialog.addEventListener("keydown", function (ev) {
        if (ev.key === "ArrowLeft") {
          ev.preventDefault();
          showIndex(currentIdx - 1);
        } else if (ev.key === "ArrowRight") {
          ev.preventDefault();
          showIndex(currentIdx + 1);
        }
      });

      dialog.addEventListener("close", function () {
        if (lastTrigger && typeof lastTrigger.focus === "function") {
          lastTrigger.focus();
        }
      });
    }
  }

  // 4. Lightweight TOC active highlight on docs pages
  var tocLinks = document.querySelectorAll('.doc-toc a[href^="#"]');
  if (tocLinks.length > 0 && "IntersectionObserver" in window) {
    var linkById = Object.create(null);
    var headings = [];
    for (var t = 0; t < tocLinks.length; t++) {
      var hash = tocLinks[t].getAttribute("href").slice(1);
      var heading = document.getElementById(hash);
      if (heading) {
        linkById[hash] = tocLinks[t];
        headings.push(heading);
      }
    }

    if (headings.length > 0) {
      var observer = new IntersectionObserver(
        function (entries) {
          for (var e = 0; e < entries.length; e++) {
            if (entries[e].isIntersecting) {
              for (var a = 0; a < tocLinks.length; a++) {
                tocLinks[a].classList.remove("is-active");
              }
              var active = linkById[entries[e].target.id];
              if (active) active.classList.add("is-active");
              break;
            }
          }
        },
        { rootMargin: "-15% 0px -75% 0px", threshold: 0 }
      );
      for (var h = 0; h < headings.length; h++) {
        observer.observe(headings[h]);
      }
    }
  }
})();
