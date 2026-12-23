/* NeuralAgent observations, ported from LePro10/NeuralAgent crates/na-daemon/src/neural/observe.rs (AGPL-3.0-only; rewritten in JavaScript and changed in December 2026, see NOTICE).
   What Chorus noticed about its agents, kept apart from any chat: a short log that folds repeats together, one-line
   descriptions of what a waiting agent asks, and "stuck" detection (working for 15 minutes without visible progress).
   Pure (test/unit/neuralagent-observe.test.js); browser: window.NAObserve, Node: require.

     new ObsLog()            .push({ kind, id, text, at, label }) → the entry kept (a repeat within 60 s is folded in), .list(), .unseen()
     describePrompt(prompt)  "wants to run `cargo test`", "asks: Continue? (1. Yes, 2. No)" for a StatusCore.parsePrompt result
     agentText(label, kind, detail)  "Web · Fix needs input: wants to run `npm test`"
     new Stuck()             .check([{ id, working, print }], now) → ids that just went stuck (once per episode)
     screenPrint(lines)      the screen without timers, counters and spinner glyphs: what "progress" is compared on */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.NAObserve = make(); })(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const KEEP = 40;               // observations kept
  const COALESCE_MS = 60000;     // same agent and kind within this window: one observation
  const STUCK_MS = 15 * 60000;   // working without visible progress this long counts as stuck

  function clip(s, max) {
    s = String(s == null ? '' : s).trim();
    const chars = [...s];
    return chars.length <= max ? s : chars.slice(0, max).join('') + '…';
  }

  class ObsLog {
    constructor(keep = KEEP) { this.keep = keep; this.items = []; this.n = 0; }
    /** adds obs, or folds it into a recent one of the same agent and kind; returns the entry kept */
    push(obs) {
      const o = { kind: obs.kind, id: obs.id || null, label: obs.label || '', text: obs.text || '', at: obs.at || Date.now(), seen: false, count: 1 };
      const prev = this.items.slice(-6).reverse().find(x => x.kind === o.kind && x.id && x.id === o.id && o.at - x.at < COALESCE_MS);
      if (prev) { prev.text = o.text; prev.at = o.at; prev.seen = false; prev.count = Math.max(1, prev.count) + 1; return prev; }
      o.key = 'o' + (++this.n);
      this.items.push(o);
      if (this.items.length > this.keep) this.items.splice(0, this.items.length - this.keep);
      return o;
    }
    list() { return this.items.slice(); }
    unseen() { return this.items.filter(x => !x.seen); }
    markSeen() { for (const x of this.items) x.seen = true; }
  }

  /** what an open prompt asks, in one line */
  function describePrompt(p) {
    if (!p) return '';
    const opts = (p.options || []).slice(0, 4).map(o => o.n + '. ' + o.label).join(', ');
    if (p.kind === 'yesno') return 'asks: ' + clip(p.question || p.title, 160);
    const command = (p.command || []).map(s => String(s).trim()).filter(Boolean).join(' ');
    const title = String(p.title || '').trim();
    if (command && /^(bash|shell|powershell)? ?command|^run\b|^execute\b/i.test(title || 'command')) return 'wants to run `' + clip(command, 160) + '`';
    if (command && title) return 'wants to use ' + title.replace(/\s+(file|tool)$/i, '') + ': `' + clip(command, 160) + '`';
    if (command) return 'wants to run `' + clip(command, 160) + '`';
    return 'asks: ' + clip(p.question || title || 'a question', 160) + (opts ? ' (' + opts + ')' : '');
  }

  const WHAT = { done: 'finished', waiting: 'needs input', error: 'stopped with an error', exited: 'exited', started: 'started', stuck: 'seems stuck', allowed: 'was allowed' };
  /** the text of an agent observation */
  function agentText(label, kind, detail) {
    const what = WHAT[kind] || kind, d = String(detail || '').trim();
    return d ? label + ' ' + what + ': ' + clip(d, 300) : label + ' ' + what;
  }

  /** the screen as letters only: spinner frames, timers ("12s"), token counters and box lines do not count as progress */
  function screenPrint(lines) {
    return (lines || []).map(l => String(l || '').replace(/[^\p{L}]+/gu, ' ').trim()).filter(Boolean).join('\n');
  }

  /** notices agents that work without visible progress (same screen without its timers) for STUCK_MS; reports each episode once */
  class Stuck {
    constructor(ms = STUCK_MS) { this.ms = ms; this.seen = new Map(); } // id -> { print, since, told }
    check(sessions, now = Date.now()) {
      const out = [], alive = new Set();
      for (const s of sessions || []) {
        if (!s.working) { this.seen.delete(s.id); continue; }
        alive.add(s.id);
        const e = this.seen.get(s.id);
        if (!e || e.print !== s.print) this.seen.set(s.id, { print: s.print, since: now, told: false });
        else if (!e.told && now - e.since >= this.ms) { e.told = true; out.push(s.id); }
      }
      for (const id of [...this.seen.keys()]) if (!alive.has(id)) this.seen.delete(id);
      return out;
    }
    /** how long an agent has shown the same screen while working (0 when it is not tracked) */
    still(id, now = Date.now()) { const e = this.seen.get(id); return e ? now - e.since : 0; }
  }

  return { KEEP, COALESCE_MS, STUCK_MS, clip, ObsLog, describePrompt, agentText, screenPrint, Stuck };
});
