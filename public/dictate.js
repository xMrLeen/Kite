/* Chorus speech-to-prompt (rules and states: public/dictate-core.js).
   Hold the mic to talk, or tap it to lock; while you speak the words appear in the field, dimmed, with a cursor.
   Stop → 220 ms more listening → the text is yours to edit, the keyboard opens. It is NEVER sent by itself.
   Cancel: the X, Esc, or slide up while holding. Screen locked / app switched: what was heard stays, the next take is added.
   Recognition runs on the computer (Parakeet, lib/voice.js): the audio goes from the phone to your own PC only and is gone
   once it is text. Where that is not ready, the browser's own recognition can be allowed (it may send audio to Google/Apple).
   BFDictate.attach(textarea, { host }) → { el, machine, start, stop, cancel } */
(function () {
  'use strict';
  const D = window.DictateCore;
  CI18N.add({
    de: {
      'dc.mic': 'Diktieren (halten zum Sprechen, tippen zum Einrasten)', 'dc.stop': 'Aufnahme beenden', 'dc.cancel': 'Abbrechen', 'dc.hold': 'Loslassen zum Beenden · nach oben wischen zum Abbrechen',
      'dc.locked': 'Läuft · tippe ■ zum Beenden', 'dc.finalizing': 'Wird geschrieben…', 'dc.perm': 'Mikrofon-Zugriff erlauben…', 'dc.replace': 'Ersetzen', 'dc.append': 'Anhängen',
      'dc.mode': 'Diktat ersetzt oder ergänzt den Entwurf', 'dc.refine': 'Als klaren Prompt', 'dc.refineTip': 'Schreibt das Diktat in eine präzise Anweisung um. Begriffe, Pfade und Links bleiben exakt.',
      'dc.refining': 'Formuliere um…', 'dc.undo': 'Rückgängig', 'dc.rewritten': 'Umformuliert ({model}). Bearbeiten oder rückgängig machen.', 'dc.refineKept': 'Nicht umformuliert: „{lost}" wäre verändert worden. Original behalten.',
      'dc.refineNoModel': 'Zum Umformulieren ein Modell verbinden (Einstellungen → Providers).', 'dc.lang': 'Diktatsprache',
      'dc.interrupted': 'Aufnahme unterbrochen ({why}). Der Text bleibt – tippe aufs Mikrofon für einen zweiten Teil.', 'dc.why.hidden': 'App gewechselt oder Bildschirm gesperrt', 'dc.why.stalled': 'das Mikrofon liefert nichts mehr', 'dc.why.ended': 'das Mikrofon wurde getrennt',
      'dc.insecure': 'Das Mikrofon braucht eine sichere Verbindung (HTTPS). Öffne Chorus über die Tailscale-HTTPS-Adresse (tailscale serve 7777) oder auf diesem Rechner über http://localhost.',
      'dc.denied': 'Mikrofon ist blockiert.', 'dc.nomic': 'Kein Mikrofon gefunden.', 'dc.fail': 'Spracherkennung fehlgeschlagen: {msg}', 'dc.notReady': 'Die Spracherkennung auf dem PC ist noch nicht bereit ({state}).',
      'dc.useBrowser': 'Erkennung im Browser erlauben', 'dc.useBrowserTip': 'Nur wenn die Erkennung auf dem PC nicht bereit ist. Der Browser kann das Audio an Google/Apple senden.',
      'dc.where.ios': 'Wieder erlauben: iPhone-Einstellungen → Safari → Mikrofon, oder in Safari aA → Website-Einstellungen → Mikrofon.', 'dc.where.android': 'Wieder erlauben: Schloss-Symbol neben der Adresse → Berechtigungen → Mikrofon.',
      'dc.where.desktop': 'Wieder erlauben: Schloss-Symbol in der Adresszeile → Mikrofon → Zulassen.', 'dc.permState.granted': 'Mikrofon erlaubt', 'dc.permState.denied': 'Mikrofon blockiert', 'dc.permState.prompt': 'Mikrofon: fragt beim ersten Mal',
      'dc.recording': 'Aufnahme läuft', 'dc.live': 'Live-Transkript', 'dc.retry': 'Nochmal',
    },
    en: {
      'dc.mic': 'Dictate (hold to talk, tap to lock)', 'dc.stop': 'Stop recording', 'dc.cancel': 'Cancel', 'dc.hold': 'Release to stop · slide up to cancel',
      'dc.locked': 'Recording · tap ■ to stop', 'dc.finalizing': 'Writing it down…', 'dc.perm': 'Allow microphone access…', 'dc.replace': 'Replace', 'dc.append': 'Append',
      'dc.mode': 'Dictation replaces or adds to the draft', 'dc.refine': 'As a clear prompt', 'dc.refineTip': 'Rewrites the dictation as a precise instruction. Terms, paths and links stay exact.',
      'dc.refining': 'Rewriting…', 'dc.undo': 'Undo', 'dc.rewritten': 'Rewritten ({model}). Edit it or undo.', 'dc.refineKept': 'Not rewritten: “{lost}” would have changed. Kept the original.',
      'dc.refineNoModel': 'Connect a model to rewrite (Settings → Providers).', 'dc.lang': 'Dictation language',
      'dc.interrupted': 'Recording stopped ({why}). The text stays – tap the mic for a second part.', 'dc.why.hidden': 'app switched or screen locked', 'dc.why.stalled': 'the microphone went silent', 'dc.why.ended': 'the microphone was disconnected',
      'dc.insecure': 'The microphone needs a secure connection (HTTPS). Open Chorus through the Tailscale HTTPS address (tailscale serve 7777), or on this computer through http://localhost.',
      'dc.denied': 'The microphone is blocked.', 'dc.nomic': 'No microphone found.', 'dc.fail': 'Speech recognition failed: {msg}', 'dc.notReady': 'Speech recognition on the PC is not ready yet ({state}).',
      'dc.useBrowser': 'Allow recognition in the browser', 'dc.useBrowserTip': 'Only when recognition on the PC is not ready. The browser may send audio to Google/Apple.',
      'dc.where.ios': 'To allow it again: iPhone Settings → Safari → Microphone, or in Safari aA → Website Settings → Microphone.', 'dc.where.android': 'To allow it again: lock icon next to the address → Permissions → Microphone.',
      'dc.where.desktop': 'To allow it again: lock icon in the address bar → Microphone → Allow.', 'dc.permState.granted': 'Microphone allowed', 'dc.permState.denied': 'Microphone blocked', 'dc.permState.prompt': 'Microphone: asks the first time',
      'dc.recording': 'Recording', 'dc.live': 'Live transcript', 'dc.retry': 'Again',
    },
  });
  const PREF_KEY = 'chorusDictate';
  const pref = Object.assign({ mode: 'append', lang: 'de', refine: false, browser: false }, (() => { try { return JSON.parse(localStorage.getItem(PREF_KEY) || '{}'); } catch { return {}; } })());
  const savePref = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(pref)); } catch {} };
  const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/.test(navigator.userAgent);
  const where = () => CT(isIOS ? 'dc.where.ios' : isAndroid ? 'dc.where.android' : 'dc.where.desktop');
  const NEAR = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const buzz = p => { try { if (navigator.vibrate) navigator.vibrate(p); } catch {} };
  const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>';
  const STOP = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2.5" fill="currentColor"/></svg>';
  const X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>';

  // ── is recognition on the PC ready? ──
  let vs = { at: 0, st: null };
  // a look (GET) costs nothing; "warm" (POST) loads the model on the PC, so only when a recording really starts
  async function voiceState(warm) { if (!warm && Date.now() - vs.at < 20000 && vs.st) return vs.st; try { const r = await api('/api/voice' + (warm ? '/warm' : ''), warm ? { method: 'POST' } : {}); vs = { at: Date.now(), st: r }; } catch (e) { vs = { at: Date.now(), st: { state: 'old', error: e.message } }; } return vs.st; }
  async function micPermission() { try { if (!navigator.permissions) return ''; const p = await navigator.permissions.query({ name: 'microphone' }); return p.state; } catch { return ''; } }

  // ── PCM helpers (16 kHz mono floats from BFv2.openMic) ──
  function pcm64(f) { const i = new Int16Array(f.length); for (let k = 0; k < f.length; k++) { const s = Math.max(-1, Math.min(1, f[k])); i[k] = s < 0 ? s * 32768 : s * 32767; } const u = new Uint8Array(i.buffer); let s = ''; for (let k = 0; k < u.length; k += 32768) s += String.fromCharCode.apply(null, u.subarray(k, k + 32768)); return btoa(s); }
  function quietAt(x, from, to) { let best = Infinity, at = to; for (let i = from; i + 4800 <= to; i += 800) { let e = 0; for (let k = i; k < i + 4800; k += 4) e += x[k] * x[k]; if (e < best) { best = e; at = i + 2400; } } return at; }
  const SEG = 14 * 16000, CUT = 6 * 16000; // long takes are locked in piece by piece, cut at a pause: less to send again for the live preview

  /** one recording through the PC's recogniser. cb: partial(text), commit(text). Returns { stop(): Promise<finalText>, cancel(), level, onLevel } */
  async function serverTake(cb, ctx) {
    let chunks = [], held = 0, live = true, cancelled = false, close = () => {}, wake = () => {}, lastMs = 0, preN = -1, fails = 0, gotAt = performance.now();
    const flat = () => { const a = new Float32Array(held); let o = 0; for (const c of chunks) { a.set(c, o); o += c.length; } return a; };
    const tx = (x, partial) => api('/api/transcribe', { method: 'POST', body: { pcm: pcm64(x), rate: 16000, partial } });
    const take = { level: 0, stalled: () => performance.now() - gotAt > 3500 };
    close = await window.BFv2.openMic(x => {
      if (!live) return; gotAt = performance.now();
      chunks.push(x); held += x.length;
      let e = 0; for (let i = 0; i < x.length; i += 4) e += x[i] * x[i];
      take.level = Math.min(1, Math.sqrt(e / (x.length / 4)) * 7); if (take.onLevel) take.onLevel(take.level);
    }, { ctx, swap: b => { chunks = b; held = b.reduce((n, c) => n + c.length, 0); }, say: (m, k) => toast(m, k) });
    let final = '', resolveDone; const done = new Promise(r => { resolveDone = r; });
    (async () => {
      while (!cancelled) {
        try {
          if (held > SEG) { const all = flat(), k = chunks.length, at = quietAt(all, CUT, SEG); const r = await tx(all.subarray(0, at), false); if (cancelled) break; if (r.text) cb.commit(r.text); chunks = [all.slice(at), ...chunks.slice(k)]; held = chunks.reduce((n, c) => n + c.length, 0); preN = -1; cb.partial(''); fails = 0; continue; }
          if (!live) { final = held > 1600 ? ((await tx(flat(), false)).text || '') : ''; break; }
          if (held !== preN && held >= 6400) { const n = held, t = performance.now(), r = await tx(flat(), true); lastMs = performance.now() - t; if (!r.skipped && !cancelled && live) { preN = n; cb.partial(r.text || ''); } }
          fails = 0;
        } catch (e) { if (++fails > 2 || !live) { take.error = e; break; } }
        if (live) await new Promise(r => { wake = r; setTimeout(r, Math.max(NEAR ? 350 : 1100, lastMs * 1.5)); });
      }
      chunks = []; held = 0; // the audio is gone once it is text
      resolveDone();
    })();
    take.stop = async () => { if (!live) return done.then(() => final); live = false; close(); wake(); await done; if (take.error && !final) throw take.error; return final; };
    take.cancel = () => { cancelled = true; live = false; close(); wake(); chunks = []; held = 0; };
    return take;
  }
  /** the browser's own recognition (behind a switch: it may send audio to Google/Apple) */
  function browserTake(cb, lang) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition; if (!SR) return null;
    const r = new SR(); r.lang = lang === 'en' ? 'en-US' : 'de-DE'; r.continuous = true; r.interimResults = true;
    let committed = '', interim = '', ended, endP = new Promise(res => { ended = res; });
    const take = { level: 0.3, stalled: () => false };
    r.onresult = e => { interim = ''; for (let i = e.resultIndex; i < e.results.length; i++) { const t = e.results[i][0].transcript; if (e.results[i].isFinal) { committed += ' ' + t; cb.commit(t); } else interim += t; } cb.partial(interim); };
    r.onerror = e => { take.error = new Error(e.error); }; r.onend = () => ended();
    r.start();
    take.stop = async () => { try { r.stop(); } catch {} await Promise.race([endP, new Promise(res => setTimeout(res, 1500))]); if (take.error && take.error.message !== 'no-speech' && !committed.trim()) throw take.error; return interim; };
    take.cancel = () => { try { r.abort(); } catch {} };
    return take;
  }

  /** host: where the mic button goes; row: the composer line that the recording panel sits above and the options below */
  function attach(ta, { host, lang, row } = {}) {
    const m = D.machine({ mode: pref.mode, lang: lang || pref.lang, text: ta.value });
    const wrap = ta.parentNode; wrap.classList.add('dc-field');
    const mirror = document.createElement('div'); mirror.className = 'dc-mirror'; mirror.setAttribute('aria-hidden', 'true'); wrap.appendChild(mirror);
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'dc-mic'; btn.innerHTML = MIC; btn.setAttribute('aria-label', CT('dc.mic')); btn.title = CT('dc.mic');
    const panel = document.createElement('div'); panel.className = 'dc-panel'; panel.hidden = true; panel.setAttribute('role', 'status'); panel.setAttribute('aria-live', 'polite');
    panel.innerHTML = `<button type="button" class="dc-x" aria-label="${E(CT('dc.cancel'))}">${X}</button><canvas class="dc-wave" width="240" height="56" aria-hidden="true"></canvas><span class="dc-time" aria-label="${E(CT('dc.recording'))}">0:00</span><span class="dc-hint"></span><button type="button" class="dc-stop" aria-label="${E(CT('dc.stop'))}">${STOP}</button>`;
    const note = document.createElement('div'); note.className = 'dc-note'; note.hidden = true; note.setAttribute('role', 'status');
    const opts = document.createElement('div'); opts.className = 'dc-opts';
    (host || wrap).append(btn);
    const line = row || wrap; line.before(panel); line.after(note); note.after(opts);
    const wave = panel.querySelector('canvas'), wctx = wave.getContext('2d'), levels = new Array(40).fill(0);
    let take = null, locked = false, down = null, timer = 0, raf = 0, refineSeq = 0;

    function drawOpts() {
      const s = m.snapshot();
      opts.innerHTML = `<div class="dc-seg" role="group" aria-label="${E(CT('dc.mode'))}"><button type="button" data-mode="replace" aria-pressed="${pref.mode === 'replace'}">${E(CT('dc.replace'))}</button><button type="button" data-mode="append" aria-pressed="${pref.mode === 'append'}">${E(CT('dc.append'))}</button></div>`
        + `<button type="button" class="dc-chip${pref.refine ? ' on' : ''}" data-refine aria-pressed="${pref.refine}" title="${E(CT('dc.refineTip'))}">${E(CT('dc.refine'))}</button>`
        + (s.canUndo ? `<button type="button" class="dc-chip" data-undo>${E(CT('dc.undo'))}</button>` : '')
        + `<button type="button" class="dc-chip dc-lang" data-lang aria-label="${E(CT('dc.lang'))}: ${pref.lang.toUpperCase()}">${pref.lang.toUpperCase()}</button>`;
    }
    opts.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.mode) { pref.mode = b.dataset.mode; m.setMode(pref.mode); savePref(); }
      if ('refine' in b.dataset) { pref.refine = !pref.refine; savePref(); if (pref.refine && m.state === 'draft' && ta.value.trim()) refine(); }
      if ('undo' in b.dataset) { m.send('UNDO'); ta.value = m.snapshot().text; fire(); say(''); }
      if ('lang' in b.dataset) { pref.lang = pref.lang === 'de' ? 'en' : 'de'; m.setLang(pref.lang); savePref(); }
      drawOpts();
    });
    const fire = () => ta.dispatchEvent(new Event('input', { bubbles: true }));
    function say(text, kind = '', actions = '') { note.hidden = !text; note.className = 'dc-note ' + kind; note.innerHTML = text ? `<span>${E(text)}</span>${actions}` : ''; }
    function show(s) {
      const rec = s.state === 'recording' || s.state === 'permission', busy = s.state === 'finalizing';
      wrap.classList.toggle('dc-live', rec || busy);
      btn.classList.toggle('rec', rec); btn.classList.toggle('busy', busy); btn.setAttribute('aria-pressed', String(rec));
      btn.innerHTML = rec && locked ? STOP : MIC; btn.setAttribute('aria-label', CT(rec ? 'dc.stop' : 'dc.mic'));
      panel.hidden = !(rec || busy); panel.classList.toggle('locked', locked); panel.classList.toggle('fin', busy);
      panel.querySelector('.dc-hint').textContent = s.state === 'permission' ? CT('dc.perm') : busy ? CT('dc.finalizing') : locked ? CT('dc.locked') : CT('dc.hold');
      if (rec || busy) { // the live text: what was there, plus what is being heard, dimmed, with a cursor
        ta.readOnly = true; ta.value = s.live; fire(); fitMirror();
        const base = s.base ? s.base.replace(/\s+$/, '') + ' ' : '', heard = s.live.slice(Math.min(base.length, s.live.length));
        mirror.innerHTML = `<span class="dc-base">${E(s.base ? s.live.slice(0, base.length) : '')}</span><span class="dc-heard">${E(heard)}</span><span class="dc-caret"></span>`;
        mirror.scrollTop = mirror.scrollHeight; ta.scrollTop = ta.scrollHeight;
      } else { mirror.innerHTML = ''; ta.readOnly = false; }
    }
    // the overlay sits exactly on the field: same box, same font, same wrapping, so the words do not jump when it goes
    function fitMirror() {
      const cs = getComputedStyle(ta), wr = wrap.getBoundingClientRect(), r = ta.getBoundingClientRect();
      Object.assign(mirror.style, { left: (r.left - wr.left) + 'px', top: (r.top - wr.top) + 'px', width: r.width + 'px', height: r.height + 'px',
        padding: cs.padding, font: cs.font, lineHeight: cs.lineHeight, letterSpacing: cs.letterSpacing, borderWidth: cs.borderWidth, borderStyle: 'solid', borderColor: 'transparent', textAlign: cs.textAlign, boxSizing: cs.boxSizing });
    }
    m.on((s, ev) => {
      show(s);
      if (ev.type === 'FINAL' || ev.type === 'CANCEL' || ev.type === 'FAIL' || ev.type === 'DENIED') { ta.value = s.text; fire(); }
      drawOpts();
    });
    // the user types: the draft follows
    ta.addEventListener('input', () => { if (!ta.readOnly && !['recording', 'finalizing', 'permission'].includes(m.state)) { if (m.can('EDIT')) m.send('EDIT', { text: ta.value }); else m.setText(ta.value); } });

    function tickTime() { const s = m.snapshot(), sec = Math.floor(s.elapsed / 1000); panel.querySelector('.dc-time').textContent = Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); if (take && take.stalled && take.stalled() && m.state === 'recording' && !document.hidden) interrupt('stalled'); }
    function drawWave() {
      raf = requestAnimationFrame(drawWave);
      levels.push(take ? take.level : 0); levels.shift();
      const W = wave.width, H = wave.height, n = levels.length, bw = W / n; wctx.clearRect(0, 0, W, H);
      wctx.fillStyle = getComputedStyle(panel).getPropertyValue('--dc-wave') || '#E6B460';
      for (let i = 0; i < n; i++) { const h = Math.max(4, levels[i] * H * 0.9), x = i * bw + bw * 0.22, y = (H - h) / 2; wctx.globalAlpha = 0.35 + 0.65 * (i / n); wctx.beginPath(); if (wctx.roundRect) wctx.roundRect(x, y, bw * 0.56, h, 3); else wctx.rect(x, y, bw * 0.56, h); wctx.fill(); }
    }
    async function start() {
      if (!m.can('START')) return;
      if (!window.isSecureContext || !navigator.mediaDevices) { m.send('START'); m.send('DENIED', { code: 'insecure' }); say(CT('dc.insecure'), 'bad'); return; }
      say(''); m.setMode(pref.mode); m.setLang(pref.lang); m.setText(ta.value);
      m.send('START'); buzz(12);
      // still inside the tap: the audio engine starts now (iOS keeps an engine started later silent)
      let ctx = null; try { const AC = window.AudioContext || window.webkitAudioContext; ctx = new AC({ sampleRate: 16000 }); ctx.resume().catch(() => {}); } catch { ctx = null; }
      let st = vs.st && Date.now() - vs.at < 120000 ? vs.st : await voiceState();
      if (st.state === 'ready') voiceState(true); else st = await voiceState(true); // ready: load it while you speak; not ready: ask it to get ready and say why
      const useBrowser = st.state !== 'ready' && pref.browser && (window.SpeechRecognition || window.webkitSpeechRecognition);
      try {
        const cb = { partial: t => m.send('PARTIAL', { text: t }), commit: t => m.send('COMMIT', { text: t }) };
        if (st.state !== 'ready' && !useBrowser) throw Object.assign(new Error(CT('dc.notReady', { state: st.state === 'downloading' ? Math.round((st.progress || 0) * 100) + '%' : st.error || st.state })), { code: 'not-ready' });
        if (useBrowser && ctx) { ctx.close().catch(() => {}); ctx = null; }
        take = useBrowser ? browserTake(cb, pref.lang) : await serverTake(cb, ctx);
        if (m.state !== 'permission') { take.cancel(); take = null; return; } // cancelled while the permission prompt was up
        m.send('GRANTED');
        timer = setInterval(tickTime, 250); drawWave();
      } catch (e) {
        take = null; if (ctx) ctx.close().catch(() => {});
        const denied = e && /NotAllowed|Security|Permission/i.test(e.name || e.message), none = e && e.name === 'NotFoundError';
        m.send(denied ? 'DENIED' : 'FAIL', { code: denied ? 'denied' : none ? 'nomic' : e.code || 'failed', message: e.message });
        say(denied ? CT('dc.denied') + ' ' + where() : none ? CT('dc.nomic') : e.message, 'bad', e.code === 'not-ready' && (window.SpeechRecognition || window.webkitSpeechRecognition) && !pref.browser ? `<button type="button" class="dc-chip" data-browser title="${E(CT('dc.useBrowserTip'))}">${E(CT('dc.useBrowser'))}</button>` : '');
      }
    }
    async function stop(why) {
      if (m.state === 'permission') return cancel();
      if (!m.can('STOP') && !why) return;
      if (why) m.send('INTERRUPT', { reason: why }); else m.send('STOP');
      buzz([8, 40, 8]); end();
      if (!why) { ta.readOnly = false; try { ta.focus({ preventScroll: true }); } catch {} } // inside the tap: the phone's keyboard may open
      const t = take; take = null;
      let text = '';
      try { if (!why) await new Promise(r => setTimeout(r, 220)); text = t ? await t.stop() : ''; } // a moment more listening: the last word is not cut off
      catch (e) { m.send('FAIL', { code: 'failed', message: e.message }); say(CT('dc.fail', { msg: e.message }), 'bad'); return; }
      if (m.state !== 'finalizing') return; // cancelled meanwhile
      m.send('FINAL', { text });
      const s = m.snapshot();
      ta.value = s.text; fire(); ta.readOnly = false;
      if (s.interrupted) say(CT('dc.interrupted', { why: CT('dc.why.' + s.interrupted) }), 'warn');
      if (!why) { try { ta.focus({ preventScroll: true }); const n = ta.value.length; ta.setSelectionRange(n, n); } catch {} }
      if (pref.refine && s.text.trim()) refine();
    }
    function cancel() {
      if (!m.can('CANCEL')) return;
      if (take) { take.cancel(); take = null; }
      end(); m.send('CANCEL'); say(''); buzz(6);
    }
    function interrupt(why) { if (m.state === 'recording') stop(why); else if (m.state === 'permission') cancel(); }
    function end() { clearInterval(timer); cancelAnimationFrame(raf); locked = false; levels.fill(0); }
    async function refine() {
      const text = ta.value.trim(); if (!text) return;
      const seq = ++refineSeq; say(CT('dc.refining'), 'busy');
      try {
        const r = await api('/api/dictate/refine', { method: 'POST', body: { text, lang: pref.lang } });
        if (seq !== refineSeq || ta.value.trim() !== text) return; // the user went on typing: their words win
        const chk = D.checkRewrite(text, r.text);
        if (!chk.ok) { say(CT('dc.refineKept', { lost: chk.lost.slice(0, 2).join('", "') }), 'warn'); return; }
        m.send('REWRITTEN', { text: r.text }); ta.value = m.snapshot().text; fire(); drawOpts();
        say(CT('dc.rewritten', { model: r.model || '' }), 'ok', `<button type="button" class="dc-chip" data-undo>${E(CT('dc.undo'))}</button>`);
      } catch (e) { if (seq === refineSeq) say(/no model|409/i.test(e.message) || /connected/i.test(e.message) ? CT('dc.refineNoModel') : e.message, 'warn'); }
    }
    note.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if ('undo' in b.dataset) { m.send('UNDO'); ta.value = m.snapshot().text; fire(); say(''); drawOpts(); }
      if ('browser' in b.dataset) { pref.browser = true; savePref(); say(''); }
    });

    // ── the gesture: hold = push to talk, tap = lock, slide up = cancel ──
    btn.addEventListener('pointerdown', e => {
      if (e.button > 0) return;
      e.preventDefault();
      if (m.state === 'recording' && locked) { stop(); return; }
      if (m.state === 'finalizing') return;
      try { btn.setPointerCapture(e.pointerId); } catch {}
      down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
      start();
    });
    btn.addEventListener('pointermove', e => {
      if (!down || e.pointerId !== down.id) return;
      const dy = e.clientY - down.y;
      panel.classList.toggle('dc-cancelling', dy < -40);
      if (dy < -70) { down = null; cancel(); }
    });
    const up = e => {
      if (!down || e.pointerId !== down.id) return;
      const held = performance.now() - down.t; down = null; panel.classList.remove('dc-cancelling');
      if (e.type === 'pointercancel') return; // the browser took the gesture (scroll): keep recording, locked
      if (held < 300) { locked = true; show(m.snapshot()); } // a tap: keeps recording until the next tap
      else stop();
    };
    btn.addEventListener('pointerup', up); btn.addEventListener('pointercancel', e => { if (down) { locked = true; down = null; show(m.snapshot()); } });
    btn.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (m.state === 'recording') stop(); else if (!e.repeat) { locked = true; start(); } } });
    panel.querySelector('.dc-x').addEventListener('click', cancel);
    panel.querySelector('.dc-stop').addEventListener('click', () => stop());
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && ['recording', 'permission', 'finalizing'].includes(m.state)) { e.preventDefault(); cancel(); } }, true);
    // iOS stops the microphone when the screen locks or the app goes away: keep what was heard
    document.addEventListener('visibilitychange', () => { if (document.hidden) interrupt('hidden'); });
    window.addEventListener('pagehide', () => interrupt('hidden'));
    drawOpts();
    voiceState(); ta.addEventListener('focus', () => { if (Date.now() - vs.at > 60000) voiceState(); }); // known before the first tap: nothing to wait for inside the gesture
    return {
      el: btn, machine: m, start, stop, cancel, refine,
      sent() { if (m.can('SEND')) m.send('SEND'); m.send('RESET'); say(''); drawOpts(); }, // the composer sent the text: start fresh
      sync() { m.setText(ta.value); drawOpts(); },
      get pref() { return { ...pref }; },
    };
  }

  window.BFDictate = { attach, micPermission, where, pref: () => ({ ...pref }) };
})();
