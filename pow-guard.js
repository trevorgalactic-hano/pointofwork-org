/* POW data guard: routes requests to the per-business access layer.
   The database enforces the rules; this file only keeps existing pages working.
   While enforcement is off (or the RPCs are absent) every request passes through. */
(function () {
  'use strict';
  if (window.powGuard || !window.fetch) return;
  var BASE = 'https://jaxkadgdbtwyyidybvbe.supabase.co';
  var REST = BASE + '/rest/v1/chat_messages';
  var SKEY = 'sb-jaxkadgdbtwyyidybvbe-auth-token';
  var TKEY = 'powGuestTokensV1';
  var raw = window.fetch.bind(window);
  var q = new URLSearchParams(location.search || '');
  var page = (location.pathname.split('/').pop() || 'index').replace(/\.html$/, '').toLowerCase();
  var P = function (k) { return (q.get(k) || '').trim(); };
  var slug = function (s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); };
  var mode = { menu: 'menu', store: 'store', book: 'book', gift: 'gift', customer: 'customer', app: 'app' }[page] || '';
  if (page === 'pay' && P('code')) mode = 'tab';
  var door = page === 'index' || page === 'login';
  var invite = door ? P('inv') : '';
  var tabTok = mode === 'tab' ? P('t') : '';
  var giftCode = '';
  var apiKey = '';
  var tabMap = {}, rechecked = {};

  function session() { try { var s = JSON.parse(localStorage.getItem(SKEY) || 'null'); return s && s.access_token ? s : null; } catch (e) { return null; } }
  function tokens() { try { return JSON.parse(localStorage.getItem(TKEY) || '{}') || {}; } catch (e) { return {}; } }
  function keep(room, t) {
    if (!t) return;
    var all = tokens(), l = all[room] || [];
    if (l.indexOf(t) < 0) l.unshift(t);
    all[room] = l.slice(0, 40);
    try { localStorage.setItem(TKEY, JSON.stringify(all)); } catch (e) {}
  }
  function held(room) {
    if (mode === 'tab') return tabTok ? [tabTok] : (P('oid') ? ['legacy:' + P('oid')] : []);
    return tokens()[room] || [];
  }
  function json(data, status) { return new Response(data === undefined ? null : JSON.stringify(data), { status: status || 200, headers: { 'Content-Type': 'application/json' } }); }
  function rpc(name, args, auth) {
    var s = session();
    return raw(BASE + '/rest/v1/rpc/' + name, { method: 'POST', headers: { apikey: apiKey, Authorization: auth || ('Bearer ' + (s ? s.access_token : apiKey)), 'Content-Type': 'application/json' }, body: JSON.stringify(args || {}) })
      .then(function (r) { return r.json().then(function (d) { if (!r.ok) { var e = new Error((d && d.message) || 'Request failed'); e.body = d; e.status = r.status; throw e; } return d; }); });
  }

  var cache = { key: null, p: null };
  function access(auth, fresh) {
    if (!fresh && cache.key === auth && cache.p) return cache.p;
    cache.key = auth;
    cache.p = (invite && auth !== 'Bearer ' + apiKey ? rpc('pow_accept_invite', { p_token: invite }, auth).catch(function () {}) : Promise.resolve())
      .then(function () { return rpc('pow_my_access', {}, auth); })
      .then(function (a) { if (a && a.enforce) ui(a, auth); return a; }, function (e) {
        if (e && e.body && e.body.code === 'PGRST202') return { enforce: false };
        cache.p = null; throw e;
      });
    return cache.p;
  }
  function member(a, s) {
    return (a.memberships || []).some(function (m) { return m.status === 'active' && (m.slug === s || (s.indexOf(m.slug + '-') === 0)); });
  }
  function shape(rows, sp) {
    var off = +(sp.get('offset') || 0), lim = +(sp.get('limit') || 0) || rows.length;
    var ord = sp.get('order') || '';
    rows = rows.slice();
    if (/\.asc/.test(ord)) rows.reverse();
    return rows.slice(off, off + lim);
  }
  function learn(room, rows) {
    if (!Array.isArray(rows)) return Promise.resolve();
    var need = [];
    rows.forEach(function (r) {
      if (!r || r.id == null) return;
      if (r.tok) tabMap[r.id] = r.tok;
      else if (/^(pos|delivery|receipts)$/.test(page) && !tabMap[r.id] && /^orders:[^:]+:[^:]+$/.test(room) && String(r.body || '').indexOf('order:') === 0) need.push(r.id);
    });
    if (!need.length) return Promise.resolve();
    return rpc('pow_tab_tokens', { p_room: room, p_ids: need.slice(0, 1000) }).then(function (m) { Object.keys(m || {}).forEach(function (k) { tabMap[k] = m[k]; }); }, function () {});
  }

  function route(input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || String(input);
    if (url.indexOf(REST) !== 0) return raw(input, init);
    init = init || {};
    var h = new Headers(init.headers || (input && input.headers) || {});
    apiKey = h.get('apikey') || apiKey;
    var auth = h.get('Authorization') || ('Bearer ' + apiKey);
    var s = session();
    if (auth === 'Bearer ' + apiKey && s && !(s.expires_at && s.expires_at * 1000 < Date.now())) { auth = 'Bearer ' + s.access_token; h.set('Authorization', auth); } // raw REST callers
    var anon = auth === 'Bearer ' + apiKey;
    var method = (init.method || 'GET').toUpperCase();
    var pass = function () { var o = {}; for (var k in init) o[k] = init[k]; o.headers = h; return raw(url, o); };
    var sp = new URL(url).searchParams;

    return access(auth).then(function (a) {
      if (!a || !a.enforce) return raw(input, init);
      if (method === 'POST') {
        var row; try { row = JSON.parse(init.body); } catch (e) { return pass(); }
        if (Array.isArray(row) || !row || !row.room) return pass();
        if (row.user_id === '') { row.user_id = null; var o2 = {}; for (var k2 in init) o2[k2] = init[k2]; o2.body = JSON.stringify(row); init = o2; }
        var parts = row.room.split(':'), biz = parts[1];
        var shared = /^pow:(entities|logins|customers|members)$/.test(row.room) || row.room.indexOf('pow:blocks:') === 0;
        var go = function (a2) {
          if (parts[0] === 'orders' && !member(a2, biz)) {
            var kind = String(row.body).split(':')[0];
            var want = /return=representation/.test(h.get('Prefer') || '');
            if (mode === 'store' && (kind === 'prod' || kind === 'prod-move')) return want ? json([row], 201) : json(undefined, 201);
            if (mode === 'tab' && kind === 'gift') return json([row], 201);
            if (!mode) return json({ code: '42501', message: 'Sign in as a member of this business.' }, 403);
            return rpc('pow_guest_write', { p_room: row.room, p_hero: row.hero_name || 'Guest', p_body: row.body, p_tokens: held(row.room) }, auth).then(function (d) {
              if (d && d.tok) { keep(row.room, d.tok); tabMap[d.id] = d.tok; }
              return want ? json([d], 201) : new Response(null, { status: 201 });
            }, function (e) { if (e.body && e.body.code === 'P0001') note(e.message); return json(e.body || { message: e.message }, e.status || 400); });
          }
          return pass().then(function (r) {
            if (shared && r.ok) return access(auth, true).then(function () { return r; });
            if (r.ok && want2()) return r.clone().json().then(function (d) { return learn(row.room, d); }).then(function () { return r; }, function () { return r; });
            return r;
          });
        };
        var want2 = function () { return /return=representation/.test(h.get('Prefer') || ''); };
        return (!anon && parts[0] === 'orders' && !member(a, biz)) ? access(auth, true).then(go) : go(a);
      }
      if (method !== 'GET') return pass();
      var f = sp.get('room') || '';
      var like = f.indexOf('like.') === 0;
      var room = f.replace(/^(eq|like)\./, '');
      var rp = room.split(':');
      var seatSlug = window.powGuard.seatSlug || null;

      if (/^pow:(entities|members|logins)$/.test(room)) {
        if (anon || (seatSlug && room !== 'pow:entities')) return rpc('pow_public_rows', { p_room: room, p_slug: seatSlug }, auth).then(function (d) { return json(shape(d, sp)); });
        return pass();
      }
      if (invite && rp[0] === 'orders' && !like) return rpc('pow_invite_peek', { p_room: room, p_token: invite }, auth).then(function (d) { return json(d); });
      if (rp[0] === 'orders' && !member(a, rp[1])) {
        if (!anon && !mode && !rechecked[rp[1]]) { rechecked[rp[1]] = 1; return access(auth, true).then(function () { return pass(); }); }
        if (!mode) return anon ? json([]) : pass();
        var args = { p_room: room, p_mode: mode, p_tokens: held(room), p_arg: null };
        if (mode === 'gift') { if (!P('code')) return json([]); args = { p_room: rp[1], p_mode: 'gift', p_tokens: [], p_arg: P('code') }; }
        else if (mode === 'book' && like) args = { p_room: rp[1], p_mode: 'hotel-room', p_tokens: [], p_arg: null };
        else if (mode === 'menu') {
          if (like) args.p_room = 'orders:' + slug(P('ch')) + ':' + P('code'), args.p_tokens = held(args.p_room);
          args.p_arg = P('table') ? (P('floor') ? P('floor') + ' · ' + P('table') : P('table')) : null;
        } else if (mode === 'tab') {
          if (like) { args.p_room = 'orders:' + slug(P('ch') || P('wp')) + ':' + P('code'); args.p_tokens = held(args.p_room); }
          args.p_arg = giftCode || null;
        }
        return rpc('pow_guest_read', args, auth).then(function (d) {
          d.forEach(function (r) { if (r.tok) { tabMap[r.id] = r.tok; if (mode === 'tab') tabTok = r.tok; } });
          return json(shape(d, sp));
        }, function () { return json([]); });
      }
      if (anon) return json([]);
      return pass().then(function (r) {
        if (!r.ok || !/^(pos|delivery|receipts)$/.test(page) || rp[0] !== 'orders') return r;
        return r.clone().json().then(function (d) { return learn(room, d); }).then(function () { return r; }, function () { return r; });
      });
    }).catch(function (e) { return json((e && e.body) || { message: String(e && e.message || e) }, (e && e.status) || 500); });
  }
  window.fetch = route;

  /* ---------- small notices and the approval panel ---------- */
  function box() {
    var b = document.getElementById('powGuardBox');
    if (b) return b;
    b = document.createElement('div'); b.id = 'powGuardBox'; b.setAttribute('role', 'status');
    b.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:99999;max-width:520px;margin:auto;padding:12px 14px;border-radius:10px;background:#111;color:#fff;border:1px solid #666;font:14px/1.4 system-ui,sans-serif';
    document.body.appendChild(b); return b;
  }
  function whenBody(fn) { if (document.body) fn(); else document.addEventListener('DOMContentLoaded', fn); }
  function note(t) {
    whenBody(function () {
      var b = box(); b.textContent = t + ' ';
      var x = document.createElement('button'); x.textContent = 'OK'; x.onclick = function () { b.remove(); }; b.appendChild(x);
    });
  }
  var shown = false;
  function ui(a, auth) {
    if (shown || mode) return;
    var ms = a.memberships || [];
    if (auth === 'Bearer ' + apiKey) {
      if (page === 'board' || page === 'pointofwork') { shown = true; note('Please sign in to Point of Work on this device to use this screen.'); }
      return;
    }
    var pend = ms.filter(function (m) { return m.status === 'pending'; });
    if (pend.length && !ms.some(function (m) { return m.status === 'active'; })) { shown = true; note('Your request to join ' + pend[0].name + ' is waiting for the owner or a manager to approve it.'); return; }
    var lead = ms.filter(function (m) { return m.status === 'active' && (m.role === 'owner' || m.role === 'manager'); });
    if (!lead.length || !/^(employees|owner|manager|os|dashboard)$/.test(page)) return;
    shown = true;
    raw(BASE + '/rest/v1/pow_memberships?select=business_slug,user_id,role,display_name&status=eq.pending', { headers: { apikey: apiKey, Authorization: auth } })
      .then(function (r) { return r.ok ? r.json() : []; }).then(function (list) {
        list = list.filter(function (m) { return lead.some(function (l) { return l.slug === m.business_slug; }); });
        if (!list.length) return;
        whenBody(function () {
          var b = box(); b.textContent = 'Requests to join your team';
          list.forEach(function (m) {
            var d = document.createElement('div'); d.style.marginTop = '8px';
            d.textContent = (m.display_name || 'New member') + ' (' + m.role + ') ';
            [['Approve', true], ['Decline', false]].forEach(function (c) {
              var btn = document.createElement('button'); btn.textContent = c[0]; btn.style.marginLeft = '6px';
              btn.onclick = function () {
                var boss = lead.some(function (l) { return l.slug === m.business_slug && l.role === 'owner'; });
                rpc('pow_decide_request', { p_slug: m.business_slug, p_user: m.user_id, p_approve: c[1], p_role: (m.role === 'manager' && !boss) ? 'crew' : m.role })
                  .then(function () { d.remove(); if (b.children.length === 0) b.remove(); }, function (e) { d.textContent = e.message; });
              };
              d.appendChild(btn);
            });
            b.appendChild(d);
          });
        });
      }).catch(function () {});
  }

  window.powGuard = {
    seatSlug: null,
    tab: function (oid) { return tabMap[oid] ? '&t=' + encodeURIComponent(tabMap[oid]) : ''; },
    gift: function (c) { giftCode = String(c || '').trim().toUpperCase(); }
  };
})();
