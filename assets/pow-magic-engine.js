/* ===== POW MAGIC ENGINE — Magic Instant Intelligence · Dec 29, 2026 =====
   One shared, on-device answer engine for /magic, /dashboard and the
   walkie-talkie (/walkietalkie, /wt). Trevor's order: "Can you code
   magic instant intelligence to do all of that for point of work".

   What lives here:
     · the five original record answers (clock, break, sales, open,
       worked), figured exactly as /magic has always figured them;
     · new answers: what's behind right now, who's covering the floor,
       open shifts, busy times, and "what do you suggest?";
     · natural-phrasing intent matching;
     · "Magic suggests": plain rules over the workplace's own records
       (slow tickets, open shifts in the next 24 hours, busy times).

   LAWS. Read-only: this file never writes a record. No outside AI
   service, no new keys, no analytics, no location. We track work,
   never people: tickets and shifts are counted for the workplace as
   a whole, and nobody is scored or ranked. Suggestions are for owner
   and manager seats only, read from the pow:logins seat word. Magic
   never invents a number. */
(function (root) {
  'use strict';
  if (root.POWMagic) return;

  var MIN = 60000, HOUR = 3600000, DAY = 86400000;
  var SLOW_MIN = 15;          /* the /tickets wall's own ⚠ LONG WAIT line */
  var READ_LIMIT = 1000;
  var WP_KEY = 'galaWorkplacesV1';

  function trim(s) { return String(s == null ? '' : s).replace(/^\s+|\s+$/g, ''); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function slug(s) { return String(s || '').toLowerCase().replace(/^\s+|\s+$/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function dayStr(ts) { var d = new Date(ts); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function fmtClock(ts) { try { return new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; } }
  function money(n) { return '$' + (Math.round(Number(n || 0) * 100) / 100).toFixed(2); }
  function key(s) { return trim(s).toLowerCase(); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function jp(body, prefix) {
    var b = String(body || '');
    if (b.indexOf(prefix) !== 0) return null;
    try { var o = JSON.parse(b.slice(prefix.length)); return (o && typeof o === 'object') ? o : null; } catch (e) { return null; }
  }
  function age(ms) {
    var m = Math.max(0, Math.floor(ms / MIN));
    if (m < 1) return 'under 1 min';
    if (m < 60) return m + ' min';
    return Math.floor(m / 60) + ' hr' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
  }
  function hourLabel(h) { h = ((h % 24) + 24) % 24; return (h % 12 || 12) + (h < 12 ? ' AM' : ' PM'); }
  function startOfDay(ts, back) { var d = new Date(ts); d.setHours(0, 0, 0, 0); if (back) d.setDate(d.getDate() - back); return d.getTime(); }

  /* ---------- workplace kits ---------- */
  function kitEst(k) { return k.est || k.name || k.channel || 'Workplace'; }
  function kitChannel(k) { return k.channel || k.name || k.est || ''; }
  function kitCode(k) { return trim(k.code || ''); }
  function ordersRoom(k) { return 'orders:' + slug(kitChannel(k)) + ':' + kitCode(k); }
  function kitQuery(k) { return '?wp=' + encodeURIComponent(kitEst(k)) + '&ch=' + encodeURIComponent(kitChannel(k)) + '&code=' + encodeURIComponent(kitCode(k)); }
  function loadKits() { try { var r = JSON.parse(localStorage.getItem(WP_KEY) || '[]'); return Array.isArray(r) ? r : []; } catch (e) { return []; } }

  /* ---------- reads: /magic's own query, newest first. null = unreachable ---------- */
  function query(sb, room, limit, shape) {
    return new Promise(function (res) {
      if (!sb) { res(null); return; }
      try {
        var q = sb.from('chat_messages').select('id,user_id,hero_name,body,created_at').eq('room', room);
        if (shape) q = shape(q);
        q.order('created_at', { ascending: false }).limit(limit || 400)
          .then(function (r) { res(r && !r.error && Array.isArray(r.data) ? r.data : null); }, function () { res(null); });
      } catch (e) { res(null); }
    });
  }
  /* A busy room can push week-old shifts and last week's orders past
     the newest 1000 rows. Only then, two narrow reads reach further. */
  function fetchRecords(sb, room, now) {
    now = now || Date.now();
    return query(sb, room, READ_LIMIT).then(function (rows) {
      if (!rows) return null;
      if (rows.length < READ_LIMIT) return { rows: rows, history: [] };
      var oldest = Date.parse(rows[rows.length - 1].created_at) || 0;
      var from = startOfDay(now, 7);
      var shifts = query(sb, room, 600, function (q) { return q.like('body', 'shift%').lt('created_at', rows[rows.length - 1].created_at); });
      var hist = oldest > from ? query(sb, room, 1000, function (q) { return q.like('body', 'order:%').gte('created_at', new Date(from).toISOString()).lt('created_at', rows[rows.length - 1].created_at); }) : Promise.resolve([]);
      return Promise.all([shifts, hist]).then(function (x) {
        var h = x[1] || [];
        /* a full history page may cut its oldest day in half: drop that day */
        if (h.length >= 1000) { var cut = dayStr(Date.parse(h[h.length - 1].created_at)); h = h.filter(function (r) { return dayStr(Date.parse(r.created_at)) !== cut; }); }
        return { rows: rows.concat(x[0] || []), history: h };
      });
    });
  }

  /* ---------- seats: the family's folding law over pow:logins ---------- */
  function seatSlug(o) { return String(o.entitySlug || (o.entity ? slug(o.entity) : '')); }
  function foldSeats(rows) {
    var decided = {}, out = [];
    (rows || []).forEach(function (r) {
      var b = r && r.body;
      var so = jp(b, 'seat-off:');
      if (so && so.uid) { decided[String(so.uid) + '|' + String(so.entitySlug || '')] = 1; return; }
      var o = jp(b, 'powlogin:');
      if (!o || !o.uid) return;
      var s = seatSlug(o); if (!s) return;
      var k = String(o.uid) + '|' + s;
      if (decided[k]) return;
      decided[k] = 1;
      out.push({ uid: String(o.uid), slug: s, hero: trim(o.hero), email: trim(o.email), role: String(o.role || 'employee').toLowerCase() });
    });
    return out;
  }
  function seatsAt(rows, kit) {
    var a = slug(kitEst(kit)), b = slug(kitChannel(kit));
    return foldSeats(rows).filter(function (s) { return s.slug === a || s.slug === b; });
  }
  function roleAt(rows, uid, kit) {
    var list = seatsAt(rows, kit);
    for (var i = 0; i < list.length; i++) if (list[i].uid === String(uid)) return list[i].role;
    return '';
  }
  function isLead(role) { return role === 'owner' || role === 'manager'; }

  /* ---------- the original five answers' math (mirrors /magic) ---------- */
  function parseClock(body) {
    var o = jp(body, 'clock:');
    if (o && o.hero && typeof o.in === 'number' && o.day) {
      if (typeof o.sid !== 'number') o.sid = o.in;
      if (o.out != null && typeof o.out !== 'number') o.out = null;
      return o;
    }
    return null;
  }
  function parseBreak(body) { var o = jp(body, 'break:'); return (o && o.hero && typeof o.sid === 'number' && typeof o.at === 'number' && (o.kind === 'start' || o.kind === 'end')) ? o : null; }
  function parseOrder(body) { var o = jp(body, 'order:'); return (o && typeof o.n === 'number' && Array.isArray(o.items)) ? o : null; }
  function parseStatus(body) { var o = jp(body, 'status:'); return (o && o.oid && o.st) ? o : null; }

  function hmMins(hm) { var p = String(hm || '').split(':'); if (p.length !== 2) return null; var h = +p[0], m = +p[1]; if (!isFinite(h) || !isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) return null; return h * 60 + m; }
  function shiftSpan(s) {
    var p = String(s.day || '').split('-'), a = hmMins(s.start), b = hmMins(s.end);
    if (p.length !== 3 || a == null || b == null) return null;
    var st = new Date(+p[0], +p[1] - 1, +p[2], 0, a).getTime();
    var en = new Date(+p[0], +p[1] - 1, +p[2] + (b <= a ? 1 : 0), 0, b).getTime();
    return isNaN(st) ? null : { start: st, end: en };
  }

  function analyze(rows, opts) {
    opts = opts || {};
    var now = opts.now || Date.now();
    var today = dayStr(now);
    var latestClock = {}, breakLatest = {}, statusByOid = {}, stationByOid = {}, fixByKey = {}, baseByKey = {};
    var stations = null, shiftSeen = {}, shifts = [], assigns = {}, assignSeen = {};
    rows.forEach(function (r) {
      var c = parseClock(r.body);
      if (c && c.day === today) {
        var k = c.hero + '|' + c.sid;
        if (!latestClock[k]) latestClock[k] = c;
        if (!baseByKey[k] || c.in < baseByKey[k].in) baseByKey[k] = { in: c.in, day: c.day };
        if (c.edit && !fixByKey[k]) fixByKey[k] = { in: c.in, day: c.day };
      }
      var b = parseBreak(r.body);
      if (b) { var bk = b.hero + '|' + b.sid; if (!breakLatest[bk]) breakLatest[bk] = b; }
      var s = parseStatus(r.body);
      if (s) {
        if (!statusByOid[s.oid]) statusByOid[s.oid] = s;
        if (!stationByOid[s.oid] && (s.sname || typeof s.station === 'number')) stationByOid[s.oid] = s;
      }
      if (!stations) { var stn = jp(r.body, 'stations:'); if (stn && Array.isArray(stn.stations)) stations = stn.stations; }
      var sh = jp(r.body, 'shift:');
      if (sh && sh.id && !shiftSeen[sh.id]) {
        shiftSeen[sh.id] = 1;
        if (sh.day && sh.hero != null) { var sp = shiftSpan(sh); if (sp) shifts.push({ id: sh.id, hero: trim(sh.hero), station: trim(sh.station), posted: !!sh.posted, start: sp.start, end: sp.end }); }
      }
      var sd = jp(r.body, 'shift-del:');
      if (sd && sd.id) shiftSeen[sd.id] = 1;
      var as = jp(r.body, 'section-assign:');
      if (as && typeof as.section === 'string' && as.section && as.day === today && !assignSeen[key(as.section)]) {
        assignSeen[key(as.section)] = 1;
        if (as.hero) (assigns[key(as.hero)] = assigns[key(as.hero)] || []).push(as.section);
      }
    });
    Object.keys(latestClock).forEach(function (k) {
      var w = fixByKey[k] || baseByKey[k];
      if (w) { latestClock[k].in = w.in; latestClock[k].day = w.day; }
    });
    var punches = Object.keys(latestClock).map(function (k) { return latestClock[k]; }).sort(function (a, b) { return a.in - b.in; });
    var onClock = [], onBreak = [], worked = [], workedSeen = {};
    punches.forEach(function (c) {
      if (!workedSeen[c.hero]) { workedSeen[c.hero] = true; worked.push(c.hero); }
      if (c.out == null) {
        var br = breakLatest[c.hero + '|' + c.sid];
        if (br && br.kind === 'start') onBreak.push({ hero: c.hero, since: br.at });
        else onClock.push({ hero: c.hero, since: c.in });
      }
    });

    shifts.sort(function (a, b) { return a.start - b.start; });
    var seatByName = {};
    (opts.seats || []).forEach(function (s) { if (s.hero) seatByName[key(s.hero)] = s; if (s.email) seatByName[key(s.email)] = s; });
    var ROLE_WORD = { owner: 'Owner', manager: 'Manager', employee: 'Employee', it: 'IT' };
    var floor = onClock.map(function (e) {
      var seat = seatByName[key(e.hero)];
      var names = [key(e.hero)];
      if (seat) { if (seat.hero) names.push(key(seat.hero)); if (seat.email) names.push(key(seat.email)); }
      var where = '';
      shifts.forEach(function (s) { if (!where && s.station && s.hero && names.indexOf(key(s.hero)) >= 0 && s.start - 30 * MIN <= now && now < s.end) where = s.station; });
      if (!where) names.forEach(function (n) { if (!where && assigns[n]) where = assigns[n].join(', '); });
      var role = seat ? (ROLE_WORD[seat.role] || '') : '';
      return { hero: e.hero, since: e.since, station: where, role: role };
    });

    var salesCount = 0, salesTotal = 0, open = [], tickets = [], stamps = [];
    var histFrom = startOfDay(now, 7);
    rows.forEach(function (r) {
      var o = parseOrder(r.body);
      if (!o) return;
      var at = Date.parse(r.created_at) || 0;
      var s = statusByOid[r.id];
      var st = s ? String(s.st) : 'NEW';
      if (st !== 'VOID' && at >= histFrom && at <= now) stamps.push(at);
      if (!at || dayStr(at) !== today) return;
      if (st === 'DONE') { salesCount++; salesTotal += Number(o.total) || 0; return; }
      if (st === 'NEW' || st === 'MAKING') open.push({ n: o.n, st: st, at: at });
      if (st === 'VOID') return;
      var srec = stationByOid[r.id], station = '';
      if (srec) { if (srec.sname) station = String(srec.sname); else if (stations && stations[srec.station]) station = String(stations[srec.station].name || ''); }
      else if (!s && stations && stations.length && stations[0]) station = String(stations[0].name || '');
      var held = !!(s && s.hold), payFirst = !!(o.payFirst && o.awaitingPay) && st !== 'MAKING';
      tickets.push({ n: o.n, st: st, at: at, wait: Math.max(0, now - at), station: station, held: held, payFirst: payFirst });
    });
    (opts.history || []).forEach(function (r) { var at = Date.parse(r.created_at) || 0; if (at >= histFrom && at <= now && parseOrder(r.body)) stamps.push(at); });
    open.sort(function (a, b) { return a.at - b.at; });
    tickets.sort(function (a, b) { return a.at - b.at; });
    var active = tickets.filter(function (t) { return !t.held && !t.payFirst; });
    var soon = shifts.filter(function (s) { return s.end > now && s.start < now + DAY; });
    return {
      now: now, onClock: onClock, onBreak: onBreak, worked: worked, salesCount: salesCount, salesTotal: salesTotal, open: open,
      floor: floor, tickets: tickets, active: active,
      slow: active.filter(function (t) { return t.wait >= SLOW_MIN * MIN; }),
      parked: tickets.length - active.length,
      hasSchedule: shifts.length > 0,
      openShifts: soon.filter(function (s) { return !s.hero; }),
      postedShifts: soon.filter(function (s) { return s.hero && s.posted; }),
      busy: busyPicture(stamps, now)
    };
  }

  /* ---------- busy times: order counts by hour, workplace-wide ---------- */
  function busyPicture(stamps, now) {
    var today = dayStr(now), d0 = new Date(now), minsNow = d0.getHours() * 60 + d0.getMinutes();
    var days = {}, hours = [], todayHours = [], i;
    for (i = 0; i < 24; i++) { hours.push(0); todayHours.push(0); }
    var todayCount = 0, pastCount = 0, pastByNow = 0;
    stamps.forEach(function (t) {
      var d = new Date(t), k = dayStr(t), h = d.getHours();
      if (k === today) { todayCount++; todayHours[h]++; return; }
      days[k] = 1; pastCount++; hours[h]++;
      if (d.getHours() * 60 + d.getMinutes() <= minsNow) pastByNow++;
    });
    var nDays = Object.keys(days).length;
    var out = { todayCount: todayCount, days: nDays, known: false, peaks: [], usualByNow: 0, pace: '', todayPeak: -1 };
    if (todayCount >= 5) { var best = 0; for (i = 1; i < 24; i++) if (todayHours[i] > todayHours[best]) best = i; out.todayPeak = best; out.todayPeakCount = todayHours[best]; }
    if (nDays < 2 || pastCount < 10) return out;
    out.known = true;
    var activeHours = hours.filter(function (n) { return n > 0; }).length;
    var mean = pastCount / activeHours;
    var ranked = hours.map(function (n, h) { return { h: h, n: n }; }).filter(function (x) { return x.n > 0 && x.n >= mean * 1.25; }).sort(function (a, b) { return b.n - a.n || a.h - b.h; }).slice(0, 3);
    if (!ranked.length) { var top = 0; for (i = 1; i < 24; i++) if (hours[i] > hours[top]) top = i; ranked = [{ h: top, n: hours[top] }]; }
    out.peaks = ranked.map(function (x) { return { h: x.h, avg: Math.round(x.n / nDays * 10) / 10 }; }).sort(function (a, b) { return a.h - b.h; });
    out.usualByNow = Math.round(pastByNow / nDays);
    if (pastByNow / nDays >= 4 || todayCount >= 8) {
      var u = pastByNow / nDays;
      if (todayCount >= u * 1.3 && todayCount - u >= 3) out.pace = 'busier';
      else if (todayCount <= u * 0.7 && u - todayCount >= 3) out.pace = 'quieter';
      else out.pace = 'usual';
    }
    return out;
  }
  function peaksText(peaks) {
    /* join neighbouring hours into one stretch */
    var spans = [];
    peaks.forEach(function (p) { var l = spans[spans.length - 1]; if (l && l.to === p.h) l.to = p.h + 1; else spans.push({ from: p.h, to: p.h + 1 }); });
    var t = spans.map(function (s) { return hourLabel(s.from) + ' to ' + hourLabel(s.to); });
    return t.length > 1 ? t.slice(0, -1).join(', ') + ' and ' + t[t.length - 1] : (t[0] || '');
  }
  function paceText(b) {
    if (!b.pace) return '';
    var lead = b.pace === 'busier' ? 'Today is running busier than usual' : b.pace === 'quieter' ? 'Today is running quieter than usual' : 'Today is on its usual pace';
    return lead + ': ' + plural(b.todayCount, 'order') + ' so far, against about ' + b.usualByNow + ' by this time on recent days.';
  }

  /* ---------- words ---------- */
  function ticketText(t) { return '#' + t.n + ' (' + age(t.wait) + ', ' + t.st + (t.station ? ' at ' + t.station : '') + ')'; }
  function listCap(list, fn, cap) {
    cap = cap || 6;
    var s = list.slice(0, cap).map(fn).join(' · ');
    return list.length > cap ? s + ' · and ' + (list.length - cap) + ' more' : s;
  }
  function shiftText(s, now) {
    var when = dayStr(s.start) === dayStr(now) ? 'today' : (s.start > now ? 'tomorrow' : 'since yesterday');
    return (s.station ? s.station + ' ' : '') + when + ' ' + fmtClock(s.start) + ' to ' + fmtClock(s.end);
  }
  function namesWithSince(list) { return list.map(function (e) { return esc(e.hero) + ' (since ' + esc(fmtClock(e.since)) + ')'; }).join(' · '); }

  /* ---------- Magic suggests ---------- */
  function suggestions(a, kit) {
    var q = kit ? kitQuery(kit) : '', out = [];
    if (a.slow.length) {
      var t = a.slow[0];
      out.push({ id: 'slow', title: plural(a.slow.length, 'slow ticket'),
        text: (a.slow.length === 1 ? 'Ticket #' + t.n + ' has been open ' + age(t.wait) : plural(a.slow.length, 'ticket') + ' have been open ' + SLOW_MIN + ' min or more. The oldest is #' + t.n + ' at ' + age(t.wait)) + (t.station ? ' (' + t.station + ')' : '') + '. Check on the line before guests wait longer.',
        action: 'Open tickets', href: '/tickets' + q });
    }
    if (a.openShifts.length) {
      var n = a.openShifts.length;
      out.push({ id: 'shifts', title: plural(n, 'open shift') + ' in the next 24 hours',
        text: 'Nobody is assigned yet: ' + listCap(a.openShifts, function (s) { return shiftText(s, a.now); }, 3) + '.',
        action: n === 1 ? 'Fill shift' : 'Fill shifts', href: '/scheduler' + q });
    }
    if (a.postedShifts.length) {
      var m = a.postedShifts.length;
      out.push({ id: 'posted', title: plural(m, 'shift') + ' posted for cover',
        text: 'Up for grabs in the next 24 hours: ' + listCap(a.postedShifts, function (s) { return shiftText(s, a.now); }, 3) + '. It stays with the person who posted it until someone takes it.',
        action: 'Review schedule', href: '/scheduler' + q });
    }
    var b = a.busy, hNow = new Date(a.now).getHours();
    if (b.known) {
      var next = b.peaks.filter(function (p) { return p.h >= hNow && p.h <= hNow + 3; });
      if (b.pace === 'busier') {
        out.push({ id: 'busy', title: 'Busier than usual', text: paceText(b) + (next.length ? ' A usual rush is ' + peaksText(next) + '.' : '') + ' Make sure the floor has enough cover.', action: 'Check coverage', href: '/scheduler' + q });
      } else if (next.length) {
        out.push({ id: 'busy', title: next[0].h === hNow ? 'Usually busy now' : 'Busy time coming up',
          text: 'Orders usually pick up ' + peaksText(next) + ' (about ' + Math.round(Math.max.apply(null, next.map(function (p) { return p.avg; }))) + ' an hour at the peak). Get the crew and stations ready.' + (b.pace === 'quieter' ? ' ' + paceText(b) : ''),
          action: 'Check coverage', href: '/scheduler' + q });
      } else {
        out.push({ id: 'busy', title: 'Your usual busy times', text: 'Over the last ' + plural(b.days, 'day') + ' with orders, the busiest stretch is usually ' + peaksText(b.peaks) + '.' + (b.pace ? ' ' + paceText(b) : ''), action: 'Plan coverage', href: '/scheduler' + q });
      }
    } else if (b.todayPeak >= 0) {
      out.push({ id: 'busy', title: "Today's busiest hour", text: hourLabel(b.todayPeak) + ' to ' + hourLabel(b.todayPeak + 1) + ' has been the busiest hour today, with ' + plural(b.todayPeakCount, 'order') + '. Magic needs a couple more days of orders to learn your usual rush.', action: 'Open orders', href: '/orders' + q });
    }
    return out;
  }

  /* answerFor returns safe HTML, like /magic's own. est arrives escaped. */
  function answerFor(kind, a, est, ctx) {
    ctx = ctx || {};
    if (kind === 'clock') return a.onClock.length ? 'On the clock now (' + a.onClock.length + '): ' + namesWithSince(a.onClock) + '.' : 'Nobody is on the clock right now at ' + est + '.';
    if (kind === 'break') return a.onBreak.length ? 'On break now (' + a.onBreak.length + '): ' + namesWithSince(a.onBreak) + '.' : 'Nobody is on break right now at ' + est + '.';
    if (kind === 'sales') return a.salesCount ? "Today's sales at " + est + ': ' + money(a.salesTotal) + ' — from ' + a.salesCount + (a.salesCount === 1 ? ' finished order.' : ' finished orders.') : "Today's sales at " + est + ': ' + money(0) + ' — no finished orders yet today.';
    if (kind === 'open') return a.open.length ? 'Open orders (' + a.open.length + '): ' + a.open.map(function (e) { return '#' + e.n + ' (' + esc(e.st) + ')'; }).join(' · ') + '.' : 'No open orders at ' + est + ' — the board is clear.';
    if (kind === 'worked') return a.worked.length ? 'Worked today (' + a.worked.length + '): ' + a.worked.map(esc).join(' · ') + '.' : 'Nobody has clocked in today yet at ' + est + '.';

    if (kind === 'behind') {
      var parked = a.parked ? ' ' + plural(a.parked, 'more ticket is', 'more tickets are') + ' on hold or waiting for payment.' : '';
      if (!a.active.length) return a.parked ? 'Nothing is behind at ' + est + '. ' + plural(a.parked, 'ticket is', 'tickets are') + ' on hold or waiting for payment.' : 'Nothing is behind at ' + est + ' — there are no open tickets right now.';
      if (!a.slow.length) return 'Nothing is behind at ' + est + '. ' + plural(a.active.length, 'open ticket is', 'open tickets are') + ' under ' + SLOW_MIN + ' min. Oldest: ' + esc(ticketText(a.active[0])) + '.' + parked;
      var rest = a.active.length - a.slow.length;
      return plural(a.slow.length, 'ticket is', 'tickets are') + ' behind (open ' + SLOW_MIN + ' min or more): ' + esc(listCap(a.slow, ticketText)) + '.' + (rest ? ' ' + plural(rest, 'other open ticket is', 'other open tickets are') + ' on time.' : '') + parked;
    }
    if (kind === 'floor') {
      var brk = a.onBreak.length ? ' ' + plural(a.onBreak.length, 'other person is', 'others are') + ' on break.' : '';
      if (!a.floor.length) return 'Nobody is covering the floor right now at ' + est + '.' + brk;
      return 'Covering the floor now (' + a.floor.length + '): ' + esc(listCap(a.floor, function (e) {
        var w = e.station || e.role;
        return e.hero + ' (' + (w ? w + ', ' : '') + 'since ' + fmtClock(e.since) + ')';
      }, 12)) + '.' + brk;
    }
    if (kind === 'shifts') {
      if (!a.hasSchedule) return 'There are no shifts on the schedule at ' + est + ' yet.';
      var f = function (s) { return shiftText(s, a.now); };
      var post = a.postedShifts.length ? ' ' + plural(a.postedShifts.length, 'shift is', 'shifts are') + ' posted for cover: ' + esc(listCap(a.postedShifts, f)) + '.' : '';
      if (!a.openShifts.length) return 'No open shifts in the next 24 hours at ' + est + '.' + post;
      return plural(a.openShifts.length, 'open shift') + ' in the next 24 hours: ' + esc(listCap(a.openShifts, f)) + '.' + post;
    }
    if (kind === 'busy') {
      var b = a.busy;
      if (b.known) return esc((b.pace ? paceText(b) + ' ' : '') + 'Usually busiest ' + peaksText(b.peaks) + ', based on the last ' + plural(b.days, 'day') + ' with orders.');
      if (b.todayPeak >= 0) return esc("Today's busiest hour so far is " + hourLabel(b.todayPeak) + ' to ' + hourLabel(b.todayPeak + 1) + ' (' + plural(b.todayPeakCount, 'order') + '). Magic needs a couple more days of orders to know the usual rush.');
      return "Magic doesn't have enough orders at " + est + ' yet to say when it gets busy.';
    }
    if (kind === 'suggest') {
      if (!isLead(ctx.role)) return 'Magic suggestions are for the owner and managers. Try "What\'s behind right now?" or "Who\'s covering the floor?"';
      var list = suggestions(a, ctx.kit);
      if (!list.length) return 'Nothing needs attention at ' + est + ' right now — no slow tickets and no open shifts in the next 24 hours.';
      return esc(list.map(function (s) { return s.title + ': ' + s.text; }).join(' '));
    }
    return null;
  }

  /* ---------- intent matching ---------- */
  function norm(q) {
    return String(q || '').normalize ? normRest(String(q || '').normalize('NFKC')) : normRest(String(q || ''));
  }
  function normRest(q) {
    return q.toLowerCase().replace(/[\u2018\u2019\u201A\u201B\u2032\u02BC\u0060\u00B4']/g, '').replace(/[^a-z0-9]+/g, ' ')
      .replace(/\b(wat|wut|wht)\b/g, 'what').replace(/\b(whats|wats|wuts)\b/g, 'what is').replace(/\bwhos\b/g, 'who is')
      .replace(/\bhows\b/g, 'how is').replace(/\b(r)\b/g, 'are').replace(/\b(u)\b/g, 'you').replace(/\b(rn|rite now)\b/g, 'right now')
      .replace(/\b(clok|clokc)\b/g, 'clock').replace(/\b(shfit|shif)\b/g, 'shift').replace(/\b(tikets?|tickes)\b/g, 'tickets').replace(/\b(oder|oders|ordrs)\b/g, 'orders')
      .replace(/\bbehnd\b/g, 'behind').replace(/\s+/g, ' ').replace(/^ | $/g, '')
      .replace(/^((hey|hi|ok|okay|yo|please|magic|hey magic|can you|could you|tell me|show me|let me know|i want to know|do you know|ask magic) )+/, '');
  }
  var HOWTO = /^(how (do|can|should|would|to|does)|how (i|we) |where (do|can|is|are)|why |what (is|are) (a|an) |what does|explain|teach|can (i|we|magic|an?|employees?|managers?|staff) |do i |should i|is it possible)|\b(how to|how do i|how can i|set up|setup)\b/;
  var NEW_KINDS = { behind: 1, floor: 1, shifts: 1, busy: 1, suggest: 1 };

  function routeNew(q) {
    var s = norm(q);
    if (!s || HOWTO.test(s)) return null;
    if (/\b(payments?|pay|invoices?|bills?|rent|payroll|subscriptions?|inventory|stock|deliver(y|ies) driver|training|checklists?|tasks?|discounts?|coupons?|refunds?)\b/.test(s)) return null;
    if (/\bshifts?\b/.test(s) && (/^(does|do|did|is my)\b/.test(s) || /\b(count|counts|hours|earnings|clock|clocked|clocking|sign out|log out|forgot|still open|left open|yesterday|last week|close|closed|my)\b/.test(s))) return null;
    if (/\bfirst\b/.test(s)) return null;
    if (/\b(open|unfilled|uncovered|unassigned|empty|vacant|available) shifts?\b/.test(s) || /\bshifts?\b.*\b(open|unfilled|uncovered|unassigned|need(s|ing)? (cover|coverage|someone|filling)|up for grabs)\b/.test(s) || /\b(gaps?|holes?) in (the )?(schedule|coverage)\b/.test(s)) return 'shifts';
    if (/\b(what|anything|any|is|are|which|we|orders?|tickets?|kitchen|running|falling|getting|things?)\b.*\b(behind|overdue|delayed|backed up|backing up|in the weeds|slammed|swamped|running late|falling behind)\b/.test(s) && !/\bbehind (the|this|that|my|your)\b/.test(s)) return 'behind';
    if (/^(behind|overdue|delays?|backlog|backlog now|late orders?|late tickets?|slow (orders?|tickets?)|long waits?)$/.test(s)) return 'behind';
    if (/^(is |are )?(there )?(anything|something|any orders?|any tickets?)( that is| that are)? (late|overdue|behind|delayed|slow)$/.test(s) || /^(anything|something) (late|overdue)$/.test(s) || /\b(anything|something) (late|overdue)\b/.test(s)) return 'behind';
    if (/\b(late|slow|slowest|oldest|stuck|delayed|overdue|stale|lagging|longest)( waiting)? (orders?|tickets?)\b/.test(s) || /\b(orders?|tickets?)\b.*\b(late|slow|stuck|taking (too|so) long|waiting (too )?long|waiting the longest|long wait)\b/.test(s) || /\b(backlog|long waits?|any delays?|what is (late|slow|stuck|taking (too|so) long))\b/.test(s)) return 'behind';
    if (/\bwho\b.*\b(covering|covers|cover|on (the )?floor|on duty|on station|working the floor|manning|staffing|available)\b/.test(s) || /\b(floor|staff|crew|shift) coverage\b/.test(s) || /^(coverage|who is covering|staff on (the )?floor|on the floor)$/.test(s) || /\b(anyone|anybody|is there anyone)\b.*\b(covering|on (the )?floor|on duty)\b/.test(s) || /\bwho is (on|at|working) (which|what|each) (station|section)\b/.test(s)) return 'floor';
    if (/\b(busy|busiest|peak|rush) (times?|hours?|periods?)\b/.test(s) || /\b(when|what time)\b.*\b(busy|busiest|rush|slammed)\b/.test(s) || /\b(how busy|are we busy|is it busy|busier than|slower than usual|quieter than|is (a |the )?rush coming|when is (the )?rush)\b/.test(s)) return 'busy';
    if (/^(any )?(suggestions?|recommendations?|advice|heads up|alerts?)$/.test(s) || /\bwhat (do|would|does) (you|magic) (suggest|recommend)\b/.test(s) || /\b(what|anything|is there anything)( that)? (needs?|needing) (my |our )?(attention|fixing)\b/.test(s) || /\bwhat should i (focus on|look at|worry about|watch)\b/.test(s) || /\bany (suggestions|recommendations|problems|issues)\b/.test(s)) return 'suggest';
    return null;
  }
  function routeLegacy(q) {
    var s = String(q || '').toLowerCase();
    if (/break|lunch/.test(s)) return 'break';
    if (/worked|who[^a-z]+(worked|was working)|work today/.test(s)) return 'worked';
    if (/sale|sold|money|revenue|total|earn|till|take/.test(s)) return 'sales';
    if (/open|waiting|pending|making|order|ticket/.test(s)) return 'open';
    if (/clock|shift|working|on staff|who[^a-z]+(here|in|on)/.test(s)) return 'clock';
    return null;
  }
  function route(q) {
    var n = routeNew(q); if (n) return n;
    var s = norm(q);
    if (!HOWTO.test(s)) {
      if (/\b(who|anyone|anybody)\b.*\b(worked|came in|was in|was here|has been in|have been in)\b/.test(s) || /\bwho clocked (in|out) today\b/.test(s)) return 'worked';
      if (/\b(how much|what)\b.*\b(made|make|brought in|took in|taken in|did we do)\b/.test(s) && /\b(we|today|so far|business|store|shop)\b/.test(s) && !/\b(i|my)\b/.test(s)) return 'sales';
      if (/\b(takings|intake|gross|how are (we|sales) doing)\b/.test(s)) return 'sales';
      if (/\b(who|anyone|anybody|is there anyone|how many( people| staff| employees)?)\b.*\b(here|in today|on today|on now|on right now|clocked in|punched in|on the clock|at work|on shift|working|staffed|checked in)\b/.test(s) && !/\bbreak|lunch\b/.test(s)) return 'clock';
      if (/^(staff|crew|team)( on| now| today)?$/.test(s)) return 'clock';
      if (/\b(what is|whats) (in the queue|on the board|in the kitchen|cooking|being made)\b/.test(s) || /\b(queue|active orders?)\b/.test(s)) return 'open';
    }
    return routeLegacy(q);
  }
  /* The one routing decision both pages share. A clear status question
     for a new answer goes to the records; otherwise /magic's order stands. */
  function decide(q, genie) {
    var idn = genie ? genie.matchIdentity(q) : null;
    if (idn) return { genie: idn };
    var g = genie ? genie.matchGenie(q) : null;
    var kind = route(q);
    if (kind && NEW_KINDS[kind]) return { kind: kind };
    if (g && g.score >= 4) return { genie: g.e };
    if (kind) return { kind: kind };
    if (g && g.score >= 3) return { genie: g.e };
    return {};
  }

  var DONT_KNOW = "I don't know that one yet — and Magic never guesses. Ask about this workplace's own work — what's behind, who's covering the floor, today's sales, open orders — and Magic answers instantly, right here.";
  var UNREACHABLE = "Magic couldn't reach this workplace's records just now — check the connection and ask again.";
  var LABELS = { behind: "What's behind right now?", floor: "Who's covering the floor?", shifts: 'Any open shifts?', busy: 'When are we busiest?', suggest: 'What needs my attention?', clock: "Who's on the clock?", break: "Who's on break?", sales: "Today's sales?", open: 'Open orders?', worked: 'Who worked today?' };

  /* ---------- a session for one signed-in seat ---------- */
  function connect(sb, uid) {
    var logins = null;
    function seats(fresh) {
      if (logins && !fresh) return Promise.resolve(logins);
      return query(sb, 'pow:logins', 800).then(function (rows) { if (rows) logins = rows; return rows; });
    }
    function read(kit) {
      return Promise.all([seats(true), fetchRecords(sb, ordersRoom(kit))]).then(function (x) {
        if (!x[0] || !x[1]) return null;
        var role = roleAt(x[0], uid, kit);
        if (!role) return { denied: true };
        return { role: role, kit: kit, a: analyze(x[1].rows, { history: x[1].history, seats: seatsAt(x[0], kit) }) };
      });
    }
    return {
      seats: seats, read: read,
      answer: function (kind, kit) {
        return read(kit).then(function (r) {
          if (!r) return { html: UNREACHABLE, ok: false };
          if (r.denied) return { html: 'This account has no seat at that workplace, so Magic can\'t read its records.', ok: false };
          return { html: answerFor(kind, r.a, esc(kitEst(kit)), r), ok: true, data: r };
        });
      }
    };
  }
  /* Pick one of MY workplaces: the radio channel's, then the session's, then the newest. */
  function chooseKit(loginRows, uid, hint) {
    hint = hint || {};
    var pool = loadKits().filter(function (k) { return k && kitCode(k) && roleAt(loginRows, uid, k); });
    if (!pool.length) return null;
    var room = String(hint.room || '');
    if (room.indexOf('wt:u:') === 0) {
      var cut = room.lastIndexOf(':'), name = room.slice(5, cut), code = room.slice(cut + 1);
      for (var i = 0; i < pool.length; i++) { var c = slug(kitChannel(pool[i])); if (kitCode(pool[i]) === code && (name === c || name.indexOf(c + '-') === 0 || pool[i].room === room)) return pool[i]; }
    }
    if (hint.kit) { for (var j = 0; j < pool.length; j++) if (ordersRoom(pool[j]) === ordersRoom(hint.kit)) return pool[j]; }
    var want = '';
    try { var f = JSON.parse(localStorage.getItem('powSessionV1') || 'null'); if (f) want = f.entitySlug || (f.entity ? slug(f.entity) : ''); } catch (e) {}
    if (want) { for (var m = 0; m < pool.length; m++) if (slug(kitEst(pool[m])) === want || slug(kitChannel(pool[m])) === want) return pool[m]; }
    var best = pool[0], bt = -1;
    pool.forEach(function (k) { var t = typeof k.at === 'number' ? k.at : Date.parse(k.at || ''); if (isNaN(t)) t = 0; if (t >= bt) { bt = t; best = k; } });
    return best;
  }

  /* Genie's knowledge stays in /magic, where Muse trains it. Other pages
     borrow that same table from this site on demand; if it can't be
     read, the record answers still work. */
  var genieLoad = null;
  function loadGenie() {
    if (genieLoad) return genieLoad;
    genieLoad = fetch('/magic.html', { credentials: 'same-origin' }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (html) {
      var A = '/* POW-GENIE-BEGIN */', B = '/* POW-GENIE-END */';
      var i = html.indexOf(A), j = html.indexOf(B);
      if (i < 0 || j < i) { genieLoad = null; return null; }
      return new Function(html.slice(i + A.length, j) + '\nreturn { matchGenie: matchGenie, matchIdentity: matchIdentity };')();
    }).catch(function () { genieLoad = null; return null; });
    return genieLoad;
  }

  /* ---------- styles + the suggestions panel ---------- */
  function injectStyle() {
    if (document.getElementById('powMagicStyle')) return;
    var st = document.createElement('style');
    st.id = 'powMagicStyle';
    st.textContent = [
      '.pmx{min-width:0;overflow-wrap:anywhere}',
      '.pmx [hidden]{display:none!important}',
      '.pmx-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.5rem;margin-bottom:.6rem}',
      '.pmx-head h2{margin:0!important}',
      '.pmx-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:.7rem}',
      '.pmx-item{border:1px solid var(--line,#2b2b2b);border-radius:12px;background:var(--panel2,#161616);padding:.85rem .95rem;display:flex;flex-direction:column;gap:.4rem;min-width:0}',
      '.pmx-title{font-weight:800;color:var(--ink,#f5f5f5);margin:0;font-size:1rem}',
      '.pmx-text{color:var(--ink,#f5f5f5);margin:0 0 .3rem;line-height:1.5;font-size:.95rem;flex:1}',
      '.pmx-btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:.35rem;min-height:44px;min-width:44px;max-width:100%;padding:.5rem 1.05rem;border-radius:999px;border:1px solid var(--ink,#f5f5f5);background:var(--ink,#f5f5f5);color:#000;font:inherit;font-size:.95rem;font-weight:700;line-height:1.25;text-align:center;text-decoration:none;cursor:pointer;touch-action:manipulation}',
      'html.light .pmx-btn{color:#fff}',
      '.pmx-btn.alt,html.light .pmx-btn.alt{background:transparent;color:var(--ink,#f5f5f5);border-color:var(--dim,#a8a8a8);font-weight:600}',
      '.pmx-btn:disabled{opacity:.55;cursor:default}',
      '.pmx-btn:focus-visible,.pmx-input:focus-visible{outline:2px solid var(--ink,#f5f5f5);outline-offset:2px}',
      '.pmx-item .pmx-btn{align-self:flex-start}',
      '.pmx-note{color:var(--dim,#a8a8a8);font-size:.84rem;line-height:1.55;margin:.7rem 0 0;text-align:left}',
      '.pmx-status{color:var(--ink,#f5f5f5);font-size:.93rem;margin:.5rem 0 0;min-height:1.4em}',
      '.pmx-status:empty{min-height:0;margin:0}',
      '.pmx-row{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center}',
      '.pmx-row.tight{margin-top:.6rem}',
      '.pmx-form{display:flex;gap:.5rem;margin-top:.7rem}',
      '.pmx-form .pmx-btn{flex:0 0 auto;white-space:nowrap}',
      '.pmx .pmx-input{box-sizing:border-box;flex:1 1 auto;min-width:0;width:100%;min-height:44px;font-size:16px}',
      '.pmx-answer{border:1px solid var(--line,#2b2b2b);border-radius:12px;background:var(--panel2,#161616);padding:.85rem .95rem;margin-top:.8rem;line-height:1.55;color:var(--ink,#f5f5f5)}',
      '.pmx-q{color:var(--dim,#a8a8a8);font-size:.88rem;margin-bottom:.25rem}',
      '.pmx-dot{width:.6rem;height:.6rem;border-radius:50%;background:currentColor;animation:pmxPulse 1.2s ease-in-out infinite}',
      '@keyframes pmxPulse{50%{opacity:.25}}',
      '@media (prefers-reduced-motion:reduce){.pmx-dot{animation:none}.pmx *{transition:none!important;animation:none!important}}',
      '@media (max-width:360px){.pmx-btn{padding:.5rem .8rem}}'
    ].join('\n');
    document.head.appendChild(st);
  }

  /* mountPanel(host, {compact}) -> { show(conn, kit) } */
  function mountPanel(host, opts) {
    opts = opts || {};
    injectStyle();
    host.classList.add('pmx');
    host.hidden = true; host.style.display = 'none';
    host.innerHTML = '<div class="pmx-head"><h2>✨ MAGIC SUGGESTS</h2><button type="button" class="pmx-btn alt" data-pmx="refresh">Refresh</button></div>' +
      '<div class="pmx-list" data-pmx="list"></div><p class="pmx-status" data-pmx="status" role="status"></p>' +
      (opts.compact ? '<div class="pmx-row tight"><a class="pmx-btn alt" data-pmx="more" href="/magic">Open Magic</a></div>' : '') +
      '<p class="pmx-note">Only owners and managers see this. Figured on this device from your workplace\'s own records. We track work, never people.</p>';
    function part(n) { return host.querySelector('[data-pmx="' + n + '"]'); }
    var conn = null, kit = null, gen = 0;
    function vis(on) { host.hidden = !on; host.style.display = on ? '' : 'none'; }
    function load() {
      var my = ++gen, c = conn, k = kit;
      if (!c || !k) { vis(false); return; }
      part('refresh').disabled = true;
      c.seats(true).then(function (rows) {
        if (my !== gen) return;
        if (!rows || !isLead(c.roleIn(rows, k))) { vis(false); part('list').innerHTML = ''; return; }
        vis(true);
        if (opts.compact) part('more').setAttribute('href', '/magic' + kitQuery(k));
        part('status').textContent = 'Checking ' + kitEst(k) + "'s records…";
        return c.read(k).then(function (r) {
          if (my !== gen) return;
          part('refresh').disabled = false;
          if (!r) { part('list').innerHTML = ''; part('status').textContent = "Magic couldn't reach the records just now. Tap Refresh to try again."; return; }
          if (r.denied || !isLead(r.role)) { vis(false); part('list').innerHTML = ''; return; }
          var list = suggestions(r.a, k), shown = opts.compact ? list.slice(0, 2) : list;
          part('list').innerHTML = shown.map(function (s) {
            return '<div class="pmx-item" data-suggest="' + s.id + '"><p class="pmx-title">' + esc(s.title) + '</p><p class="pmx-text">' + esc(s.text) + '</p><a class="pmx-btn" href="' + esc(s.href) + '">' + esc(s.action) + '</a></div>';
          }).join('');
          part('status').textContent = !list.length ? 'All clear: no slow tickets and no open shifts in the next 24 hours.' : (list.length > shown.length ? plural(list.length - shown.length, 'more suggestion') + ' on the Magic page.' : '');
        });
      });
    }
    part('refresh').addEventListener('click', load);
    return { show: function (c, k) { conn = c; kit = k; vis(false); part('list').innerHTML = ''; load(); }, refresh: load };
  }
  /* mountAsk(host, opts) -> { show(conn, kit) }
     A typed Ask Magic box for pages that had none (the dashboard).
     Read-only, goes through the same engine, the same session and the
     same workplace kit as the page, so it reads one business only. */
  function mountAsk(host, opts) {
    opts = opts || {};
    if (!host) return { show: function () {} };
    injectStyle();
    host.classList.add('pmx');
    host.innerHTML = '<h2>\ud83e\ude84 ASK MAGIC</h2>' +
      '<div class="pmx-row tight"><button type="button" class="pmx-btn alt" data-q="behind">What\'s behind right now?</button><button type="button" class="pmx-btn alt" data-q="floor">Who\'s covering the floor?</button></div>' +
      '<form class="pmx-form" data-a="form" autocomplete="off"><input type="text" class="pmx-input" data-a="box" maxlength="120" aria-label="Type a question for Magic" placeholder="Or type your question" enterkeyhint="send"><button type="submit" class="pmx-btn" data-a="go">\ud83e\ude84 Ask Magic</button></form>' +
      '<p class="pmx-status" data-a="status" role="status" aria-live="polite"></p>' +
      '<div class="pmx-answer" data-a="answer" hidden aria-live="polite"></div>';
    function part(n) { return host.querySelector('[data-a="' + n + '"]'); }
    var conn = null, kit = null, busy = false;
    function render(q, html) { var o = part('answer'); o.innerHTML = '<div class="pmx-q">\ud83e\ude84 \u00b7 ' + esc(q) + '</div><div>' + html + '</div>'; o.hidden = false; }
    function ask(q, kind) {
      q = trim(q).slice(0, 160);
      if (!q) { part('status').textContent = 'Type a question, or tap one of the quick questions.'; return; }
      if (busy) return;
      if (!conn || !kit) { render(q, 'Open your workplace on this device first. Magic answers from a workplace\'s own records.'); return; }
      busy = true; part('status').textContent = 'Reading ' + kitEst(kit) + '\'s records\u2026';
      var genie = (kind || routeNew(q)) ? Promise.resolve(null) : Promise.race([loadGenie(), new Promise(function (r) { setTimeout(function () { r(null); }, 4000); })]);
      genie.then(function (g) {
        var d = kind ? { kind: kind } : decide(q, g);
        if (d.genie) { render(q, esc(d.genie.text)); return; }
        if (!d.kind) { render(q, esc(DONT_KNOW)); return; }
        return conn.answer(d.kind, kit).then(function (r) { render(q, r.html); });
      }).catch(function () { render(q, 'Magic hit a snag. Please ask again.'); }).then(function () { busy = false; part('status').textContent = ''; });
    }
    part('form').addEventListener('submit', function (ev) { ev.preventDefault(); var q = part('box').value; if (trim(q)) part('box').value = ''; ask(q); });
    Array.prototype.forEach.call(host.querySelectorAll('[data-q]'), function (b) {
      b.addEventListener('click', function () { ask(b.textContent, b.getAttribute('data-q')); });
    });
    host.hidden = true; host.style.display = 'none';
    return { show: function (c, k) { conn = c; kit = k; var on = !!(c && k); host.hidden = !on; host.style.display = on ? '' : 'none'; } };
  }

  function connectFull(sb, uid) {
    var c = connect(sb, uid);
    c.roleIn = function (rows, kit) { return roleAt(rows, uid, kit); };
    return c;
  }

  root.POWMagic = {
    SLOW_MIN: SLOW_MIN, LABELS: LABELS, DONT_KNOW: DONT_KNOW, NEW_KINDS: NEW_KINDS,
    esc: esc, kitEst: kitEst, kitQuery: kitQuery, ordersRoom: ordersRoom,
    analyze: analyze, answerFor: answerFor, suggestions: suggestions, route: route, routeNew: routeNew, decide: decide,
    foldSeats: foldSeats, seatsAt: seatsAt, roleAt: roleAt, isLead: isLead,
    connect: connectFull, chooseKit: chooseKit, loadGenie: loadGenie, injectStyle: injectStyle, mountPanel: mountPanel, mountAsk: mountAsk, norm: norm
  };
})(typeof window !== 'undefined' ? window : this);
