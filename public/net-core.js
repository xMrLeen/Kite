/* Chorus remote: the connection rules without the DOM (public/remote.js uses them, test/unit/net-core.test.js checks them).
   - backoff: 0.5 s → 8 s, doubling, ±30 % jitter, never above the cap.
   - Stream: terminal output carries its byte offset; a chunk seen before is dropped, an overlap is cut, a gap asks for a full replay.
   - Outbox: every message has an id (mid). It waits while offline, is sent once online, is sent again with the SAME id until the
     server acks it (the server ignores an id it has seen), and is marked failed after 3 tries. Nothing is lost, nothing doubles. */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.NetCore = make(); })(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function backoff({ base = 500, max = 8000, factor = 2, jitter = 0.3, rand = Math.random } = {}) {
    let n = 0;
    return {
      next() { const raw = Math.min(max, base * Math.pow(factor, n++)); const j = raw * (1 + (rand() * 2 - 1) * jitter); return Math.round(Math.max(base * (1 - jitter), Math.min(max, j))); },
      reset() { n = 0; },
      get tries() { return n; },
    };
  }

  /* output offsets: o = how many bytes this terminal had produced after the chunk */
  function stream() {
    const last = new Map();
    return {
      /** returns the part of d that is new, '' for a duplicate, or null when something is missing in between (→ full replay) */
      accept(id, d, o) {
        if (typeof o !== 'number') return d; // an old server without offsets: take everything
        const start = o - d.length, have = last.has(id) ? last.get(id) : null;
        if (have === null) { last.set(id, o); return d; }
        if (o <= have) return '';
        if (start > have) return null;
        last.set(id, o);
        return start < have ? d.slice(have - start) : d;
      },
      set(id, o) { if (typeof o === 'number') last.set(id, o); },
      get(id) { return last.get(id); },
      drop(id) { last.delete(id); },
      since() { return Object.fromEntries(last); },
      clear() { last.clear(); },
    };
  }

  /* small set that forgets the oldest ids (server: messages already written; client: events already shown) */
  function seen(limit = 500) {
    const s = new Set();
    return { has: k => s.has(k), add(k) { if (s.has(k)) return false; s.add(k); if (s.size > limit) s.delete(s.values().next().value); return true; }, get size() { return s.size; } };
  }

  const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  /* states: held (waits for the agent, editable) → queued → sending → sent | failed (retry puts it back to queued) */
  function outbox({ ackTimeout = 6000, maxTries = 3, now = () => Date.now(), onChange = () => {} } = {}) {
    let items = [];
    const changed = () => onChange(items.slice());
    const api = {
      get items() { return items.slice(); },
      add(term, text, { hold = false, mid = rid() } = {}) {
        const it = { mid, term, text: String(text), state: hold ? 'held' : 'queued', tries: 0, created: now(), sentAt: 0, error: '' };
        items.push(it); changed(); return it;
      },
      edit(mid, text) { const it = items.find(x => x.mid === mid); if (!it || !['held', 'queued', 'failed'].includes(it.state)) return false; it.text = String(text); changed(); return true; },
      remove(mid) { const n = items.length; items = items.filter(x => x.mid !== mid); if (items.length !== n) changed(); return items.length !== n; },
      release(term) { let any = false; for (const it of items) if (it.term === term && it.state === 'held') { it.state = 'queued'; any = true; break; } if (any) changed(); return any; }, // one at a time: the agent works on it first
      held(term) { return items.filter(x => x.term === term && x.state === 'held'); },
      /** sends what is waiting, oldest first. send(it) returns false when the socket is not open. */
      flush(send) {
        let n = 0;
        for (const it of items) {
          if (it.state !== 'queued') continue;
          if (!send(it)) break;
          it.state = 'sending'; it.tries++; it.sentAt = now(); n++;
        }
        if (n) changed(); return n;
      },
      ack(mid, ok = true, error = '') {
        const it = items.find(x => x.mid === mid); if (!it) return false;
        if (ok) { it.state = 'sent'; it.error = ''; } else { it.state = 'failed'; it.error = error || 'rejected'; }
        changed(); return true;
      },
      /** no ack in time: back in the queue (same id), or failed after maxTries */
      tick() {
        let any = false; const t = now();
        for (const it of items) if (it.state === 'sending' && t - it.sentAt >= ackTimeout) { it.state = it.tries >= maxTries ? 'failed' : 'queued'; if (it.state === 'failed') it.error = 'no answer'; any = true; }
        // sent ones fade out of the list after a while
        const before = items.length; items = items.filter(x => !(x.state === 'sent' && t - x.sentAt > 15000));
        if (any || items.length !== before) changed(); return any;
      },
      /** the connection dropped: whatever was in flight is sent again (same id) */
      requeue() { let any = false; for (const it of items) if (it.state === 'sending') { it.state = 'queued'; any = true; } if (any) changed(); return any; },
      retry(mid) { const it = items.find(x => x.mid === mid); if (!it || it.state !== 'failed') return false; it.state = 'queued'; it.tries = 0; it.error = ''; changed(); return true; },
      pending() { return items.filter(x => x.state === 'queued' || x.state === 'sending').length; },
      toJSON() { return items.filter(x => x.state !== 'sent').map(x => ({ ...x, state: x.state === 'sending' ? 'queued' : x.state })); }, // in flight when the app was closed: send again (the server knows the id)
      load(list) { items = (Array.isArray(list) ? list : []).filter(x => x && x.mid && typeof x.text === 'string').map(x => ({ ...x, state: ['held', 'queued', 'failed'].includes(x.state) ? x.state : 'queued' })); changed(); },
    };
    return api;
  }

  return { backoff, stream, seen, outbox, rid };
});
