'use strict';
/* Chorus Discord Rich Presence: shows "Chorus" with your running agents in your Discord profile.
   Talks to the local Discord client over its IPC pipe. No dependency, no network, nothing leaves the computer except what Discord shows.
   Mute control (public/media.js): with the app's Client Secret, Discord asks once in its own window whether Chorus may change your voice
   settings; then Chorus can mute you (by hand, or by itself while you dictate). That one-time sign-in and its token refresh are the only
   calls to discord.com; the tokens are kept encrypted in config.discordVoice, never in the settings sent to the browser. */
const net = require('net');
const path = require('path');

module.exports = function ({ config, terms, presetName, VERSION, save, encrypt, decrypt, usageToday }) {
  const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };
  const S = { sock: null, ready: false, user: null, error: '', last: '', since: Date.now(), timer: null, retry: null, n: 0, wait: new Map(), authed: false, mute: false, deaf: false, voiceErr: '', authorizing: false, held: false, heldT: null };
  const set = () => config.settings || {};
  const clientId = () => String(set().discordClientId || process.env.CHORUS_DISCORD_CLIENT_ID || '');
  const presenceOn = () => set().discordPresence !== false;
  const voice = () => config.discordVoice || null; // { secret, access, refresh, expires }: encrypted
  const enabled = () => /^\d{15,22}$/.test(clientId()) && clientId() !== S.badId && (presenceOn() || !!(voice() && voice().access) || S.authorizing); // an ID Discord rejected is not retried until it changes
  const pipe = i => process.platform === 'win32' ? '\\\\?\\pipe\\discord-ipc-' + i : path.join(process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || '/tmp', 'discord-ipc-' + i);

  function write(op, data) {
    if (!S.sock) return;
    const body = Buffer.from(JSON.stringify(data)), head = Buffer.alloc(8);
    head.writeInt32LE(op, 0); head.writeInt32LE(body.length, 4);
    try { S.sock.write(Buffer.concat([head, body])); } catch {}
  }
  /* What the card shows (settings.discordCard): a style, or your own pick for each line.
     Discord shows: the app name, two lines (details, state), a big image with a hover text, an elapsed timer and a party size "(1 of 5)". */
  const STATS = ['activity', 'agents', 'working', 'tools', 'tokens', 'cost', 'messages', 'version', 'none'];
  const STYLES = {
    minimal:  { line1: 'activity', line2: 'none', hover: 'version', timer: 'app', party: false },
    stats:    { line1: 'agents', line2: 'tokens', hover: 'cost', timer: 'app', party: false },
    detailed: { line1: 'agents', line2: 'tools', hover: 'tokens', timer: 'agents', party: true },
    name:     { line1: 'none', line2: 'none', hover: 'version', timer: 'off', party: false },
  };
  function cleanCard(c) {
    c = c && typeof c === 'object' ? c : {};
    const style = STYLES[c.style] || c.style === 'custom' ? c.style : 'stats', base = STYLES[style] || STYLES.stats;
    const pick = (v, d) => STATS.includes(v) ? v : d;
    return style === 'custom'
      ? { style, line1: pick(c.line1, base.line1), line2: pick(c.line2, base.line2), hover: pick(c.hover, base.hover), timer: ['app', 'agents', 'off'].includes(c.timer) ? c.timer : base.timer, party: !!c.party }
      : { style, ...base };
  }
  const card = () => cleanCard(set().discordCard);
  const compact = n => n >= 1e9 ? (n / 1e9).toFixed(n < 1e10 ? 1 : 0).replace(/\.0$/, '') + 'B' : n >= 1e6 ? (n / 1e6).toFixed(n < 1e7 ? 1 : 0).replace(/\.0$/, '') + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n);
  const clip = s => { s = String(s); return s.length > 128 ? s.slice(0, 127) + '…' : s.length < 2 ? s + ' ' : s; }; // Discord takes 2..128 characters
  function activity(o = card()) {
    const run = [...terms.values()].filter(t => t.status === 'running' && t.preset !== 'shell'), now = Date.now();
    const working = run.filter(t => t.lastOut && now - t.lastOut < 8000).length;
    const names = [...new Set(run.map(t => presetName(t.preset)))];
    let day = null; const today = () => day || (day = (usageToday && usageToday()) || { tokens: 0, cost: 0, messages: 0 }); // read only when a line needs it
    const line = k => {
      switch (k) {
        case 'activity': return working ? 'Working with AI agents' : run.length ? 'Agents standing by' : 'Taking a break';
        case 'agents': return run.length ? run.length + (run.length === 1 ? ' agent' : ' agents') + (working ? ' · ' + working + ' working' : '') : null;
        case 'working': return working ? working + (working === 1 ? ' agent' : ' agents') + ' working' : null;
        case 'tools': return names.length ? names.slice(0, 3).join(' + ') + (names.length > 3 ? ' +' + (names.length - 3) : '') : null;
        case 'tokens': return today().tokens > 0 ? compact(today().tokens) + ' tokens today' : null;
        case 'cost': return today().cost >= 0.01 ? '$' + (today().cost >= 100 ? Math.round(today().cost) : today().cost.toFixed(2)) + ' of tokens today' : null;
        case 'messages': return today().messages > 0 ? compact(today().messages) + (today().messages === 1 ? ' message' : ' messages') + ' today' : null;
        case 'version': return 'Chorus ' + VERSION;
        default: return null;
      }
    };
    const a = { assets: { large_image: 'chorus', large_text: clip(line(o.hover) || 'Chorus ' + VERSION) }, instance: false };
    const l1 = o.line1 === 'none' ? null : line(o.line1) || line('activity'); // a line with nothing to say falls back to what you are doing
    let l2 = o.line2 === 'none' ? null : line(o.line2);
    if (l2 === l1) l2 = null;
    if (l1) a.details = clip(l1);
    if (o.party && working && run.length) { a.party = { id: 'chorus-agents', size: [working, run.length] }; if (!l2) l2 = working === 1 ? 'Agent working' : 'Agents working'; } // the size shows after the second line
    if (l2) { if (a.details) a.state = clip(l2); else a.details = clip(l2); }
    const start = o.timer === 'app' ? S.since : o.timer === 'agents' && run.length ? Math.min(...run.map(t => t.created || now)) : 0;
    if (start) a.timestamps = { start };
    return a;
  }
  function push(force) {
    if (!S.ready || !presenceOn()) return;
    const a = activity(), key = JSON.stringify(a);
    if (!force && key === S.last) return; S.last = key;
    write(OP.FRAME, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: a }, nonce: String(++S.n) });
  }
  function drop(err) {
    if (S.sock) { try { S.sock.destroy(); } catch {} }
    S.sock = null; S.ready = false; S.user = null; S.last = ''; S.authed = false; if (err) S.error = err;
    for (const w of S.wait.values()) { clearTimeout(w.t); w.no(new Error(err || 'Discord closed the connection')); } S.wait.clear();
  }
  function connect(i = 0) {
    if (S.sock || !enabled()) return;
    if (i > 9) { S.error = 'Discord is not running on this computer'; return; }
    const sock = net.createConnection(pipe(i)); let buf = Buffer.alloc(0), open = false;
    sock.on('connect', () => { open = true; S.sock = sock; S.error = ''; write(OP.HANDSHAKE, { v: 1, client_id: clientId() }); });
    sock.on('data', d => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 8) {
        const op = buf.readInt32LE(0), len = buf.readInt32LE(4); if (buf.length < 8 + len) break;
        let m = {}; try { m = JSON.parse(buf.slice(8, 8 + len).toString()); } catch {} buf = buf.slice(8 + len);
        const w = m.nonce && S.wait.get(m.nonce);
        if (w) { S.wait.delete(m.nonce); clearTimeout(w.t); if (m.evt === 'ERROR') w.no(new Error((m.data && m.data.message) || 'Discord error')); else w.ok(m.data || {}); }
        else if (op === OP.PING) write(OP.PONG, m);
        else if (m.evt === 'VOICE_SETTINGS_UPDATE' && m.data) { S.mute = !!m.data.mute; S.deaf = !!m.data.deaf; }
        else if (op === OP.CLOSE) { if (m.code === 4000) S.badId = clientId(); drop(m.code === 4000 ? 'Discord does not know this Application ID' : (m.message || 'Discord closed the connection')); }
        else if (m.evt === 'READY') { S.ready = true; S.user = m.data && m.data.user ? (m.data.user.global_name || m.data.user.username) : ''; push(true); if (voice() && voice().access) authenticate().catch(() => {}); }
        else if (m.evt === 'ERROR') S.error = (m.data && m.data.message) || 'Discord error';
      }
    });
    sock.on('error', () => { if (!open) connect(i + 1); });
    sock.on('close', () => { if (open && S.sock === sock) drop(); });
  }
  // ── mute control: one command and its answer ──
  function call(cmd, args, ms = 8000, evt) {
    return new Promise((ok, no) => {
      if (!S.ready) return no(new Error(S.error || 'Discord is not running on this computer'));
      const nonce = 'v' + (++S.n), t = setTimeout(() => { S.wait.delete(nonce); no(new Error('Discord did not answer')); }, ms);
      S.wait.set(nonce, { ok, no, t });
      write(OP.FRAME, evt ? { cmd, args, evt, nonce } : { cmd, args, nonce });
    });
  }
  const until = (ms) => new Promise((ok, no) => { const t0 = Date.now(), iv = setInterval(() => { if (S.ready) { clearInterval(iv); ok(); } else if (Date.now() - t0 > ms) { clearInterval(iv); no(new Error(S.error || 'Discord is not running on this computer')); } }, 150); });
  async function token(form) { // the only calls to discord.com
    const v = voice(); if (!v || !v.secret) throw new Error('No Client Secret saved');
    const r = await fetch('https://discord.com/api/oauth2/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: clientId(), client_secret: decrypt(v.secret), ...form }), signal: AbortSignal.timeout(15000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) {
      const why = j.error_description || j.error || 'HTTP ' + r.status;
      throw new Error(/redirect/i.test(why) ? 'Add http://localhost under OAuth2 → Redirects in the Discord app, then connect again' : /client/i.test(why) ? 'Discord does not accept this Client Secret' : 'Discord sign-in failed: ' + why);
    }
    config.discordVoice = { ...v, access: encrypt(j.access_token), refresh: j.refresh_token ? encrypt(j.refresh_token) : v.refresh, expires: Date.now() + (j.expires_in || 604800) * 1000 };
    save();
  }
  async function authenticate(again) {
    const v = voice(); if (!v || !v.access) return;
    if (!again && v.expires && v.expires - Date.now() < 864e5 && v.refresh) { try { await token({ grant_type: 'refresh_token', refresh_token: decrypt(v.refresh) }); } catch {} }
    try { await call('AUTHENTICATE', { access_token: decrypt(voice().access) }); }
    catch (e) {
      if (again || !S.ready || !voice().refresh) { S.voiceErr = 'Discord forgot Chorus: connect again'; throw e; }
      await token({ grant_type: 'refresh_token', refresh_token: decrypt(voice().refresh) }).catch(err => { S.voiceErr = 'Discord forgot Chorus: connect again'; throw err; });
      return authenticate(true);
    }
    S.authed = true; S.voiceErr = '';
    call('SUBSCRIBE', {}, 8000, 'VOICE_SETTINGS_UPDATE').catch(() => {});
    const d = await call('GET_VOICE_SETTINGS', {}).catch(() => null);
    if (d) { S.mute = !!d.mute; S.deaf = !!d.deaf; }
  }
  async function connectVoice(secret) {
    if (!/^\d{15,22}$/.test(clientId())) throw new Error('Save the Application ID first');
    if (secret) config.discordVoice = { secret: encrypt(secret) };
    else if (!voice() || !voice().secret) throw new Error('Paste the Client Secret first');
    else config.discordVoice = { secret: voice().secret };
    save(); S.authed = false; S.voiceErr = ''; S.authorizing = true; S.badId = '';
    try {
      if (!S.sock) connect(); await until(6000);
      const r = await call('AUTHORIZE', { client_id: clientId(), scopes: ['rpc', 'rpc.voice.read', 'rpc.voice.write'] }, 180000); // Discord asks in its own window
      if (!r.code) throw new Error('Discord gave no sign-in code');
      await token({ grant_type: 'authorization_code', code: r.code, redirect_uri: 'http://localhost' });
      await authenticate(true);
    } catch (e) { S.voiceErr = e.message; throw e; }
    finally { S.authorizing = false; }
  }
  function forgetVoice() { delete config.discordVoice; save(); S.authed = false; S.held = false; S.voiceErr = ''; reconfigure(); }
  async function setMute(v) {
    if (!S.authed) { if (voice() && voice().access && S.ready) await authenticate(); if (!S.authed) throw new Error(S.voiceErr || (S.ready ? 'Mute control is not connected' : 'Discord is not running on this computer')); }
    const d = await call('SET_VOICE_SETTINGS', { mute: !!v });
    S.mute = d && 'mute' in d ? !!d.mute : !!v; return S.mute;
  }
  // while you dictate: mute, and unmute afterwards only if it was this that muted you (never longer than 5 minutes)
  async function hold() { if (S.mute || S.held) return; await setMute(true); S.held = true; clearTimeout(S.heldT); S.heldT = setTimeout(() => release().catch(() => {}), 5 * 60000); }
  async function release() { clearTimeout(S.heldT); if (!S.held) return; S.held = false; await setMute(false); }
  async function mute(body) {
    if (body.auto === 'hold') await hold(); else if (body.auto === 'release') await release();
    else { S.held = false; clearTimeout(S.heldT); await setMute(body.mute === 'toggle' ? !S.mute : !!body.mute); }
    return voiceView();
  }
  const voiceView = () => ({ setup: !!(voice() && voice().access), secret: !!(voice() && voice().secret), connected: S.authed, mute: S.mute, deaf: S.deaf, held: S.held, authorizing: S.authorizing, running: S.ready, error: S.authed ? '' : S.voiceErr });

  function clear() { if (S.ready) write(OP.FRAME, { cmd: 'SET_ACTIVITY', args: { pid: process.pid }, nonce: String(++S.n) }); }
  function refresh() { if (!enabled()) { if (S.sock) { clear(); setTimeout(() => drop(), 150); } return; } if (!S.sock) connect(); else push(); }
  function start() {
    if (S.timer) return;
    refresh();
    S.timer = setInterval(refresh, 15000); S.timer.unref(); // Discord allows 5 updates per 20 s; we only send when something changed
  }
  function poke() { S.last = ''; refresh(); } // the card changed: send it now
  function reconfigure() { S.badId = ''; clear(); setTimeout(() => { drop(); S.error = ''; refresh(); }, 150); }
  function stop() { clearInterval(S.timer); S.timer = null; clear(); if (S.sock) { try { S.sock.end(); } catch {} } }
  const status = () => ({ enabled: set().discordPresence !== false, hasId: /^\d{15,22}$/.test(clientId()), connected: S.ready, user: S.user, error: S.ready ? '' : S.error, activity: S.ready ? activity() : null, card: card(), voice: voiceView() });
  const preview = c => ({ card: cleanCard(c || set().discordCard), activity: activity(cleanCard(c || set().discordCard)), connected: S.ready, enabled: presenceOn(), hasId: /^\d{15,22}$/.test(clientId()), user: S.user, error: S.ready ? '' : S.error });
  return { start, stop, refresh, reconfigure, poke, preview, cleanCard, status, connectVoice, forgetVoice, mute, voiceView, _activity: activity };
};
