/* Tavern Commons room interiors.
 *
 * Tap a building, press "Enter room", and the village is replaced by one
 * themed room: the gnome host, who is here, the message board, the quest and the
 * actions that call the room's realm on chain. Furniture and gnomes are
 * Propforge models, scaled up for the inside view. The interior reads the room
 * through its own pages:
 *
 *   json/state      the whole room   (rooms that follow the Grand Tavern template)
 *   me/<address>    this visitor's progress
 *   <empty path>    the markdown page (any room; used as a fallback)
 *
 * A room without json/state still gets a scene, a host, a visitor list read from
 * its page, and the actions its layout declares. Everything from the chain is
 * written to the DOM with textContent.
 */
'use strict';
window.TCInterior = function (A) {
  var state = A.state, el = A.el, N = A.N, GY = A.GY, P = A.P, hex = A.hex, h3 = A.h3;
  var cur = null;                 // the open scene, or null in the village
  var camKeep = null;             // zoom/pan to restore on exit
  var demoStore = {};

  var css = document.createElement('style');
  css.textContent =
    '#panel .who{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0}' +
    '#panel .who span{font:11.5px var(--mono);padding:2px 7px;border-radius:10px;background:#0b1024;border:1px solid var(--line);color:var(--dim)}' +
    '#panel .who span.me{border-color:var(--gold);color:var(--gold)}' +
    '#panel .quest{border:1px solid var(--line);border-radius:8px;padding:8px 10px;background:#141b3d}' +
    '#panel .quest b{color:var(--gold)}#panel .quest .st{margin:4px 0;font-size:12.5px;color:var(--dim)}#panel .quest .st.done{color:var(--green)}' +
    '#panel ul.board{list-style:none;margin:4px 0;padding:0}#panel ul.board li{font-size:12.5px;padding:5px 8px;margin:3px 0;background:#f4ecc8;color:#2a2210;border-radius:3px}' +
    '#panel ul.board li small{color:#7a6a3a;font:10.5px var(--mono)}' +
    '#panel .note{display:flex;gap:6px;margin:6px 0}#panel .note input{flex:1;min-width:0}' +
    '#panel .acts{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}' +
    '#panel .inv{display:flex;gap:6px;flex-wrap:wrap}#panel .inv span{padding:3px 8px;border-radius:6px;background:#2a2210;border:1px solid var(--gold);color:var(--gold);font-size:12px}' +
    '#panel .sub{color:var(--dim);font-size:12px;margin:2px 0}';
  document.head.appendChild(css);

  // ------------------------------------------------------------------ data
  var DEMO_ADDRS = ['g1gnomea0000000000000000000000000tavern', 'g1gnomeb0000000000000000000000000tavern', 'g1gnomec0000000000000000000000000tavern', 'g1gnomed0000000000000000000000000tavern'];
  function demoData(room) {
    var d = demoStore[room.id];
    if (!d) {
      d = demoStore[room.id] = {
        state: {
          room: room.id, name: room.name, greeting: room.gated ? 'Pass please! Wristband holders only.' : 'Welcome, traveller! Sit down, check in and read the board.',
          quest: { title: "The Innkeeper's Request", text: 'Check in, then pin one friendly note to the board. Come back for your reward.', reward: { id: 'banner', name: 'Tavern Banner', model: 'prop_banner' } },
          visitorCount: 4, visitors: DEMO_ADDRS.map(function (a, i) { return { addr: a, at: 1700000000 + i }; }),
          board: [{ addr: DEMO_ADDRS[1], text: 'Best ale on the whole chain.', at: 1 }, { addr: DEMO_ADDRS[0], text: 'Looking for a Propforge model partner!', at: 0 }]
        },
        me: { addr: 'you', checkedIn: false, notes: 0, claimed: false, items: [] }, page: '', rich: true, demo: true
      };
    }
    return d;
  }

  function addrsIn(text) {
    var out = [], seen = {}, re = /g1[a-z0-9]{38}/g, m;
    while ((m = re.exec(text)) && out.length < 8) if (!seen[m[0]]) { seen[m[0]] = 1; out.push({ addr: m[0], at: 0 }); }
    return out;
  }

  function loadData(room) {
    if (!A.isLive()) return Promise.resolve(demoData(room));
    var addr = A.me.addr;
    var pState = A.qrender(room.path, 'json/state').then(function (t) {
      var j = JSON.parse(t); if (!j || typeof j.room !== 'string') throw new Error('no state'); return j;
    }).catch(function () { return null; });
    var pMe = addr ? A.qrender(room.path, 'me/' + addr).then(JSON.parse).catch(function () { return null; }) : Promise.resolve(null);
    var pPage = A.qrender(room.path, '').catch(function () { return ''; });
    return Promise.all([pState, pMe, pPage]).then(function (r) {
      var st = r[0], me = r[1], page = r[2], rich = !!st;
      if (!st) st = { room: room.id, name: room.name, greeting: room.description, quest: null, visitors: addrsIn(page), board: [], visitorCount: addrsIn(page).length };
      if (!me) me = { addr: addr, checkedIn: !!addr && st.visitors.some(function (v) { return v.addr === addr; }), notes: 0, claimed: false, items: [] };
      return { state: st, me: me, page: page, rich: rich, demo: false };
    });
  }

  // ----------------------------------------------------------------- scene
  var PAL = {
    tavern: { floor: ['#8a6a45', '#7d5f3d'], wall: '#7a6850', trim: '#4a3820', rug: '#8a3a32' },
    library: { floor: ['#6e4d3a', '#62432f'], wall: '#7a4a3c', trim: '#3d2a20', rug: '#3f5f8a' },
    arena: { floor: ['#cfc592', '#c2b784'], wall: '#9a9a8f', trim: '#6a6a6a', rug: '#8a3a32' },
    study: { floor: ['#4e3f6e', '#46385f'], wall: '#5a4a80', trim: '#2f2547', rug: '#3a9a8c' },
    vault: { floor: ['#4b4b52', '#44444b'], wall: '#5a5a62', trim: '#2b2b30', rug: '#8a3a32' },
    market: { floor: ['#8a6a45', '#7d5f3d'], wall: '#8a3a32', trim: '#4a2420', rug: '#cfa23a' }
  };
  // footprint scale (x, y, z) of each prop when drawn inside a room
  var SCALE = { table: [6, 3, 3], bookshelf: [3, 3, 2], globe: [2, 2, 2], fireplace: [4, 2, 2], chest: [3, 2, 2], anvil: [2, 2, 2], dice_table: [3, 2, 3], banner: [1, 2, 1] };
  var SLOTS = [[2, 1], [9, 1], [17, 1], [1, 15], [14, 1]];
  var VSLOTS = [[11, 13], [6, 12], [17, 12], [19, 6], [5, 6]];
  var X0 = 5, Z0 = 7, DX = 24, DZ = 18, WH = 7;

  function hatFor(addr) { var s = 0; for (var i = 0; i < addr.length; i++) s = (s * 31 + addr.charCodeAt(i)) | 0; return A.HATS[Math.abs(s) % A.HATS.length]; }

  function buildScene(sc) {
    var room = sc.room, lay = A.parseLayout(room.layout), pal = PAL[lay.theme] || PAL.tavern, data = sc.data, st = data.state, me = data.me;
    var cells = new Map(), world = { cells: cells, emitters: [], lamps: [], anchors: {}, rooms: [], plots: [], signAnchor: null, maxY: {}, labels: [], gnomeAnchor: null };
    function key(x, y, z) { return (y * N + z) * N + x; }
    function put(x, y, z, col, e) {
      if (x < 0 || z < 0 || x >= N || z >= N || y < 0 || y > 15) return;
      cells.set(key(x, y, z), { x: x, y: y, z: z, c: col, e: !!e, room: -1, kind: '' });
      if (e) world.lamps.push([x, y, z]);
    }
    function rel(rx, rz) { return [X0 + rx, Z0 + rz]; }
    var floorA = hex(pal.floor[0]), floorB = hex(pal.floor[1]), wall = hex(pal.wall), trim = hex(pal.trim), rug = hex(pal.rug);

    // floor, with a rug in the middle
    for (var rx = 0; rx < DX; rx++) for (var rz = 0; rz < DZ; rz++) {
      var w = rel(rx, rz), inRug = rx >= 6 && rx <= 18 && rz >= 6 && rz <= 15, edge = inRug && (rx === 6 || rx === 18 || rz === 6 || rz === 15);
      put(w[0], 0, w[1], trim);
      put(w[0], GY, w[1], inRug ? (edge ? A.shade2(rug, 0.8) : rug) : ((rx + rz) % 2 ? floorA : floorB));
    }
    // two back walls, trimmed, with a window and a door
    for (var wy = 1; wy <= WH; wy++) {
      for (var a = 0; a < DX; a++) {
        var wz = rel(a, 0), glass = wy >= 3 && wy <= 5 && a >= 13 && a <= 15, door = a >= 20 && a <= 21 && wy <= 5;
        put(wz[0], GY + wy, wz[1], glass ? hex('#9ec3e0') : door ? (wy === 3 && a === 20 ? P.gold : P.darkwood) : (wy === 1 || wy === WH ? trim : wall));
      }
      for (var b = 1; b < DZ; b++) {
        var wx = rel(0, b), glass2 = wy >= 3 && wy <= 5 && b >= 12 && b <= 14;
        put(wx[0], GY + wy, wx[1], glass2 ? hex('#9ec3e0') : (wy === 1 || wy === WH ? trim : wall));
      }
    }
    var dl = rel(20, 0); world.labels.push({ x: dl[0], y: GY + 7, z: dl[1] + 1, t: 'Exit', k: 'dim' });

    // props from the room's layout, drawn as scaled Propforge models
    function stamp(ref, extra, wx0, wz0, sx, sy, sz) {
      var m = A.modelFor(ref, extra); if (!m) return false;
      A.Voxel.build(m.model, m.over).blocks.forEach(function (bk) {
        var d = A.blockDef(bk.b); if (!d || bk.y === 0) return;
        for (var ix = 0; ix < sx; ix++) for (var iy = 0; iy < sy; iy++) for (var iz = 0; iz < sz; iz++) {
          put(wx0 + bk.x * sx + ix, GY + 1 + (bk.y - 1) * sy + iy, wz0 + bk.z * sz + iz, d.c, d.e);
        }
      });
      return true;
    }
    var slot = 0;
    lay.props.slice(0, 5).forEach(function (pn) {
      var base = String(pn).split('@')[0].replace(/^prop_/, ''), sc3 = SCALE[base] || [2, 2, 2], extra = base === 'bookshelf' ? { h: 3 } : base === 'banner' ? { h: 2 } : null, pos;
      if (base === 'table') pos = rel(9, 9);
      else { var s = SLOTS[slot++ % SLOTS.length]; pos = rel(s[0], s[1]); }
      if (base === 'fireplace') {
        // a stone hearth with a glowing fire (colours of prop_fireplace: stone + lamp)
        for (var fx = 0; fx < 4; fx++) for (var fy = 1; fy <= 5; fy++) for (var fz = 0; fz < 2; fz++) {
          if (fy <= 2 && fx >= 1 && fx <= 2) { if (fy === 1) put(pos[0] + fx, GY + 1, pos[1] + fz, P.lamp, true); continue; }
          put(pos[0] + fx, GY + fy, pos[1] + fz, P.stone);
        }
        world.emitters.push([pos[0] + 1, GY + 6, pos[1]]);
        return;
      }
      if (!stamp(/@/.test(pn) ? pn : 'prop_' + pn, extra, pos[0], pos[1], sc3[0], sc3[1], sc3[2])) stamp('prop_table', null, pos[0], pos[1], 2, 2, 2);
    });

    // message board on the left wall: one paper per note
    var bz = rel(1, 5), bx = bz[0], bzz = bz[1];
    if (data.rich) for (var k = 0; k < 7; k++) for (var h = 3; h <= 5; h++) put(bx, GY + h, bzz + k, h === 3 || h === 5 || k === 0 || k === 6 ? P.darkwood : P.plank);
    var notes = (st.board || []).length;
    for (var n = 0; n < Math.min(notes, 5); n++) put(bx, GY + 4, bzz + 1 + n, n % 2 ? hex('#f4ecc8') : hex('#e8dca0'));
    if (data.rich) world.labels.push({ x: bx, y: GY + 6.2, z: bzz + 3, t: 'Board · ' + notes, k: 'dim' });

    // the host stands behind the counter
    var hs = rel(10, 4), m0 = A.modelFor('npc_gnome', { hat: 'wool_green', coat: 'wool_red', band: 'beacon' });
    function gnome(wx0, wz0, extra) {
      var m = A.modelFor('npc_gnome', extra); if (!m) return;
      A.Voxel.build(m.model, m.over).blocks.forEach(function (bk) {
        var d = A.blockDef(bk.b); if (!d || bk.y === 0) return; put(wx0 + bk.x, GY + bk.y, wz0 + bk.z, d.c, d.e);
      });
    }
    if (m0) gnome(hs[0], hs[1], { hat: 'wool_green', coat: 'wool_red', band: 'beacon' });
    world.gnomeAnchor = { x: hs[0] + 1, y: GY + 9, z: hs[1] + 1 };

    // who is here: the newest visitors, standing around the room. You are shown first.
    var vis = (st.visitors || []).slice(), youAddr = A.me.addr || (me && me.addr) || '';
    var mineIdx = vis.findIndex(function (v) { return v.addr === youAddr || (data.demo && v.addr === 'you'); });
    if (data.demo && me && me.checkedIn && mineIdx < 0) vis.unshift({ addr: 'you', at: 0 }), mineIdx = 0;
    if (mineIdx > 0) vis.unshift(vis.splice(mineIdx, 1)[0]);
    // visitors walk about the floor (drawn live by the village renderer, so no blocks are stamped for them)
    var fl0 = rel(3, 3), fl1 = rel(DX - 3, DZ - 3);
    world.walkRegion = { x0: fl0[0], z0: fl0[1], x1: fl1[0], z1: fl1[1] };
    world.walkSpecs = [];
    vis.slice(0, VSLOTS.length).forEach(function (v, i) {
      var you = (i === 0 && mineIdx >= 0);
      world.walkSpecs.push({ extra: { hat: hatFor(v.addr), coat: you ? 'wool_blue' : 'wool_purple', band: you ? 'lamp_green' : 'beacon' }, label: you ? 'you' : A.short(v.addr), k: you ? 'gold' : 'dim' });
    });

    // what you carry: the reward item, hung on the back wall
    var rw = st.quest && st.quest.reward;
    if (me && me.items && me.items.length && rw) {
      var ip = rel(13, 1);
      if (stamp(rw.model || 'prop_banner', { h: 3 }, ip[0], ip[1], 1, 2, 1)) world.labels.push({ x: ip[0], y: GY + 9, z: ip[1], t: 'your ' + (rw.name || rw.id), k: 'gold' });
    }
    world.lamps.push([X0 + 8, GY + 6, Z0 + 2], [X0 + 16, GY + 6, Z0 + 2]);
    return world;
  }

  function rebuild(keepCam) {
    state.world = buildScene(cur);
    var cam = keepCam ? { z: state.zoom, x: state.panX, y: state.panY } : null;
    A.buildCache();
    if (cam) { state.zoom = cam.z; state.panX = cam.x; state.panY = cam.y; }
    else {
      var c = state.cache, W = A.W(), H = A.H(), wide = W >= 860;
      state.zoom = wide ? Math.min((W - 380) / c.w, H / c.h) * 0.94 : Math.min(W / c.w, H * 0.5 / c.h) * 0.98;
      state.baseZoom = state.zoom;
      state.panX = wide ? (W - 380 - c.w * state.zoom) / 2 : (W - c.w * state.zoom) / 2;
      state.panY = wide ? (H - c.h * state.zoom) / 2 + 10 : 56;
    }
    state.hostLine = cur.loading ? 'One moment…' : 'Gnome host';
    A.renderPanel();
  }

  // ------------------------------------------------------------- actions
  function reload() {
    var addr = A.me.addr;
    cur.loading = true; cur.addr = addr;
    return loadData(cur.room).then(function (d) { cur.data = d; }, function () { /* keep old data */ }).then(function () { cur.loading = false; if (state.scene === cur) rebuild(true); });
  }
  function demoAct(kind, arg) {
    var d = cur.data, me = d.me;
    if (kind === 'checkin') { me.checkedIn = true; d.state.visitors.unshift({ addr: 'you', at: 0 }); d.state.visitorCount++; }
    else if (kind === 'post') { me.notes++; d.state.board.unshift({ addr: 'you', text: arg, at: 0 }); }
    else if (kind === 'claim') { me.claimed = true; me.items = [d.state.quest.reward.id]; }
    A.tx.last = { label: ({ checkin: 'Check in', post: 'Pin a note', claim: 'Claim reward' })[kind] + ' (demo, nothing sent)', st: 'ok', height: 0 };
    rebuild(true);
  }
  function act(kind, arg) {
    if (cur.data.demo) { demoAct(kind, arg); return; }
    var room = cur.room, label, fn, args = [];
    if (kind === 'checkin') { label = 'Check in at ' + room.name; fn = 'CheckIn'; }
    else if (kind === 'post') { label = 'Pin a note'; fn = 'Post'; args = [arg]; }
    else if (kind === 'claim') { label = 'Claim reward'; fn = 'ClaimReward'; }
    else if (kind === 'enter') { label = 'Enter ' + room.name; fn = 'Enter'; args = [state.passId]; }
    A.runTx(label, room.path, fn, args, function () { delete A.pageCache[room.id]; return reload(); });
  }

  // ----------------------------------------------------------------- panel
  function panel(root) {
    var room = cur.room, d = cur.data, st = d.state, me = d.me || {}, live = A.isLive();
    if (!cur.loading && live && cur.addr !== A.me.addr) reload();
    root.appendChild(el('h3', '', room.name));
    root.appendChild(el('p', 'sub', room.description));
    root.appendChild(el('p', 'say', '“' + (cur.loading ? 'One moment…' : (st.greeting || room.description)) + '”'));

    if (live && !A.me.addr) { root.appendChild(el('p', 'sub', 'Connect a key to act in this room. No wallet app needed.')); root.appendChild(A.keyBox()); }

    // who is here
    var vis = st.visitors || [], who = el('div', 'who');
    root.appendChild(el('h4', '', "Who's here · " + (st.visitorCount === undefined ? vis.length : st.visitorCount) + ' visited'));
    if (!vis.length) who.appendChild(el('span', '', 'nobody yet'));
    vis.slice(0, 8).forEach(function (v) {
      var mine = v.addr === A.me.addr || (d.demo && v.addr === 'you');
      who.appendChild(el('span', mine ? 'me' : '', mine ? 'you' : A.short(v.addr)));
    });
    root.appendChild(who);

    // quest
    if (st.quest) {
      root.appendChild(el('h4', '', 'Quest'));
      var q = el('div', 'quest');
      q.appendChild(el('b', '', st.quest.title)); q.appendChild(el('div', 'sub', st.quest.text));
      q.appendChild(el('div', 'st' + (me.checkedIn ? ' done' : ''), (me.checkedIn ? '✓ ' : '○ ') + 'Check in'));
      q.appendChild(el('div', 'st' + (me.notes > 0 ? ' done' : ''), (me.notes > 0 ? '✓ ' : '○ ') + 'Pin a note to the board'));
      q.appendChild(el('div', 'st' + (me.claimed ? ' done' : ''), (me.claimed ? '✓ ' : '○ ') + 'Reward: ' + ((st.quest.reward && st.quest.reward.name) || 'an item')));
      root.appendChild(q);
    }

    // actions: check in, post, claim, exit
    root.appendChild(el('h4', '', 'Actions'));
    var acts = el('div', 'acts'), canAct = d.demo || (live && A.me.addr);
    if (d.rich || !room.gated) {
      var ci = A.btn(me.checkedIn ? '✓ Checked in' : 'Check in', function () { act('checkin'); }, me.checkedIn ? '' : 'primary');
      ci.disabled = ci.disabled || me.checkedIn || !canAct; acts.appendChild(ci);
    }
    if (room.gated && !d.rich) {
      var en = A.btn(state.passId ? 'Enter with ' + state.passId : 'Claim a Wristband first', function () { if (state.passId) act('enter'); else A.claimPass(); }, 'primary');
      en.disabled = en.disabled || !canAct; acts.appendChild(en);
    }
    if (st.quest) {
      var cl = A.btn(me.claimed ? '✓ Reward claimed' : 'Claim ' + ((st.quest.reward && st.quest.reward.name) || 'reward'), function () { act('claim'); }, '');
      cl.disabled = cl.disabled || me.claimed || !me.checkedIn || !(me.notes > 0) || !canAct; acts.appendChild(cl);
    }
    acts.appendChild(A.btn('Exit room', function () { exit(); }, ''));
    root.appendChild(acts);
    if (d.rich) {
      var row = el('div', 'note'), inp = el('input'); inp.type = 'text'; inp.maxLength = 140; inp.placeholder = 'Pin a note (140 characters, plain text)'; inp.setAttribute('aria-label', 'Note');
      var pb = A.btn('Pin', function () { var t = inp.value.trim(); if (!t) { A.toast('Write a note first'); return; } act('post', t); });
      pb.disabled = pb.disabled || !me.checkedIn || !canAct;
      row.appendChild(inp); row.appendChild(pb); root.appendChild(row);
    }
    root.appendChild(A.txBox());
    if (!d.rich && !live) root.appendChild(el('p', 'sub', 'Demo room. Open the live village to act on chain.'));

    // board
    if (d.rich) {
      root.appendChild(el('h4', '', 'Message board'));
      var ul = el('ul', 'board');
      if (!(st.board || []).length) ul.appendChild(el('li', '', 'No notes yet. Be the first.'));
      (st.board || []).slice(0, 6).forEach(function (nt) {
        var li = el('li', '', nt.text + ' '); li.appendChild(el('small', '', '— ' + (nt.addr === A.me.addr || nt.addr === 'you' ? 'you' : A.short(nt.addr)))); ul.appendChild(li);
      });
      root.appendChild(ul);
    }

    // inventory
    root.appendChild(el('h4', '', 'Your inventory'));
    var inv = el('div', 'inv');
    if (me.items && me.items.length) me.items.forEach(function (it) { inv.appendChild(el('span', '', it === (st.quest && st.quest.reward && st.quest.reward.id) ? st.quest.reward.name : it)); });
    else inv.appendChild(el('span', '', 'empty'));
    root.appendChild(inv);

    // the realm's own page
    var det = el('details'); det.appendChild(el('summary', '', "The room's on-chain page"));
    var body = el('div', 'md'); det.appendChild(body);
    if (d.page) A.mdRender(d.page, body); else body.textContent = live ? 'Loading…' : 'Demo data.';
    root.appendChild(det);
    var link = el('a', '', 'Open realm on gnoweb'); link.href = A.gnowebUrl(room.path); link.target = '_blank'; link.rel = 'noopener noreferrer';
    var lp = el('p', 'sub'); lp.appendChild(link); root.appendChild(lp);
  }

  // --------------------------------------------------------------- enter/exit
  function enter(i) {
    var room = state.rooms[i]; if (!room || cur) return;
    camKeep = { zoom: state.zoom, x: state.panX, y: state.panY, view: state.view, sel: i };
    cur = { i: i, room: room, loading: true, addr: A.me.addr, data: { state: { room: room.id, name: room.name, greeting: '', visitors: [], board: [], visitorCount: 0 }, me: {}, page: '', rich: false, demo: false } };
    state.scene = cur; state.view = 0; state.sel = -1; state.panelOpen = true;
    document.body.classList.add('inroom');
    rebuild(false);
    A.renderList();
    reload();
  }
  function exit() {
    if (!cur) return;
    cur = null; state.scene = null; document.body.classList.remove('inroom');
    state.view = camKeep.view; state.hostLine = '';
    A.rebuildWorld();
    state.zoom = camKeep.zoom; state.panX = camKeep.x; state.panY = camKeep.y;
    state.sel = camKeep.sel;
    A.refreshHost(); A.renderList(); A.renderPanel();
  }

  window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && cur) exit(); });

  return {
    enter: enter, exit: exit, panel: panel, active: function () { return !!cur; },
    // the village is rebuilt on exit; ignore rebuilds requested while inside a room
    villageDirty: function () { /* rebuilt on exit */ }
  };
};
