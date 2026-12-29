/* ===== ASK MAGIC ON THE RADIO · Dec 29, 2026 =====
   One tap, one question, one spoken answer on /walkietalkie and /wt.
   The question goes to Magic only. This file never touches the
   channel composer (#wtText), never calls the radio's send path and
   never writes a record. The microphone opens only on a tap and
   closes after one question, on a second tap, when the page is
   hidden, or at the time cap. Inside the POW app the native PowSpeech
   bridge is used; its recording is dropped unread. */
(function () {
  'use strict';
  var M = window.POWMagic, host = document.getElementById('wtAskMagic');
  if (!M || !host || window.GALA_CHILD_MODE) return;
  M.injectStyle();

  var CAP_MS = 12000, QUIET_MS = 1600, MUTE_KEY = 'powMagicMutedV1';
  var muted = false;
  try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch (e) {}

  function nativePlugin() {
    try { var C = window.Capacitor; var P = C && C.Plugins && C.Plugins.PowSpeech; return (P && typeof P.start === 'function' && typeof P.stop === 'function') ? P : null; } catch (e) { return null; }
  }
  function webSR() { return window.SpeechRecognition || window.webkitSpeechRecognition || null; }
  function canSpeak() { return !!(window.speechSynthesis && window.SpeechSynthesisUtterance); }
  function radioBusy() {
    try { if ((typeof wtCap !== 'undefined' && wtCap) || (typeof wtStarting !== 'undefined' && wtStarting)) return true; } catch (e) {}
    return !!document.querySelector('#wtMic.listening, #powcBubble .recording, .powcCard .recording');
  }

  host.classList.add('pmx');
  host.innerHTML =
    '<div class="pmx-head"><h2>🪄 ASK MAGIC</h2><button type="button" class="pmx-btn alt" data-r="mute" aria-pressed="false"></button></div>' +
    '<button type="button" class="pmx-btn" data-r="mic" aria-pressed="false">🎙️ Ask Magic</button>' +
    '<p class="pmx-status" data-r="status" role="status" aria-live="polite"></p>' +
    '<form class="pmx-form" data-r="form" autocomplete="off"><input type="text" class="pmx-input" data-r="box" maxlength="120" aria-label="Type a question for Magic" placeholder="Or type a question for Magic" enterkeyhint="send"><button type="submit" class="pmx-btn alt" data-r="go">Ask</button></form>' +
    '<div class="pmx-row tight"><button type="button" class="pmx-btn alt" data-q="behind">What\'s behind right now?</button><button type="button" class="pmx-btn alt" data-q="floor">Who\'s covering the floor?</button></div>' +
    '<div class="pmx-answer" data-r="answer" hidden aria-live="polite"></div>' +
    '<p class="pmx-note">Private to you: your question goes to Magic only and is never sent to the channel. The mic listens for one question, then turns off. Voice is turned into text by your device or browser\'s speech service; POW keeps no recording. We track work, never people.</p>';
  host.hidden = false;
  function part(n) { return host.querySelector('[data-r="' + n + '"]'); }
  var mic = part('mic'), mute = part('mute'), status = part('status'), box = part('box'), out = part('answer');
  function say(t) { status.textContent = t || ''; }

  function paintMute() {
    mute.hidden = !canSpeak();
    mute.textContent = muted ? '🔇 Voice off' : '🔊 Voice on';
    mute.setAttribute('aria-pressed', muted ? 'true' : 'false');
    mute.setAttribute('aria-label', 'Mute spoken answers');
  }
  function hush() { try { if (canSpeak()) window.speechSynthesis.cancel(); } catch (e) {} }
  function speak(text) {
    if (muted || !canSpeak() || radioBusy()) return;
    try {
      hush();
      var clean = String(text).replace(/ · /g, ', ').replace(/#(\d+)/g, 'number $1').replace(/[\u2190-\u21FF\u2600-\u27BF\uFE0F]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|\uD83E[\uDC00-\uDFFF]/g, '').replace(/\s+/g, ' ').trim();
      if (clean.length > 420) clean = clean.slice(0, 420).replace(/\s+\S*$/, '') + '. The rest is on screen.';
      var u = new window.SpeechSynthesisUtterance(clean);
      u.lang = 'en-US';
      window.speechSynthesis.speak(u);
    } catch (e) {}
  }
  /* iPhone Safari only lets a page speak later if speech was touched inside a tap. */
  var primed = false;
  function prime() {
    if (primed || muted || !canSpeak()) return;
    primed = true;
    try { var u = new window.SpeechSynthesisUtterance(' '); u.volume = 0; window.speechSynthesis.speak(u); } catch (e) {}
  }
  mute.addEventListener('click', function () {
    muted = !muted;
    try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch (e) {}
    if (muted) hush(); else prime();
    paintMute();
  });
  paintMute();

  /* ---------- asking ---------- */
  var conn = null, connUid = '', asking = false;
  function render(q, html, badge, doors) {
    out.innerHTML = '<div class="pmx-q">' + M.esc((badge || '🪄') + ' · ' + q) + '</div><div data-r="words">' + html + '</div>' +
      (doors && doors.length ? '<div class="pmx-row tight">' + doors.map(function (d) { return '<a class="pmx-btn alt" href="' + M.esc(d[0]) + '">' + M.esc(d[1]) + '</a>'; }).join('') + '</div>' : '');
    out.hidden = false;
    speak(part('words').textContent);
  }
  function ask(q, kind) {
    q = String(q || '').replace(/^\s+|\s+$/g, '').slice(0, 160);
    if (!q) { say('Say or type a question for Magic.'); return; }
    if (asking) return;
    var client = (typeof sb !== 'undefined') ? sb : null, user = (typeof me !== 'undefined') ? me : null;
    if (!client || !user) { say('Sign in to ask Magic.'); return; }
    if (!conn || connUid !== user.id) { conn = M.connect(client, user.id); connUid = user.id; }
    asking = true; say('Magic is checking…');
    var genie = (kind || M.routeNew(q)) ? Promise.resolve(null) : Promise.race([M.loadGenie(), new Promise(function (r) { setTimeout(function () { r(null); }, 4000); })]);
    genie.then(function (g) {
      var d = kind ? { kind: kind } : M.decide(q, g);
      if (d.genie) { render(q, M.esc(d.genie.text), '🧞 Genie', d.genie.doors); return; }
      if (!d.kind) { render(q, M.esc(M.DONT_KNOW), '🪄 Magic', [['/magic', 'Open Magic']]); return; }
      return conn.seats(true).then(function (rows) {
        if (!rows) { render(q, M.esc("Magic couldn't reach this workplace's records just now — check the connection and ask again.")); return; }
        var hint = {}; try { if (window.__powWtWhere) hint = window.__powWtWhere() || {}; } catch (e) {}
        var kit = M.chooseKit(rows, user.id, hint);
        if (!kit) { render(q, 'Open your workplace on this device first. Magic answers from a workplace\'s own records.', '🪄 Magic', [['/magic', 'Open Magic']]); return; }
        return conn.answer(d.kind, kit).then(function (r) { render(q, r.html, '🪄 ' + M.kitEst(kit)); });
      });
    }).catch(function () { render(q, 'Magic hit a snag. Please ask again.'); }).then(function () { asking = false; say(''); });
  }
  part('form').addEventListener('submit', function (ev) {
    ev.preventDefault(); ev.stopPropagation();
    if (session) cancel();
    prime();
    var q = box.value; if (q.replace(/\s/g, '') && !asking) box.value = '';
    ask(q);
  });
  box.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') ev.stopPropagation(); });
  Array.prototype.forEach.call(host.querySelectorAll('[data-q]'), function (b) {
    b.addEventListener('click', function () { if (session) cancel(); prime(); ask(b.textContent, b.getAttribute('data-q')); });
  });

  /* ---------- listening: one question ---------- */
  var session = null;
  function paintMic(on) {
    mic.innerHTML = on ? '<span class="pmx-dot" aria-hidden="true"></span>Listening… tap when done' : '🎙️ Ask Magic';
    mic.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  function fallback(msg) { say(msg); try { box.focus(); } catch (e) {} }
  function finish(s, text, err) {
    if (session !== s) return;
    session = null; clearTimeout(s.cap); clearTimeout(s.quiet);
    paintMic(false);
    text = String(text || '').replace(/^\s+|\s+$/g, '');
    if (s.cancelled) { say(''); return; }
    if (text) { ask(text); return; }
    if (err === 'not-allowed' || err === 'service-not-allowed' || err === 'denied') fallback('The microphone or speech service isn\'t allowed here. Type your question below, or use your keyboard\'s mic.');
    else if (err && err !== 'no-speech' && err !== 'aborted') fallback('Voice isn\'t working right now. Type your question below, or use your keyboard\'s mic.');
    else say('I didn\'t catch that. Tap Ask Magic to try again, or type below.');
  }
  function cancel() { var s = session; if (!s) return; s.cancelled = true; try { s.abort(); } catch (e) {} finish(s, ''); }

  function listenWeb(s, SR) {
    var r = new SR(), heard = '', err = '';
    r.lang = 'en-US'; r.continuous = false; r.interimResults = true; r.maxAlternatives = 1;
    r.onresult = function (ev) {
      if (session !== s) return;
      var t = '', fin = false;
      for (var i = 0; i < ev.results.length; i++) { t += ev.results[i][0].transcript; if (ev.results[i].isFinal) fin = true; }
      heard = t; say('“' + t + '”');
      clearTimeout(s.quiet);
      if (fin) { s.abort(); finish(s, heard); }
      else s.quiet = setTimeout(s.stop, QUIET_MS + 400);
    };
    r.onerror = function (ev) { err = (ev && ev.error) || 'error'; finish(s, heard, err); };
    r.onend = function () { finish(s, heard, err); };
    s.abort = function () { r.onresult = r.onerror = r.onend = null; try { r.abort(); } catch (e) {} };
    s.stop = function () { try { r.stop(); } catch (e) {} setTimeout(function () { if (session === s) { s.abort(); finish(s, heard, err); } }, 1200); };
    r.start();
  }

  function listenNative(s, P) {
    var heard = '', handles = [], started = false, stopping = false;
    function drop() { handles.forEach(function (h) { try { h.remove(); } catch (e) {} }); handles = []; }
    function on(name, fn) { return Promise.resolve(P.addListener(name, fn)).then(function (h) { if (!h) return; if (session !== s) { try { h.remove(); } catch (e) {} } else handles.push(h); }); }
    function halt() { try { return Promise.resolve(P.stop()); } catch (e) { return Promise.reject(e); } }
    s.abort = function () { drop(); if (started && !stopping) { stopping = true; halt().catch(function () {}); } };
    s.stop = function () {
      if (stopping) return;
      if (!started) { s.wantStop = true; return; }
      stopping = true; clearTimeout(s.quiet);
      halt().then(function (res) { drop(); finish(s, (res && res.text) || heard); }, function () { drop(); finish(s, heard); });
    };
    Promise.resolve(typeof P.isAvailable === 'function' ? P.isAvailable() : { available: true }).then(function (av) {
      if (session !== s) return;
      if (av && (av.status === 'denied' || av.status === 'restricted')) { finish(s, '', 'denied'); return; }
      if (av && av.available === false) { finish(s, '', 'unavailable'); return; }
      return Promise.all([
        on('partialResult', function (e) {
          if (session !== s || !e || !e.text) return;
          heard = String(e.text); say('“' + heard + '”');
          clearTimeout(s.quiet);
          if (e.isFinal) s.stop(); else s.quiet = setTimeout(s.stop, QUIET_MS);
        }),
        on('captureEnded', function (e) { stopping = true; drop(); finish(s, (e && e.text) || heard); })
      ]).then(function () {
        if (session !== s) return;
        return Promise.resolve(P.start()).then(function () {
          started = true;
          if (session !== s) { stopping = true; halt().catch(function () {}); return; }
          clearTimeout(s.cap); s.cap = setTimeout(s.stop, CAP_MS); /* the cap starts after any permission prompt */
          if (s.wantStop) s.stop();
        });
      });
    }).catch(function () { drop(); finish(s, '', 'unavailable'); });
  }

  mic.addEventListener('click', function () {
    if (session) { session.stop(); return; }
    if (asking) return;
    if (radioBusy()) { say('Finish your radio message first, then ask Magic.'); return; }
    var P = nativePlugin(), SR = webSR();
    if (!P && !SR) { fallback('Voice questions aren\'t supported in this browser. Type your question below, or use your keyboard\'s mic.'); return; }
    hush(); prime();
    var s = session = { stop: function () {}, abort: function () {} };
    paintMic(true); say('Listening for one question. The channel can\'t hear this.');
    s.cap = setTimeout(function () { s.stop(); }, CAP_MS);
    try { if (P) listenNative(s, P); else listenWeb(s, SR); }
    catch (e) { finish(s, '', 'unavailable'); }
  });

  /* The radio always wins: starting a channel message ends Magic's turn. */
  function yieldToRadio(ev) {
    var t = ev.target && ev.target.closest ? ev.target.closest('#wtMic, #powcBubble, .powcCard') : null;
    if (!t) return;
    cancel(); hush();
  }
  document.addEventListener('pointerdown', yieldToRadio, true);
  document.addEventListener('click', yieldToRadio, true);
  document.addEventListener('visibilitychange', function () { if (document.hidden) { cancel(); hush(); } });
  window.addEventListener('pagehide', function () { cancel(); hush(); });

  if (!nativePlugin() && !webSR()) say('Voice questions aren\'t supported in this browser. Type your question below, or use your keyboard\'s mic.');
})();
