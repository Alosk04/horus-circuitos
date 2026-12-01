/*
 * Horus Circuitos — solver DC genérico (Análise Nodal Modificada).
 *
 * Modelo elétrico:
 *  - fios = conexão ideal (união de nós)
 *  - resistor / lâmpada / amperímetro / voltímetro = ramos resistivos
 *  - chave fechada / fusível intacto = ramo de baixíssima resistência
 *  - chave aberta / fusível queimado / componente queimado = circuito aberto
 *  - bateria = fonte ideal de tensão + resistência interna em série
 *
 * O módulo é independente de UI/geometria. Funciona no navegador
 * (window.HorusSolver) e no Node (module.exports) para testes.
 */
(function (root) {
  "use strict";

  var SMALL_R = 1e-3;      // chave/fusível fechados (para medir corrente)
  var AMMETER_R = 0.01;    // amperímetro
  var VOLTMETER_R = 1e6;   // voltímetro
  var BATTERY_RINT = 0.05; // resistência interna padrão da bateria
  var TOLERANCE = 1.05;    // 5% de folga antes de queimar
  var EPS = 1e-9;

  function toNumber(value, fallback) {
    var n = typeof value === "number" ? value : parseFloat(String(value).replace(",", "."));
    return Number.isFinite(n) ? n : fallback;
  }

  function positive(value, fallback) {
    var n = toNumber(value, NaN);
    return n > 0 ? n : fallback;
  }

  function lampResistance(comp) {
    var v = positive(comp.value, 0);
    var p = positive(comp.ratings && comp.ratings.power, 0);
    if (v > 0 && p > 0) return (v * v) / p;
    return 0;
  }

  function batteryInternal(comp) {
    return positive(comp.ratings && comp.ratings.internal, BATTERY_RINT);
  }

  /* Resistência do ramo principal; null = circuito aberto. */
  function branchResistance(comp) {
    switch (comp.type) {
      case "resistor":
        return positive(comp.value, 0) || null;
      case "lamp": {
        var r = lampResistance(comp);
        return r > 0 ? r : null;
      }
      case "ammeter":
        return AMMETER_R;
      case "voltmeter":
        return VOLTMETER_R;
      case "fuse":
        return comp.status === "burned" ? null : SMALL_R;
      case "switch":
        return comp.closed === false ? null : SMALL_R;
      default:
        return null;
    }
  }

  function makeUnionFind() {
    var parent = new Map();
    function find(x) {
      if (!parent.has(x)) parent.set(x, x);
      var r = x;
      while (parent.get(r) !== r) r = parent.get(r);
      while (parent.get(x) !== r) {
        var next = parent.get(x);
        parent.set(x, r);
        x = next;
      }
      return r;
    }
    function union(a, b) {
      a = find(a);
      b = find(b);
      if (a !== b) parent.set(a, b);
    }
    return { find: find, union: union };
  }

  function zeros(n) {
    var out = new Array(n);
    for (var i = 0; i < n; i++) {
      out[i] = new Array(n).fill(0);
    }
    return out;
  }

  function solveLinear(A, b) {
    var n = b.length;
    if (n === 0) return [];
    for (var col = 0; col < n; col++) {
      var pivot = col;
      for (var r = col + 1; r < n; r++) {
        if (Math.abs(A[r][col]) > Math.abs(A[pivot][col])) pivot = r;
      }
      if (Math.abs(A[pivot][col]) < 1e-12) return null;
      if (pivot !== col) {
        var tmpRow = A[pivot];
        A[pivot] = A[col];
        A[col] = tmpRow;
        var tmpB = b[pivot];
        b[pivot] = b[col];
        b[col] = tmpB;
      }
      var diag = A[col][col];
      for (var r2 = col + 1; r2 < n; r2++) {
        var f = A[r2][col] / diag;
        if (!f) continue;
        for (var c = col; c < n; c++) A[r2][c] -= f * A[col][c];
        b[r2] -= f * b[col];
      }
    }
    var x = new Array(n).fill(0);
    for (var i = n - 1; i >= 0; i--) {
      var sum = b[i];
      for (var j = i + 1; j < n; j++) sum -= A[i][j] * x[j];
      x[i] = sum / A[i][i];
    }
    return x;
  }

  /* Resolve o circuito (sem avaliar queima). */
  function coreSolve(components, wires) {
    components = components || [];
    wires = wires || [];

    var uf = makeUnionFind();
    var terminalKeys = new Map();

    components.forEach(function (comp) {
      for (var t = 0; t < 2; t++) {
        var key = comp.id + ":" + t;
        terminalKeys.set(key, { comp: comp, index: t });
        uf.find(key);
      }
    });

    wires.forEach(function (wire) {
      if (!wire || !wire.a || !wire.b) return;
      var ka = wire.a.c + ":" + wire.a.t;
      var kb = wire.b.c + ":" + wire.b.t;
      if (terminalKeys.has(ka) && terminalKeys.has(kb)) uf.union(ka, kb);
    });

    var nodeRootToIndex = new Map();
    var nodeCount = 0;
    function nodeForTerminal(key) {
      var root = uf.find(key);
      if (!nodeRootToIndex.has(root)) nodeRootToIndex.set(root, nodeCount++);
      return nodeRootToIndex.get(root);
    }
    terminalKeys.forEach(function (_value, key) {
      nodeForTerminal(key);
    });

    var branches = [];
    var batteryInfo = [];

    components.forEach(function (comp) {
      if (comp.status === "burned") return;
      var a = nodeForTerminal(comp.id + ":0");
      var b = nodeForTerminal(comp.id + ":1");

      if (comp.type === "battery") {
        var emf = positive(comp.value, 0);
        if (!emf) return;
        var internal = nodeCount++;
        branches.push({ kind: "src", p: internal, n: a, value: emf });
        branches.push({ kind: "res", a: b, b: internal, g: 1 / batteryInternal(comp) });
        batteryInfo.push({ id: comp.id, internal: internal, neg: a, pos: b });
        return;
      }

      var R = branchResistance(comp);
      if (!R) return; // aberto
      if (a === b) return; // curto por fios: sem efeito
      branches.push({ kind: "res", a: a, b: b, g: 1 / R, comp: comp });
    });

    // Ilhas elétricas
    var nodeUF = makeUnionFind();
    branches.forEach(function (br) {
      if (br.kind === "res") nodeUF.union(br.a, br.b);
      else nodeUF.union(br.p, br.n);
    });
    var islands = new Map();
    branches.forEach(function (br) {
      var na = br.kind === "res" ? br.a : br.p;
      var root = nodeUF.find(na);
      if (!islands.has(root)) islands.set(root, { nodes: new Set(), branches: [] });
      var island = islands.get(root);
      island.branches.push(br);
      if (br.kind === "res") {
        island.nodes.add(br.a);
        island.nodes.add(br.b);
      } else {
        island.nodes.add(br.p);
        island.nodes.add(br.n);
      }
    });

    var voltages = new Array(nodeCount).fill(0);
    var errors = [];

    islands.forEach(function (island) {
      var nodeList = Array.from(island.nodes);
      var sources = island.branches.filter(function (br) { return br.kind === "src"; });
      if (sources.length === 0) {
        return; // sem fonte: tensões 0, correntes 0
      }
      var ground = nodeList[0];
      var others = nodeList.filter(function (n) { return n !== ground; });
      var idx = new Map();
      others.forEach(function (n, i) { idx.set(n, i); });
      var size = others.length + sources.length;
      var A = zeros(size);
      var rhs = new Array(size).fill(0);

      function rowOf(node) {
        return node === ground ? -1 : idx.get(node);
      }

      island.branches.forEach(function (br) {
        if (br.kind !== "res") return;
        var ia = rowOf(br.a);
        var ib = rowOf(br.b);
        if (ia >= 0) A[ia][ia] += br.g;
        if (ib >= 0) A[ib][ib] += br.g;
        if (ia >= 0 && ib >= 0) {
          A[ia][ib] -= br.g;
          A[ib][ia] -= br.g;
        }
      });

      sources.forEach(function (src, k) {
        var col = others.length + k;
        var ip = rowOf(src.p);
        var inn = rowOf(src.n);
        if (ip >= 0) {
          A[ip][col] -= 1;
          A[col][ip] += 1;
        }
        if (inn >= 0) {
          A[inn][col] += 1;
          A[col][inn] -= 1;
        }
        rhs[col] = src.value;
      });

      var x = solveLinear(A, rhs);
      if (!x) {
        errors.push("Não foi possível resolver o circuito (curto ou laço inválido).");
        return;
      }
      voltages[ground] = 0;
      others.forEach(function (node, i) { voltages[node] = x[i]; });
      sources.forEach(function (src, k) {
        src.current = x[others.length + k]; // corrente interna de n -> p
      });
    });

    // Resultados por componente
    var results = {};
    components.forEach(function (comp) {
      results[comp.id] = {
        voltage: 0,
        current: 0,
        power: 0,
        resistance: null,
        reading: null
      };
    });

    branches.forEach(function (br) {
      if (br.kind !== "res") return;
      var R = 1 / br.g;
      var dv = voltages[br.a] - voltages[br.b];
      var current = dv / R;
      var power = (dv * dv) / R;
      var comp = br.comp;
      if (!comp) return;
      results[comp.id] = {
        voltage: dv,
        current: current,
        power: power,
        resistance: R,
        reading: comp.type === "voltmeter" ? Math.abs(dv)
          : comp.type === "ammeter" ? Math.abs(current)
            : null
      };
    });

    batteryInfo.forEach(function (info) {
      var source = null;
      for (var i = 0; i < branches.length; i++) {
        var br = branches[i];
        if (br.kind === "src" && br.p === info.internal) { source = br; break; }
      }
      var current = source && typeof source.current === "number" ? source.current : 0;
      var terminalVoltage = voltages[info.pos] - voltages[info.neg];
      results[info.id] = {
        voltage: terminalVoltage,
        current: current,
        power: terminalVoltage * current,
        resistance: null,
        reading: null
      };
    });

    return {
      ok: errors.length === 0,
      errors: errors,
      results: results,
      voltages: voltages,
      batteries: batteryInfo
    };
  }

  /* Avalia sobrecarga/queima a partir de uma solução. */
  function evaluateFailures(components, solution) {
    var failures = [];
    var warnings = [];
    if (!solution || !solution.results) return { failures: failures, warnings: warnings };

    components.forEach(function (comp) {
      var r = solution.results[comp.id];
      if (!r || comp.status === "burned") return;

      if (comp.type === "lamp") {
        var vnom = positive(comp.value, 0);
        var vabs = Math.abs(r.voltage);
        if (vnom > 0 && vabs > vnom * TOLERANCE + EPS) {
          failures.push({
            id: comp.id,
            reason: "Sobretensão: " + round(vabs) + " V em lâmpada de " + round(vnom) + " V."
          });
        }
        return;
      }
      if (comp.type === "resistor") {
        var prated = positive(comp.ratings && comp.ratings.power, 0.25);
        if (r.power > prated * TOLERANCE + EPS) {
          failures.push({
            id: comp.id,
            reason: "Potência excessiva: " + round(r.power) + " W em resistor de " + round(prated) + " W."
          });
        }
        return;
      }
      if (comp.type === "fuse") {
        var irated = positive(comp.value, 0);
        var iabs = Math.abs(r.current);
        if (irated > 0 && iabs > irated * TOLERANCE + EPS) {
          failures.push({
            id: comp.id,
            reason: "Corrente alta: " + round(iabs) + " A em fusível de " + round(irated) + " A."
          });
        }
        return;
      }
      if (comp.type === "ammeter") {
        var imax = positive(comp.ratings && comp.ratings.current, 10);
        var ia = Math.abs(r.current);
        if (imax > 0 && ia > imax * TOLERANCE + EPS) {
          failures.push({
            id: comp.id,
            reason: "Corrente alta: " + round(ia) + " A acima do limite de " + round(imax) + " A."
          });
        }
        return;
      }
      if (comp.type === "battery") {
        var battMax = positive(comp.ratings && comp.ratings.current, 10);
        var ib = Math.abs(r.current);
        if (ib > battMax) {
          warnings.push("Bateria sobrecarregada: " + round(ib) + " A.");
        }
        if (ib > battMax * 5) {
          warnings.push("Curto-circuito: corrente muito alta na bateria.");
        }
      }
    });

    return { failures: failures, warnings: warnings };
  }

  function round(value) {
    if (!Number.isFinite(value)) return "—";
    var abs = Math.abs(value);
    if (abs >= 1000) return value.toFixed(0);
    if (abs >= 10) return value.toFixed(1).replace(".", ",");
    if (abs >= 1) return value.toFixed(2).replace(".", ",");
    return value.toFixed(3).replace(".", ",");
  }

  /*
   * Simula com falha em cascata.
   * options.enableBurn: se falso, calcula e avisa mas não queima.
   * Retorna componentes atualizados (status/queima), solução final e lista de
   * componentes que queimaram nesta chamada.
   */
  function simulate(components, wires, options) {
    options = options || {};
    var enableBurn = options.enableBurn !== false;
    var comps = components.map(function (c) {
      var copy = {};
      for (var k in c) if (Object.prototype.hasOwnProperty.call(c, k)) copy[k] = c[k];
      copy.ratings = {};
      if (c.ratings) {
        for (var r in c.ratings) if (Object.prototype.hasOwnProperty.call(c.ratings, r)) copy.ratings[r] = c.ratings[r];
      }
      return copy;
    });

    var burned = [];
    var solution = null;
    var safety = comps.length + 3;

    while (safety-- > 0) {
      solution = coreSolve(comps, wires);
      if (!solution.ok || !enableBurn) break;
      var evaluation = evaluateFailures(comps, solution);
      if (!evaluation.failures.length) break;
      evaluation.failures.forEach(function (failure) {
        var target = null;
        for (var i = 0; i < comps.length; i++) {
          if (comps[i].id === failure.id) { target = comps[i]; break; }
        }
        if (!target || target.status === "burned") return;
        target.status = "burned";
        target.burnReason = failure.reason;
        burned.push({ id: target.id, reason: failure.reason });
      });
    }

    if (!solution) solution = coreSolve(comps, wires);
    var finalEval = evaluateFailures(comps, solution);
    return {
      components: comps,
      solution: solution,
      burned: burned,
      warnings: finalEval.warnings,
      failures: finalEval.failures
    };
  }

  var api = {
    solve: coreSolve,
    simulate: simulate,
    evaluateFailures: evaluateFailures,
    branchResistance: branchResistance,
    lampResistance: lampResistance,
    constants: {
      SMALL_R: SMALL_R,
      AMMETER_R: AMMETER_R,
      VOLTMETER_R: VOLTMETER_R,
      BATTERY_RINT: BATTERY_RINT,
      TOLERANCE: TOLERANCE
    }
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.HorusSolver = api;
  }
})(typeof window !== "undefined" ? window : this);
