/* Horus Circuitos — bancada interativa com solver DC e queima de componentes. */
(function () {
  "use strict";

  var NS = "http://www.w3.org/2000/svg";
  var STORAGE_V2 = "horus-circuitos.v2";
  var STORAGE_V1 = "horus-circuitos.etapa1.v1";
  var GRID = 24;
  var HW = 48;
  var TERM_HIT = 27;
  var MAX_COMPONENTS = 48;
  var MAX_WIRES = MAX_COMPONENTS * 4;
  var SAVE_DELAY = 250;
  var LONG_PRESS = 500;

  var TYPES = {
    battery: { name: "Bateria", prefix: "B", tone: "#f5b64b", soft: "rgba(245,182,75,0.14)", value: 9, ratings: { current: 10 } },
    resistor: { name: "Resistor", prefix: "R", tone: "#58d9ca", soft: "rgba(88,217,202,0.14)", value: 100, ratings: { power: 1 } },
    lamp: { name: "Lâmpada", prefix: "L", tone: "#ffd166", soft: "rgba(255,209,102,0.14)", value: 6, ratings: { power: 0.5 } },
    switch: { name: "Chave", prefix: "S", tone: "#8eb8ff", soft: "rgba(142,184,255,0.14)", value: 0 },
    fuse: { name: "Fusível", prefix: "F", tone: "#ffa96b", soft: "rgba(255,169,107,0.14)", value: 2 },
    ammeter: { name: "Amperímetro", prefix: "A", tone: "#b9a1ff", soft: "rgba(185,161,255,0.14)", value: 0, ratings: { current: 10 } },
    voltmeter: { name: "Voltímetro", prefix: "V", tone: "#79d1f2", soft: "rgba(121,209,242,0.14)", value: 0 }
  };

  var els = {};
  var state = { version: 2, components: [], wires: [] };
  var selected = null;
  var pendingTerminal = null;
  var placementType = null;
  var drag = null;
  var wireDrag = null;
  var paletteDrag = null;
  var lastSim = null;
  var view = { x: 0, y: 0, w: 360, h: 420 };
  var burnEnabled = true;
  var saveTimer = null;
  var toastTimer = null;
  var sheetTimer = null;
  var sheetOpenToken = 0;
  var sheetCompId = null;
  var sheetSwitchInput = null;
  var sheetFieldRows = [];
  var drawQueued = false;
  var hasBooted = false;

  /* ---------------- utilitários ---------------- */
  function $(id) { return document.getElementById(id); }
  function el(tag, cls) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    return node;
  }
  function ce(tag) { return document.createElementNS(NS, tag); }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function clamp(v, min, max) { return Math.min(max, Math.max(min, v)); }
  function snap(v) { return Math.round(v / GRID) * GRID; }
  function finite(v, fallback) {
    var n = typeof v === "number" ? v : parseFloat(v);
    return Number.isFinite(n) ? n : fallback;
  }
  function normRot(v) {
    var n = Math.round(finite(v, 0) / 90) * 90;
    n = ((n % 360) + 360) % 360;
    return n;
  }
  function makeId() {
    try {
      if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return "c_" + crypto.randomUUID();
      }
    } catch (error) { /* contexto não seguro */ }
    return "c_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
  }
  function parsePositive(raw) {
    var text = String(raw == null ? "" : raw).trim().replace(/\s+/g, "");
    if (!text) return null;
    if (text.indexOf(",") !== -1) {
      if ((text.match(/,/g) || []).length !== 1) return null;
      text = text.replace(/\./g, "").replace(",", ".");
    }
    if (!/^\+?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return null;
    var value = Number(text);
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  function formatNumber(value) {
    if (!Number.isFinite(value)) return "—";
    if (Math.abs(value) < 1e-12) return "0";
    var abs = Math.abs(value);
    if (abs < 1e-4 || abs >= 1e9) {
      return value.toExponential(3).replace(".", ",");
    }
    var decimals = abs >= 100 ? 1 : abs >= 10 ? 2 : 4;
    var fixed = value.toFixed(decimals);
    var parts = fixed.split(".");
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    var out = parts.join(",");
    out = out.replace(/(,\d*?)0+$/, "$1").replace(/,$/, "");
    return out === "-0" ? "0" : out;
  }
  function unit(value, suffix) {
    if (!Number.isFinite(value)) return "—";
    return formatNumber(value) + " " + suffix;
  }

  function findComp(id) {
    for (var i = 0; i < state.components.length; i++) {
      if (state.components[i].id === id) return state.components[i];
    }
    return null;
  }
  function nextLabel(type, list) {
    var prefix = TYPES[type].prefix;
    var regex = new RegExp("^" + prefix + "(\\d+)$");
    var max = 0;
    (list || state.components).forEach(function (comp) {
      if (comp.type !== type || typeof comp.label !== "string") return;
      var m = regex.exec(comp.label);
      if (m) max = Math.max(max, parseInt(m[1], 10));
    });
    return prefix + (max + 1);
  }
  function makeComponent(type, x, y, rotation) {
    var def = TYPES[type];
    var comp = {
      id: makeId(),
      type: type,
      x: snap(x),
      y: snap(y),
      rotation: normRot(rotation || 0),
      value: def.value,
      ratings: {},
      status: "ok",
      burnReason: null,
      label: nextLabel(type, state.components)
    };
    if (def.ratings) {
      for (var key in def.ratings) {
        if (Object.prototype.hasOwnProperty.call(def.ratings, key)) comp.ratings[key] = def.ratings[key];
      }
    }
    if (type === "switch") comp.closed = true;
    return comp;
  }

  /* ---------------- estado inicial ---------------- */
  function demoState() {
    var list = [];
    state.components = list;
    var battery = makeComponent("battery", 120, 240, 90);
    list.push(battery);
    var resistor = makeComponent("resistor", 240, 120, 0);
    list.push(resistor);
    var lamp = makeComponent("lamp", 240, 300, 0);
    list.push(lamp);
    var wires = [
      { id: makeId(), a: { c: battery.id, t: 0 }, b: { c: resistor.id, t: 0 }, route: "hv" },
      { id: makeId(), a: { c: resistor.id, t: 1 }, b: { c: lamp.id, t: 1 }, route: "vh" },
      { id: makeId(), a: { c: lamp.id, t: 0 }, b: { c: battery.id, t: 1 }, route: "vh" }
    ];
    return { version: 2, components: list, wires: wires };
  }

  function migrateV1(data) {
    if (!data || !Array.isArray(data.resistors)) return null;
    var values = [];
    data.resistors.slice(0, 12).forEach(function (item) {
      var v = parsePositive(item && item.value);
      if (v) values.push(v);
    });
    if (!values.length) return null;
    var voltage = parsePositive(data.voltage) || 12;
    state.components = [];
    var battery = makeComponent("battery", 110, 250, 90);
    battery.value = voltage;
    state.components.push(battery);
    var wires = [];
    var prev = battery;

    if (data.mode === "parallel") {
      var topRail = [];
      var bottomRail = [];
      values.slice(0, 6).forEach(function (v, i) {
        var r = makeComponent("resistor", 220 + i * 110, 240, 90);
        r.value = v;
        r.ratings.power = Math.max(1, v * 0.02);
        state.components.push(r);
        topRail.push(r);
        bottomRail.push(r);
      });
      wires.push({ id: makeId(), a: { c: battery.id, t: 0 }, b: { c: topRail[0].id, t: 0 }, route: "hv" });
      for (var i = 1; i < topRail.length; i++) {
        wires.push({ id: makeId(), a: { c: topRail[i - 1].id, t: 0 }, b: { c: topRail[i].id, t: 0 }, route: "hv" });
      }
      wires.push({ id: makeId(), a: { c: battery.id, t: 1 }, b: { c: bottomRail[0].id, t: 1 }, route: "hv" });
      for (var j = 1; j < bottomRail.length; j++) {
        wires.push({ id: makeId(), a: { c: bottomRail[j - 1].id, t: 1 }, b: { c: bottomRail[j].id, t: 1 }, route: "hv" });
      }
    } else {
      values.slice(0, 8).forEach(function (v, i) {
        var r = makeComponent("resistor", 220 + i * 110, 140, 0);
        r.value = v;
        r.ratings.power = Math.max(1, v * 0.02);
        state.components.push(r);
        wires.push({ id: makeId(), a: { c: prev.id, t: prev === battery ? 0 : 1 }, b: { c: r.id, t: 0 }, route: "hv" });
        prev = r;
      });
      wires.push({ id: makeId(), a: { c: prev.id, t: 1 }, b: { c: battery.id, t: 1 }, route: "vh" });
    }
    return { version: 2, components: state.components, wires: wires };
  }

  function sanitizeState(data) {
    if (!data || typeof data !== "object" || !Array.isArray(data.components)) return null;
    var comps = [];
    var seen = {};
    var labels = {};
    data.components.slice(0, MAX_COMPONENTS).forEach(function (raw) {
      if (!raw || typeof raw.type !== "string" || !TYPES[raw.type]) return;
      var id = typeof raw.id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(raw.id) ? raw.id : makeId();
      if (seen[id]) id = makeId();
      seen[id] = true;
      var def = TYPES[raw.type];
      var comp = {
        id: id,
        type: raw.type,
        x: snap(finite(raw.x, 120)),
        y: snap(finite(raw.y, 160)),
        rotation: normRot(raw.rotation),
        value: parsePositive(raw.value) || def.value,
        ratings: {},
        status: raw.status === "burned" ? "burned" : "ok",
        burnReason: typeof raw.burnReason === "string" ? raw.burnReason.slice(0, 160) : null,
        label: ""
      };
      if (def.ratings) {
        for (var key in def.ratings) {
          if (!Object.prototype.hasOwnProperty.call(def.ratings, key)) continue;
          comp.ratings[key] = parsePositive(raw.ratings && raw.ratings[key]) || def.ratings[key];
        }
      }
      if (raw.type === "switch") comp.closed = raw.closed !== false;
      var candidate = typeof raw.label === "string" ? raw.label : "";
      if (/^[A-Z]\d{1,3}$/.test(candidate) && !labels[candidate]) {
        comp.label = candidate;
        labels[candidate] = true;
      }
      comps.push(comp);
    });
    if (!comps.length) {
      return data.components.length === 0 ? { version: 2, components: [], wires: [] } : null;
    }
    comps.forEach(function (comp) {
      if (comp.label) return;
      var prefix = TYPES[comp.type].prefix;
      var n = 1;
      while (labels[prefix + n]) n += 1;
      comp.label = prefix + n;
      labels[comp.label] = true;
    });
    var valid = {};
    comps.forEach(function (comp) { valid[comp.id] = true; });
    var wires = [];
    var wireSeen = {};
    if (Array.isArray(data.wires)) {
      data.wires.slice(0, MAX_COMPONENTS * 4).forEach(function (raw) {
        if (!raw || !raw.a || !raw.b) return;
        var ac = typeof raw.a.c === "string" ? raw.a.c : "";
        var bc = typeof raw.b.c === "string" ? raw.b.c : "";
        var at = raw.a.t === 1 ? 1 : 0;
        var bt = raw.b.t === 1 ? 1 : 0;
        if (!valid[ac] || !valid[bc] || (ac === bc && at === bt)) return;
        var key = ac + ":" + at + "|" + bc + ":" + bt;
        var alt = bc + ":" + bt + "|" + ac + ":" + at;
        if (wireSeen[key] || wireSeen[alt]) return;
        wireSeen[key] = true;
        wires.push({
          id: makeId(),
          a: { c: ac, t: at },
          b: { c: bc, t: bt },
          route: raw.route === "vh" ? "vh" : "hv"
        });
      });
    }
    return { version: 2, components: comps, wires: wires };
  }

  function loadState() {
    var loaded = null;
    try {
      var raw = localStorage.getItem(STORAGE_V2);
      if (raw) {
        var data = JSON.parse(raw);
        loaded = sanitizeState(data);
        if (loaded && typeof data.burnEnabled === "boolean") burnEnabled = data.burnEnabled;
      }
    } catch (error) { loaded = null; }
    if (!loaded) {
      try {
        var old = localStorage.getItem(STORAGE_V1);
        if (old) loaded = sanitizeState(migrateV1(JSON.parse(old)));
      } catch (error2) { loaded = null; }
    }
    state = loaded || demoState();
  }

  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, SAVE_DELAY);
  }
  function saveNow() {
    saveTimer = null;
    try {
      localStorage.setItem(STORAGE_V2, JSON.stringify({
        version: 2,
        burnEnabled: burnEnabled,
        components: state.components,
        wires: state.wires
      }));
    } catch (error) { /* armazenamento indisponível */ }
  }

  /* ---------------- paleta ---------------- */
  function paletteIcon(type, closed) {
    return '<svg class="p-icon" viewBox="-58 -40 116 80" aria-hidden="true">' + symbolMarkup(type, closed) + "</svg>";
  }
  function buildPalette() {
    clear(els.palette);
    Object.keys(TYPES).forEach(function (type) {
      var def = TYPES[type];
      var button = el("button", "palette-item");
      button.type = "button";
      button.setAttribute("data-type", type);
      button.setAttribute("aria-pressed", "false");
      button.setAttribute("aria-label", "Adicionar " + def.name);
      button.style.setProperty("--tone", def.tone);
      button.innerHTML = paletteIcon(type, true) + '<span class="p-name">' + def.name + "</span>";
      button.addEventListener("pointerdown", onPalettePointerDown);
      button.addEventListener("click", function (event) {
        if (event.detail === 0) togglePlacement(type);
      });
      els.palette.appendChild(button);
    });
  }
  function updatePalette() {
    Array.prototype.forEach.call(els.palette.children, function (button) {
      var active = placementType === button.getAttribute("data-type");
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }
  function togglePlacement(type) {
    placementType = placementType === type ? null : type;
    pendingTerminal = null;
    updatePalette();
    renderBoard();
    renderStatuses();
    if (placementType) {
      Hints.maybe("place", "Toque na bancada para posicionar o componente. Arraste para mover depois.", els.workspace);
    }
  }

  function onPalettePointerDown(event) {
    if (event.isPrimary === false) return;
    if (event.button != null && event.button !== 0) return;
    event.preventDefault();
    var button = event.currentTarget;
    var type = button.getAttribute("data-type");
    if (!type) return;
    paletteDrag = {
      type: type,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      button: button
    };
    try { button.setPointerCapture(event.pointerId); } catch (error) { /* ignore */ }
  }
  function updatePaletteDrag(event) {
    if (!paletteDrag || event.pointerId !== paletteDrag.pointerId) return;
    var dx = event.clientX - paletteDrag.startX;
    var dy = event.clientY - paletteDrag.startY;
    if (!paletteDrag.moved && Math.hypot(dx, dy) > 7) {
      paletteDrag.moved = true;
      els.ghost.innerHTML = paletteIcon(paletteDrag.type, true);
      els.ghost.style.setProperty("--tone", TYPES[paletteDrag.type].tone);
      els.ghost.hidden = false;
    }
    if (paletteDrag.moved) {
      els.ghost.style.left = event.clientX + "px";
      els.ghost.style.top = event.clientY + "px";
    }
  }
  function finishPaletteDrag(event) {
    if (!paletteDrag || event.pointerId !== paletteDrag.pointerId) return;
    var info = paletteDrag;
    paletteDrag = null;
    els.ghost.hidden = true;
    if (info.moved) {
      if (pointInWorkspace(event.clientX, event.clientY)) {
        placeAt(event.clientX, event.clientY, info.type);
      }
    } else {
      togglePlacement(info.type);
    }
  }

  function pointInWorkspace(clientX, clientY) {
    var rect = els.workspace.getBoundingClientRect();
    return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
  }

  function placeAt(clientX, clientY, type) {
    if (!TYPES[type]) return;
    if (state.components.length >= MAX_COMPONENTS) {
      toast("Limite de " + MAX_COMPONENTS + " componentes na bancada.");
      return;
    }
    var p = screenToBoard(clientX, clientY);
    if (!p) return;
    var pos = clampPosition(p.x, p.y);
    var comp = makeComponent(type, pos.x, pos.y, 0);
    state.components.push(comp);
    placementType = null;
    pendingTerminal = null;
    selected = { kind: "component", id: comp.id };
    updatePalette();
    recompute();
    Hints.maybe("wire", "Ligue os terminais: toque em um terminal e depois no outro para criar um fio.", els.workspace);
  }

  /* ---------------- geometria ---------------- */
  function terminalPos(comp, index) {
    var dx = index === 0 ? -HW : HW;
    var rad = (comp.rotation * Math.PI) / 180;
    var cos = Math.cos(rad);
    var sin = Math.sin(rad);
    return { x: comp.x + dx * cos, y: comp.y + dx * sin };
  }
  function screenToBoard(clientX, clientY) {
    if (!els.board || typeof els.board.getScreenCTM !== "function") return null;
    var ctm = els.board.getScreenCTM();
    if (!ctm) return null;
    var point;
    if (typeof els.board.createSVGPoint === "function") {
      point = els.board.createSVGPoint();
    } else if (typeof DOMPoint === "function") {
      point = new DOMPoint();
    } else {
      return null;
    }
    point.x = clientX;
    point.y = clientY;
    var local = point.matrixTransform(ctm.inverse());
    return { x: local.x, y: local.y };
  }
  function computeView() {
    var width = els.workspace.clientWidth || 360;
    var height = els.workspace.clientHeight || 420;
    if (!state.components.length) {
      view = { x: 0, y: 0, w: Math.max(width, 360), h: Math.max(height, 420) };
      return;
    }
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    state.components.forEach(function (comp) {
      minX = Math.min(minX, comp.x - 64);
      maxX = Math.max(maxX, comp.x + 64);
      minY = Math.min(minY, comp.y - 68);
      maxY = Math.max(maxY, comp.y + 64);
    });
    var margin = 42;
    var contentW = maxX - minX + margin * 2;
    var contentH = maxY - minY + margin * 2;
    var vw = Math.max(contentW, width);
    var vh = Math.max(contentH, height);
    var cx = (minX + maxX) / 2;
    var cy = (minY + maxY) / 2;
    view = { x: cx - vw / 2, y: cy - vh / 2, w: vw, h: vh };
  }
  function clampPosition(x, y) {
    var pad = 54;
    return {
      x: clamp(snap(x), view.x + pad, view.x + view.w - pad),
      y: clamp(snap(y), view.y + pad, view.y + view.h - pad)
    };
  }

  function wirePath(a, b, route) {
    var dx = b.x - a.x;
    var dy = b.y - a.y;
    if (Math.abs(dx) < 0.6 || Math.abs(dy) < 0.6) {
      return "M" + a.x + " " + a.y + "L" + b.x + " " + b.y;
    }
    if (route === "vh") {
      return "M" + a.x + " " + a.y + "L" + a.x + " " + b.y + "L" + b.x + " " + b.y;
    }
    return "M" + a.x + " " + a.y + "L" + b.x + " " + a.y + "L" + b.x + " " + b.y;
  }

  /* ---------------- simbologia ---------------- */
  function symbolMarkup(type, closed) {
    switch (type) {
      case "battery":
        return '<path class="sym-line" d="M-48 0H-16M16 0H48"/>' +
          '<path class="sym-line" d="M-14 -18V18M14 -18V18"/>' +
          '<path class="sym-thin" d="M-6 -10V10M6 -10V10"/>';
      case "resistor":
        return '<path class="sym-line" d="M-48 0H-30L-25 -13L-16 13L-7 -13L2 13L11 -13L20 13L26 0H48"/>';
      case "lamp":
        return '<path class="sym-line" d="M-48 0H-26M26 0H48"/>' +
          '<circle class="sym-fill" cx="0" cy="0" r="22"/>' +
          '<path class="sym-line" d="M-11 -11L11 11M11 -11L-11 11"/>';
      case "switch":
        return '<path class="sym-line" d="M-48 0H-22M22 0H48"/>' +
          '<circle class="sym-char" cx="-20" cy="0" r="3.4"/>' +
          '<circle class="sym-char" cx="20" cy="0" r="3.4"/>' +
          (closed
            ? '<path class="sym-line" d="M-20 0H20"/>'
            : '<path class="sym-line" d="M-20 0L22 -17"/>');
      case "fuse":
        return '<path class="sym-line" d="M-48 0H-34M34 0H48"/>' +
          '<rect class="sym-fill" x="-34" y="-13" width="68" height="26" rx="7"/>' +
          '<path class="sym-thin" d="M-22 0H-12L-7 -7L0 7L7 -7L12 7L17 0H22"/>';
      case "ammeter":
        return '<path class="sym-line" d="M-48 0H-26M26 0H48"/>' +
          '<circle class="sym-fill" cx="0" cy="0" r="22"/>' +
          '<text class="sym-char" x="0" y="6">A</text>';
      case "voltmeter":
        return '<path class="sym-line" d="M-48 0H-26M26 0H48"/>' +
          '<circle class="sym-fill" cx="0" cy="0" r="22"/>' +
          '<text class="sym-char" x="0" y="6">V</text>';
      default:
        return "";
    }
  }

  function valueText(comp) {
    switch (comp.type) {
      case "battery": return formatNumber(comp.value) + " V";
      case "resistor": return formatNumber(comp.value) + " Ω";
      case "lamp":
        return formatNumber(comp.value) + " V · " + formatNumber(comp.ratings.power || 0) + " W";
      case "fuse": return formatNumber(comp.value) + " A";
      case "switch": return comp.closed === false ? "Aberta" : "Fechada";
      case "ammeter": return "máx " + formatNumber(comp.ratings.current || 10) + " A";
      case "voltmeter": return "";
      default: return "";
    }
  }

  function addSvgText(parent, cls, x, y, text, rotation) {
    var node = ce("text");
    node.setAttribute("class", cls);
    node.setAttribute("x", x);
    node.setAttribute("y", y);
    node.textContent = text;
    if (rotation) node.setAttribute("transform", "rotate(" + (-rotation) + " " + x + " " + y + ")");
    parent.appendChild(node);
  }

  function buildComponent(comp) {
    var def = TYPES[comp.type];
    var g = ce("g");
    g.setAttribute("class", "component" + (comp.status === "burned" ? " is-burned" : "") +
      (selected && selected.kind === "component" && selected.id === comp.id ? " is-selected" : ""));
    g.setAttribute("data-comp", comp.id);
    g.setAttribute("transform", "translate(" + comp.x + " " + comp.y + ") rotate(" + comp.rotation + ")");
    g.setAttribute("role", "img");
    g.setAttribute("aria-label", comp.label + " " + def.name);
    g.style.setProperty("--tone", comp.status === "burned" ? "#8a5a52" : def.tone);
    g.style.setProperty("--tone-soft", comp.status === "burned" ? "rgba(70,40,36,0.5)" : def.soft);
    g.innerHTML = symbolMarkup(comp.type, comp.closed !== false);

    if (selected && selected.kind === "component" && selected.id === comp.id) {
      var ring = ce("rect");
      ring.setAttribute("class", "sel-ring");
      ring.setAttribute("x", -60);
      ring.setAttribute("y", -62);
      ring.setAttribute("width", 120);
      ring.setAttribute("height", 124);
      ring.setAttribute("rx", 14);
      g.appendChild(ring);
    }

    if (comp.status === "burned") {
      var mark = ce("path");
      mark.setAttribute("class", "burn-mark");
      mark.setAttribute("d", "M-12 -13L4 -3L-6 2L12 13");
      g.appendChild(mark);
    }

    addSvgText(g, "l-name", 0, -54, comp.label, comp.rotation);
    var value = valueText(comp);
    if (value) addSvgText(g, "l-value", 0, 64, value, comp.rotation);

    for (var i = 0; i < 2; i++) {
      var wrap = ce("g");
      wrap.setAttribute("data-terminal", comp.id + ":" + i);
      if (pendingTerminal && pendingTerminal.c === comp.id && pendingTerminal.t === i) {
        wrap.setAttribute("class", "terminal-pending");
      }
      var dot = ce("circle");
      dot.setAttribute("class", "terminal-dot");
      dot.setAttribute("cx", i === 0 ? -HW : HW);
      dot.setAttribute("cy", 0);
      dot.setAttribute("r", 5);
      var hit = ce("circle");
      hit.setAttribute("class", "terminal-hit");
      hit.setAttribute("cx", i === 0 ? -HW : HW);
      hit.setAttribute("cy", 0);
      hit.setAttribute("r", TERM_HIT);
      wrap.appendChild(dot);
      wrap.appendChild(hit);
      g.appendChild(wrap);
    }
    return g;
  }

  function buildWire(wire) {
    var ca = findComp(wire.a.c);
    var cb = findComp(wire.b.c);
    if (!ca || !cb) return null;
    var a = terminalPos(ca, wire.a.t);
    var b = terminalPos(cb, wire.b.t);
    var frag = document.createDocumentFragment();
    var path = ce("path");
    path.setAttribute("class", "wire" + (selected && selected.kind === "wire" && selected.id === wire.id ? " is-selected" : ""));
    path.setAttribute("d", wirePath(a, b, wire.route));
    path.setAttribute("pointer-events", "none");
    if (hasCurrent()) path.classList.add("wire-live");
    var hit = ce("path");
    hit.setAttribute("class", "wire-hit");
    hit.setAttribute("d", path.getAttribute("d"));
    hit.setAttribute("data-wire", wire.id);
    frag.appendChild(path);
    frag.appendChild(hit);
    return frag;
  }

  function hasCurrent() {
    if (!lastSim || !lastSim.solution || !lastSim.solution.results) return false;
    var results = lastSim.solution.results;
    for (var id in results) {
      if (Object.prototype.hasOwnProperty.call(results, id) && Math.abs(results[id].current || 0) > 1e-6) return true;
    }
    return false;
  }

  function failureMessages() {
    if (!lastSim || !lastSim.failures) return [];
    return lastSim.failures.map(function (failure) {
      return "Sobrecarga: " + failure.reason;
    });
  }

  function solverErrors() {
    if (!lastSim || !lastSim.solution || !lastSim.solution.errors) return [];
    return lastSim.solution.errors.slice();
  }

  /* ---------------- render ---------------- */
  function renderBoard() {
    var workspace = els.workspace;
    els.board.setAttribute("viewBox", view.x + " " + view.y + " " + view.w + " " + view.h);
    els.board.setAttribute("preserveAspectRatio", "xMidYMid meet");
    clear(els.board);
    var gWires = ce("g");
    var gComps = ce("g");
    var gFx = ce("g");
    gFx.setAttribute("class", "fx-layer");
    state.wires.forEach(function (wire) {
      var frag = buildWire(wire);
      if (frag) gWires.appendChild(frag);
    });
    state.components.forEach(function (comp) {
      gComps.appendChild(buildComponent(comp));
    });
    els.board.appendChild(gWires);
    els.board.appendChild(gComps);
    els.board.appendChild(gFx);
    els.emptyState.hidden = state.components.length > 0;
  }

  function scheduleBoardDraw() {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(function () {
      drawQueued = false;
      renderBoard();
    });
  }

  function renderSelectionBar() {
    var bar = els.selectionBar;
    clear(bar);
    if (!selected) return;
    var label, isBurned = false;
    if (selected.kind === "component") {
      var comp = findComp(selected.id);
      if (!comp) { selected = null; return; }
      label = comp.label + " · " + TYPES[comp.type].name;
      isBurned = comp.status === "burned";
      bar.appendChild(makeSelLabel(label));
      bar.appendChild(makeSelButton("Editar", "sel-btn--gold", "edit"));
      bar.appendChild(makeSelButton("Girar", "", "rotate"));
      if (isBurned) bar.appendChild(makeSelButton("Substituir", "sel-btn--gold", "repair"));
      bar.appendChild(makeSelButton("Apagar", "sel-btn--danger", "delete"));
    } else if (selected.kind === "wire") {
      label = "Fio selecionado";
      bar.appendChild(makeSelLabel(label));
      bar.appendChild(makeSelButton("Apagar fio", "sel-btn--danger", "delete-wire"));
    }
  }
  function makeSelLabel(text) {
    var span = el("span", "sel-label");
    span.textContent = text;
    return span;
  }
  function makeSelButton(text, cls, action) {
    var button = el("button", "sel-btn" + (cls ? " " + cls : ""));
    button.type = "button";
    button.setAttribute("data-act", action);
    button.textContent = text;
    return button;
  }

  function renderStatuses() {
    var comps = state.components;
    var burned = comps.filter(function (c) { return c.status === "burned"; }).length;
    var warnings = ((lastSim && lastSim.warnings) || []).concat(failureMessages(), solverErrors());
    var battery = null;
    comps.forEach(function (c) { if (!battery && c.type === "battery") battery = c; });
    var totalCurrent = 0;
    if (lastSim && lastSim.solution) {
      comps.forEach(function (c) {
        if (c.type !== "battery") return;
        var r = lastSim.solution.results[c.id];
        if (r) totalCurrent += Math.abs(r.current || 0);
      });
    }

    els.qtyChip.textContent = comps.length === 0 ? "Bancada vazia"
      : comps.length + (comps.length === 1 ? " componente" : " componentes");

    var statusText, dotClass = "";
    if (pendingTerminal) {
      statusText = "Ligando fio: toque em outro terminal para concluir.";
    } else if (placementType) {
      statusText = "Toque na bancada para posicionar: " + TYPES[placementType].name + ".";
    } else if (selected && selected.kind === "component") {
      var sc = findComp(selected.id);
      statusText = sc ? sc.label + " selecionado · Editar, Girar ou Apagar." : "Selecione um componente.";
    } else if (selected && selected.kind === "wire") {
      statusText = "Fio selecionado · use Apagar para removê-lo.";
    } else if (!comps.length) {
      statusText = "Arraste um componente da paleta para começar.";
    } else {
      statusText = comps.length + (comps.length === 1 ? " componente" : " componentes") + " · " +
        state.wires.length + (state.wires.length === 1 ? " fio" : " fios") +
        " · toque nos terminais para ligar.";
    }
    if (burned > 0) dotClass = " is-danger";
    else if (warnings.length) dotClass = " is-warn";
    els.canvasStatus.className = "canvas-status" + dotClass;
    els.canvasStatusText.textContent = statusText;

    els.rotateBtn.disabled = !(selected && selected.kind === "component" && findComp(selected.id));
    els.repairAllBtn.hidden = burned === 0;
    if (els.heroChip) {
      var chipText, chipClass;
      if (burned > 0) { chipText = burned + (burned === 1 ? " queimado" : " queimados"); chipClass = "chip chip--danger"; }
      else if (warnings.length) { chipText = "Atenção"; chipClass = "chip chip--warn"; }
      else if (!comps.length) { chipText = "Vazia"; chipClass = "chip"; }
      else if (!battery) { chipText = "Sem fonte"; chipClass = "chip"; }
      else if (totalCurrent > 1e-7) { chipText = "Operando"; chipClass = "chip chip--live"; }
      else { chipText = "Sem corrente"; chipClass = "chip"; }
      els.heroChip.className = chipClass;
      els.heroChip.textContent = chipText;
    }
  }

  function renderResults() {
    var comps = state.components;
    var results = (lastSim && lastSim.solution && lastSim.solution.results) || {};
    var battery = null;
    var totalCurrent = 0;
    var totalPower = 0;
    comps.forEach(function (c) {
      if (c.type !== "battery") return;
      if (!battery) battery = c;
      var r = results[c.id];
      if (!r) return;
      totalCurrent += Math.abs(r.current || 0);
      totalPower += Math.abs((r.voltage || 0) * (r.current || 0));
    });
    var req = null;
    if (battery && results[battery.id]) {
      var br = results[battery.id];
      if (Math.abs(br.current || 0) > 1e-8) req = Math.abs(br.voltage / br.current);
    }
    els.heroValue.textContent = req == null ? "—" : formatNumber(req);
    els.heroCurrent.textContent = totalCurrent > 1e-8 ? unit(totalCurrent, "A") : "0 A";
    els.heroPower.textContent = totalPower > 1e-8 ? unit(totalPower, "W") : "0 W";

    var burned = comps.filter(function (c) { return c.status === "burned"; }).length;
    var messages = [];
    if (lastSim && lastSim.warnings) messages = lastSim.warnings.slice();
    messages = messages.concat(failureMessages(), solverErrors());
    if (comps.length && !battery) messages.push("Adicione uma bateria para energizar o circuito.");
    if (burned > 0) {
      messages.unshift(burned === 1
        ? "1 componente queimado. Toque nele e use Substituir."
        : burned + " componentes queimados. Toque em cada um para substituir.");
    }
    if (battery && burned === 0 && totalCurrent < 1e-8 && comps.length > 1) {
      messages.push("Circuito aberto: nenhuma corrente está circulando.");
    }
    if (messages.length) {
      els.warnStrip.hidden = false;
      els.warnStrip.textContent = messages.join(" ");
    } else {
      els.warnStrip.hidden = true;
      els.warnStrip.textContent = "";
    }

    clear(els.componentList);
    comps.forEach(function (comp) {
      var r = results[comp.id] || { voltage: 0, current: 0, power: 0, reading: null };
      var def = TYPES[comp.type];
      var card = el("div", "comp-card" + (comp.status === "burned" ? " is-burned" : ""));
      card.style.setProperty("--tone", comp.status === "burned" ? "#8a5a52" : def.tone);

      var top = el("div", "cc-top");
      var name = el("span", "cc-name");
      name.textContent = comp.label;
      var type = el("span", "cc-type");
      type.textContent = def.name + (comp.status === "burned" ? " · queimado" : "");
      top.appendChild(name);
      top.appendChild(type);
      card.appendChild(top);

      var metrics = el("div", "cc-metrics");
      var v = unit(Math.abs(r.voltage || 0), "V");
      var i = unit(Math.abs(r.current || 0), "A");
      var p = unit(Math.abs(r.power || 0), "W");
      if (comp.type === "voltmeter") {
        metrics.appendChild(metric("Leitura", unit(r.reading == null ? 0 : r.reading, "V")));
        metrics.appendChild(metric("Tensão", v));
        metrics.appendChild(metric("Corrente", i));
      } else if (comp.type === "ammeter") {
        metrics.appendChild(metric("Leitura", unit(r.reading == null ? 0 : r.reading, "A")));
        metrics.appendChild(metric("Tensão", v));
        metrics.appendChild(metric("Potência", p));
      } else if (comp.type === "switch") {
        metrics.appendChild(metric("Estado", comp.closed === false ? "Aberta" : "Fechada"));
        metrics.appendChild(metric("Tensão", v));
        metrics.appendChild(metric("Corrente", i));
      } else {
        metrics.appendChild(metric("Tensão", v));
        metrics.appendChild(metric("Corrente", i));
        metrics.appendChild(metric("Potência", p));
      }
      card.appendChild(metrics);

      if (comp.status === "burned" && comp.burnReason) {
        var reason = el("p", "cc-reason");
        reason.textContent = comp.burnReason;
        card.appendChild(reason);
      }
      els.componentList.appendChild(card);
    });
    els.resultsEmpty.hidden = comps.length > 0;
  }

  function metric(label, value) {
    var box = el("div", "metric");
    var cap = el("span");
    cap.textContent = label;
    var strong = el("strong");
    strong.textContent = value;
    box.appendChild(cap);
    box.appendChild(strong);
    return box;
  }

  function render() {
    renderBoard();
    renderSelectionBar();
    renderResults();
    renderStatuses();
    updatePalette();
  }

  /* ---------------- simulação ---------------- */
  function recompute(options) {
    options = options || {};
    var beforeBurned = {};
    state.components.forEach(function (c) {
      if (c.status === "burned") beforeBurned[c.id] = true;
    });
    var sim = null;
    if (window.HorusSolver && typeof window.HorusSolver.simulate === "function") {
      try {
        sim = window.HorusSolver.simulate(state.components, state.wires, { enableBurn: burnEnabled });
      } catch (error) {
        sim = null;
      }
    }
    if (sim) {
      sim.components.forEach(function (copy) {
        var original = findComp(copy.id);
        if (!original) return;
        original.status = copy.status;
        if (copy.burnReason) original.burnReason = copy.burnReason;
      });
      lastSim = sim;
    } else {
      lastSim = null;
    }
    if (selected && selected.kind === "component" && !findComp(selected.id)) selected = null;
    if (selected && selected.kind === "wire") {
      var found = state.wires.some(function (w) { return w.id === selected.id; });
      if (!found) selected = null;
    }
    computeView();
    render();
    var newlyBurned = [];
    if (sim) {
      state.components.forEach(function (c) {
        if (c.status === "burned" && !beforeBurned[c.id]) newlyBurned.push(c.id);
      });
    }
    if (newlyBurned.length && !options.skipFx) {
      playBurn(newlyBurned);
      Hints.maybe("burn", "Componente queimado! Toque nele e use Substituir para trocá-lo.", els.componentList);
    }
    scheduleSave();
    hasBooted = true;
  }

  function playBurn(ids) {
    if (navigator.vibrate) {
      try { navigator.vibrate(30); } catch (error) { /* ignore */ }
    }
    ids.forEach(function (id) {
      var comp = findComp(id);
      if (!comp) return;
      var node = els.board.querySelector('[data-comp="' + id + '"]');
      if (node) {
        node.classList.remove("burn-flash");
        void node.getBoundingClientRect();
        node.classList.add("burn-flash");
        setTimeout(function () { node.classList.remove("burn-flash"); }, 900);
      }
      var fx = ce("g");
      fx.setAttribute("transform", "translate(" + comp.x + " " + comp.y + ")");
      fx.setAttribute("class", "burn-fx");
      for (var s = 0; s < 7; s++) {
        var spark = ce("circle");
        spark.setAttribute("class", "spark spark-fly");
        spark.setAttribute("cx", 0);
        spark.setAttribute("cy", 0);
        spark.setAttribute("r", (1.5 + Math.random() * 2.2).toFixed(1));
        var angle = Math.random() * Math.PI * 2;
        var dist = 24 + Math.random() * 36;
        spark.style.setProperty("--dx", (Math.cos(angle) * dist).toFixed(1) + "px");
        spark.style.setProperty("--dy", (Math.sin(angle) * dist).toFixed(1) + "px");
        spark.style.animationDelay = (s * 18) + "ms";
        fx.appendChild(spark);
      }
      for (var k = 0; k < 3; k++) {
        var puff = ce("circle");
        puff.setAttribute("class", "smoke smoke-rise");
        puff.setAttribute("cx", (Math.random() * 22 - 11).toFixed(1));
        puff.setAttribute("cy", "-8");
        puff.setAttribute("r", (7 + Math.random() * 5).toFixed(1));
        puff.style.animationDelay = (k * 110) + "ms";
        fx.appendChild(puff);
      }
      var layer = els.board.querySelector(".fx-layer") || els.board;
      layer.appendChild(fx);
      setTimeout(function () {
        if (fx.parentNode) fx.parentNode.removeChild(fx);
      }, 1000);
    });
  }

  /* ---------------- gestos na bancada ---------------- */
  function onBoardPointerDown(event) {
    if (event.isPrimary === false) return;
    if (event.button != null && event.button !== 0) return;
    event.preventDefault();
    closeHelp();
    var target = event.target;
    var termEl = target.closest ? target.closest("[data-terminal]") : null;
    var compEl = target.closest ? target.closest("[data-comp]") : null;
    var wireEl = target.closest ? target.closest("[data-wire]") : null;

    if (termEl) {
      startWireGesture(event, termEl);
      return;
    }
    if (compEl) {
      startCompGesture(event, compEl);
      return;
    }
    if (wireEl) {
      selected = { kind: "wire", id: wireEl.getAttribute("data-wire") };
      pendingTerminal = null;
      render();
      return;
    }
    if (placementType) {
      placeAt(event.clientX, event.clientY, placementType);
      return;
    }
    if (pendingTerminal) {
      pendingTerminal = null;
      render();
      return;
    }
    if (selected) {
      selected = null;
      render();
    }
  }

  function startCompGesture(event, compEl) {
    var id = compEl.getAttribute("data-comp");
    var comp = findComp(id);
    if (!comp) return;
    var p = screenToBoard(event.clientX, event.clientY);
    if (!p) return;
    drag = {
      id: id,
      pointerId: event.pointerId,
      offsetX: comp.x - p.x,
      offsetY: comp.y - p.y,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      longFired: false,
      timer: null
    };
    selected = { kind: "component", id: id };
    pendingTerminal = null;
    drag.timer = setTimeout(function () {
      if (!drag || drag.id !== id) return;
      drag.longFired = true;
      drag.moved = true;
      openSheet(id);
    }, LONG_PRESS);
    try { els.board.setPointerCapture(event.pointerId); } catch (error) { /* ignore */ }
    renderSelectionBar();
    renderBoard();
    renderStatuses();
    Hints.maybe("edit", "Toque longo ou use Editar para mudar os valores do componente.", els.selectionBar);
  }

  function startWireGesture(event, termEl) {
    var parts = (termEl.getAttribute("data-terminal") || "").split(":");
    var comp = findComp(parts[0]);
    if (!comp) return;
    if (placementType) {
      placementType = null;
      updatePalette();
    }
    var index = parts[1] === "1" ? 1 : 0;
    wireDrag = {
      start: { c: comp.id, t: index },
      pointerId: event.pointerId,
      startPos: terminalPos(comp, index),
      startX: event.clientX,
      startY: event.clientY,
      preview: null
    };
    try { els.board.setPointerCapture(event.pointerId); } catch (error) { /* ignore */ }
  }

  function updateWirePreview(event) {
    if (!wireDrag || event.pointerId !== wireDrag.pointerId) return;
    var p = screenToBoard(event.clientX, event.clientY);
    if (!p) return;
    if (!wireDrag.preview || !wireDrag.preview.parentNode) {
      wireDrag.preview = ce("path");
      wireDrag.preview.setAttribute("class", "wire-preview");
      els.board.appendChild(wireDrag.preview);
    }
    var a = wireDrag.startPos;
    wireDrag.preview.setAttribute("d", "M" + a.x + " " + a.y + "L" + p.x + " " + p.y);
  }

  function onBoardPointerMove(event) {
    if (paletteDrag) { updatePaletteDrag(event); return; }
    if (wireDrag && event.pointerId === wireDrag.pointerId) {
      updateWirePreview(event);
      return;
    }
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 6) {
      drag.moved = true;
      if (drag.timer) { clearTimeout(drag.timer); drag.timer = null; }
    }
    if (!drag.moved || drag.longFired) return;
    var comp = findComp(drag.id);
    if (!comp) return;
    var p = screenToBoard(event.clientX, event.clientY);
    if (!p) return;
    var pos = clampPosition(p.x + drag.offsetX, p.y + drag.offsetY);
    comp.x = pos.x;
    comp.y = pos.y;
    scheduleBoardDraw();
    renderStatuses();
  }

  function onBoardPointerUp(event) {
    if (paletteDrag) { finishPaletteDrag(event); return; }
    if (wireDrag && event.pointerId === wireDrag.pointerId) {
      finishWireGesture(event);
      return;
    }
    if (!drag || event.pointerId !== drag.pointerId) return;
    var info = drag;
    drag = null;
    if (info.timer) { clearTimeout(info.timer); info.timer = null; }
    try { els.board.releasePointerCapture(event.pointerId); } catch (error) { /* ignore */ }
    if (info.longFired) {
      render();
      return;
    }
    var comp = findComp(info.id);
    if (comp && info.moved) {
      var p = screenToBoard(event.clientX, event.clientY);
      if (p) {
        var pos = clampPosition(p.x + info.offsetX, p.y + info.offsetY);
        comp.x = pos.x;
        comp.y = pos.y;
      }
      recompute();
    } else {
      selected = { kind: "component", id: info.id };
      render();
      Hints.maybe("edit", "Toque longo ou use Editar para mudar os valores do componente.", els.selectionBar);
    }
  }

  function finishWireGesture(event) {
    var info = wireDrag;
    wireDrag = null;
    if (info.preview && info.preview.parentNode) info.preview.parentNode.removeChild(info.preview);
    try { els.board.releasePointerCapture(event.pointerId); } catch (error) { /* ignore */ }
    var moved = Math.hypot(event.clientX - info.startX, event.clientY - info.startY) > 8;
    var endEl = document.elementFromPoint(event.clientX, event.clientY);
    var endTerm = endEl && endEl.closest ? endEl.closest("[data-terminal]") : null;
    var start = info.start;
    var end = null;
    if (endTerm) {
      var parts = (endTerm.getAttribute("data-terminal") || "").split(":");
      if (parts[0] && findComp(parts[0])) {
        end = { c: parts[0], t: parts[1] === "1" ? 1 : 0 };
      }
    }
    if (end && !(end.c === start.c && end.t === start.t)) {
      connectTerminals(start, end);
      return;
    }
    if (!moved) {
      if (pendingTerminal) {
        if (pendingTerminal.c === start.c && pendingTerminal.t === start.t) {
          pendingTerminal = null;
          render();
        } else {
          connectTerminals(pendingTerminal, start);
        }
      } else {
        pendingTerminal = start;
        render();
        Hints.maybe("wire-two-taps", "Primeiro terminal marcado. Toque em outro terminal para fechar o fio.", els.workspace);
      }
    } else {
      pendingTerminal = null;
      render();
    }
  }

  function onPointerCancel(event) {
    var movedComp = false;
    var handled = false;
    if (drag && event.pointerId === drag.pointerId) {
      if (drag.timer) { clearTimeout(drag.timer); drag.timer = null; }
      movedComp = drag.moved;
      drag = null;
      handled = true;
    }
    if (wireDrag && event.pointerId === wireDrag.pointerId) {
      if (wireDrag.preview && wireDrag.preview.parentNode) {
        wireDrag.preview.parentNode.removeChild(wireDrag.preview);
      }
      wireDrag = null;
      handled = true;
    }
    if (!handled) return;
    if (movedComp) recompute();
    else render();
  }

  function connectTerminals(a, b) {
    if (!a || !b) return;
    if (a.c === b.c && a.t === b.t) return;
    var duplicate = state.wires.some(function (w) {
      return (w.a.c === a.c && w.a.t === a.t && w.b.c === b.c && w.b.t === b.t) ||
        (w.a.c === b.c && w.a.t === b.t && w.b.c === a.c && w.b.t === a.t);
    });
    if (duplicate) {
      pendingTerminal = null;
      toast("Esses terminais já estão ligados.");
      render();
      return;
    }
    var compA = findComp(a.c);
    var compB = findComp(b.c);
    if (!compA || !compB) return;
    if (state.wires.length >= MAX_WIRES) {
      pendingTerminal = null;
      toast("Limite de " + MAX_WIRES + " fios na bancada.");
      render();
      return;
    }
    var pa = terminalPos(compA, a.t);
    var pb = terminalPos(compB, b.t);
    var wire = {
      id: makeId(),
      a: { c: a.c, t: a.t },
      b: { c: b.c, t: b.t },
      route: Math.abs(pb.y - pa.y) > Math.abs(pb.x - pa.x) ? "vh" : "hv"
    };
    state.wires.push(wire);
    pendingTerminal = null;
    selected = { kind: "wire", id: wire.id };
    recompute();
    Hints.maybe("wire-delete", "Toque em um fio para selecioná-lo e apagar.", els.workspace);
  }

  /* ---------------- ações ---------------- */
  function handleSelectionAction(action) {
    if (!selected) return;
    if (action === "edit") {
      if (selected.kind === "component") openSheet(selected.id);
      return;
    }
    if (action === "rotate") {
      rotateSelected();
      return;
    }
    if (action === "repair") {
      var comp = findComp(selected.id);
      if (comp) {
        comp.status = "ok";
        comp.burnReason = null;
        recompute();
        toast("Componente substituído.");
      }
      return;
    }
    if (action === "delete") {
      if (selected.kind === "component") deleteComponent(selected.id);
      return;
    }
    if (action === "delete-wire") {
      deleteWire(selected.id);
    }
  }

  function rotateSelected() {
    if (!selected || selected.kind !== "component") {
      toast("Selecione um componente para girar.");
      return;
    }
    var comp = findComp(selected.id);
    if (!comp) return;
    comp.rotation = (comp.rotation + 90) % 360;
    recompute();
  }

  function deleteComponent(id) {
    state.components = state.components.filter(function (c) { return c.id !== id; });
    state.wires = state.wires.filter(function (w) { return w.a.c !== id && w.b.c !== id; });
    if (pendingTerminal && pendingTerminal.c === id) pendingTerminal = null;
    selected = null;
    recompute();
  }

  function deleteWire(id) {
    state.wires = state.wires.filter(function (w) { return w.id !== id; });
    selected = null;
    recompute();
  }

  function repairAll() {
    var any = false;
    state.components.forEach(function (comp) {
      if (comp.status === "burned") {
        comp.status = "ok";
        comp.burnReason = null;
        any = true;
      }
    });
    if (!any) return;
    recompute();
    toast("Todos os componentes foram substituídos.");
  }

  function clearBoard() {
    if (!state.components.length && !state.wires.length) return;
    if (!window.confirm("Apagar todos os componentes e fios da bancada?")) return;
    state.components = [];
    state.wires = [];
    selected = null;
    pendingTerminal = null;
    placementType = null;
    recompute();
    toast("Bancada limpa.");
  }

  /* ---------------- folha de edição ---------------- */
  function sheetFieldsFor(comp) {
    var fields = [];
    if (comp.type === "battery") {
      fields.push({ label: "Tensão da bateria", unit: "V", value: comp.value, apply: function (v) { comp.value = v; } });
    } else if (comp.type === "resistor") {
      fields.push({ label: "Resistência", unit: "Ω", value: comp.value, apply: function (v) { comp.value = v; } });
      fields.push({ label: "Potência máxima", unit: "W", value: comp.ratings.power || 1, apply: function (v) { comp.ratings.power = v; } });
    } else if (comp.type === "lamp") {
      fields.push({ label: "Tensão nominal", unit: "V", value: comp.value, apply: function (v) { comp.value = v; } });
      fields.push({ label: "Potência nominal", unit: "W", value: comp.ratings.power || 0.5, apply: function (v) { comp.ratings.power = v; } });
    } else if (comp.type === "fuse") {
      fields.push({ label: "Corrente máxima", unit: "A", value: comp.value, apply: function (v) { comp.value = v; } });
    } else if (comp.type === "ammeter") {
      fields.push({ label: "Corrente máxima", unit: "A", value: comp.ratings.current || 10, apply: function (v) { comp.ratings.current = v; } });
    }
    return fields;
  }

  function sheetNoteFor(comp) {
    switch (comp.type) {
      case "battery": return "A bateria não queima, mas avisa quando a corrente é alta demais.";
      case "resistor": return "Com Queima ativo, o resistor danifica se a potência passar de 5% acima do limite.";
      case "lamp": return "Com Queima ativo, a lâmpada queima se a tensão passar de 5% acima da nominal.";
      case "fuse": return "O fusível abre se a corrente passar de 5% acima do limite.";
      case "ammeter": return "O amperímetro queima se a corrente passar de 5% acima do limite.";
      case "switch": return "Chave aberta interrompe a passagem de corrente.";
      case "voltmeter": return "O voltímetro mede a tensão entre os terminais sem interferir no circuito.";
      default: return "";
    }
  }

  function openSheet(id) {
    var comp = findComp(id);
    if (!comp) return;
    sheetCompId = id;
    if (sheetTimer) { clearTimeout(sheetTimer); sheetTimer = null; }
    els.sheetTitle.textContent = comp.label + " · " + TYPES[comp.type].name;
    clear(els.sheetFields);
    sheetFieldRows = [];
    sheetSwitchInput = null;

    var fields = sheetFieldsFor(comp);
    fields.forEach(function (spec, index) {
      var wrap = el("div", "field");
      var label = el("label");
      label.textContent = spec.label;
      label.setAttribute("for", "sheet-field-" + index);
      var shell = el("div", "field-shell");
      var input = document.createElement("input");
      input.type = "text";
      input.id = "sheet-field-" + index;
      input.inputMode = "decimal";
      input.autocomplete = "off";
      input.value = String(spec.value);
      var unitEl = el("span", "field-unit");
      unitEl.textContent = spec.unit;
      shell.appendChild(input);
      shell.appendChild(unitEl);
      var error = el("p", "field-error");
      error.hidden = true;
      wrap.appendChild(label);
      wrap.appendChild(shell);
      wrap.appendChild(error);
      els.sheetFields.appendChild(wrap);
      sheetFieldRows.push({ input: input, shell: shell, error: error, apply: spec.apply });
    });

    if (comp.type === "switch") {
      var row = el("label", "switch-state");
      var text = el("span");
      text.textContent = "Chave fechada (conduz corrente)";
      var input = document.createElement("input");
      input.type = "checkbox";
      input.checked = comp.closed !== false;
      sheetSwitchInput = input;
      row.appendChild(text);
      row.appendChild(input);
      els.sheetFields.appendChild(row);
    }

    if (!fields.length && comp.type === "voltmeter") {
      var note = el("p", "sheet-note");
      note.textContent = "Este componente não tem ajustes.";
      els.sheetFields.appendChild(note);
    }

    els.sheetNote.textContent = sheetNoteFor(comp);
    els.sheetRepair.hidden = comp.status !== "burned";
    els.sheetBackdrop.hidden = false;
    closeHelp();
    if (document.body) document.body.classList.add("sheet-open");
    var token = ++sheetOpenToken;
    requestAnimationFrame(function () {
      if (token !== sheetOpenToken || sheetCompId !== id) return;
      els.sheetBackdrop.classList.add("is-open");
      var first = els.sheetFields.querySelector("input");
      if (first) first.focus();
    });
  }

  function closeSheet() {
    sheetOpenToken += 1;
    els.sheetBackdrop.classList.remove("is-open");
    if (document.body) document.body.classList.remove("sheet-open");
    var active = document.activeElement;
    if (active && active.blur && els.sheetBackdrop.contains(active)) active.blur();
    sheetCompId = null;
    sheetFieldRows = [];
    sheetSwitchInput = null;
    if (sheetTimer) clearTimeout(sheetTimer);
    sheetTimer = setTimeout(function () {
      els.sheetBackdrop.hidden = true;
    }, 190);
  }

  function applySheet() {
    var comp = sheetCompId ? findComp(sheetCompId) : null;
    if (!comp) { closeSheet(); return; }
    var valid = true;
    var updates = [];
    sheetFieldRows.forEach(function (row) {
      var value = parsePositive(row.input.value);
      row.shell.classList.remove("is-invalid");
      row.error.hidden = true;
      row.error.textContent = "";
      if (value == null) {
        valid = false;
        row.shell.classList.add("is-invalid");
        row.error.hidden = false;
        row.error.textContent = "Informe um número maior que zero.";
      } else {
        updates.push({ apply: row.apply, value: value });
      }
    });
    if (!valid) return;
    updates.forEach(function (item) { item.apply(item.value); });
    if (sheetSwitchInput) comp.closed = sheetSwitchInput.checked;
    if (comp.status === "burned" && (comp.type === "resistor" || comp.type === "lamp" || comp.type === "fuse" || comp.type === "ammeter")) {
      comp.status = "ok";
      comp.burnReason = null;
    }
    closeSheet();
    recompute();
    toast("Componente atualizado.");
  }

  function sheetRotate() {
    var comp = sheetCompId ? findComp(sheetCompId) : null;
    if (!comp) return;
    comp.rotation = (comp.rotation + 90) % 360;
    closeSheet();
    recompute();
  }

  function sheetRepair() {
    var comp = sheetCompId ? findComp(sheetCompId) : null;
    if (!comp) return;
    comp.status = "ok";
    comp.burnReason = null;
    closeSheet();
    recompute();
    toast("Componente substituído.");
  }

  function sheetDelete() {
    var id = sheetCompId;
    if (!id) return;
    closeSheet();
    deleteComponent(id);
  }

  /* ---------------- ajuda, toast, teclado ---------------- */
  function toggleHelp(force) {
    var open = typeof force === "boolean" ? force : els.helpCard.hidden;
    els.helpCard.hidden = !open;
    els.helpBtn.setAttribute("aria-expanded", open ? "true" : "false");
  }
  function closeHelp() {
    if (!els.helpCard.hidden) toggleHelp(false);
  }

  function toast(message) {
    els.toast.textContent = message;
    els.toast.classList.add("is-visible");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      els.toast.classList.remove("is-visible");
    }, 3400);
  }

  function onKeyDown(event) {
    if (event.key === "Escape") {
      if (!els.sheetBackdrop.hidden) { closeSheet(); return; }
      closeHelp();
      if (placementType) { placementType = null; updatePalette(); renderStatuses(); return; }
      if (pendingTerminal) { pendingTerminal = null; render(); return; }
      if (selected) { selected = null; render(); return; }
    }
  }

  /* ---------------- inicialização ---------------- */
  function cacheElements() {
    els.palette = $("palette");
    els.workspace = $("workspace");
    els.board = $("board");
    els.emptyState = $("emptyState");
    els.selectionBar = $("selectionBar");
    els.qtyChip = $("qtyChip");
    els.canvasStatus = $("canvasStatus");
    els.canvasStatusText = $("canvasStatusText");
    els.rotateBtn = $("rotateBtn");
    els.repairAllBtn = $("repairAllBtn");
    els.clearBtn = $("clearBtn");
    els.heroChip = $("heroChip");
    els.heroValue = $("heroValue");
    els.heroCurrent = $("heroCurrent");
    els.heroPower = $("heroPower");
    els.warnStrip = $("warnStrip");
    els.componentList = $("componentList");
    els.resultsEmpty = $("resultsEmpty");
    els.burnToggle = $("burnToggle");
    els.ghost = $("ghost");
    els.sheetBackdrop = $("sheetBackdrop");
    els.sheetTitle = $("sheetTitle");
    els.sheetFields = $("sheetFields");
    els.sheetNote = $("sheetNote");
    els.sheetApply = $("sheetApply");
    els.sheetRotate = $("sheetRotate");
    els.sheetRepair = $("sheetRepair");
    els.sheetDelete = $("sheetDelete");
    els.sheetClose = $("sheetClose");
    els.toast = $("toast");
    els.helpBtn = $("helpBtn");
    els.helpCard = $("helpCard");
  }

  function bindEvents() {
    els.board.addEventListener("pointerdown", onBoardPointerDown);
    els.board.addEventListener("pointermove", onBoardPointerMove);
    els.board.addEventListener("pointerup", onBoardPointerUp);
    els.board.addEventListener("pointercancel", onPointerCancel);
    els.board.addEventListener("contextmenu", function (event) { event.preventDefault(); });

    window.addEventListener("pointermove", function (event) {
      if (paletteDrag) updatePaletteDrag(event);
    });
    window.addEventListener("pointerup", function (event) {
      if (paletteDrag) finishPaletteDrag(event);
    });
    window.addEventListener("pointercancel", function (event) {
      if (paletteDrag && event.pointerId === paletteDrag.pointerId) {
        paletteDrag = null;
        els.ghost.hidden = true;
      }
    });

    els.selectionBar.addEventListener("click", function (event) {
      var button = event.target.closest ? event.target.closest("button[data-act]") : null;
      if (!button) return;
      handleSelectionAction(button.getAttribute("data-act"));
    });

    els.rotateBtn.addEventListener("click", rotateSelected);
    els.repairAllBtn.addEventListener("click", repairAll);
    els.clearBtn.addEventListener("click", clearBoard);

    els.burnToggle.addEventListener("change", function () {
      burnEnabled = els.burnToggle.checked;
      recompute();
      scheduleSave();
    });

    els.helpBtn.addEventListener("click", function () {
      toggleHelp();
    });
    document.addEventListener("pointerdown", function (event) {
      if (els.helpCard.hidden) return;
      if (els.helpCard.contains(event.target) || els.helpBtn.contains(event.target)) return;
      toggleHelp(false);
    });

    els.sheetFields.addEventListener("keydown", function (event) {
      if (event.key === "Enter" && event.target.tagName === "INPUT" && event.target.type !== "checkbox") {
        event.preventDefault();
        applySheet();
      }
    });
    els.sheetApply.addEventListener("click", applySheet);
    els.sheetRotate.addEventListener("click", sheetRotate);
    els.sheetRepair.addEventListener("click", sheetRepair);
    els.sheetDelete.addEventListener("click", sheetDelete);
    els.sheetClose.addEventListener("click", closeSheet);
    els.sheetBackdrop.addEventListener("pointerdown", function (event) {
      if (event.target === els.sheetBackdrop) closeSheet();
    });

    document.addEventListener("keydown", onKeyDown);

    var resizeTimer = null;
    window.addEventListener("resize", function () {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        if (drag || wireDrag || paletteDrag) return;
        computeView();
        renderBoard();
      }, 150);
    });
  }

  function init() {
    cacheElements();
    loadState();
    els.burnToggle.checked = burnEnabled;
    buildPalette();
    bindEvents();
    recompute();
    if (state.components.length && state.wires.length) {
      Hints.maybe("welcome", "Toque em um terminal e depois em outro para ligar fios.", els.workspace, { duration: 6000 });
    }
    window.addEventListener("beforeunload", saveNow);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
