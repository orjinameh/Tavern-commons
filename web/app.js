/* Tavern Commons village: a dependency-free isometric voxel renderer.
 *
 * Every building, prop and gnome is a Propforge model: a small voxel program
 * stored on-chain. This file reads them from Propforge (json/model/<ref>),
 * falls back to the bundled models.seed.json, and draws them. Nothing about a
 * building is hard-coded here.
 *
 * Data flow: commons `json/rooms` (RPC) + propforge models -> voxel world -> cached
 * isometric bitmap -> pan/zoom/rotate + overlays. All chain-supplied text is
 * written to the DOM with textContent, never innerHTML.
 */
'use strict';
(function () {
  var CFG = Object.assign(
    { rpc: '', chainId: 'gnoland-1', commonsPath: '', propforgePath: '', gnoweb: 'https://gno.land', mode: 'auto' },
    window.COMMONS_CONFIG || {}
  );
  var qs = new URLSearchParams(location.search);
  if (qs.get('demo') === '1') CFG.mode = 'demo';
  if (qs.get('rpc')) CFG.rpc = qs.get('rpc');
  if (qs.get('commons')) CFG.commonsPath = qs.get('commons');
  if (qs.get('propforge')) CFG.propforgePath = qs.get('propforge');

  // ---------------------------------------------------------------- constants
  var N = 34;            // world is N x N cells
  var GY = 1;            // grass layer height (dirt is y=0)
  var TW = 32;           // cube width in px (cache resolution)
  var HW = TW / 2, QH = TW / 4, CH = TW / 2;
  var MAXY = 16;

  var THEME_COLORS = {
    tavern: '#3a4f9a', library: '#8f5a4a', arena: '#cfc592',
    study: '#6e3a9c', vault: '#4b4b52', market: '#9a3a32'
  };

  // -------------------------------------------------------------------- utils
  function hex(h) { return [parseInt(h.substr(1, 2), 16), parseInt(h.substr(3, 2), 16), parseInt(h.substr(5, 2), 16)]; }
  function h3(x, y, z) {
    var n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  }
  function rng(seed) {
    var s = seed >>> 0;
    return function () { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function short(a) { return a && a.length > 16 ? a.slice(0, 8) + '…' + a.slice(-6) : (a || ''); }
  function toast(msg) {
    var t = document.getElementById('toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove('show'); }, 2400);
  }

  // Muted, block-game palette. Block colours come from the Propforge kit
  // (Voxel.BLOCKS); the rest are terrain colours the village itself paints.
  function B(n) { return hex(Voxel.BLOCKS[n].c); }
  var P = {
    grass: B('grass'), grass2: hex('#56822f'), dirt: B('dirt'), cobble: B('cobble'),
    cobble2: hex('#6a6a6a'), water: B('water'), water2: hex('#4a7acb'), plank: B('planks'),
    log: B('log'), darkwood: hex('#4a3820'), roofBlue: B('wool_blue'),
    stone: B('stone'), gold: B('gold'), red: B('wool_red'), white: B('wool_white'),
    iron: B('iron'), lamp: B('lamp'), darkstone: B('deepslate'),
    leafBlue: hex('#3f6c2b'), leafBlue2: hex('#4a7a32'), leafGreen: B('leaves'),
    open: B('lamp_green'), closed: B('lamp_red'), tealRef: hex('#3a9a8c')
  };

  // ------------------------------------------------------------ models
  // Models come from Propforge (json/model/<ref>), with models.seed.json as the
  // fallback so the village still draws when the chain is unreachable.
  var models = {};
  var HATS = ['wool_red', 'wool_blue', 'wool_green', 'wool_purple'];

  function refKey(ref) { var r = Voxel.parseRef(ref); return r.version ? r.id + '@' + r.version : r.id; }
  function modelFor(ref, extra) {
    var r = Voxel.parseRef(ref), m = models[refKey(ref)] || models[r.id];
    if (!m) return null;
    return { model: m, over: Object.assign({}, r.values, extra || {}) };
  }
  function blockDef(name) {
    var d = Voxel.BLOCKS[name];
    return d ? { c: hex(d.c), e: !!d.e } : null;
  }
  function refsFor(rooms) {
    var set = { npc_gnome: 1, item_wristband: 1 };
    rooms.slice(0, 14).forEach(function (r) {
      var lay = parseLayout(r.layout);
      set['bld_' + lay.theme] = 1;
      lay.props.slice(0, 4).forEach(function (p) { set[/@/.test(p) ? p : 'prop_' + p] = 1; });
    });
    return Object.keys(set);
  }
  function fetchJSON(url) {
    return fetch(url, { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); });
  }
  // Returns { n: models loaded, chain: how many came from Propforge }.
  function loadModels(rooms, source) {
    var refs = refsFor(rooms), chain = 0;
    var seed = fetchJSON('models.seed.json').then(function (j) {
      var o = {}; (j.models || []).forEach(function (m) { o[m.id] = m; }); return o;
    }).catch(function () { return {}; });
    return seed.then(function (seedById) {
      var live = source === 'live' && CFG.rpc && CFG.propforgePath;
      return Promise.all(refs.map(function (ref) {
        var key = refKey(ref), id = Voxel.parseRef(ref).id;
        var fromSeed = function () { if (seedById[id]) models[key] = seedById[id]; };
        if (!live) { fromSeed(); return null; }
        return qrender(CFG.propforgePath, 'json/model/' + key).then(function (txt) {
          var j = JSON.parse(txt);
          if (j && j.found && j.model && typeof j.model.program === 'string') { models[key] = j.model; chain++; } else fromSeed();
        }).catch(fromSeed);
      }));
    }).then(function () { return { n: Object.keys(models).length, chain: chain }; });
  }

  // ------------------------------------------------------------ layout parser
  function parseLayout(s) {
    var out = { theme: 'tavern', props: [], actions: [] };
    String(s || '').split(';').forEach(function (part) {
      var i = part.indexOf('=');
      if (i < 0) return;
      var k = part.slice(0, i).trim(), v = part.slice(i + 1);
      if (k === 'theme' && THEME_COLORS[v]) out.theme = v;
      else if (k === 'props' && v) out.props = v.split(',');
      else if (k === 'actions' && v) out.actions = v.split(',');
    });
    return out;
  }

  // ---------------------------------------------------------------- data layer
  var DEMO_ROOMS = [
    { id: 'tavern', name: 'The Grand Tavern', description: 'Chill, chat and make friends.', path: 'gno.land/r/demo/tavern', gated: false, layout: 'theme=tavern;props=table,fireplace,banner;actions=checkin', owner: 'g1demo0000000000000000000000000000000tavern', tags: ['cozy', 'social'] },
    { id: 'vault', name: 'The Vault', description: 'Wristband holders only.', path: 'gno.land/r/demo/vault', gated: true, layout: 'theme=vault;props=chest,banner,table;actions=reward', owner: 'g1demo00000000000000000000000000000000vault', tags: ['secret'] },
    { id: 'library', name: 'The Whispering Library', description: 'Talk, learn and explore ideas.', path: 'gno.land/r/demo/library', gated: false, layout: 'theme=library;props=bookshelf,globe,fireplace;actions=checkin,board', owner: 'g1demo000000000000000000000000000000library', tags: ['study', 'quiet'] },
    { id: 'arena', name: 'The Arena', description: 'Test your skills and compete.', path: 'gno.land/r/demo/arena', gated: true, layout: 'theme=arena;props=anvil,dice_table,banner;actions=reward', owner: 'g1demo0000000000000000000000000000000arena', tags: ['gaming'] },
    { id: 'study', name: 'The Mystic Study', description: 'Discuss tech, AI and more.', path: 'gno.land/r/demo/study', gated: false, layout: 'theme=study;props=globe,bookshelf;actions=board,quest', owner: 'g1demo0000000000000000000000000000000study', tags: ['tech', 'chill'] },
    { id: 'market', name: 'The Night Market', description: 'Swap props, trade stories.', path: 'gno.land/r/demo/market', gated: true, layout: 'theme=market;props=chest,table,dice_table;actions=quest', owner: 'g1demo000000000000000000000000000000market', tags: ['trade'] }
  ];

  function qrender(pkg, path) {
    var data = btoa(pkg + ':' + path);
    return fetch(CFG.rpc, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'abci_query', params: { path: 'vm/qrender', data: data } })
    }).then(function (r) {
      if (!r.ok) throw new Error('RPC ' + r.status);
      return r.json();
    }).then(function (j) {
      var b = j && j.result && j.result.response && j.result.response.ResponseBase && j.result.response.ResponseBase.Data;
      if (!b) throw new Error('empty response');
      var bin = atob(b), bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder().decode(bytes);
    });
  }

  function normalizeRooms(j) {
    var list = (j && j.rooms) || [];
    return list.filter(function (r) { return r && typeof r.id === 'string' && typeof r.name === 'string'; }).map(function (r) {
      return {
        id: String(r.id), name: String(r.name), description: String(r.description || ''),
        path: String(r.path || ''), gated: !!r.gated, layout: String(r.layout || ''),
        owner: String(r.owner || ''), tags: Array.isArray(r.tags) ? r.tags.map(String) : []
      };
    });
  }

  function loadRooms() {
    function demo(why) { return { rooms: DEMO_ROOMS, source: 'demo', why: why }; }
    function fromFile(why) {
      return fetch('rooms.json', { cache: 'no-store' }).then(function (r) {
        if (!r.ok) throw new Error('no rooms.json');
        return r.json();
      }).then(function (j) {
        var rooms = normalizeRooms(j);
        if (!rooms.length) throw new Error('rooms.json is empty');
        return { rooms: rooms, source: 'file', why: why };
      });
    }
    if (CFG.mode === 'demo') return Promise.resolve(demo('demo mode'));
    var live = (!CFG.rpc || !CFG.commonsPath)
      ? Promise.reject(new Error('rpc/commonsPath not configured'))
      : qrender(CFG.commonsPath, 'json/rooms').then(function (txt) {
          return { rooms: normalizeRooms(JSON.parse(txt)), source: 'live' };
        });
    if (CFG.mode === 'live') return live;
    return live.catch(function (e) {
      return fromFile(e.message).catch(function () { return demo(e.message); });
    });
  }

  // Door state per room for a given pass ID. Rooms that follow the Vault's
  // convention serve `pass/<id>` with "Door: **OPEN|CLOSED**".
  function checkPass(rooms, id, source) {
    var gated = rooms.filter(function (r) { return r.gated; });
    if (source === 'demo') {
      var st = id === 'wb-000001' ? 'open' : id === 'wb-000002' ? 'closed' : 'unknown';
      var out = {};
      gated.forEach(function (r) { out[r.id] = { state: st, reason: st === 'open' ? 'owner' : st === 'closed' ? 'expired' : '' }; });
      return Promise.resolve(out);
    }
    return Promise.all(gated.map(function (r) {
      return qrender(r.path, 'pass/' + id).then(function (txt) {
        var m = /Door:\s*\*\*(OPEN|CLOSED)\*\*/.exec(txt);
        var why = /Reason:\s*`([a-z]+)`/.exec(txt);
        return [r.id, { state: m ? m[1].toLowerCase() : 'unknown', reason: why ? why[1] : '' }];
      }).catch(function () { return [r.id, { state: 'unknown', reason: '' }]; });
    })).then(function (pairs) {
      var o = {}; pairs.forEach(function (p) { o[p[0]] = p[1]; }); return o;
    });
  }

  // ------------------------------------------------------------- world model
  var CX = 17, CZ = 17;
  var RING_BASE = [
    [8, 0], [-8, 0], [0, -8], [0, 8], [8, -8], [-8, -8], [8, 8], [-8, 8],
    [14, 4], [14, -4], [-14, 4], [-14, -4], [5, -14], [-5, -14]
  ];
  // With a hub the Grand Tavern takes the middle, so the slot behind it is skipped.
  var RING_HUB = RING_BASE.filter(function (o) { return !(o[0] === 0 && o[1] === -8); });
  var RING = RING_BASE;

  function plotFor(i) {
    var o = RING[i];
    var pcx = CX + o[0], pcz = CZ + o[1];
    var dx = CX - pcx, dz = CZ - pcz, k;
    if (Math.abs(dz) >= Math.abs(dx)) k = dz > 0 ? 0 : 2; else k = dx < 0 ? 1 : 3;
    return { i: i, x0: pcx - 2, z0: pcz - 2, k: k, cx: pcx, cz: pcz };
  }
  function mapLocal(p, lx, lz) {
    var x, z;
    switch (p.k) {
      case 0: x = lx; z = lz; break;
      case 1: x = 4 - lz; z = lx; break;
      case 2: x = 4 - lx; z = 4 - lz; break;
      default: x = lz; z = 4 - lx;
    }
    return [p.x0 + x, p.z0 + z];
  }

  function buildWorld(rooms, doors) {
    var cells = new Map();
    var world = { cells: cells, emitters: [], lamps: [], anchors: {}, rooms: rooms, plots: [], signAnchor: null, maxY: {} };
    // The room with id 'tavern' (first in the list) is the hub in the middle of the square.
    var hasHub = rooms.length > 0 && rooms[0].id === 'tavern', ring0 = hasHub ? 1 : 0;
    RING = hasHub ? RING_HUB : RING_BASE;
    function key(x, y, z) { return (y * N + z) * N + x; }
    function put(x, y, z, col, o) {
      if (x < 0 || z < 0 || x >= N || z >= N || y < 0 || y > MAXY) return;
      o = o || {};
      cells.set(key(x, y, z), { x: x, y: y, z: z, c: col, e: !!o.e, room: o.room === undefined ? -1 : o.room, kind: o.kind || '' });
    }
    function get(x, y, z) { return cells.get(key(x, y, z)); }
    var reserved = [];
    for (var i = 0; i < N; i++) { reserved.push(new Uint8Array(N)); }
    function reserve(x0, z0, x1, z1) {
      for (var x = Math.max(0, x0); x <= Math.min(N - 1, x1); x++)
        for (var z = Math.max(0, z0); z <= Math.min(N - 1, z1); z++) reserved[x][z] = 1;
    }

    // river row for column x (south edge) and ground
    function riverZ(x) { return N - 6 + Math.round(Math.sin(x / 3.2) * 1.2); }
    for (var x = 0; x < N; x++) {
      for (var z = 0; z < N; z++) {
        put(x, 0, z, P.dirt);
        var rz = riverZ(x);
        if (z >= rz && z <= rz + 2) {
          put(x, GY, z, (x + z) % 3 === 0 ? P.water2 : P.water, { kind: 'water' });
          reserve(x, z, x, z);
        } else {
          put(x, GY, z, h3(x, 7, z) > 0.5 ? P.grass : P.grass2);
        }
      }
    }
    for (var xx = 0; xx < N; xx++) reserve(xx, riverZ(xx) - 1, xx, N - 1);

    function ground(x, z, col) {
      var c = get(x, GY, z);
      if (c && c.kind !== 'water') c.c = col;
    }

    // center square (7x7 cobble), well, noticeboard, gnome
    reserve(CX - 5, CZ - 5, CX + 5, CZ + 5);
    for (var a = -3; a <= 3; a++) for (var b = -3; b <= 3; b++) ground(CX + a, CZ + b, h3(CX + a, 3, CZ + b) > 0.5 ? P.cobble : P.cobble2);
    if (!hasHub) {
      for (var wa = -1; wa <= 1; wa++) for (var wb = -1; wb <= 1; wb++) {
        if (wa === 0 && wb === 0) { put(CX, GY, CZ, P.water, { kind: 'water' }); continue; }
        put(CX + wa, GY + 1, CZ + wb, P.stone);
      }
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (p) {
        put(CX + p[0], GY + 2, CZ + p[1], P.log); put(CX + p[0], GY + 3, CZ + p[1], P.log);
      });
      for (var ra = -1; ra <= 1; ra++) for (var rb = -1; rb <= 1; rb++) put(CX + ra, GY + 4, CZ + rb, P.roofBlue);
      put(CX, GY + 5, CZ, P.roofBlue);
    }
    // noticeboard
    put(CX + 4, GY + 1, CZ - 1, P.log); put(CX + 4, GY + 2, CZ - 1, P.log);
    put(CX + 4, GY + 3, CZ - 1, P.plank); put(CX + 4, GY + 3, CZ, P.plank); put(CX + 4, GY + 3, CZ - 2, P.plank);
    put(CX + 4, GY + 4, CZ - 1, P.plank); put(CX + 4, GY + 4, CZ, P.plank); put(CX + 4, GY + 4, CZ - 2, P.plank);
    // a gnome by the well, and the wristband on a pedestal: both Propforge models
    function stampWorld(ref, extra, wx, wy, wz) {
      var m = modelFor(ref, extra); if (!m) return;
      Voxel.build(m.model, m.over).blocks.forEach(function (bk) {
        var d = blockDef(bk.b); if (!d) return;
        if (bk.y === 0) { ground(wx + bk.x, wz + bk.z, d.c); return; }
        put(wx + bk.x, wy + bk.y, wz + bk.z, d.c, { e: d.e });
        if (d.e) world.lamps.push([wx + bk.x, wy + bk.y, wz + bk.z]);
      });
    }
    if (hasHub) {
      // the gnome host stands in front of the Grand Tavern's door
      stampWorld('npc_gnome', { hat: 'wool_green', coat: 'wool_red', band: 'beacon' }, CX, GY, CZ + 1);
      world.gnomeAnchor = { x: CX + 1, z: CZ + 2, y: GY + 8 };
    } else {
      stampWorld('npc_gnome', { hat: 'wool_red', band: 'beacon' }, CX + 3, GY, CZ + 3);
      world.gnomeAnchor = { x: CX + 4, z: CZ + 4, y: GY + 8 };
    }
    put(CX + 3, GY + 1, CZ + 6, P.stone); put(CX + 3, GY + 2, CZ + 6, P.stone);
    stampWorld('item_wristband', { strap: 'wool_blue', gem: 'beacon' }, CX + 2, GY + 2, CZ + 5);
    world.lamps.push([CX - 2, GY + 5, CZ - 2]);

    // plots
    var ringCount = rooms.length - ring0;
    var maxVisible = Math.min(rooms.length, RING.length + ring0);
    world.visible = maxVisible;
    var hubPlot = { i: -1, x0: CX - 2, z0: CZ - 4, k: 0, cx: CX, cz: CZ - 2 };
    var plots = [];
    for (var pi = 0; pi < RING.length; pi++) { plots.push(plotFor(pi)); reserve(plots[pi].x0 - 2, plots[pi].z0 - 2, plots[pi].x0 + 6, plots[pi].z0 + 6); }
    world.plots = plots;

    // paths: door cell -> center, then center -> bridge
    function path(fx, fz, tx, tz) {
      var x = fx, z = fz, guard = 0;
      while ((x !== tx || z !== tz) && guard++ < 200) {
        ground(x, z, h3(x, 4, z) > 0.55 ? P.cobble : P.cobble2); reserve(x - 1, z - 1, x + 1, z + 1);
        if (Math.abs(tx - x) >= Math.abs(tz - z) && x !== tx) x += tx > x ? 1 : -1; else if (z !== tz) z += tz > z ? 1 : -1; else x += tx > x ? 1 : -1;
      }
    }
    for (var pj = 0; pj <= Math.min(ringCount, RING.length - 1); pj++) {
      var pl = plots[pj], dc = mapLocal(pl, 2, 4);
      path(dc[0], dc[1], CX, hasHub ? CZ + 1 : CZ);
    }
    path(CX, CZ + 4, CX, riverZ(CX) - 1);
    // bridge
    for (var bz = riverZ(CX); bz <= riverZ(CX) + 2; bz++) {
      for (var bx = CX - 1; bx <= CX + 1; bx++) {
        var wc = get(bx, GY, bz);
        if (wc) { wc.c = P.plank; wc.kind = 'bridge'; }
      }
      put(CX - 1, GY + 1, bz, P.log); put(CX + 1, GY + 1, bz, P.log);
    }
    for (var fz = riverZ(CX) + 3; fz < N; fz++) for (var fx = CX - 1; fx <= CX + 1; fx++) ground(fx, fz, P.cobble2);
    for (var rx = CX - 1; rx <= CX + 1; rx++) reserve(rx, riverZ(rx) - 1, rx, N - 1);

    // ---- building helpers
    function mk(plot, roomIdx, roomObj, state) {
      var maxY = GY;
      function B(lx, ly, lz, col, o) {
        o = o || {};
        var w = mapLocal(plot, lx, lz), y = GY + ly;
        if (y > maxY && !o.noTrack) maxY = y;
        put(w[0], y, w[1], col, { e: o.e, room: roomIdx, kind: o.kind });
        if (o.e) world.lamps.push([w[0], y, w[1]]);
      }
      return {
        put: B,
        floor: function (lx, lz, col) { var w = mapLocal(plot, lx, lz); ground(w[0], w[1], col); },
        door: function (lx, ly, lz) {
          var col = state === 'open' ? P.open : state === 'closed' ? P.closed : (roomObj.gated ? P.iron : P.darkwood);
          B(lx, ly, lz, col, { kind: 'door', e: state === 'open' || state === 'closed' });
        },
        // Draw a Propforge model with its plot-local origin at (ox, oz).
        stamp: function (ref, extra, ox, oz, noTrack) {
          var m = modelFor(ref, extra); if (!m) return false;
          var res = Voxel.build(m.model, m.over), self = this;
          res.blocks.forEach(function (bk) {
            var d = blockDef(bk.b); if (!d) return;
            var lx = ox + bk.x, lz = oz + bk.z;
            if (bk.y === 0) { self.floor(lx, lz, d.c); return; }
            if (bk.b === 'door') { self.door(lx, bk.y, lz); return; }
            B(lx, bk.y, lz, d.c, { e: d.e, noTrack: noTrack });
          });
          res.smoke.forEach(function (sm) { self.emit(ox + sm[0], sm[1], oz + sm[2]); });
          return true;
        },
        emit: function (lx, ly, lz) { var w = mapLocal(plot, lx, lz); world.emitters.push([w[0], GY + ly, w[1]]); },
        maxY: function () { return maxY; }
      };
    }

    function walls(b, col, corner, hgt) {
      for (var lx = 0; lx <= 4; lx++) for (var lz = 0; lz <= 3; lz++) {
        if (!(lx === 0 || lx === 4 || lz === 0 || lz === 3)) continue;
        var isCorner = (lx === 0 || lx === 4) && (lz === 0 || lz === 3);
        for (var ly = 1; ly <= hgt; ly++) b.put(lx, ly, lz, isCorner ? corner : col);
      }
    }
    // Props are Propforge models too: "chest" -> prop_chest, or a full ref
    // ("bookshelf@2?h=3") used as-is. A ref we cannot load gets a teal marker.
    function propVoxels(b, name, lx) {
      var ref = /@/.test(name) ? name : 'prop_' + name;
      if (b.stamp(ref, null, lx, 4)) return;
      if (/@/.test(name)) { b.put(lx, 1, 4, P.tealRef); b.put(lx, 2, 4, P.tealRef); return; }
      b.put(lx, 1, 4, P.plank);
    }

    for (var ri = 0; ri < maxVisible; ri++) {
      var room = rooms[ri], plot = (hasHub && ri === 0) ? hubPlot : plots[ri - ring0], lay = parseLayout(room.layout);
      var st = doors && doors[room.id] ? doors[room.id].state : '';
      var b = mk(plot, ri, room, st);
      if (!b.stamp('bld_' + lay.theme, null, 0, 0)) {
        walls(b, P.stone, P.log, 3); b.door(2, 1, 3); b.door(2, 2, 3);   // model unavailable
      }
      var px = [0, 1, 3, 4];
      lay.props.slice(0, 4).forEach(function (pn, k) { propVoxels(b, pn, px[k]); });
      if (room.gated) {
        // A guard gnome. Its wristband shows the door: green open, red closed.
        var band = st === 'open' ? 'lamp_green' : st === 'closed' ? 'lamp_red' : 'beacon';
        b.stamp('npc_gnome', { band: band, hat: HATS[ri % HATS.length] }, 3, 5, true);
      }
      var wc = mapLocal(plot, 2, 1);
      world.anchors[room.id] = { x: wc[0], z: wc[1], y: b.maxY() + 1 };
      world.maxY[room.id] = b.maxY();
    }

    // empty plots: foundation + sign for the next one
    for (var ei = ringCount; ei < Math.min(RING.length, ringCount + 2); ei++) {
      var ep = plots[ei];
      for (var fx = 0; fx <= 4; fx++) for (var fz = 0; fz <= 4; fz++) { var w = mapLocal(ep, fx, fz); ground(w[0], w[1], P.dirt); }
      [[0, 0], [4, 0], [0, 4], [4, 4]].forEach(function (c) { var w = mapLocal(ep, c[0], c[1]); put(w[0], GY + 1, w[1], P.log); });
      if (ei === ringCount) {
        var sw = mapLocal(ep, 2, 4);
        put(sw[0], GY + 1, sw[1], P.log); put(sw[0], GY + 2, sw[1], P.log);
        put(sw[0], GY + 3, sw[1], P.gold, { e: true });
        world.signAnchor = { x: sw[0], z: sw[1], y: GY + 4 };
      }
    }

    // trees
    var rnd = rng(42);
    var placed = 0, tries = 0;
    while (placed < 26 && tries++ < 1500) {
      var tx = 1 + Math.floor(rnd() * (N - 2)), tz = 1 + Math.floor(rnd() * (N - 2));
      var south = tz > riverZ(tx) + 3;
      if (reserved[tx][tz] && !south) continue;
      if (!south && Math.max(Math.abs(tx - CX), Math.abs(tz - CZ)) < 6) continue;
      if (south && (tx >= CX - 2 && tx <= CX + 2)) continue;
      var g = get(tx, GY, tz); if (!g || g.kind === 'water' || g.kind === 'bridge' || get(tx, GY + 1, tz)) continue;
      var blueish = rnd() > 0.5, hh = 1 + Math.floor(rnd() * 2);
      for (var t = 1; t <= hh; t++) put(tx, GY + t, tz, P.log);
      var lc = blueish ? P.leafBlue : P.leafGreen, lc2 = blueish ? P.leafBlue2 : P.leafGreen;
      for (var dx = -1; dx <= 1; dx++) for (var dz = -1; dz <= 1; dz++) {
        if (!get(tx + dx, GY + hh + 1, tz + dz)) put(tx + dx, GY + hh + 1, tz + dz, h3(tx + dx, 2, tz + dz) > 0.5 ? lc : lc2);
        if (Math.abs(dx) + Math.abs(dz) < 2) put(tx + dx, GY + hh + 2, tz + dz, lc2);
      }
      put(tx, GY + hh + 3, tz, lc);
      reserve(tx - 2, tz - 2, tx + 2, tz + 2);
      placed++;
    }
    // flowers and rocks
    var fr = rng(7), fp = 0, ft = 0;
    while (fp < 40 && ft++ < 500) {
      var fx2 = Math.floor(fr() * N), fz2 = Math.floor(fr() * N);
      if (reserved[fx2][fz2]) continue;
      var gg = get(fx2, GY, fz2); if (!gg || get(fx2, GY + 1, fz2)) continue;
      var pick = fr();
      put(fx2, GY + 1, fz2, pick < 0.5 ? hex('#d9b43a') : pick < 0.8 ? hex('#b0508e') : P.stone);
      fp++;
    }
    // villagers who wander the square (drawn live, not baked into the cached picture)
    world.walkRegion = { x0: CX - 9, z0: CZ - 7, x1: CX + 9, z1: CZ + 8 };
    world.walkSpecs = [
      { extra: { hat: 'wool_blue', coat: 'wool_green', band: 'beacon' } },
      { extra: { hat: 'wool_purple', coat: 'wool_blue', band: 'beacon' } },
      { extra: { hat: 'wool_red', coat: 'wool_purple', band: 'beacon' } },
      { extra: { hat: 'wool_green', coat: 'wool_red', band: 'beacon' } }
    ];
    return world;
  }

  // ----------------------------------------------------------------- renderer
  var canvas = document.getElementById('c'), ctx = canvas.getContext('2d');
  var dpr = Math.min(window.devicePixelRatio || 1, 2);
  var state = {
    rooms: [], source: 'demo', world: null, doors: {}, view: 0, night: true,
    zoom: 1, baseZoom: 1, hub: false, hostLine: '', panX: 0, panY: 0, sel: -1, hover: -1, cache: null, time: 0, passId: '', panelOpen: false, scene: null
  };

  function visibleMax() { return RING.length + (state.hub ? 1 : 0); }

  function rotCell(v, x, z) {
    switch (v) { case 0: return [x, z]; case 1: return [N - 1 - z, x]; case 2: return [N - 1 - x, N - 1 - z]; default: return [z, N - 1 - x]; }
  }
  function invRot(v, rx, rz) {
    switch (v) { case 0: return [rx, rz]; case 1: return [rz, N - 1 - rx]; case 2: return [N - 1 - rx, N - 1 - rz]; default: return [N - 1 - rz, rx]; }
  }
  function proj(x, y, z) { return [(x - z) * HW, (x + z) * QH - y * CH]; }

  function shade(c, f, night, emissive) {
    var r = c[0], g = c[1], b = c[2];
    if (emissive) {
      var k = night ? 1.1 : 1.0;
      return 'rgb(' + Math.min(255, r * k | 0) + ',' + Math.min(255, g * k | 0) + ',' + Math.min(255, b * k | 0) + ')';
    }
    var t = night ? [0.58, 0.64, 0.92] : [1, 1, 1];
    return 'rgb(' + (r * f * t[0] | 0) + ',' + (g * f * t[1] | 0) + ',' + (b * f * t[2] | 0) + ')';
  }

  function buildCache() {
    var world = state.world, v = state.view, night = state.night;
    var cells = world.cells, list = [];
    cells.forEach(function (c) {
      var r = rotCell(v, c.x, c.z);
      list.push({ c: c, rx: r[0], rz: r[1], k: r[0] + r[1] + c.y });
    });
    list.sort(function (a, b) { return a.k - b.k || a.c.y - b.c.y || a.rx - b.rx; });
    function has(rx, y, rz) {
      if (rx < 0 || rz < 0 || rx >= N || rz >= N) return false;
      var w = invRot(v, rx, rz);
      return cells.has((y * N + w[1]) * N + w[0]);
    }
    var minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    var vis = [];
    list.forEach(function (o) {
      var c = o.c, top = !has(o.rx, c.y + 1, o.rz), right = !has(o.rx + 1, c.y, o.rz), left = !has(o.rx, c.y, o.rz + 1);
      if (!top && !right && !left) return;
      o.top = top; o.right = right; o.left = left; vis.push(o);
      minX = Math.min(minX, (o.rx - o.rz - 1) * HW); maxX = Math.max(maxX, (o.rx + 1 - o.rz) * HW);
      minY = Math.min(minY, (o.rx + o.rz) * QH - (c.y + 1) * CH); maxY = Math.max(maxY, (o.rx + o.rz + 2) * QH - c.y * CH);
    });
    var pad = 4, ox = -minX + pad, oy = -minY + pad;
    var w = Math.ceil(maxX - minX + pad * 2), h = Math.ceil(maxY - minY + pad * 2);
    var cv = document.createElement('canvas'); cv.width = w * dpr; cv.height = h * dpr;
    var g = cv.getContext('2d'); g.scale(dpr, dpr); g.translate(ox, oy); g.lineJoin = 'round';

    var hits = [], byRoom = {};
    var SUB = 4;   // each face is a SUB x SUB grid of slightly different shades
    function face(pts, col, f, c, salt) {
      var base = shade(col, f, night, c.e);
      g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
      for (var i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
      g.closePath(); g.fillStyle = base; g.fill();
      // pixel noise: deterministic per block face, so the village never shimmers
      var a = pts[0], bb = pts[1], d = pts[3];
      var ux = (bb[0] - a[0]) / SUB, uy = (bb[1] - a[1]) / SUB, vx = (d[0] - a[0]) / SUB, vy = (d[1] - a[1]) / SUB;
      var amp = c.e ? 0.05 : 0.15;
      for (var j = 0; j < SUB; j++) for (var k = 0; k < SUB; k++) {
        var n = h3(c.x * 4 + k + salt * 7, c.y * 4 + j, c.z * 4 + salt) - 0.5;
        var ff = f * (1 + n * amp);
        var x0 = a[0] + ux * k + vx * j, y0 = a[1] + uy * k + vy * j;
        g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0 + ux, y0 + uy);
        g.lineTo(x0 + ux + vx, y0 + uy + vy); g.lineTo(x0 + vx, y0 + vy); g.closePath();
        g.fillStyle = shade(col, ff, night, c.e); g.fill();
      }
      g.strokeStyle = 'rgba(0,0,0,0.06)'; g.lineWidth = 0.5;
      g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
      for (var m = 1; m < pts.length; m++) g.lineTo(pts[m][0], pts[m][1]);
      g.closePath(); g.stroke();
      if (c.room >= 0) {
        hits.push({ room: c.room, pts: pts });
        (byRoom[c.room] = byRoom[c.room] || []).push(pts);
      }
    }
    vis.forEach(function (o) {
      var c = o.c, x = o.rx, z = o.rz, y = c.y;
      var col = c.c;
      var p000 = proj(x, y, z), p100 = proj(x + 1, y, z), p001 = proj(x, y, z + 1), p101 = proj(x + 1, y, z + 1);
      var p010 = proj(x, y + 1, z), p110 = proj(x + 1, y + 1, z), p011 = proj(x, y + 1, z + 1), p111 = proj(x + 1, y + 1, z + 1);
      if (o.left) face([p001, p101, p111, p011], col, 0.6, c, 1);
      if (o.right) face([p100, p101, p111, p110], col, 0.8, c, 2);
      if (o.top) face([p010, p110, p111, p011], col, 1.0, c, 3);
    });

    // projected anchors, emitters and lamps (cache coords, before ox/oy)
    function pt(x, y, z) { var r = rotCell(v, x, z), p = proj(r[0] + 0.5, y, r[1] + 0.5); return [p[0] + ox, p[1] + oy]; }
    var anchors = {};
    Object.keys(world.anchors).forEach(function (id) { var a = world.anchors[id]; anchors[id] = pt(a.x, a.y, a.z); });
    var gnomeP = world.gnomeAnchor ? pt(world.gnomeAnchor.x, world.gnomeAnchor.y, world.gnomeAnchor.z) : null;
    var sign = world.signAnchor ? pt(world.signAnchor.x, world.signAnchor.y, world.signAnchor.z) : null;
    // projection for a continuous world position (cell units, cell i spans [i, i+1)); used by the walkers
    function ptF(x, y, z) {
      var rx, rz;
      switch (v) { case 0: rx = x; rz = z; break; case 1: rx = N - z; rz = x; break; case 2: rx = N - x; rz = N - z; break; default: rx = z; rz = N - x; }
      var q = proj(rx, y, rz); return [q[0] + ox, q[1] + oy];
    }
    state.cache = {
      ptF: ptF,
      canvas: cv, w: w, h: h, ox: ox, oy: oy, hits: hits, byRoom: byRoom, anchors: anchors, sign: sign, gnome: gnomeP,
      emitters: world.emitters.map(function (e) { return pt(e[0], e[1] + 1, e[2]); }),
      lamps: world.lamps.map(function (l) { return pt(l[0], l[1] + 0.5, l[2]); }),
      labels: (world.labels || []).map(function (l) { var q = pt(l.x, l.y, l.z); return { x: q[0], y: q[1], t: l.t, k: l.k }; }),
      rooms: state.scene ? [] : state.rooms.slice(0, visibleMax())
    };
  }

  function rebuildWorld() {
    if (state.scene) { TCInt.villageDirty(); return; }
    state.hub = state.rooms.length > 0 && state.rooms[0].id === 'tavern';
    state.world = buildWorld(state.rooms, state.doors);
    buildCache();
  }


  // ----------------------------------------------------------------- walkers
  // Gnomes that walk about. They are drawn every frame on top of the cached picture, so
  // they only walk where nothing stands in front of them (see wHidden), and they never
  // enter a cell that holds a block. Their look is the same Propforge npc_gnome model.
  var walkers = [], walkWorld = null, walkLast = 0, sprites = {};
  var reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  function wCell(world, x, y, z) { return world.cells.has((y * N + z) * N + x); }
  function wFree1(world, ix, iz) {
    if (ix < 1 || iz < 1 || ix >= N - 1 || iz >= N - 1) return false;
    var g = world.cells.get((GY * N + iz) * N + ix);
    if (!g || g.kind === 'water') return false;
    for (var y = GY + 1; y <= GY + 3; y++) if (wCell(world, ix, y, iz)) return false;
    return true;
  }
  // the gnome is 3 cells wide, so the whole 3x3 footprint must be clear
  function wFree(world, x, z) {
    var cx = Math.floor(x), cz = Math.floor(z);
    return wFree1(world, cx, cz) && wFree1(world, cx + 1, cz) && wFree1(world, cx - 1, cz) && wFree1(world, cx, cz + 1) && wFree1(world, cx, cz - 1);
  }
  function wLine(world, x0, z0, x1, z1) {
    var d = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.ceil(d / 0.4));
    for (var i = 1; i <= n; i++) if (!wFree(world, x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n)) return false;
    return true;
  }
  window.__tcWalkers = function () { return walkers.map(function (w) { return [+w.x.toFixed(1), +w.z.toFixed(1), +w.alpha.toFixed(2), w.moving]; }); };
  function wApart(x, z, self) {
    for (var i = 0; i < walkers.length; i++) {
      var o = walkers[i]; if (o === self) continue;
      if (Math.hypot(o.x - x, o.z - z) < 3.5 || Math.hypot(o.tx - x, o.tz - z) < 3.5) return false;
    }
    return true;
  }
  function setupWalkers() {
    var world = state.world, old = walkers; walkWorld = world; walkers = [];
    if (!world || !world.walkSpecs || !world.walkRegion) return;
    var R = world.walkRegion, r = rng(world.walkSpecs.length * 13 + 5);
    world.walkSpecs.forEach(function (sp, idx) {
      var x = 0, z = 0, ok = false, o = old[idx];
      if (o && wFree(world, o.x, o.z)) { x = o.x; z = o.z; ok = true; }
      for (var t = 0; t < 60 && !ok; t++) {
        x = R.x0 + 1.5 + r() * (R.x1 - R.x0 - 2); z = R.z0 + 1.5 + r() * (R.z1 - R.z0 - 2);
        ok = wFree(world, x, z) && wApart(x, z, null);
      }
      if (!ok) return;
      var nw = { x: x, z: z, tx: x, tz: z, moving: false, wait: r() * 2, speed: 1.4 + r() * 0.8, phase: r() * 6, alpha: 0, want: 1, tick: idx, frameN: 0, spec: sp, rnd: r }; walkers.push(nw);
    });
  }
  function wHidden(world, w) {
    // a tall block close in front of the gnome (towards the camera) would cover it
    var v = state.view, a = rotCell(v, Math.floor(w.x), Math.floor(w.z));
    for (var i = -1; i <= 3; i++) for (var j = -1; j <= 3; j++) {
      if (i < 2 && j < 2) continue;
      var q = invRot(v, a[0] + i, a[1] + j);
      if (q[0] < 0 || q[1] < 0 || q[0] >= N || q[1] >= N) continue;
      for (var y = GY + 3; y <= GY + 9; y++) if (wCell(world, q[0], y, q[1])) return true;
    }
    return false;
  }
  // Cells that stand in front of the gnome (towards the camera) and could cover part of it.
  function frontCells(world, w) {
    var v = state.view, a = rotCell(v, Math.floor(w.x), Math.floor(w.z)), out = [];
    for (var i = -1; i <= 6; i++) for (var j = -1; j <= 6; j++) {
      if (i + j < 3 || Math.abs(i - j) > 4) continue;
      var q = invRot(v, a[0] + i, a[1] + j);
      if (q[0] < 0 || q[1] < 0 || q[0] >= N || q[1] >= N) continue;
      for (var y = GY + 1; y <= GY + 13; y++) if (wCell(world, q[0], y, q[1])) out.push([q[0], y, q[1]]);
    }
    return out;
  }
  function hull(pts) {
    pts = pts.slice().sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
    function cross(o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }
    var lo = [], up = [], i;
    for (i = 0; i < pts.length; i++) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], pts[i]) <= 0) lo.pop(); lo.push(pts[i]); }
    for (i = pts.length - 1; i >= 0; i--) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], pts[i]) <= 0) up.pop(); up.push(pts[i]); }
    lo.pop(); up.pop(); return lo.concat(up);
  }
  function stepWalkers(dt) {
    var world = state.world; if (!world) return;
    if (walkWorld !== world) setupWalkers();
    walkers.forEach(function (w) {
      w.tick++;
      w.want = 1;
      w.alpha += (w.want - w.alpha) * Math.min(1, dt * 6);
      if (reduceMotion) return;
      if (w.wait > 0) { w.wait -= dt; w.moving = false; return; }
      if (!w.moving) {
        var R = world.walkRegion;
        for (var t = 0; t < 16; t++) {
          var nx = R.x0 + 1.5 + w.rnd() * (R.x1 - R.x0 - 2), nz = R.z0 + 1.5 + w.rnd() * (R.z1 - R.z0 - 2);
          if (Math.hypot(nx - w.x, nz - w.z) > 2 && wFree(world, nx, nz) && wApart(nx, nz, w) && wLine(world, w.x, w.z, nx, nz)) { w.tx = nx; w.tz = nz; w.moving = true; break; }
        }
        if (!w.moving) w.wait = 0.6;
        return;
      }
      var dx = w.tx - w.x, dz = w.tz - w.z, d = Math.hypot(dx, dz), step = w.speed * dt;
      if (d <= step) { w.x = w.tx; w.z = w.tz; w.moving = false; w.wait = 1 + w.rnd() * 3.5; return; }
      w.x += dx / d * step; w.z += dz / d * step; w.phase += dt * w.speed * 4.2;
    });
  }
  // The gnome model drawn with the village projection, one sprite per colour set and view.
  function walkerSprite(extra) {
    var v = state.view, key = v + '|' + (state.night ? 1 : 0) + '|' + JSON.stringify(extra);
    if (sprites[key]) return sprites[key];
    var m = modelFor('npc_gnome', extra); if (!m) return null;
    var blocks = Voxel.build(m.model, m.over).blocks.filter(function (b) { return b.y >= 1; }), list = [];
    var minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    blocks.forEach(function (bk) {
      var d = blockDef(bk.b); if (!d) return;
      var i = bk.x - 1, j = bk.z - 1, r;
      switch (v) { case 0: r = [i, j]; break; case 1: r = [-j, i]; break; case 2: r = [-i, -j]; break; default: r = [j, -i]; }
      var o = { x: r[0], z: r[1], y: bk.y - 1, d: d }; list.push(o);
      minX = Math.min(minX, (o.x - o.z - 1) * HW); maxX = Math.max(maxX, (o.x + 1 - o.z) * HW);
      minY = Math.min(minY, (o.x + o.z) * QH - (o.y + 1) * CH); maxY = Math.max(maxY, (o.x + o.z + 2) * QH - o.y * CH);
    });
    if (!list.length) return null;
    list.sort(function (a, b) { return (a.x + a.z + a.y) - (b.x + b.z + b.y) || a.y - b.y; });
    var pad = 3, w = Math.ceil(maxX - minX + pad * 2), h = Math.ceil(maxY - minY + pad * 2), ox = -minX + pad, oy = -minY + pad;
    var cv = document.createElement('canvas'); cv.width = w * dpr; cv.height = h * dpr;
    var g = cv.getContext('2d'); g.scale(dpr, dpr); g.translate(ox, oy); g.lineJoin = 'round';
    list.forEach(function (o) {
      var x = o.x, y = o.y, z = o.z, c = o.d.c, e = o.d.e;
      var p000 = proj(x, y, z), p100 = proj(x + 1, y, z), p001 = proj(x, y, z + 1), p101 = proj(x + 1, y, z + 1);
      var p010 = proj(x, y + 1, z), p110 = proj(x + 1, y + 1, z), p011 = proj(x, y + 1, z + 1), p111 = proj(x + 1, y + 1, z + 1);
      [[[p001, p101, p111, p011], 0.6], [[p100, p101, p111, p110], 0.8], [[p010, p110, p111, p011], 1.0]].forEach(function (f) {
        g.beginPath(); g.moveTo(f[0][0][0], f[0][0][1]);
        for (var k = 1; k < 4; k++) g.lineTo(f[0][k][0], f[0][k][1]);
        g.closePath(); g.fillStyle = shade(c, f[1], state.night, e); g.fill();
        g.strokeStyle = 'rgba(0,0,0,0.10)'; g.lineWidth = 0.5; g.stroke();
      });
    });
    // anchor: the feet at the middle of the model's footprint cell (0.5, 0, 0.5 in sprite space)
    var an = proj(0.5, 0, 0.5);
    return (sprites[key] = { cv: cv, w: w, h: h, ax: an[0] + ox, ay: an[1] + oy });
  }
  function drawWalkers(ts, c) {
    var dt = walkLast ? Math.min(0.05, (ts - walkLast) / 1000) : 0; walkLast = ts;
    stepWalkers(dt);
    if (!c.ptF) return;
    var order = walkers.slice().sort(function (a, b) {
      var ka = rotCell(state.view, a.x, a.z), kb = rotCell(state.view, b.x, b.z); return (ka[0] + ka[1]) - (kb[0] + kb[1]);
    });
    order.forEach(function (w) {
      if (w.alpha < 0.03) return;
      var sp = walkerSprite(w.spec.extra); if (!sp) return;
      var bob = w.moving ? Math.abs(Math.sin(w.phase)) * 0.22 : 0, sway = w.moving ? Math.sin(w.phase) * 0.8 : 0;
      var f = c.ptF(w.x, GY + 1, w.z), top = c.ptF(w.x, GY + 1 + bob, w.z);
      ctx.globalAlpha = w.alpha * 0.28; ctx.fillStyle = '#000';
      ctx.beginPath(); ctx.ellipse(f[0], f[1], HW * 1.3, QH * 1.3, 0, 0, 6.2832); ctx.fill();
      ctx.globalAlpha = w.alpha;
      ctx.drawImage(sp.cv, top[0] - sp.ax + sway, top[1] - sp.ay, sp.w, sp.h);
      ctx.globalAlpha = 1;
      // whatever stands in front of the gnome is painted over it again, straight from the cached picture
      if (!w.front || w.frameN++ % 4 === 0 || w.frontView !== state.view) { w.front = frontCells(state.world, w); w.frontView = state.view; w.frameN = w.frameN || 1; }
      if (w.front.length) {
        ctx.save(); ctx.beginPath();
        w.front.forEach(function (q) {
          var pts = [];
          for (var dx = 0; dx <= 1; dx++) for (var dy = 0; dy <= 1; dy++) for (var dz = 0; dz <= 1; dz++) pts.push(c.ptF(q[0] + dx, q[1] + dy, q[2] + dz));
          var h = hull(pts); ctx.moveTo(h[0][0], h[0][1]);
          for (var k = 1; k < h.length; k++) ctx.lineTo(h[k][0], h[k][1]);
          ctx.closePath();
        });
        ctx.clip(); ctx.drawImage(c.canvas, 0, 0, c.w, c.h); ctx.restore();
      }
    });
  }
  function walkerLabels(c) {
    if (!c.ptF) return;
    walkers.forEach(function (w) {
      if (!w.spec.label || w.alpha < 0.5) return;
      var q = c.ptF(w.x, GY + 10, w.z), lx = q[0] * state.zoom + state.panX, ly = q[1] * state.zoom + state.panY - 6;
      var tw = ctx.measureText(w.spec.label).width + 12, gold = w.spec.k === 'gold';
      ctx.fillStyle = gold ? 'rgba(242,184,75,0.95)' : 'rgba(13,18,38,0.78)'; roundRect(ctx, lx - tw / 2, ly - 9, tw, 18, 5); ctx.fill();
      ctx.fillStyle = gold ? '#1a1300' : '#cfd6ff'; ctx.fillText(w.spec.label, lx, ly);
    });
  }

  // ----------------------------------------------------------------- drawing
  var clouds = [], stars = [], puffs = [];
  (function () {
    var r = rng(99);
    for (var i = 0; i < 7; i++) clouds.push({ x: r(), y: 0.08 + r() * 0.3, w: 70 + r() * 90, s: 0.004 + r() * 0.01 });
    for (var j = 0; j < 90; j++) stars.push({ x: r(), y: r() * 0.55, a: 0.4 + r() * 0.6, p: r() * 6 });
  })();

  var W = 0, H = 0;
  function resize() {
    var rect = canvas.getBoundingClientRect();
    W = rect.width; H = rect.height;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  }
  function fit() {
    var c = state.cache; if (!c) return;
    if (W < 860) state.zoom = Math.max(W / c.w * 1.7, Math.min(W / c.w, H / c.h) * 0.98);
    else state.zoom = Math.min(W / c.w, H / c.h) * 0.94;
    state.baseZoom = state.zoom;
    state.panX = (W - c.w * state.zoom) / 2;
    state.panY = (H - c.h * state.zoom) / 2 + 10;
  }
  function toCache(sx, sy) { return [(sx - state.panX) / state.zoom, (sy - state.panY) / state.zoom]; }

  function inPoly(p, x, y) {
    var ins = false;
    for (var i = 0, j = p.length - 1; i < p.length; j = i++) {
      var xi = p[i][0], yi = p[i][1], xj = p[j][0], yj = p[j][1];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) ins = !ins;
    }
    return ins;
  }
  function pick(sx, sy) {
    var c = state.cache; if (!c) return -1;
    var q = toCache(sx, sy), x = q[0] - c.ox, y = q[1] - c.oy;
    for (var i = c.hits.length - 1; i >= 0; i--) if (inPoly(c.hits[i].pts, x, y)) return c.hits[i].room;
    return -1;
  }

  function drawSky(t) {
    var night = state.night;
    var g = ctx.createLinearGradient(0, 0, 0, H);
    if (night) { g.addColorStop(0, '#0b0f2b'); g.addColorStop(0.6, '#1f2750'); g.addColorStop(1, '#7d5a58'); }
    else { g.addColorStop(0, '#7aa6d9'); g.addColorStop(0.75, '#b4cde4'); g.addColorStop(1, '#c5d8e8'); }
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    if (night) {
      stars.forEach(function (s) {
        ctx.globalAlpha = s.a * (0.6 + 0.4 * Math.sin(t * 1.4 + s.p));
        ctx.fillStyle = '#fff'; ctx.fillRect(Math.round(s.x * W), Math.round(s.y * H), 2, 2);
      });
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#f4ecc8'; ctx.fillRect(W * 0.82, H * 0.1, 26, 26);
      ctx.fillStyle = '#d9cf9f'; ctx.fillRect(W * 0.82 + 6, H * 0.1 + 6, 6, 6);
    } else {
      ctx.fillStyle = '#f3e7a0'; ctx.fillRect(W * 0.82, H * 0.1, 34, 34);
    }
    clouds.forEach(function (c) {
      var x = ((c.x + t * c.s) % 1.3 - 0.15) * W, y = c.y * H;
      ctx.fillStyle = night ? 'rgba(150,150,190,0.22)' : 'rgba(255,255,255,0.8)';
      var u = c.w / 6;
      ctx.fillRect(x, y, c.w, u); ctx.fillRect(x + u, y - u, c.w - 2 * u, u); ctx.fillRect(x + 2 * u, y - 2 * u, c.w - 4 * u, u);
    });
  }

  function drawRoomBg() {
    var g = ctx.createLinearGradient(0, 0, 0, H);
    if (state.night) { g.addColorStop(0, '#171a2e'); g.addColorStop(1, '#2a2438'); } else { g.addColorStop(0, '#5b6a84'); g.addColorStop(1, '#7d7488'); }
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }

  function drawFrame(ts) {
    var t = ts / 1000; state.time = t;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (state.scene) drawRoomBg(); else drawSky(t);
    var c = state.cache;
    if (c) {
      ctx.save();
      ctx.translate(state.panX, state.panY); ctx.scale(state.zoom, state.zoom);
      ctx.imageSmoothingEnabled = state.zoom < 1.4;
      ctx.drawImage(c.canvas, 0, 0, c.w, c.h);
      drawWalkers(ts, c);
      var focus = state.hover >= 0 ? state.hover : state.sel;
      [state.sel, state.hover].forEach(function (ri, idx) {
        if (ri < 0 || !c.byRoom[ri]) return;
        ctx.save(); ctx.translate(c.ox, c.oy);
        var pulse = 0.5 + 0.5 * Math.sin(t * 4);
        ctx.fillStyle = idx === 0 ? 'rgba(242,184,75,' + (0.20 + 0.12 * pulse) + ')' : 'rgba(255,255,255,0.16)';
        c.byRoom[ri].forEach(function (p) {
          ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1]);
          for (var i = 1; i < p.length; i++) ctx.lineTo(p[i][0], p[i][1]);
          ctx.closePath(); ctx.fill();
        });
        ctx.restore();
      });
      if (state.night) {
        ctx.globalCompositeOperation = 'lighter';
        c.lamps.forEach(function (l, i) {
          var f = 0.85 + 0.15 * Math.sin(t * 5 + i * 1.7);
          var rad = 22 * f, gr = ctx.createRadialGradient(l[0], l[1], 0, l[0], l[1], rad);
          gr.addColorStop(0, 'rgba(255,190,90,0.40)'); gr.addColorStop(1, 'rgba(255,190,90,0)');
          ctx.fillStyle = gr; ctx.fillRect(l[0] - rad, l[1] - rad, rad * 2, rad * 2);
        });
        ctx.globalCompositeOperation = 'source-over';
      }
      // chimney smoke
      c.emitters.forEach(function (e, i) {
        if (Math.random() < 0.06) puffs.push({ x: e[0], y: e[1], a: 0.6, s: 3 + Math.random() * 2, e: i, v: state.view });
      });
      puffs = puffs.filter(function (p) { return p.a > 0.02 && p.v === state.view; });
      puffs.forEach(function (p) {
        p.y -= 0.22; p.x += Math.sin(p.y * 0.1) * 0.12; p.a *= 0.985; p.s += 0.015;
        ctx.fillStyle = 'rgba(' + (state.night ? '190,190,215' : '240,240,240') + ',' + p.a + ')';
        ctx.fillRect(p.x - p.s / 2, p.y - p.s / 2, p.s, p.s);
      });
      ctx.restore();

      // labels
      ctx.font = '600 12px ui-monospace, Menlo, Consolas, monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      c.rooms.forEach(function (r, i) {
        var a = c.anchors[r.id]; if (!a) return;
        var sx = (a[0]) * state.zoom + state.panX, sy = (a[1]) * state.zoom + state.panY - 14;
        var hot = i === state.sel || i === state.hover;
        if (state.zoom < (W < 860 ? 0.4 : 0.55) && !hot) return;
        var dState = state.doors[r.id] && state.doors[r.id].state;
        var text = (r.gated ? (dState === 'open' ? '🔓 ' : '🔒 ') : '') + r.name;
        var tw = ctx.measureText(text).width + 14;
        ctx.fillStyle = hot ? 'rgba(242,184,75,0.95)' : 'rgba(13,18,38,0.82)';
        roundRect(ctx, sx - tw / 2, sy - 11, tw, 22, 6); ctx.fill();
        ctx.strokeStyle = hot ? '#fff3c4' : '#2c3770'; ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = hot ? '#1a1300' : '#eef1ff'; ctx.fillText(text, sx, sy);
      });
      walkerLabels(c);
      if (c.gnome && state.zoom >= (W < 860 ? 0.4 : 0.55)) {
        var nx = c.gnome[0] * state.zoom + state.panX, ny = c.gnome[1] * state.zoom + state.panY - 6;
        var gt = state.hostLine || 'Gnome host', gw = ctx.measureText(gt).width + 14;
        ctx.fillStyle = 'rgba(13,18,38,0.82)'; roundRect(ctx, nx - gw / 2, ny - 11, gw, 22, 6); ctx.fill();
        ctx.strokeStyle = '#f2b84b'; ctx.lineWidth = 1; ctx.stroke(); ctx.fillStyle = '#f2b84b'; ctx.fillText(gt, nx, ny);
      }
      (c.labels || []).forEach(function (l) {
        var lx = l.x * state.zoom + state.panX, ly = l.y * state.zoom + state.panY - 6, tw3 = ctx.measureText(l.t).width + 12, gold = l.k === 'gold';
        ctx.fillStyle = gold ? 'rgba(242,184,75,0.95)' : 'rgba(13,18,38,0.78)'; roundRect(ctx, lx - tw3 / 2, ly - 9, tw3, 18, 5); ctx.fill();
        ctx.fillStyle = gold ? '#1a1300' : '#cfd6ff'; ctx.fillText(l.t, lx, ly);
      });
      state.signRect = null;
      if (!state.scene && c.sign && state.rooms.length - (state.hub ? 1 : 0) < RING.length) {
        var gx = c.sign[0] * state.zoom + state.panX, gy = c.sign[1] * state.zoom + state.panY - 14;
        var txt = '+ Build here', tw2 = ctx.measureText(txt).width + 14;
        ctx.fillStyle = 'rgba(13,18,38,0.82)'; roundRect(ctx, gx - tw2 / 2, gy - 11, tw2, 22, 6); ctx.fill();
        ctx.strokeStyle = '#f2b84b'; ctx.stroke(); ctx.fillStyle = '#f2b84b'; ctx.fillText(txt, gx, gy);
        state.signRect = { x: gx - tw2 / 2 - 10, y: gy - 22, w: tw2 + 20, h: 44 };
      }
    }
    requestAnimationFrame(drawFrame);
  }
  function roundRect(g, x, y, w, h, r) {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }

  // -------------------------------------------------------------------- UI
  var elList = document.getElementById('room-list'), elStats = document.getElementById('stats'),
    elPanel = document.getElementById('panel'), elStatus = document.getElementById('status');

  function gnowebUrl(path) { return String(CFG.gnoweb || '').replace(/\/$/, '') + '/' + String(path).replace(/^gno\.land\//, ''); }

  function renderList() {
    elList.textContent = '';
    state.rooms.forEach(function (r, i) {
      var lay = parseLayout(r.layout);
      var b = el('button', 'room-item' + (i === state.sel ? ' sel' : ''));
      b.type = 'button';
      var sw = el('span', 'swatch'); sw.style.background = THEME_COLORS[lay.theme] || '#888';
      var box = el('span'); box.appendChild(el('div', 'nm', r.name));
      box.appendChild(el('div', 'sub', (r.gated ? 'pass required' : 'open') + (i >= visibleMax() ? ' · not on map' : '')));
      b.appendChild(sw); b.appendChild(box);
      if (r.gated) {
        var ds = state.doors[r.id] && state.doors[r.id].state;
        b.appendChild(el('span', 'lock', ds === 'open' ? '🔓' : '🔒'));
      }
      b.addEventListener('click', function () { select(i, true); });
      elList.appendChild(b);
    });
    elStats.textContent = state.rooms.length + ' room' + (state.rooms.length === 1 ? '' : 's') +
      (state.rooms.length > visibleMax() ? ' (' + visibleMax() + ' shown on the map)' : '');
  }

  function dl(items) {
    var d = el('dl');
    items.forEach(function (it) { d.appendChild(el('dt', '', it[0])); var dd = el('dd'); if (it[1] instanceof Node) dd.appendChild(it[1]); else dd.textContent = it[1]; d.appendChild(dd); });
    return d;
  }

  function panelVisibility() { elPanel.style.display = (state.sel >= 0 || state.panelOpen) ? '' : 'none'; }

  function renderPanel() {
    panelVisibility();
    elPanel.textContent = '';
    if (state.scene) { TCInt.panel(elPanel); return; }
    var r = state.rooms[state.sel];
    if (!r) {
      elPanel.appendChild(el('h3', '', 'Gnome host'));
      elPanel.appendChild(el('p', 'say', '“' + (hostSpeech()) + '”'));
      elPanel.appendChild(keyBox());
      elPanel.appendChild(journeyBox());
      elPanel.appendChild(txBox());
      elPanel.appendChild(buildBox());
      elPanel.appendChild(passBox());
      return;
    }
    var lay = parseLayout(r.layout);
    elPanel.appendChild(el('h3', '', r.name));
    elPanel.appendChild(el('p', 'desc', r.description));
    if (r.tags.length) { var tg = el('div', 'tags'); r.tags.forEach(function (t) { tg.appendChild(el('span', 'tag', t)); }); elPanel.appendChild(tg); }
    var ds = state.doors[r.id], doorEl = el('span', 'door');
    if (!r.gated) { doorEl.className += ' free'; doorEl.textContent = 'Open to everyone'; }
    else if (ds && ds.state === 'open') { doorEl.className += ' open'; doorEl.textContent = 'OPEN for this pass' + (ds.reason ? ' (' + ds.reason + ')' : ''); }
    else if (ds && ds.state === 'closed') { doorEl.className += ' closed'; doorEl.textContent = 'CLOSED for this pass' + (ds.reason ? ' (' + ds.reason + ')' : ''); }
    else { doorEl.className += ' gated'; doorEl.textContent = 'Needs a Wristband pass'; }
    var link = el('a', '', 'open page'); link.href = gnowebUrl(r.path); link.target = '_blank'; link.rel = 'noopener noreferrer';
    elPanel.appendChild(dl([
      ['Door', doorEl], ['Theme', lay.theme], ['Props', lay.props.join(', ') || 'none'],
      ['Owner', short(r.owner)], ['Realm', r.path], ['Page', link]
    ]));
    var eb = btn('Enter room', function () { TCInt.enter(state.sel); }, 'primary'); eb.classList.add('enter'); elPanel.appendChild(eb);
    elPanel.appendChild(actionsBox(r));
    elPanel.appendChild(txBox());
    elPanel.appendChild(pageBox(r));
    var fn = r.gated ? 'Enter' : 'CheckIn';
    var args = r.gated ? '  -args "' + (state.passId || 'YOUR_PASS_ID') + '" \\\n' : '';
    var snippet = 'gnokey maketx call \\\n  -pkgpath "' + r.path + '" \\\n  -func "' + fn + '" \\\n' + args +
      '  -gas-fee 1000000ugnot -gas-wanted 5000000 \\\n  -broadcast -chainid ' + CFG.chainId + ' -remote ' + CFG.rpc + ' \\\n  KEY_NAME';
    var det = el('details'); det.appendChild(el('summary', '', 'Do it from a terminal instead')); det.appendChild(el('pre', '', snippet));
    elPanel.appendChild(det);
    elPanel.appendChild(passBox());
  }

  function passBox() {
    var wrap = el('div');
    wrap.appendChild(el('h3', '', 'Check a pass'));
    var row = el('div', 'row');
    var inp = el('input'); inp.type = 'text'; inp.placeholder = 'pass ID, e.g. wb-000001'; inp.value = state.passId; inp.maxLength = 32;
    inp.setAttribute('aria-label', 'Wristband pass ID'); inp.autocomplete = 'off'; inp.spellcheck = false;
    var go = el('button', 'btn', 'Check doors'); go.type = 'button';
    function run() {
      var id = inp.value.trim().toLowerCase();
      if (!/^[a-z0-9-]{1,32}$/.test(id)) { toast('Pass IDs use letters, digits and dashes'); return; }
      state.passId = id; go.disabled = true; go.textContent = 'Checking…';
      checkPass(state.rooms, id, state.source).then(function (res) {
        state.doors = res; rebuildWorld(); renderList(); renderPanel();
        var open = Object.keys(res).filter(function (k) { return res[k].state === 'open'; }).length;
        toast(open + ' of ' + Object.keys(res).length + ' gated doors open for ' + id);
      }).catch(function (e) { toast('Check failed: ' + e.message); go.disabled = false; go.textContent = 'Check doors'; });
    }
    go.addEventListener('click', run);
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') run(); });
    row.appendChild(inp); row.appendChild(go); wrap.appendChild(row);
    var hint = state.source === 'demo' ? 'Demo data: try wb-000001 (opens) or wb-000002 (expired).' : 'Reads each gated room\'s pass/<id> page. Rooms that do not follow the Vault page stay unknown.';
    wrap.appendChild(el('p', 'hint', hint));
    if (Object.keys(state.doors).length) {
      var clr = el('button', 'btn', 'Clear'); clr.type = 'button'; clr.style.marginTop = '8px';
      clr.addEventListener('click', function () { state.doors = {}; state.passId = ''; rebuildWorld(); renderList(); renderPanel(); });
      wrap.appendChild(clr);
    }
    return wrap;
  }

  function select(i, focus) {
    if (state.scene) TCInt.exit();
    if (tx && !tx.busy) tx.last = null;
    state.sel = i; renderList(); renderPanel();
    var rooms = document.querySelectorAll('.room-item');
    if (rooms[i]) rooms[i].scrollIntoView({ block: 'nearest' });
    if (focus && i >= 0 && state.cache && state.cache.anchors[state.rooms[i].id]) {
      var a = state.cache.anchors[state.rooms[i].id];
      animateTo(a[0], a[1], Math.max(state.zoom, state.baseZoom * 1.7));
    }
  }
  // Glide the camera so cache point (px, py) is centred at the given zoom.
  function animateTo(px, py, z) {
    var sz = state.zoom, sx = state.panX, sy = state.panY, t0 = performance.now(), ez = Math.min(4, z);
    var panelShift = (W >= 860 && elPanel.style.display !== 'none') ? -160 : 0;
    (function step(now) {
      var k = Math.min(1, (now - t0) / 550), e = 1 - Math.pow(1 - k, 3), zz = sz + (ez - sz) * e;
      var tx = W / 2 + panelShift - px * zz, ty = (W < 860 ? H * 0.34 : H / 2) - py * zz;
      state.zoom = zz; state.panX = sx + (tx - sx) * e; state.panY = sy + (ty - sy) * e;
      if (k < 1) requestAnimationFrame(step);
    })(t0);
  }
  function animatePan(tx, ty) {
    var sx = state.panX, sy = state.panY, t0 = performance.now();
    (function step(now) {
      var k = Math.min(1, (now - t0) / 350), e = 1 - Math.pow(1 - k, 3);
      state.panX = sx + (tx - sx) * e; state.panY = sy + (ty - sy) * e;
      if (k < 1) requestAnimationFrame(step);
    })(t0);
  }

  function setView(v) {
    if (state.scene) return;
    var old = state.cache ? { c: state.cache, v: state.view } : null;
    state.view = ((v % 4) + 4) % 4; buildCache(); fit();
    if (state.sel >= 0) { var a = state.cache.anchors[state.rooms[state.sel] && state.rooms[state.sel].id]; if (a) { state.panX = W / 2 - a[0] * state.zoom; state.panY = H / 2 - a[1] * state.zoom; } }
  }
  function zoomBy(f, cx, cy) {
    cx = cx === undefined ? W / 2 : cx; cy = cy === undefined ? H / 2 : cy;
    var nz = Math.max(0.25, Math.min(4, state.zoom * f)), k = nz / state.zoom;
    state.panX = cx - (cx - state.panX) * k; state.panY = cy - (cy - state.panY) * k; state.zoom = nz;
  }

  // pointer handling (drag to pan, wheel/pinch to zoom, click to select)
  var ptrs = new Map(), dragMoved = 0, lastPinch = 0;
  canvas.addEventListener('pointerdown', function (e) {
    canvas.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); dragMoved = 0;
    if (ptrs.size === 2) { var p = Array.from(ptrs.values()); lastPinch = Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]); }
  });
  canvas.addEventListener('pointermove', function (e) {
    var rect = canvas.getBoundingClientRect(), sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    if (ptrs.has(e.pointerId)) {
      var prev = ptrs.get(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      if (ptrs.size === 1) {
        var dx = e.clientX - prev[0], dy = e.clientY - prev[1]; dragMoved += Math.abs(dx) + Math.abs(dy);
        if (dragMoved > 4) { state.panX += dx; state.panY += dy; canvas.classList.add('drag'); }
      } else if (ptrs.size === 2) {
        var p = Array.from(ptrs.values()), d = Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]);
        if (lastPinch) zoomBy(d / lastPinch, (p[0][0] + p[1][0]) / 2 - rect.left, (p[0][1] + p[1][1]) / 2 - rect.top);
        lastPinch = d; dragMoved = 99;
      }
    } else {
      var h = pick(sx, sy); state.hover = h; canvas.classList.toggle('hover', h >= 0);
    }
  });
  function endPtr(e) {
    var rect = canvas.getBoundingClientRect();
    if (ptrs.has(e.pointerId) && ptrs.size === 1 && dragMoved <= 4 && e.type === 'pointerup') {
      var cx = e.clientX - rect.left, cy = e.clientY - rect.top, cc = state.cache;
      if (cc && cc.gnome) {
        var gx = cc.gnome[0] * state.zoom + state.panX, gy = cc.gnome[1] * state.zoom + state.panY;
        if (Math.abs(cx - gx) < 3 * HW * state.zoom && cy > gy - 26 && cy < gy + 9 * CH * state.zoom) { openHost(); ptrs.delete(e.pointerId); lastPinch = 0; canvas.classList.remove('drag'); return; }
      }
      var sr = state.signRect;
      if (!state.scene && sr && cx >= sr.x && cx <= sr.x + sr.w && cy >= sr.y && cy <= sr.y + sr.h) { openBuild(); ptrs.delete(e.pointerId); lastPinch = 0; canvas.classList.remove('drag'); return; }
      var h = pick(cx, cy);
      select(h, false);
    }
    ptrs.delete(e.pointerId); lastPinch = 0; canvas.classList.remove('drag');
  }
  canvas.addEventListener('pointerup', endPtr); canvas.addEventListener('pointercancel', endPtr);
  canvas.addEventListener('pointerleave', function () { state.hover = -1; canvas.classList.remove('hover'); });
  canvas.addEventListener('wheel', function (e) {
    e.preventDefault(); var rect = canvas.getBoundingClientRect();
    zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - rect.left, e.clientY - rect.top);
  }, { passive: false });
  window.addEventListener('keydown', function (e) {
    if (e.target && e.target.tagName === 'INPUT') return;
    if (e.key === 'q' || e.key === 'Q' || e.key === 'ArrowLeft') setView(state.view - 1);
    else if (e.key === 'e' || e.key === 'E' || e.key === 'ArrowRight') setView(state.view + 1);
    else if (e.key === '+' || e.key === '=') zoomBy(1.2); else if (e.key === '-') zoomBy(1 / 1.2);
    else if (e.key === 't' || e.key === 'T') toggleTod();
  });
  function toggleTod() {
    state.night = !state.night; var b = document.getElementById('tod');
    b.textContent = state.night ? 'Dusk' : 'Day'; b.setAttribute('aria-pressed', String(!state.night)); buildCache();
  }
  document.getElementById('rot-l').addEventListener('click', function () { setView(state.view - 1); });
  document.getElementById('rot-r').addEventListener('click', function () { setView(state.view + 1); });
  document.getElementById('zoom-in').addEventListener('click', function () { zoomBy(1.25); });
  document.getElementById('zoom-out').addEventListener('click', function () { zoomBy(1 / 1.25); });
  document.getElementById('tod').addEventListener('click', toggleTod);
  document.getElementById('btn-panel').addEventListener('click', function () {
    state.panelOpen = !state.panelOpen; if (!state.panelOpen && state.sel >= 0) state.sel = -1; renderList(); renderPanel();
    this.classList.toggle('on', state.panelOpen);
  });
  if (window.innerWidth >= 1400) document.getElementById('rooms').classList.add('open');
  document.getElementById('btn-list').addEventListener('click', function () { document.getElementById('rooms').classList.toggle('open'); });
  window.addEventListener('resize', function () { resize(); fit(); });



  // ------------------------------------------------ adventurer: key, signing, actions
  // The player's key is created or imported in the browser (wallet.js). No wallet
  // extension is needed, so it works on phones and tablets. The recovery phrase
  // stays in this tab unless the player ticks "remember on this device".
  var me = { addr: '', balance: null, joined: null, name: '' };
  var tx = { busy: false, last: null };
  var ls = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) { /* private mode */ } }
  };
  var pageCache = {}, draftMnemonic = '';
  function haveWallet() { return !!window.TCWallet; }
  function gnot(u) { return u === null || u === undefined ? '?' : (u / 1e6).toFixed(2); }
  function isLive() { return state.source === 'live'; }

  function hostSpeech() {
    if (!isLive()) return 'You are looking at demo data. Open the live village to play with real realms.';
    if (!haveWallet()) return 'This page could not load its wallet. Reload it, or use gnokey from a terminal.';
    if (!me.addr) return 'Welcome, adventurer! Create a key below. It takes one tap and needs no wallet app.';
    if (me.balance === 0) return 'Your key has no GNOT yet. Use the faucet, then come back and refresh.';
    if (!state.passId) return 'Claim your Wristband pass. It opens the gated doors for 24 hours.';
    return 'Your wristband is ready. Visit a building, check in, or try the Vault.';
  }
  function hostBubble() {
    if (!isLive()) return 'Gnome host · demo data';
    if (!haveWallet()) return 'Gnome host';
    if (!me.addr) return 'Tap me to start';
    if (me.balance === 0) return 'Fund your key';
    if (!state.passId) return 'Claim your wristband';
    return 'Wristband ready';
  }
  function refreshHost() {
    state.hostLine = state.scene ? 'Gnome host' : hostBubble();
    var b = document.getElementById('btn-key');
    b.textContent = me.addr ? short(me.addr) + ' · ' + gnot(me.balance) + ' GNOT' : 'Connect key';
    b.classList.toggle('on', !!me.addr);
  }
  // Tapping the "+ Build here" label opens the adventurer panel with the build form expanded.
  function openBuild() {
    if (state.scene) return;
    openHost();
    var d = document.querySelector('#panel details.build, details.build');
    if (d) { d.open = true; setTimeout(function () { d.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 60); }
  }
  function openHost() {
    if (state.scene) return;
    state.sel = -1; state.panelOpen = true; document.getElementById('btn-panel').classList.add('on');
    renderList(); renderPanel();
    if (state.cache && state.cache.gnome) animateTo(state.cache.gnome[0], state.cache.gnome[1] + 40, Math.max(state.zoom, state.baseZoom * 1.7));
  }

  function refreshBalance() {
    if (!me.addr) return Promise.resolve();
    return window.TCWallet.balance(CFG.rpc).then(function (b) { me.balance = b; }, function () { me.balance = null; }).then(function () { refreshHost(); });
  }
  function checkJoined() {
    if (!me.addr || !isLive()) { me.joined = null; me.name = ''; return Promise.resolve(); }
    var who = me.addr;
    return qrender(CFG.commonsPath, 'adventurer/' + who).then(function (txt) {
      if (who !== me.addr) return;
      txt = String(txt || '');
      me.joined = txt.indexOf('Adventurer not found') < 0 && txt.indexOf(who) >= 0;
      var m = /^#\s+(.+)$/m.exec(txt); me.name = me.joined && m ? m[1].trim() : '';
    }, function () { /* keep the last known value */ }).then(function () { renderPanel(); });
  }
  function reloadDoors() {
    if (!state.passId) return Promise.resolve();
    return checkPass(state.rooms, state.passId, state.source).then(function (res) { state.doors = res; rebuildWorld(); renderList(); renderPanel(); });
  }
  function useKey(mnemonic, remember) {
    return window.TCWallet.open(mnemonic, CFG.rpc).then(function (a) {
      me.addr = a; draftMnemonic = '';
      if (remember) ls.set('tc.mn', mnemonic); else ls.del('tc.mn');
      var p = ls.get('tc.pass.' + a); if (p) state.passId = p;
      refreshHost(); renderPanel();
      return refreshBalance().then(function () { refreshHost(); renderPanel(); checkJoined(); return reloadDoors(); });
    });
  }
  function forgetKey() {
    window.TCWallet.forget(); ls.del('tc.mn'); me.addr = ''; me.balance = null; me.joined = null; me.name = ''; state.passId = ''; state.doors = {}; tx.last = null;
    rebuildWorld(); renderList(); refreshHost(); renderPanel();
  }
  function reloadRooms() {
    return loadRooms().then(function (res) {
      state.rooms = hubFirst(res.rooms); state.source = res.source;
      return loadModels(state.rooms, res.source);
    }).then(function () { rebuildWorld(); renderList(); renderPanel(); });
  }

  // one signed call at a time; the result stays visible in the panel
  function runTx(label, pkg, fn, args, after) {
    if (!me.addr) { toast('Connect a key first'); openHost(); return; }
    if (tx.busy) return;
    tx.busy = true; tx.last = { label: label, st: 'pending' }; renderPanel();
    window.TCWallet.call(pkg, fn, args).then(function (r) {
      tx.last = { label: label, st: 'ok', hash: r.hash, height: r.height, data: r.data };
      return after ? after(r) : null;
    }).catch(function (e) {
      tx.last = { label: label, st: 'err', msg: String((e && e.message) || e).slice(0, 260) };
    }).then(function () { tx.busy = false; renderPanel(); refreshBalance(); if (fn === 'Join') checkJoined(); });
  }
  function claimPass() {
    runTx('Claim Wristband pass', CFG.propforgePath, 'ClaimDefault', [], function (r) {
      var m = /wb-\d{6}/.exec(r.data || '');
      if (m) { state.passId = m[0]; ls.set('tc.pass.' + me.addr, m[0]); refreshHost(); return reloadDoors(); }
      toast('Claimed. Type the pass ID from the Propforge band page into "Check a pass".');
    });
  }

  function btn(label, fn, cls) {
    var b = el('button', 'btn' + (cls ? ' ' + cls : ''), label); b.type = 'button'; b.disabled = tx.busy;
    b.addEventListener('click', fn); return b;
  }
  function actionsBox(r) {
    var box = el('div', 'actions');
    if (!isLive()) { box.appendChild(el('p', 'hint', 'Demo data. Open the live village to check in and enter rooms.')); return box; }
    if (!me.addr) { box.appendChild(btn('Connect a key to act', openHost, 'primary')); return box; }
    if (r.gated) {
      if (!state.passId) box.appendChild(btn('Claim a Wristband first', claimPass, 'primary'));
      else box.appendChild(btn('Enter with ' + state.passId, function () {
        runTx('Enter ' + r.name, r.path, 'Enter', [state.passId], function () { delete pageCache[r.id]; });
      }, 'primary'));
    } else {
      box.appendChild(btn('Check in', function () {
        runTx('Check in at ' + r.name, r.path, 'CheckIn', [], function () { delete pageCache[r.id]; });
      }, 'primary'));
    }
    return box;
  }
  function txBox() {
    var t = tx.last, box = el('div', 'txbox');
    if (!t) return box;
    box.className += ' ' + t.st;
    if (t.st === 'pending') box.textContent = 'Signing ' + t.label + ' and waiting for the block…';
    else if (t.st === 'ok') {
      box.appendChild(el('div', '', '✓ ' + t.label + ' · block ' + t.height));
      if (t.hash) box.appendChild(el('div', 'mono', 'tx ' + t.hash));
    } else { box.appendChild(el('div', '', '✗ ' + t.label)); box.appendChild(el('div', 'mono', t.msg)); }
    return box;
  }

  // tiny, safe Markdown view of a realm's Render() page (textContent only)
  function mdInline(text, parent) {
    var re = /\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`|\*\*([^*]+)\*\*/g, last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
      if (m[1] !== undefined) {
        var u = m[2], href = /^https:\/\//.test(u) ? u : (u.charAt(0) === '/' ? gnowebUrl(u.slice(1)) : '');
        if (href) { var a = el('a', '', m[1]); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; parent.appendChild(a); }
        else parent.appendChild(document.createTextNode(m[1]));
      } else if (m[3] !== undefined) parent.appendChild(el('code', '', m[3]));
      else parent.appendChild(el('strong', '', m[4]));
      last = re.lastIndex;
    }
    if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
  }
  function mdRender(txt, root) {
    var lines = String(txt).split('\n'), i = 0, ul = null, tbl = null, code = null;
    function closeLists() { ul = null; tbl = null; }
    for (; i < lines.length; i++) {
      var ln = lines[i];
      if (/^```/.test(ln)) { if (code) { root.appendChild(code); code = null; } else { code = el('pre'); closeLists(); } continue; }
      if (code) { code.textContent += (code.textContent ? '\n' : '') + ln; continue; }
      if (!ln.trim()) { closeLists(); continue; }
      var h = /^(#{1,3})\s+(.*)$/.exec(ln);
      if (h) { closeLists(); var he = el('h5'); mdInline(h[2], he); root.appendChild(he); continue; }
      if (/^\s*[-*]\s+/.test(ln)) {
        if (!ul) { ul = el('ul'); root.appendChild(ul); }
        var li = el('li'); mdInline(ln.replace(/^\s*[-*]\s+/, ''), li); ul.appendChild(li); continue;
      }
      if (/^\s*\|/.test(ln)) {
        if (/^\s*\|[\s:|-]+\|\s*$/.test(ln)) continue;
        if (!tbl) { tbl = el('table'); root.appendChild(tbl); tbl.dataset.head = '1'; }
        var tr = el('tr'), cells = ln.trim().replace(/^\||\|$/g, '').split('|');
        cells.forEach(function (c) { var td = el(tbl.dataset.head === '1' ? 'th' : 'td'); mdInline(c.trim(), td); tr.appendChild(td); });
        tbl.dataset.head = '0'; tbl.appendChild(tr); continue;
      }
      closeLists();
      var p = el('p'); mdInline(ln, p); root.appendChild(p);
    }
  }
  function pageBox(r) {
    var wrap = el('div', 'page'), body = el('div', 'md');
    wrap.appendChild(el('h4', '', 'On-chain page (live Render)'));
    wrap.appendChild(body);
    if (!isLive()) { body.textContent = 'Demo data. The live village shows this realm’s Render() page here.'; return wrap; }
    if (pageCache[r.id]) { mdRender(pageCache[r.id], body); return wrap; }
    body.textContent = 'Loading…';
    qrender(r.path, '').then(function (t) {
      pageCache[r.id] = t;
      if (state.rooms[state.sel] === r) { body.textContent = ''; mdRender(t, body); }
    }, function (e) { body.textContent = 'Could not load this page: ' + e.message; });
    return wrap;
  }

  function keyBox() {
    var box = el('div', 'keybox');
    box.appendChild(el('h4', '', 'Your adventurer'));
    if (!haveWallet()) { box.appendChild(el('p', 'hint', 'The wallet script did not load, so signing is off. You can still look around.')); return box; }
    if (me.addr) {
      box.appendChild(dl([['Address', me.addr], ['Balance', gnot(me.balance) + ' GNOT']]));
      var row = el('div', 'row');
      row.appendChild(btn('Refresh', function () { refreshBalance().then(renderPanel); }));
      var f = el('a', 'btn', 'Faucet'); f.href = 'https://faucet.onyx.testnets.gno.land'; f.target = '_blank'; f.rel = 'noopener noreferrer'; row.appendChild(f);
      row.appendChild(btn('Forget key', forgetKey));
      box.appendChild(row);
      box.appendChild(el('p', 'hint', 'Send test GNOT to this address from the faucet. Use a throwaway key, never one that holds real funds.'));
      return box;
    }
    box.appendChild(el('p', 'hint', 'No wallet app needed. Create a key here or paste your recovery phrase. Testnet only: use a throwaway key.'));
    if (draftMnemonic) {
      box.appendChild(el('p', 'warn', 'Write these 24 words down. They are shown once and are the only way back to this key.'));
      box.appendChild(el('pre', 'phrase', draftMnemonic));
      var rm = el('label', 'check'); var cb = el('input'); cb.type = 'checkbox'; rm.appendChild(cb); rm.appendChild(document.createTextNode(' Remember this key on this device')); box.appendChild(rm);
      box.appendChild(btn('I saved it, use this key', function () {
        useKey(draftMnemonic, cb.checked).catch(function (e) { toast('Could not open key: ' + e.message); });
      }, 'primary'));
      return box;
    }
    box.appendChild(btn('Create a new key', function () { draftMnemonic = window.TCWallet.newMnemonic(); renderPanel(); }, 'primary'));
    var ta = el('textarea'); ta.rows = 2; ta.placeholder = 'or paste your 12 or 24 word recovery phrase'; ta.setAttribute('aria-label', 'Recovery phrase');
    ta.autocomplete = 'off'; ta.spellcheck = false; ta.autocapitalize = 'off';
    box.appendChild(ta);
    var rm2 = el('label', 'check'); var cb2 = el('input'); cb2.type = 'checkbox'; rm2.appendChild(cb2); rm2.appendChild(document.createTextNode(' Remember on this device')); box.appendChild(rm2);
    box.appendChild(btn('Use this phrase', function () {
      var m = ta.value.trim();
      if (!window.TCWallet.validMnemonic(m)) { toast('That is not a valid recovery phrase'); return; }
      useKey(m, cb2.checked).catch(function (e) { toast('Could not open key: ' + e.message); });
    }));
    return box;
  }
  function journeyBox() {
    var box = el('div', 'journey');
    box.appendChild(el('h4', '', 'Your journey'));
    var steps = [
      [!!me.addr, '1. Connect a key', null],
      [!!state.passId, '2. Claim a Wristband pass' + (state.passId ? ' (' + state.passId + ')' : ''), me.addr && isLive() && !state.passId ? ['Claim', claimPass] : null],
      [me.joined === true, '3. Join the village' + (me.joined === true && me.name ? ' (' + me.name + ')' : ''), me.addr && isLive() && me.joined !== true ? ['Join', joinVillage] : null],
      [false, '4. Tap a building: check in, or enter the Vault', null]
    ];
    steps.forEach(function (st) {
      var row = el('div', 'step' + (st[0] ? ' done' : ''));
      row.appendChild(el('span', '', (st[0] ? '✓ ' : '○ ') + st[1].replace(/^\d\. /, '')));
      if (st[2]) row.appendChild(btn(st[2][0], st[2][1]));
      box.appendChild(row);
    });
    return box;
  }
  function joinVillage() {
    var nm = window.prompt('Name your adventurer (shown on the village roll)', ls.get('tc.name') || 'Gnome Builder');
    if (!nm || !nm.trim()) return;
    nm = nm.trim().slice(0, 24); ls.set('tc.name', nm);
    runTx('Join the village as ' + nm, CFG.commonsPath, 'Join', [nm]);
  }
  function buildBox() {
    var det = el('details', 'build'); det.appendChild(el('summary', '', 'Build here: list your own room'));
    if (!isLive()) { det.appendChild(el('p', 'hint', 'Needs the live village.')); return det; }
    if (!me.addr) { det.appendChild(el('p', 'hint', 'Connect a key first.')); return det; }
    var f = {};
    function field(id, ph, max) { var i = el('input'); i.type = 'text'; i.placeholder = ph; i.maxLength = max; i.setAttribute('aria-label', ph); f[id] = i; det.appendChild(i); }
    field('id', 'room id, e.g. library', 24); field('name', 'name, e.g. The Library', 40);
    field('desc', 'one line (100 characters max)', 100); field('path', 'realm path, e.g. gno.land/r/you/library', 120);
    var sel = el('select'); sel.setAttribute('aria-label', 'Theme');
    Object.keys(THEME_COLORS).forEach(function (t) { var o = el('option', '', t); o.value = t; sel.appendChild(o); });
    det.appendChild(sel);
    var gl = el('label', 'check'), gc = el('input'); gc.type = 'checkbox'; gl.appendChild(gc); gl.appendChild(document.createTextNode(' Needs a Wristband pass')); det.appendChild(gl);
    det.appendChild(btn('List my room', function () {
      var id = f.id.value.trim().toLowerCase();
      if (!/^[a-z0-9-]{2,24}$/.test(id) || !f.name.value.trim() || !f.path.value.trim()) { toast('Fill in id, name and realm path'); return; }
      var layout = 'theme=' + sel.value + ';props=table,banner;actions=' + (gc.checked ? 'reward' : 'checkin');
      runTx('List ' + f.name.value.trim(), CFG.commonsPath, 'Register',
        [id, f.name.value.trim(), f.desc.value.trim().slice(0, 100), f.path.value.trim(), gc.checked ? 'gated,pass' : 'open', gc.checked ? 'true' : 'false', layout],
        function () { return reloadRooms(); });
    }, 'primary'));
    return det;
  }
  document.getElementById('btn-key').addEventListener('click', openHost);
  function hubFirst(rooms) {
    var i = rooms.findIndex(function (r) { return r.id === 'tavern'; });
    if (i > 0) { rooms = rooms.slice(); rooms.unshift(rooms.splice(i, 1)[0]); }
    return rooms;
  }

  var TCInt = window.TCInterior ? window.TCInterior({
    state: state, el: el, N: N, GY: GY, P: P, hex: hex, h3: h3, HATS: HATS, parseLayout: parseLayout, modelFor: modelFor, Voxel: Voxel,
    blockDef: blockDef, shade2: function (c, f) { return [c[0] * f | 0, c[1] * f | 0, c[2] * f | 0]; }, short: short, qrender: qrender,
    isLive: isLive, me: me, tx: tx, pageCache: pageCache, runTx: runTx, btn: btn, claimPass: claimPass, keyBox: keyBox, txBox: txBox,
    mdRender: mdRender, gnowebUrl: gnowebUrl, toast: toast, buildCache: buildCache, fit: fit, renderPanel: renderPanel, renderList: renderList,
    rebuildWorld: rebuildWorld, refreshHost: refreshHost, W: function () { return W; }, H: function () { return H; }
  }) : { enter: function () {}, exit: function () {}, panel: function () {}, villageDirty: function () {} };

  // ------------------------------------------------------- gnome legend
  // A small isometric render of the npc_gnome model in its three wristband
  // states, so the gnomes are easy to spot even when the village is busy.
  function gShade(c, f) { return 'rgb(' + Math.round(c[0] * f) + ',' + Math.round(c[1] * f) + ',' + Math.round(c[2] * f) + ')'; }
  function drawGnomeSprite(cv, band, hat) {
    var m = modelFor('npc_gnome', { band: band, hat: hat, coat: 'wool_blue' });
    if (!m) return false;
    var blocks = Voxel.build(m.model, m.over).blocks, S = 15, W = cv.width, H = cv.height, g = cv.getContext('2d');
    g.clearRect(0, 0, W, H);
    blocks.sort(function (a, b) { return (a.x + a.z + a.y * 0.01) - (b.x + b.z + b.y * 0.01) || a.y - b.y; });
    blocks.forEach(function (bk) {
      var d = blockDef(bk.b); if (!d) return;
      var px = W / 2 + (bk.x - bk.z) * S, py = H - 14 - (bk.x + bk.z) * S * 0.5 - bk.y * S * 1.0;
      g.fillStyle = gShade(d.c, 1.0);
      g.beginPath(); g.moveTo(px, py - S); g.lineTo(px + S, py - S * 0.5); g.lineTo(px, py); g.lineTo(px - S, py - S * 0.5); g.closePath(); g.fill();
      g.fillStyle = gShade(d.c, 0.78);
      g.beginPath(); g.moveTo(px - S, py - S * 0.5); g.lineTo(px, py); g.lineTo(px, py + S); g.lineTo(px - S, py + S * 0.5); g.closePath(); g.fill();
      g.fillStyle = gShade(d.c, 0.6);
      g.beginPath(); g.moveTo(px + S, py - S * 0.5); g.lineTo(px, py); g.lineTo(px, py + S); g.lineTo(px + S, py + S * 0.5); g.closePath(); g.fill();
    });
    return true;
  }
  function renderGnomeLegend() {
    var host = document.getElementById('gn'); if (!host) return;
    host.textContent = '';
    [['beacon', 'wool_red', 'unknown', '#f2b84b'], ['lamp_green', 'wool_blue', 'pass opens', '#5fd38a'], ['lamp_red', 'wool_purple', 'closed', '#ec6a6a']].forEach(function (s) {
      var fig = document.createElement('figure'), cv = document.createElement('canvas'), cap = document.createElement('figcaption');
      cv.width = 120; cv.height = 150; cap.textContent = s[2]; cap.style.color = s[3];
      if (drawGnomeSprite(cv, s[0], s[1])) { fig.appendChild(cv); fig.appendChild(cap); host.appendChild(fig); }
    });
  }
  var legendEl = document.getElementById('legend');
  legendEl.classList.add('hide', 'mobile-hide');
  document.getElementById('btn-gnome').addEventListener('click', function () {
    legendEl.classList.toggle('hide'); legendEl.classList.toggle('mobile-hide');
  });

  // ------------------------------------------------------------------- start
  resize();
  loadRooms().then(function (res) {
    state.rooms = hubFirst(res.rooms); state.source = res.source;
    elStatus.textContent = res.source === 'live' ? 'LIVE · ' + CFG.commonsPath : res.source === 'file' ? 'SNAPSHOT · rooms.json' : 'DEMO DATA';
    elStatus.className = 'chip ' + (res.source === 'live' ? 'live' : 'demo');
    if (res.source === 'demo' && res.why && CFG.mode !== 'demo') toast('Using demo rooms (' + res.why + ')');
    return loadModels(state.rooms, res.source).then(function (ml) {
      state.models = ml;
      elStatus.textContent += ' · models: ' + (ml.chain ? 'Propforge' : 'bundled seed');
    });
  }).then(function () {
    rebuildWorld(); fit(); renderList(); renderGnomeLegend(); refreshHost();
    var savedKey = ls.get('tc.mn');
    if (savedKey && haveWallet()) useKey(savedKey, true).catch(function () { ls.del('tc.mn'); });
    var want = qs.get('room'), idx = state.rooms.findIndex(function (r) { return r.id === want; });
    if (idx >= 0) select(idx, false); else renderPanel();
    if (qs.get('view')) setView(parseInt(qs.get('view'), 10) || 0);
    if (qs.get('dusk') !== '1') toggleTod();   // daylight by default: easier to read. ?dusk=1 for the night look
    requestAnimationFrame(drawFrame);
  }).catch(function (e) {
    elStatus.textContent = 'ERROR'; elStatus.className = 'chip';
    elPanel.textContent = ''; elPanel.appendChild(el('p', '', 'Could not load rooms: ' + e.message));
  });
})();
