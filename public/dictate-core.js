/* Chorus speech-to-prompt: the state machine and the text rules, without the DOM (public/dictate.js draws; test/unit/dictate-core.test.js).
     idle → permission → recording → finalizing → draft → sent
     cancel (from permission/recording/finalizing) goes back to what was in the field before; error keeps every word heard so far.
   Nothing here ever sends: "sent" is only reached by an explicit SEND from the user. */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.DictateCore = make(); })(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ── text ──
  // words a tidy-up must never touch: links, paths, file names, code, flags, identifiers, versions
  const KEEP = /(`[^`]+`|https?:\/\/[^\s<>"')]+|www\.[^\s<>"')]+|[A-Za-z]:\\[^\s]*|~?\/[\w.\-~/]+|(?:\.{1,2}\/)[\w.\-/]+|[\w-]+(?:\/[\w.\-]+)+|--?[a-zA-Z][\w-]*|@[\w./-]+|#\d+|\b[\w-]+\.(?:js|ts|tsx|jsx|mjs|cjs|json|md|py|rs|go|java|kt|swift|rb|php|cs|cpp|c|h|css|scss|html|yml|yaml|toml|sh|ps1|bat|sql|txt|env|lock|png|jpg|svg)\b|\b[a-z]+[A-Z][\w]*\b|\b[A-Z][a-z]+[A-Z][\w]*\b|\b\w+_\w+\b|\b[a-zA-Z]+\d[\w.-]*\b|\b\d+(?:\.\d+){1,3}\b)/g;
  const FILLER = {
    de: /(^|[\s,.;:!?])(?:ä+h+m*|ä+m+|ö+h+m*|e+h+m+|hm+|mhm+|hmm+)(?=$|[\s,.;:!?])[,]?/gi,
    en: /(^|[\s,.;:!?])(?:u+h+|u+m+|u+h+m+|e+r+m+|hm+|hmm+|mhm+)(?=$|[\s,.;:!?])[,]?/gi,
  };
  function protect(text) {
    const keep = []; const s = String(text || '').replace(KEEP, m => { keep.push(m); return '\u0000' + (keep.length - 1) + '\u0000'; });
    return { s, back: t => t.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[+i]) };
  }
  /** fillers out, doubled words once, spaces and punctuation tidied; links, paths and code untouched */
  function clean(text, lang = 'de', { cap = true } = {}) {
    const p = protect(text); let s = p.s;
    s = s.replace(FILLER.de, '$1'); // "ähm" is never an English word either
    if (lang === 'en') s = s.replace(FILLER.en, '$1'); // but "um" is a real German word ("um 5 Uhr"), so the English list only runs for English
    s = s.replace(/\b([A-Za-zÄÖÜäöüß]{2,})(\s+\1\b)+/gi, '$1'); // "the the", "dass dass"
    s = s.replace(/\s+([,.;:!?])/g, '$1').replace(/([,;:!?])(?=[A-Za-zÄÖÜäöüß])/g, '$1 ').replace(/,\s*([.!?])/g, '$1').replace(/([.!?])\s*,/g, '$1').replace(/,{2,}/g, ',');
    s = s.replace(/[ \t]{2,}/g, ' ').replace(/ *\n */g, '\n').trim().replace(/^[,.;:]\s*/, '');
    if (cap) s = s.replace(/^([a-zäöü])/, c => c.toUpperCase());
    return p.back(s);
  }
  /** the new words into what is already in the field */
  function merge(base, add, mode) {
    add = String(add || '').trim(); base = String(base || '');
    if (mode === 'replace' || !base.trim()) return add;
    if (!add) return base;
    if (/\n[ \t]*$/.test(base)) return base.replace(/[ \t]+$/, '') + add; // a new line stays a new line
    return base.replace(/\s+$/, '') + ' ' + add;
  }
  /** what a rewrite must keep word for word */
  function keepTokens(text) { const out = []; String(text || '').replace(KEEP, m => { if (m.length > 1) out.push(m.replace(/^`|`$/g, '')); return m; }); return [...new Set(out)]; }
  /** a rewrite that dropped or changed one of them is not used */
  function checkRewrite(original, rewritten) {
    const lost = keepTokens(original).filter(t => !String(rewritten || '').includes(t));
    return { ok: !lost.length && !!String(rewritten || '').trim(), lost };
  }

  // ── the machine ──
  const STATES = ['idle', 'permission', 'recording', 'finalizing', 'draft', 'sent', 'error'];
  /*  event        allowed in                       goes to */
  const T = {
    START:      { idle: 'permission', draft: 'permission', error: 'permission', sent: 'permission' },
    GRANTED:    { permission: 'recording' },
    DENIED:     { permission: 'error' },
    PARTIAL:    { recording: 'recording', finalizing: 'finalizing' },
    COMMIT:     { recording: 'recording', finalizing: 'finalizing' },
    STOP:       { recording: 'finalizing' },
    INTERRUPT:  { recording: 'finalizing', permission: 'error' },
    FINAL:      { finalizing: 'draft' },
    FAIL:       { permission: 'error', recording: 'error', finalizing: 'error' },
    CANCEL:     { permission: '@back', recording: '@back', finalizing: '@back', error: '@back' },
    EDIT:       { draft: 'draft', idle: 'draft', sent: 'draft', error: 'draft' },
    REWRITTEN:  { draft: 'draft' },
    UNDO:       { draft: 'draft' },
    SEND:       { draft: 'sent' },
    RESET:      { idle: 'idle', permission: 'idle', recording: 'idle', finalizing: 'idle', draft: 'idle', sent: 'idle', error: 'idle' },
  };

  /** opts: { mode: 'replace'|'append', lang, now } */
  function machine(opts = {}) {
    const now = opts.now || (() => Date.now());
    const C = { state: 'idle', mode: opts.mode === 'replace' ? 'replace' : 'append', lang: opts.lang || 'de', text: String(opts.text || ''), before: '', base: '', committed: '', partial: '', takes: 0, startedAt: 0, error: null, interrupted: '', undo: null, nextAppend: false };
    const subs = new Set();
    const emit = (ev) => { for (const f of subs) try { f(snapshot(), ev); } catch {} };
    const heard = () => (C.committed + ' ' + C.partial).replace(/\s+/g, ' ').trim();
    const startsSentence = () => !C.base.trim() || /[.!?:]\s*$|\n\s*$/.test(C.base); // appended mid-sentence: no capital letter
    function snapshot() { return { state: C.state, mode: C.mode, lang: C.lang, text: C.text, base: C.base, committed: C.committed, partial: C.partial, live: merge(C.base, heard(), 'append'), takes: C.takes, error: C.error, interrupted: C.interrupted, canUndo: !!C.undo, elapsed: C.startedAt ? now() - C.startedAt : 0 }; }
    function send(type, payload = {}) {
      const to = (T[type] || {})[C.state];
      if (!to) return false; // not allowed here: ignored, and the caller can tell
      const from = C.state;
      switch (type) {
        case 'START': // a second take after an interruption or an error always adds to what is there
          C.before = C.text; C.base = (C.mode === 'append' || C.nextAppend || from === 'error') ? C.text : ''; C.nextAppend = false;
          C.committed = ''; C.partial = ''; C.error = null; C.interrupted = ''; C.undo = null; break;
        case 'GRANTED': C.startedAt = now(); C.takes++; break;
        case 'DENIED': C.error = { code: payload.code || 'denied', message: payload.message || '' }; C.text = C.before; break;
        case 'PARTIAL': C.partial = String(payload.text || ''); break;
        case 'COMMIT': C.committed = (C.committed + ' ' + String(payload.text || '')).trim(); C.partial = ''; break;
        case 'STOP': break;
        case 'INTERRUPT': C.interrupted = payload.reason || 'interrupted'; C.nextAppend = true; break;
        case 'FINAL': {
          const last = String(payload.text == null ? '' : payload.text).trim() || C.partial; // a final pass that heard nothing never wipes words already shown live
          const words = clean((C.committed + ' ' + last).trim(), C.lang, { cap: startsSentence() });
          C.committed = ''; C.partial = ''; C.startedAt = 0;
          C.text = merge(C.base, words, 'append'); break;
        }
        case 'FAIL': { // keep every word that was heard
          const kept = heard(); C.error = { code: payload.code || 'failed', message: payload.message || '' };
          C.text = kept ? merge(C.base, clean(kept, C.lang, { cap: startsSentence() }), 'append') : C.before; C.committed = ''; C.partial = ''; C.startedAt = 0; C.nextAppend = true; break;
        }
        case 'CANCEL': if (from !== 'error') C.text = C.before; C.committed = ''; // after an error, cancel only closes the message: the words heard stay C.partial = ''; C.startedAt = 0; C.error = null; C.interrupted = ''; break;
        case 'EDIT': C.text = String(payload.text == null ? C.text : payload.text); C.undo = null; break;
        case 'REWRITTEN': C.undo = C.text; C.text = String(payload.text || C.text); break;
        case 'UNDO': if (C.undo == null) return false; C.text = C.undo; C.undo = null; break;
        case 'SEND': if (!C.text.trim()) return false; break;
        case 'RESET': C.text = ''; C.before = ''; C.base = ''; C.committed = ''; C.partial = ''; C.error = null; C.interrupted = ''; C.undo = null; C.startedAt = 0; C.nextAppend = false; break;
      }
      C.state = to === '@back' ? (C.text.trim() ? 'draft' : 'idle') : to;
      if (type === 'SEND') { C.sentText = C.text; }
      emit({ type, from, to: C.state });
      return true;
    }
    return {
      send, snapshot, on(f) { subs.add(f); return () => subs.delete(f); },
      get state() { return C.state; },
      setMode(m) { C.mode = m === 'replace' ? 'replace' : 'append'; },
      setLang(l) { C.lang = l === 'en' ? 'en' : 'de'; },
      setText(t) { C.text = String(t || ''); if (C.state === 'idle' && C.text.trim()) C.state = 'draft'; if (C.state === 'draft' && !C.text.trim()) C.state = 'idle'; },
      can(type) { return !!(T[type] || {})[C.state]; },
    };
  }

  return { STATES, T, machine, clean, merge, keepTokens, checkRewrite, protect };
});
