/* Propforge voxel runtime: parse a model's params, evaluate its voxel program
 * into blocks, and (optionally) look blocks up in the reference palette.
 *
 * The same grammar is checked on-chain by gno.land/p/<ns>/voxel (Validate).
 * This file is the reference evaluator. It has no dependencies and works in a
 * browser (window.Voxel) and in Node (require). It never calls eval().
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Voxel = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LIMITS = { maxBlocks: 4096, minCoord: -8, maxX: 40, maxY: 32, maxZ: 40 };

  // Reference block set: muted, earthy colours in the spirit of block games.
  // c = colour, e = emits light. Renderers may override any entry.
  var BLOCKS = {
    grass: { c: '#5f8f3a' }, dirt: { c: '#7b5a3b' }, stone: { c: '#858585' },
    cobble: { c: '#777777' }, sand: { c: '#cfc592' }, planks: { c: '#a98a58' },
    log: { c: '#6b5333' }, brick: { c: '#8f5a4a' }, slate: { c: '#44444d' },
    deepslate: { c: '#4b4b52' }, iron: { c: '#9a9aa0' }, coal: { c: '#2a2a2a' },
    gold: { c: '#d9b43a' }, leaves: { c: '#4a7a32' }, water: { c: '#3f6fc0' },
    wool_red: { c: '#9a3a32' }, wool_blue: { c: '#3a4f9a' }, wool_green: { c: '#54762a' },
    wool_purple: { c: '#6e3a9c' }, wool_white: { c: '#dcdcd2' },
    glass: { c: '#f0d58a', e: true }, glass_blue: { c: '#8fb8d8', e: true },
    lamp: { c: '#f2c35a', e: true }, beacon: { c: '#f3d36b', e: true },
    lamp_green: { c: '#55c46b', e: true }, lamp_red: { c: '#d6534a', e: true },
    bookshelf: { c: '#6e4f30' }, skin: { c: '#c99b7c' }, bread: { c: '#b58444' },
    apple: { c: '#a82d2a' },
    // door is drawn by the host: it shows whether a pass currently opens it.
    door: { c: '#6b4a2b' }
  };

  // ------------------------------------------------------------- params
  // Schema: "name:int:min:max:default;name:choice:a|b|c:default;name:color:#rrggbb"
  function parseSpecs(s) {
    var out = [];
    if (!s || !String(s).trim()) return out;
    String(s).split(';').forEach(function (part) {
      var f = part.trim().split(':');
      if (f.length < 3) throw new Error('bad param: ' + part);
      var sp = { name: f[0], kind: f[1] };
      if (sp.kind === 'int') {
        if (f.length !== 5) throw new Error('int param needs 5 fields');
        sp.min = parseInt(f[2], 10); sp.max = parseInt(f[3], 10); sp.def = f[4];
      } else if (sp.kind === 'choice') {
        if (f.length !== 4) throw new Error('choice param needs 4 fields');
        sp.options = f[2].split('|'); sp.def = f[3];
      } else if (sp.kind === 'color') {
        sp.def = f[2];
      } else throw new Error('unknown param kind: ' + sp.kind);
      out.push(sp);
    });
    return out;
  }

  // "id@version?name=value&name=value" (version and query optional)
  function parseRef(s) {
    var q = String(s).split('?');
    var head = q[0].split('@');
    var values = {};
    if (q[1]) q[1].split('&').forEach(function (kv) {
      var i = kv.indexOf('=');
      if (i > 0) values[kv.slice(0, i)] = kv.slice(i + 1);
    });
    return { id: head[0], version: head[1] ? parseInt(head[1], 10) : 0, values: values };
  }

  // Fill defaults. Unknown names are ignored; out-of-range ints are clamped and
  // unknown choices fall back to the default, so a bad ref still draws.
  function resolveParams(specs, given) {
    var out = {};
    specs.forEach(function (sp) {
      var v = given && Object.prototype.hasOwnProperty.call(given, sp.name) ? String(given[sp.name]) : sp.def;
      if (sp.kind === 'int') {
        var n = parseInt(v, 10);
        if (isNaN(n)) n = parseInt(sp.def, 10);
        out[sp.name] = Math.max(sp.min, Math.min(sp.max, n));
      } else if (sp.kind === 'choice') {
        out[sp.name] = sp.options.indexOf(v) >= 0 ? v : sp.def;
      } else out[sp.name] = v;
    });
    return out;
  }

  // --------------------------------------------------------- expressions
  // expr = term {(+|-) term}; term = factor {(*|/) factor};
  // factor = ["-"] (number | $name | "(" expr ")")
  function evalExpr(word, vars) {
    var i = 0;
    function peek() { return word.charAt(i); }
    function factor() {
      var neg = false;
      if (peek() === '-') { neg = true; i++; }
      var c = peek(), v;
      if (c >= '0' && c <= '9') {
        var st = i;
        while (peek() >= '0' && peek() <= '9') i++;
        v = parseInt(word.slice(st, i), 10);
      } else if (c === '$') {
        i++;
        var s2 = i;
        while (/[a-z0-9_]/.test(peek()) && i < word.length) i++;
        var name = word.slice(s2, i);
        if (!Object.prototype.hasOwnProperty.call(vars, name)) throw new Error('unknown parameter ' + name);
        v = parseInt(vars[name], 10);
        if (isNaN(v)) throw new Error('parameter ' + name + ' is not a number');
      } else if (c === '(') {
        i++; v = expr();
        if (peek() !== ')') throw new Error('missing )');
        i++;
      } else throw new Error('bad expression: ' + word);
      return neg ? -v : v;
    }
    function term() {
      var v = factor();
      while (peek() === '*' || peek() === '/') {
        var op = word.charAt(i++), r = factor();
        if (op === '*') v = v * r; else { if (r === 0) throw new Error('divide by zero'); v = Math.trunc(v / r); }
      }
      return v;
    }
    function expr() {
      var v = term();
      while (peek() === '+' || peek() === '-') {
        var op = word.charAt(i++), r = term();
        v = op === '+' ? v + r : v - r;
      }
      return v;
    }
    var out = expr();
    if (i !== word.length) throw new Error('bad expression: ' + word);
    return out;
  }

  function blockName(word, vars) {
    if (word.charAt(0) === '$') {
      var n = word.slice(1);
      if (!Object.prototype.hasOwnProperty.call(vars, n)) throw new Error('unknown parameter ' + n);
      return String(vars[n]);
    }
    return word;
  }

  // ------------------------------------------------------------ evaluator
  // Returns { blocks: [{x,y,z,b}], smoke: [[x,y,z]], truncated: bool }.
  // Later operations overwrite earlier ones. y=0 is the ground layer: a host
  // paints the ground there instead of stacking a block.
  function run(program, vars, limits) {
    var L = limits || LIMITS;
    var cells = Object.create(null), order = [], smoke = [], truncated = false;
    function key(x, y, z) { return x + ',' + y + ',' + z; }
    function inRange(x, y, z) {
      return x >= L.minCoord && x <= L.maxX && z >= L.minCoord && z <= L.maxZ && y >= 0 && y <= L.maxY;
    }
    function put(x, y, z, b) {
      if (!inRange(x, y, z)) return;
      var k = key(x, y, z);
      if (cells[k] === undefined) {
        if (order.length >= L.maxBlocks) { truncated = true; return; }
        order.push(k);
      }
      cells[k] = b;
    }
    function del(x, y, z) { var k = key(x, y, z); if (cells[k] !== undefined) cells[k] = null; }
    function box(a, f) {
      var x1 = Math.min(a[0], a[3]), x2 = Math.max(a[0], a[3]);
      var y1 = Math.min(a[1], a[4]), y2 = Math.max(a[1], a[4]);
      var z1 = Math.min(a[2], a[5]), z2 = Math.max(a[2], a[5]);
      x1 = Math.max(x1, L.minCoord); z1 = Math.max(z1, L.minCoord); y1 = Math.max(y1, 0);
      x2 = Math.min(x2, L.maxX); z2 = Math.min(z2, L.maxZ); y2 = Math.min(y2, L.maxY);
      for (var y = y1; y <= y2; y++) for (var z = z1; z <= z2; z++) for (var x = x1; x <= x2; x++) f(x, y, z, x1, x2, z1, z2);
    }
    String(program).split(';').forEach(function (seg) {
      var w = seg.trim().split(/ +/).filter(Boolean);
      if (!w.length) return;
      var op = w[0], n = [], i;
      function nums(count) { n = []; for (i = 1; i <= count; i++) n.push(evalExpr(w[i], vars)); }
      switch (op) {
        case 'fill': nums(6); (function (b) { box(n, function (x, y, z) { put(x, y, z, b); }); })(blockName(w[7], vars)); break;
        case 'walls': nums(6); (function (b) {
          box(n, function (x, y, z, x1, x2, z1, z2) { if (x === x1 || x === x2 || z === z1 || z === z2) put(x, y, z, b); });
        })(blockName(w[7], vars)); break;
        case 'clear': nums(6); box(n, function (x, y, z) { del(x, y, z); }); break;
        case 'set': nums(3); put(n[0], n[1], n[2], blockName(w[4], vars)); break;
        case 'smoke': nums(3); smoke.push([n[0], n[1], n[2]]); break;
        case 'pyramid': nums(5); (function (b) {
          var x1 = Math.min(n[0], n[2]), x2 = Math.max(n[0], n[2]), z1 = Math.min(n[1], n[3]), z2 = Math.max(n[1], n[3]), y = n[4];
          while (x1 <= x2 && z1 <= z2 && y <= L.maxY) {
            for (var x = x1; x <= x2; x++) for (var z = z1; z <= z2; z++) put(x, y, z, b);
            x1++; z1++; x2--; z2--; y++;
          }
        })(blockName(w[6], vars)); break;
        default: throw new Error('unknown operation ' + op);
      }
    });
    var blocks = [];
    order.forEach(function (k) {
      if (cells[k] === null || cells[k] === undefined) return;
      var p = k.split(',');
      blocks.push({ x: +p[0], y: +p[1], z: +p[2], b: cells[k] });
    });
    return { blocks: blocks, smoke: smoke, truncated: truncated };
  }

  // One call: model record (as served by propforge json/model) + overrides -> blocks.
  function build(model, overrides) {
    var specs = parseSpecs(model.params);
    var vars = resolveParams(specs, overrides || {});
    return run(model.program, vars);
  }

  return { LIMITS: LIMITS, BLOCKS: BLOCKS, parseSpecs: parseSpecs, parseRef: parseRef, resolveParams: resolveParams, evalExpr: evalExpr, run: run, build: build };
});
