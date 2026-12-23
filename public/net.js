/* Chorus connection layer (desktop and phone): rules in public/net-core.js.
   - every terminal chunk carries its offset: duplicates dropped, a reconnect continues from where it was (no reset, no flicker)
   - heartbeat every 5 s with the round trip as latency; a dead socket (phone woke up, Wi-Fi changed) is replaced at once
   - reconnect 0.5 → 8 s with jitter, and immediately when the app comes back to the front or the network returns
   - outbox: what you send has an id, waits while offline (also across a reload), goes out once, shows sent / waiting / failed */
(function () {
  'use strict';
  const N = window.NetCore;
  const st = N.stream(), bo = N.backoff();
  const subs = { state: new Set(), latency: new Set(), outbox: new Set(), ack: new Set() };
  const emit = (k, v) => { for (const f of subs[k]) try { f(v); } catch {} };
  const rtts = []; let latency = null, lastPong = 0, pingAt = 0, hb = 0, state = 'connecting', downSince = 0, acks = false; // acks: the server knows message ids (lib/remote.js); told by its hello
  const AGENTS = ['claude', 'codex', 'gemini', 'opencode', 'aider'];

  // ── the outbox ──
  const KEY = 'chorusOutbox';
  const box = N.outbox({ onChange: list => { try { localStorage.setItem(KEY, JSON.stringify(box.toJSON())); } catch {} emit('outbox', list); } });
  try { box.load(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch {}
  const open = () => S.ws && S.ws.readyState === 1;
  function wire(it) {
    if (!open()) return false;
    const p = S.panes.get(it.term), agent = p && AGENTS.includes(p.meta.preset);
    const multi = /\n/.test(it.text);
    const d = it.kind === 'keys' ? it.text : agent && multi ? '\x1b[200~' + it.text.replace(/\r?\n/g, '\n') + '\x1b[201~' : it.text.replace(/\r?\n/g, ' ');
    if (!acks) { // a server from before message ids (Chorus not restarted yet): it would never ack, and a resend would type it twice
      const ws = S.ws; ws.send(JSON.stringify({ t: 'input', id: it.term, d }));
      if (it.kind !== 'keys') setTimeout(() => { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'input', id: it.term, d: '\r' })); }, 150);
      setTimeout(() => box.ack(it.mid), 0); return true;
    }
    S.ws.send(JSON.stringify({ t: 'input', id: it.term, d, mid: it.mid, submit: it.kind !== 'keys' }));
    return true;
  }
  const flush = () => box.flush(wire);
  setInterval(() => { box.tick(); if (open()) flush(); }, 1000);

  // ── heartbeat ──
  function ping() { if (!open()) return; pingAt = performance.now(); try { S.ws.send(JSON.stringify({ t: 'ping', at: pingAt })); } catch {} }
  function beat() {
    if (!open()) return;
    if (lastPong && performance.now() - lastPong > 12000 && pingAt - lastPong > 9000) return force('no heartbeat'); // two beats missed: the socket is dead even if it says open
    ping();
  }
  function force(why) { // replace a socket that looks open but is gone
    const old = S.ws; if (old) { old.onclose = null; old.onmessage = null; try { old.close(4000, why); } catch {} }
    S.ws = null; box.requeue(); setState('connecting'); connect();
  }
  function setState(s) { if (s === state) return; state = s; if (s === 'offline' && !downSince) downSince = Date.now(); if (s === 'online') downSince = 0; emit('state', s); }

  // ── messages ──
  const prev = onMsg;
  onMsg = function (m) {
    switch (m && m.t) {
      case 'hello': {
        acks = Array.isArray(m.delta); // only servers with message ids send this list
        const keep = new Set(m.delta || []);
        for (const meta of m.terms || []) if (!keep.has(meta.id)) { st.drop(meta.id); if (!meta.off) st.set(meta.id, 0); }
        lastPong = performance.now(); setState('online'); flush();
        break;
      }
      case 'replay': {
        if (!m.delta) st.drop(m.id);
        const d = st.accept(m.id, m.d, m.o);
        if (d === '' ) return; if (d === null) return gap(m.id);
        m.d = d; break;
      }
      case 'out': {
        const d = st.accept(m.id, m.d, m.o);
        if (d === '') return; if (d === null) return gap(m.id);
        m.d = d; break;
      }
      case 'created': if (m.meta) st.set(m.meta.id, m.meta.off || 0); break;
      case 'replaced': st.drop(m.old); if (m.meta) st.set(m.meta.id, m.meta.off || 0); break;
      case 'closed': st.drop(m.id); break;
      case 'pong': { lastPong = performance.now(); if (typeof m.at === 'number' && m.at === pingAt) { rtts.push(lastPong - m.at); if (rtts.length > 5) rtts.shift(); latency = Math.round([...rtts].sort((a, b) => a - b)[rtts.length >> 1]); emit('latency', latency); } return; }
      case 'ack': box.ack(m.mid, m.ok !== false, m.error); emit('ack', m); return;
    }
    return prev.apply(this, arguments);
  };
  function gap(id) { st.drop(id); force('gap in ' + id); } // something went missing: this terminal gets a full replay

  // ── coming back ──
  function wake() {
    if (document.visibilityState === 'hidden') return;
    if (!S.ws || S.ws.readyState > 1) { if (!reconnectNow()) setTimeout(() => { if (!S.ws || S.ws.readyState > 1) reconnectNow(); }, 300); return; }
    // looks open: prove it within 3 s, or replace it
    const t = performance.now(); ping(); setTimeout(() => { if (open() && lastPong < t) force('asleep'); }, 3000);
  }
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('pageshow', e => { if (e.persisted) wake(); });
  window.addEventListener('online', wake);
  window.addEventListener('offline', () => setState('offline'));
  window.addEventListener('focus', wake);

  window.BFNet = {
    query() { const s = st.since(); return Object.keys(s).length ? '?since=' + encodeURIComponent(JSON.stringify(s)) : ''; },
    nextDelay: () => bo.next(),
    opened(ws) { bo.reset(); lastPong = performance.now(); clearInterval(hb); hb = setInterval(beat, 5000); ping(); },
    closed() { clearInterval(hb); box.requeue(); setState('offline'); },
    reconnect() { if (S.ws && S.ws.readyState <= 1) force('by hand'); else reconnectNow(); },
    get state() { return state; }, get latency() { return latency; }, get downSince() { return downSince; },
    on(k, f) { subs[k].add(f); return () => subs[k].delete(f); },
    outbox: box,
    /** a prompt or reply to an agent. hold: the agent is busy, it waits as an editable chip until the agent is free */
    say(term, text, { hold = false } = {}) { const it = box.add(term, text, { hold }); it.kind = 'prompt'; box.edit(it.mid, it.text); if (!hold) flush(); return it; },
    /** raw keys (Esc, a permission answer): only now, never queued for later, since the screen may have changed by then */
    keys(term, seq) { if (!open()) return false; S.ws.send(JSON.stringify({ t: 'input', id: term, d: seq })); return true; },
    release(term) { if (box.release(term)) flush(); },
    sendNow(mid) { const it = box.items.find(x => x.mid === mid); if (it && it.state === 'held') { box.remove(mid); const n = box.add(it.term, it.text, { mid }); n.kind = it.kind; box.edit(mid, it.text); flush(); } },
    flush,
  };
})();
