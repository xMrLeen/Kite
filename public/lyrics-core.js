/* Lyrics for what plays on this computer, line by line in time with the song. Shared by the overlay in Chorus (public/lyrics.js) and
   the strip on the desktop (public/lyrics-float.html, lib/desktop-lyrics.js); each runs an engine of its own.
   - What plays: GET /api/media (lib/media.js, Windows' media controls); the position is carried forward between polls.
   - The words: LRCLIB (lrclib.net), a free, open lyrics database with a time stamp per line; no account, no key. Only the song's
     title and artist go there. Answers are kept in localStorage (chorusLyricsCache), so a song is looked up once.
   - A video's "Artist - Song (Official Video)" is taken apart; the length picks the right version among several.
   - Each line comes a little before its time stamp (prefs.lead, ½ s by default): the player's position is exact (Spotify's,
     measured: its reports are 1 ms apart from carrying the last one forward), but a line that only starts fading in when it is
     sung reads as late. The words can also be nudged earlier/later per song (localStorage.chorusLyrics.offsets).
   - The next line change is timed to the millisecond (a timer to it), not caught by a coarse tick.
   - Shown: only the line being sung, in white (2026-11-19, "one at a time, always white, what is sung right now"). The thing is a
     free object: drag it anywhere, pull its corner to scale it (prefs.fs, the font size in px).
   window.ChorusLyrics: engine({ onState }) → { start, stop, nudge }, view(el, { onAct, where }) → { show, el, place, demo },
   prefs(), savePrefs(), fsOf(). */
'use strict';
(function () {
const API = 'https://lrclib.net/api';
const PKEY = 'chorusLyrics', CKEY = 'chorusLyricsCache';
// lead: every line comes this many ms before its time stamp, so it is there (fade done) when it is sung, not after (Settings → Music → Chorus Lyrics)
// fs: font size in px, set by pulling the corner or by the slider in Settings (null: from the older size s/m/l)
const DEF = { on: true, where: 'app', size: 'm', fs: null, plate: true, pos: null, offsets: {}, lead: 500 };
const leadOf = p => { const v = +p.lead; return Number.isFinite(v) ? Math.max(0, Math.min(3000, v)) : DEF.lead; };
const FS_MIN = 14, FS_MAX = 72, SIZES = { s: 18, m: 26, l: 36 };
const fsOf = p => { const v = +(p && p.fs); return Number.isFinite(v) && v > 0 ? Math.max(FS_MIN, Math.min(FS_MAX, Math.round(v))) : SIZES[p && p.size] || SIZES.m; };

/* ── preferences (both windows write here, so every save merges with what is stored) ── */
function prefs() { let p = {}; try { p = JSON.parse(localStorage[PKEY] || '{}') || {}; } catch {} return { ...DEF, ...p, offsets: { ...(p.offsets || {}) } }; }
function savePrefs(change) {
  const p = { ...prefs(), ...change };
  const ks = Object.keys(p.offsets); if (ks.length > 150) for (const k of ks.slice(0, ks.length - 150)) delete p.offsets[k];
  try { localStorage[PKEY] = JSON.stringify(p); } catch {}
  return p;
}

/* ── what a player calls a song → what LRCLIB knows it as ── */
const fold = s => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, 'and').replace(/[^\p{L}\p{N}]+/gu, '');
const NOISY = /\b(official|video|audio|lyrics?|visuali[sz]er|mv|m\/v|hd|hq|4k|8k|explicit|clean|color coded|topic|remaster(ed)?|live|feat\.?|ft\.?|featuring|prod\.?|from)\b/i;
function cleanTitle(t) {
  let s = String(t || '');
  s = s.replace(/\s*[(\[【「]([^)\]】」]*)[)\]】」]/g, (m, x) => NOISY.test(x) ? '' : m);           // (Official Video), [Lyrics], (feat. X)
  s = s.replace(/\s+[-–—]\s+[^-–—]*\b(remaster(ed)?|version|edit|mix|mono|stereo|live|from|bonus|demo|acoustic|official|lyrics?|video|audio)\b.*$/i, ''); // " - Remastered 2011"
  s = s.replace(/\s+(feat\.?|ft\.?|featuring)\s.*$/i, '');
  s = s.replace(/\s*[|｜].*$/, '').replace(/["“”]/g, '').trim();                                     // "Song | Official Video"
  return s || String(t || '').trim();
}
function cleanArtist(a) {
  const s = String(a || '').replace(/\s*-\s*topic$/i, '').replace(/vevo$/i, '').replace(/\s+official(\s+(channel|artist|music))?$/i, '').trim();
  return s.split(/\s*(?:,|;|\/| & | x | feat\.? | ft\.? | featuring )\s*/i)[0].trim();
}
function queries(m) { // tried in order until one gives timed lyrics
  const T = String(m.title || '').trim(), A = String(m.artist || '').trim(), ct = cleanTitle(T), ca = cleanArtist(A);
  const out = [], seen = new Set();
  const add = (o, want) => { const k = JSON.stringify(o); if (!seen.has(k)) { seen.add(k); out.push({ o, want }); } };
  if (T && A) add({ track_name: T, artist_name: A }, { t: ct, a: ca });
  if (ct && ca) add({ track_name: ct, artist_name: ca }, { t: ct, a: ca });
  const d = T.match(/^(.+?)\s+[-–—]\s+(.+)$/); // a video: "Artist - Song (Official Video)", the channel as the artist
  if (d) { const a2 = cleanArtist(d[1]), t2 = cleanTitle(d[2]); if (a2 && t2) { add({ track_name: t2, artist_name: a2 }, { t: t2, a: a2 }); add({ q: a2 + ' ' + t2 }, { t: t2, a: a2, strict: true }); } }
  if (ct) add({ q: (ca ? ca + ' ' : '') + ct }, { t: ct, a: ca, strict: !!ca });
  return out.slice(0, 5);
}
function pick(list, want, durS) { // the best answer: same title, same artist, timed, about as long as what plays
  let best = null, bs = -1e9;
  for (const r of Array.isArray(list) ? list : []) {
    const rt = fold(r.trackName || r.name), wt = fold(want.t), ra = fold(r.artistName), wa = fold(want.a);
    if (!rt || !wt) continue;
    const tOk = rt === wt || (Math.min(rt.length, wt.length) >= 3 && (rt.includes(wt) || wt.includes(rt)));
    if (!tOk) continue;
    const aOk = !wa || ra === wa || (Math.min(ra.length, wa.length) >= 2 && (ra.includes(wa) || wa.includes(ra)));
    if (want.strict && !aOk) continue;
    let s = (rt === wt ? 3 : 1) + (aOk ? 3 : -2) + (r.syncedLyrics ? 5 : r.instrumental ? 2 : r.plainLyrics ? 1 : -9);
    if (durS && r.duration) { const d = Math.abs(r.duration - durS); s += d <= 2 ? 4 : d <= 5 ? 3 : d <= 10 ? 1 : d <= 30 ? -1 : -4; }
    if (s > bs) { bs = s; best = r; }
  }
  return best && bs > 0 ? best : null;
}
function parseLrc(txt) { // "[01:02.34]words" (several stamps per line allowed, [offset:+ms] honoured, word stamps dropped) → [{ t, x }]
  const out = []; let off = 0;
  for (const raw of String(txt || '').split(/\r?\n/)) {
    const o = raw.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/i); if (o) { off = +o[1]; continue; }
    const tags = []; let rest = raw, m;
    while ((m = rest.match(/^\s*\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/))) { tags.push(+m[1] * 60000 + Math.round(parseFloat(m[2].replace(':', '.')) * 1000)); rest = rest.slice(m[0].length); }
    if (!tags.length) continue;
    const x = rest.replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '').replace(/\s+/g, ' ').trim();
    for (const t of tags) out.push({ t: Math.max(0, t - off), x });
  }
  out.sort((a, b) => a.t - b.t);
  return out.filter((l, i) => l.x || (i > 0 && out[i - 1].x)); // one gap for a break, none at the start
}

/* ── the answers, kept (null = LRCLIB has nothing; asked again after a day) ── */
const keyOf = m => fold(m.title) + '|' + fold(m.artist);
function cacheAll() { try { return JSON.parse(localStorage[CKEY] || '{}') || {}; } catch { return {}; } }
function cacheGet(k) { const c = cacheAll()[k]; if (!c) return undefined; if (c.r === null && Date.now() - c.at > 864e5) return undefined; return c.r; }
function cachePut(k, r) {
  const all = cacheAll(); all[k] = { at: Date.now(), r };
  const ks = Object.keys(all).sort((a, b) => all[a].at - all[b].at); for (const x of ks.slice(0, Math.max(0, ks.length - 40))) delete all[x];
  try { localStorage[CKEY] = JSON.stringify(all); } catch { try { localStorage.removeItem(CKEY); } catch {} }
}
function timeout(ms) { if (AbortSignal.timeout) return AbortSignal.timeout(ms); const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal; }
const asking = new Map();
function lookup(m) {
  const k = keyOf(m), c = cacheGet(k);
  if (c !== undefined) return Promise.resolve(c);
  if (asking.has(k)) return asking.get(k);
  const p = (async () => {
    const durS = m.dur ? m.dur / 1000 : 0; let best = null;
    for (const { o, want } of queries(m)) {
      const r = await fetch(API + '/search?' + new URLSearchParams(o), { signal: timeout(9000) }); // a network error throws: not kept
      if (r.status === 429 || r.status >= 500) throw new Error('LRCLIB ' + r.status);
      const hit = r.ok ? pick(await r.json(), want, durS) : null;
      if (hit && (!best || (hit.syncedLyrics && !best.syncedLyrics))) best = hit;
      if (best && (best.syncedLyrics || best.instrumental)) break;
    }
    const res = best ? { lrc: best.syncedLyrics || '', plain: !!best.plainLyrics, instr: !!best.instrumental, name: best.trackName || '', artist: best.artistName || '', dur: best.duration || 0 } : null;
    cachePut(k, res); return res;
  })();
  asking.set(k, p); p.finally(() => asking.delete(k)).catch(() => {});
  return p;
}

/* ── the engine: what plays, its words, the line now ── */
const MUSIC = /spotify|music|itunes|deezer|tidal|vlc|foobar|winamp|musicbee|aimp|zune|media\.player/i;
function engine({ onState, every = 1000 } = {}) {
  let M = null, got = 0, gen = 0, running = false, tmr = 0, key = '', lines = [], off = 0, lead = leadOf(prefs()), fails = 0, sig = '';
  const S = { status: 'idle', song: null, lines, i: -1, playing: false, offset: 0, nopos: false };
  const emit = force => {
    const s = [S.status, S.song && S.song.key, S.i, S.playing, S.offset, S.nopos, S.lines.length].join('|');
    if (s !== sig || force) { sig = s; try { onState && onState(S); } catch (e) { console.error(e); } }
  };
  function posNow() {
    if (!M || !M.on || !M.dur) return null;
    const p = M.pos + (M.playing ? (M.now - M.at) + (Date.now() - got) : 0);
    return Number.isFinite(p) && p > -3000 && p < M.dur + 4000 ? p : null;
  }
  function step() {
    clearTimeout(tmr); tmr = 0;
    if (S.status !== 'lines') return emit();
    const p = posNow(); S.nopos = p === null;
    let i = -1;
    const t = p === null ? 0 : p + off + lead;
    if (p !== null) { let lo = 0, hi = lines.length - 1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (lines[mid].t <= t) { i = mid; lo = mid + 1; } else hi = mid - 1; } }
    S.i = i; emit();
    // the next change right when it is due (not on a coarse tick); at least once a second, so a drift is caught too
    if (running && S.playing && p !== null) tmr = setTimeout(step, lines[i + 1] ? Math.max(10, Math.min(1000, lines[i + 1].t - t + 4)) : 1000);
  }
  function song() {
    const on = !!(M && M.on && String(M.title || '').trim());
    S.playing = !!(on && M.playing);
    if (!on) { key = ''; lines = []; Object.assign(S, { status: 'idle', song: null, lines, i: -1, nopos: false }); return emit(); }
    const k = keyOf(M);
    if (k !== key) {
      key = k; lines = []; off = +(prefs().offsets[k]) || 0;
      Object.assign(S, { status: 'loading', song: { key: k, title: M.title, artist: M.artist || '', app: M.app || '', music: MUSIC.test(M.appId || M.app || '') }, lines, i: -1, offset: off, nopos: false });
      emit();
      lookup(M).then(r => {
        if (key !== k) return;
        lines = r && r.lrc ? parseLrc(r.lrc) : [];
        S.lines = lines;
        S.status = lines.length ? 'lines' : r && r.instr ? 'instrumental' : r && r.plain ? 'plain' : 'none';
        step();
      }, () => {
        if (key !== k) return;
        S.status = 'error'; emit();
        setTimeout(() => { if (key === k && S.status === 'error') key = ''; }, 30000); // asked again at the next poll
      });
    }
    step();
  }
  async function poll(g) {
    let wait = every;
    try {
      const r = await fetch('/api/media', { credentials: 'same-origin', cache: 'no-store' });
      if (g !== gen) return;
      if (r.status === 401) { M = null; key = ''; Object.assign(S, { status: 'signedout', song: null, i: -1 }); emit(); wait = 10000; }
      else if (!r.ok) throw new Error(String(r.status));
      else { M = await r.json(); got = Date.now(); fails = 0; if (g !== gen) return; lead = leadOf(prefs()); song(); if (!M.on) wait = Math.max(every, 3000); }
    } catch { if (++fails > 3 && g === gen) { M = null; song(); } wait = 3000; }
    if (g === gen) setTimeout(() => poll(g), wait);
  }
  return {
    // sig = '': after a pause the view hears the state again, even when nothing changed
    start() { if (running) return; running = true; const g = ++gen; sig = ''; poll(g); },
    stop() { gen++; running = false; clearTimeout(tmr); tmr = 0; },
    refresh() { lead = leadOf(prefs()); step(); }, // the lead changed in Settings
    nudge(ms) { // + = the words come earlier
      if (!key) return;
      off = Math.max(-30000, Math.min(30000, off + ms)); S.offset = off;
      const o = prefs().offsets; if (off) o[key] = off; else delete o[key]; savePrefs({ offsets: o });
      step(); emit(true);
    },
    state: () => S,
  };
}

/* ── the view: the line being sung, alone and white; the next one fades in where it was. The box is the object you drag;
   its corner (.lyr-size) scales it. ── */
const SV = p => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
const IC = {
  size: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M13.5 6.5l-7 7M13.5 10.5l-3 3"/></svg>',
  earlier: SV('<path d="M11 7l-5 5 5 5M18 7l-5 5 5 5"/>'),
  later: SV('<path d="M6 7l5 5-5 5M13 7l5 5-5 5"/>'),
  desk: SV('<rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M9 20h6M12 16.5V20"/>'),
  back: SV('<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M3 9h18"/><path d="M8 13.5h8"/>'),
  x: SV('<path d="M7 7l10 10M17 7L7 17"/>'),
};
function view(host, { onAct, where = 'app' } = {}) {
  host.classList.add('lyr');
  host.innerHTML = `<div class="lyr-tools" role="toolbar" aria-label="Chorus Lyrics">
      <button type="button" class="lyr-b" data-a="earlier" title="Words earlier (¼ s)" aria-label="Words earlier">${IC.earlier}</button>
      <span class="lyr-off" aria-live="polite"></span>
      <button type="button" class="lyr-b" data-a="later" title="Words later (¼ s)" aria-label="Words later">${IC.later}</button>
      <button type="button" class="lyr-b" data-a="where" title="${where === 'app' ? 'In front of every program (on the desktop)' : 'Back into Chorus'}" aria-label="${where === 'app' ? 'Show in front of every program' : 'Back into Chorus'}">${where === 'app' ? IC.desk : IC.back}</button>
      <button type="button" class="lyr-b" data-a="off" title="Hide Chorus Lyrics" aria-label="Hide Chorus Lyrics">${IC.x}</button>
    </div><div class="lyr-reel"><div class="lyr-now"></div><div class="lyr-note"></div><span class="lyr-size" title="Pull to make it bigger or smaller">${IC.size}</span></div>`;
  const now = host.querySelector('.lyr-now'), note = host.querySelector('.lyr-note'), offEl = host.querySelector('.lyr-off');
  const reel = host.querySelector('.lyr-reel');
  let cur = '', lastSong = '', lastI = -9, noteMsg = '', noteT = 0, demoOn = false, demoT = 0, lastSt = null;
  for (const b of host.querySelectorAll('.lyr-b')) {
    b.addEventListener('mousedown', e => e.preventDefault()); // the focus stays where you type
    b.addEventListener('click', () => onAct && onAct(b.dataset.a));
  }
  // the box itself is what you grab (it catches the mouse only while the mouse is on it, see .near in lyrics.css); its corner scales it
  reel.addEventListener('mousedown', e => e.preventDefault());
  reel.addEventListener('pointerdown', e => { if (e.button || !onAct) return; e.preventDefault(); onAct(e.target.closest('.lyr-size') ? 'size' : 'grip', e); });
  const live = () => now.querySelector('p:not(.out)');
  function fit(p) { // a line too long for the box: smaller until it fits (two lines at full size do fit)
    if (!p) return;
    p.style.fontSize = '';
    const H = now.clientHeight, W = now.clientWidth, d = p.firstChild; if (!H || !W) return;
    let f = 1;
    for (let k = 0; k < 6 && (d.offsetHeight > H + 1 || d.scrollWidth > W + 1); k++) {
      f *= Math.max(0.6, Math.min(0.94, H / d.offsetHeight, W / d.scrollWidth));
      p.style.fontSize = (f * 100).toFixed(1) + '%';
    }
  }
  function line(text, kind, jump) { // the line now; the one before fades out upwards, this one in from a little below
    for (const o of now.querySelectorAll('p.out')) o.remove();
    const old = live();
    if (old) { if (jump || text == null) old.remove(); else { old.classList.remove('in'); old.classList.add('out'); setTimeout(() => old.remove(), 420); } }
    if (text == null) return;
    const p = document.createElement('p'), d = document.createElement('div'), s = document.createElement('span');
    s.textContent = text; d.append(s); p.append(d); if (kind) p.className = kind;
    now.append(p); fit(p);
    if (jump) { p.style.transition = 'none'; p.classList.add('in'); void p.offsetWidth; p.style.transition = ''; }
    else { void p.offsetWidth; p.classList.add('in'); } // the reflow first, so it fades in (needs no animation frame)
  }
  // a sample line, to place and size it while nothing plays (Settings → Chorus Lyrics); it stays while the mouse is on it
  function demo(text, ms = 12000) {
    demoOn = true; clearTimeout(demoT);
    host.classList.add('on', 'demo'); host.classList.remove('paused');
    line(text || 'Drag me anywhere · pull my corner to resize', '', true);
    const end = () => {
      if (host.matches('.near, .drag, .sizing')) { demoT = setTimeout(end, 1500); return; }
      demoOn = false; host.classList.remove('demo'); cur = '\u0000'; lastSong = '';
      if (lastSt) show(lastSt); else { host.classList.remove('on'); line(null); }
    };
    demoT = setTimeout(end, ms);
  }
  function say(msg) {
    if (msg === noteMsg) return; noteMsg = msg; clearTimeout(noteT);
    note.textContent = msg; host.classList.toggle('noted', !!msg);
    if (msg) noteT = setTimeout(() => host.classList.remove('noted'), 4500);
  }
  function show(st) {
    lastSt = st;
    if (demoOn) return extras(st);
    const on = st.status === 'lines' && st.lines.length > 0 && !st.nopos;
    host.classList.toggle('on', on);
    host.classList.toggle('paused', !st.playing);
    const sk = st.song ? st.song.key : '', k = on ? sk + '#' + st.lines.length + '#' + st.i : '';
    if (k !== cur) {
      cur = k;
      if (!on) line(null);
      else {
        const l = st.lines[st.i], gap = st.i < 0 || !l || !l.x; // before the first line and in a break: a quiet ♪
        line(gap ? '♪' : l.x, gap ? 'gap' : '', sk !== lastSong || Math.abs(st.i - lastI) > 1); // a new song or a jump: no fade
        lastSong = sk; lastI = st.i;
      }
    }
    extras(st);
  }
  function extras(st) { // the shift of this song's words, and a short note when there are no words
    const o = st.offset || 0;
    offEl.textContent = o ? (o > 0 ? '−' : '+') + (Math.abs(o) / 1000).toFixed(2).replace(/0$/, '') + ' s' : '';
    offEl.title = o ? (o > 0 ? 'Words shown ' + Math.abs(o) / 1000 + ' s earlier' : 'Words shown ' + Math.abs(o) / 1000 + ' s later') : '';
    const s = st.song, name = s ? s.title + (s.artist ? ' · ' + s.artist : '') : '';
    say(!s ? '' : st.status === 'none' && s.music ? 'No lyrics found · ' + name
      : st.status === 'plain' && s.music ? 'Only untimed lyrics for ' + name
      : st.status === 'instrumental' ? 'Instrumental · ' + name
      : st.status === 'error' ? 'Lyrics could not be loaded (offline?)'
      : st.status === 'lines' && st.nopos && st.playing ? (s.app || 'This player') + ' does not say where in the song it is' : '');
  }
  // place(): the box changed size, so the line is fitted again
  return { show, el: host, place: () => fit(live()), demo };
}

window.ChorusLyrics = { engine, view, prefs, savePrefs, fsOf, FS_MIN, FS_MAX, parseLrc, cleanTitle, cleanArtist, queries, pick, keyOf, fold };
})();
