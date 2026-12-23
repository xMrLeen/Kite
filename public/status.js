/* Chorus agent status everywhere (rules: public/status-core.js).
   One pill per state, the same colour and icon on the desktop pane heads, the phone bar, the agents sheet and the inbox:
     Braucht dich (orange) · Arbeitet (honey, a light runs round the icon) · Fertig (green) · Fehler (red).
   BFStatus.get(id) → { state, prompt, since }, BFStatus.on((id, state, prev) => …) */
(function () {
  'use strict';
  const C = window.StatusCore;
  CI18N.add({
    de: { 'st.needs': 'Braucht dich', 'st.working': 'Arbeitet', 'st.done': 'Fertig', 'st.error': 'Fehler', 'st.idle': 'Bereit' },
    en: { 'st.needs': 'Needs you', 'st.working': 'Working', 'st.done': 'Done', 'st.error': 'Error', 'st.idle': 'Ready' },
  });
  const ICON = {
    needs: '<path d="M12 8v5M12 16.5v.01"/><circle cx="12" cy="12" r="9"/>',
    working: '<path d="M12 3a9 9 0 1 0 9 9" />',
    done: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    error: '<path d="M7 7l10 10M17 7 7 17"/>',
    idle: '<circle cx="12" cy="12" r="3"/>',
  };
  const svg = s => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[s] + '</svg>';
  const A = new Map(); // id -> { last, burst, bytes, worked, state, since, prompt }
  const subs = new Set();
  const rec = id => { let a = A.get(id); if (!a) { a = { last: 0, burst: 0, bytes: 0, worked: false, state: 'idle', since: Date.now(), prompt: null, sig: '' }; A.set(id, a); } return a; };

  function lines(p, n = 30) {
    const b = p && p.term && p.term.buffer && p.term.buffer.active; let out = [];
    if (b) { // the visible screen (where a TUI draws its prompts), with lines the terminal wrapped joined again
      const end = Math.min(b.length, b.baseY + (p.term.rows || 30)), from = Math.max(0, end - n);
      for (let i = from; i < end; i++) { const l = b.getLine(i); if (!l) { out.push(''); continue; } const s = l.translateToString(true); if (l.isWrapped && out.length) out[out.length - 1] += s; else out.push(s); }
    }
    else out = String((p && p.term && p.term.pre && p.term.pre.textContent) || '').split('\n').slice(-n);
    while (out.length && !out[out.length - 1].trim()) out.pop();
    return out;
  }
  function judge(id) {
    const p = S.panes.get(id); if (!p) return;
    const a = rec(id), now = Date.now();
    const ls = lines(p, 34);
    const state = C.classify({ lines: ls, quietMs: a.last ? now - a.last : null, burstMs: a.last && now - a.last < 2500 ? a.last - a.burst : 0, worked: a.worked, exited: p.meta.status === 'exited', exitCode: p.meta.exitCode });
    const prompt = state === 'needs' ? C.parsePrompt(ls) : null;
    const sig = prompt ? JSON.stringify([prompt.command, prompt.options.map(o => o.label), prompt.selected]) : '';
    if (state === a.state && sig === a.sig) return;
    const prev = a.state; a.state = state; a.prompt = prompt; a.sig = sig; if (state !== prev) a.since = now;
    paint(id); busyLogo();
    for (const f of subs) try { f(id, state, prev, a); } catch {}
  }
  // the cursor in the Chorus logo blinks while any agent works (public/brand.css)
  const busyLogo = () => document.documentElement.classList.toggle('ag-working', [...A.values()].some(x => x.state === 'working'));
  let pending = new Set(), raf = 0;
  const soon = id => { pending.add(id); if (!raf) raf = setTimeout(() => { raf = 0; const ids = [...pending]; pending.clear(); ids.forEach(judge); }, 400); };
  setInterval(() => { for (const id of S.panes.keys()) judge(id); }, 1000);

  // After a resize the terminal repaints its whole screen (ConPTY on Windows does, and a phone's keyboard resizes it):
  // that output is not work, so it does not count for 1.5 s.
  const resized = new Map();
  if (typeof Pane === 'function' && Pane.prototype.fit) {
    const fit = Pane.prototype.fit;
    Pane.prototype.fit = function () { const c = this.lastCols, r = this.lastRows, out = fit.apply(this, arguments); if (this.meta && (this.lastCols !== c || this.lastRows !== r)) resized.set(this.meta.id, Date.now()); return out; };
  }
  const prevMsg = onMsg;
  onMsg = function (m) {
    const r = prevMsg.apply(this, arguments);
    if (m && m.t === 'out' && !(Date.now() - (resized.get(m.id) || 0) < 1500)) { const a = rec(m.id), now = Date.now(); if (now - a.last > 2500) { a.burst = now; a.bytes = 0; } a.last = now; a.bytes += (m.d || '').length; if (now - a.burst > 1500 && a.bytes > 1500) a.worked = true; soon(m.id); }
    else if (m && m.t === 'out') soon(m.id); // still look at the screen (a prompt may have appeared), just do not call it work
    if (m && (m.t === 'exit' || m.t === 'created')) soon(m.t === 'created' ? m.meta.id : m.id);
    if (m && m.t === 'closed') { A.delete(m.id); busyLogo(); }
    return r;
  };

  // ── drawing ──
  const label = s => CT('st.' + s);
  function pill(state, { compact = false } = {}) { if (!state || state === 'idle') return ''; return `<span class="st-pill st-${state}${compact ? ' compact' : ''}" role="status">${svg(state)}<span>${label(state)}</span></span>`; }
  // the agent's own badge inside a ring that shows its state (the light runs round while it works)
  function ring(id, size = 28) {
    const p = S.panes.get(id), a = A.get(id), state = a ? a.state : 'idle';
    const pr = p ? (S.presets.find(x => x.id === p.meta.preset) || {}) : {};
    const inner = pr.logo ? `<img src="${pr.logo}" alt="" draggable="false">` : `<b style="background:${pr.color || '#3A3A3E'}">${(pr.glyph || '›_').replace(/</g, '&lt;')}</b>`;
    return `<span class="st-ring st-${state}" style="--s:${size}px" aria-hidden="true"><i></i>${inner}</span>`;
  }
  function paint(id) {
    const p = S.panes.get(id), a = A.get(id); if (!p || !a) return;
    p.el.dataset.st = a.state;
    let el = p.el.querySelector('.pane-head .st-pill-wrap');
    if (!el) { el = document.createElement('span'); el.className = 'st-pill-wrap'; const anchor = p.el.querySelector('.pane-head .status'); if (anchor) anchor.after(el); else return; }
    el.innerHTML = pill(a.state, { compact: true });
  }
  CI18N.on(() => { for (const id of S.panes.keys()) paint(id); });

  window.BFStatus = {
    get(id) { const a = A.get(id); return a ? { state: a.state, prompt: a.prompt, since: a.since, worked: a.worked, last: a.last } : { state: 'idle', prompt: null, since: 0 }; },
    all() { return [...S.panes.keys()].map(id => ({ id, ...this.get(id) })); },
    on(f) { subs.add(f); return () => subs.delete(f); },
    now: judge, lines, pill, ring, svg, label,
    ORDER: ['needs', 'error', 'working', 'done', 'idle'],
  };
})();
