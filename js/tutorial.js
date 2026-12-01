/* Horus Circuitos — dicas discretas (mini tutoriais não intrusivos). */
(function (root) {
  "use strict";

  var STORAGE_KEY = "horus-circuitos.hints.v1";
  var shown = null;
  var hintEl = null;
  var hideTimer = null;

  function load() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      var data = raw ? JSON.parse(raw) : [];
      return Array.isArray(data) ? data : [];
    } catch (error) {
      return [];
    }
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(shown)));
    } catch (error) {
      /* sem persistência de dicas não é crítico */
    }
  }

  function resolveAnchor(anchor) {
    if (!anchor) return null;
    if (typeof anchor === "function") return anchor();
    if (typeof anchor === "string") return document.querySelector(anchor);
    return anchor;
  }

  function ensureElement() {
    if (hintEl) return hintEl;
    hintEl = document.createElement("div");
    hintEl.className = "hint";
    hintEl.setAttribute("role", "status");
    hintEl.hidden = true;
    document.body.appendChild(hintEl);
    return hintEl;
  }

  function position(anchor) {
    var element = ensureElement();
    if (!anchor) {
      var fallbackWidth = element.offsetWidth || 240;
      element.style.left = Math.max(12, (window.innerWidth - fallbackWidth) / 2) + "px";
      element.style.top = "20px";
      element.style.transform = "none";
      return;
    }
    var rect = anchor.getBoundingClientRect();
    element.style.transform = "none";
    var width = element.offsetWidth || 240;
    var left = rect.left + rect.width / 2 - width / 2;
    left = Math.max(12, Math.min(left, window.innerWidth - width - 12));
    var top = rect.bottom + 10;
    var wouldOverflow = top + (element.offsetHeight || 60) > window.innerHeight - 12;
    if (wouldOverflow) {
      top = Math.max(12, rect.top - (element.offsetHeight || 60) - 10);
      element.classList.add("hint--above");
    } else {
      element.classList.remove("hint--above");
    }
    element.style.left = left + "px";
    element.style.top = top + "px";
  }

  function hide() {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    if (hintEl) hintEl.hidden = true;
  }

  function show(key, text, anchor, options) {
    options = options || {};
    if (!shown) shown = new Set(load());
    shown.add(key);
    persist();

    var element = ensureElement();
    element.textContent = text;
    element.hidden = false;
    element.classList.remove("hint--in");
    position(resolveAnchor(anchor));
    // força reflow para reiniciar a animação
    void element.offsetWidth;
    element.classList.add("hint--in");

    if (hideTimer) clearTimeout(hideTimer);
    var duration = options.duration || 7000;
    hideTimer = setTimeout(hide, duration);
  }

  // Mostra só na primeira vez; retorna true se mostrou.
  function maybe(key, text, anchor, options) {
    if (!shown) shown = new Set(load());
    if (shown.has(key)) return false;
    show(key, text, anchor, options);
    return true;
  }

  function markSeen(key) {
    if (!shown) shown = new Set(load());
    shown.add(key);
    persist();
  }

  function reset() {
    shown = new Set();
    persist();
    hide();
  }

  window.addEventListener("resize", hide, { passive: true });
  window.addEventListener("scroll", hide, { passive: true, capture: true });

  root.Hints = {
    show: show,
    maybe: maybe,
    hide: hide,
    markSeen: markSeen,
    reset: reset
  };
})(window);
