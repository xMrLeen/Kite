'use strict';
/* Music and videos in Chorus (public/media.js): what plays on this computer, with play/pause, skip and the cover, through Windows' own
   media controls (lib/media.ps1): Spotify, a YouTube tab in a browser, VLC, any player the media keys reach. Windows only.
   No login anywhere: it steers the players the way the media keys do. cmd 'source' { id }: stay with that player ('' = follow what plays).
   The helper runs only while someone looks (stopped a minute after the last request).
   GET /api/media: what plays now · GET /api/media/art: the cover · POST /api/media { cmd, q, ms }.
   cmd 'hold' / 'release': pause for dictation (public/media.js), and play on afterwards only if it was this that paused it.
   cmd 'volume' { v } / 'vmute' { on }: the player's own volume (state: vol 0..100 or null, muted). */
const path = require('path');
const { spawn } = require('child_process');

module.exports = function ({ IS_WIN }) {
  const S = { ps: null, state: { on: false, running: false }, ready: false, art: null, err: '', used: 0, idle: null, held: false };

  function start() {
    if (S.ps || !IS_WIN) return;
    let ps;
    try { ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'media.ps1'), String(process.pid)], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); }
    catch (e) { S.err = e.message; return; }
    S.ps = ps; let buf = '';
    ps.stdout.setEncoding('utf8');
    ps.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) take(line); } });
    ps.stderr.on('data', d => { S.err = String(d).trim().slice(0, 300); });
    ps.stdin.on('error', () => {});
    ps.on('error', e => { S.err = e.message; });
    ps.on('exit', () => { if (S.ps === ps) { S.ps = null; S.ready = false; } });
  }
  function take(line) {
    let m; try { m = JSON.parse(line); } catch { return; }
    if (m.t === 'state') { delete m.t; S.state = m; S.ready = true; S.err = ''; }
    else if (m.t === 'art' && m.b64) S.art = { key: m.key, type: /^image\/[\w.+-]+$/.test(m.type) ? m.type : 'image/png', body: Buffer.from(m.b64, 'base64') };
    else if (m.t === 'error') S.err = m.msg;
  }
  function touch() {
    S.used = Date.now(); start();
    if (S.idle) return;
    S.idle = setInterval(() => { if (S.ps && Date.now() - S.used > 60000) { try { S.ps.stdin.end(); } catch {} } }, 15000);
    S.idle.unref();
  }
  function cmd(c) { touch(); if (S.ps) try { S.ps.stdin.write(c + '\n'); } catch {} }

  function view() {
    const st = S.state;
    return { ok: IS_WIN, ready: S.ready, error: IS_WIN ? S.err : 'Only on Windows', held: S.held, now: Date.now(), ...st }; // now: the browser's clock may differ (a phone)
  }
  async function api(req, res, u, body, json) {
    const p = u.pathname, m = req.method;
    if (p === '/api/media' && m === 'GET') { touch(); return json(res, 200, view()); }
    if (p === '/api/media/art' && m === 'GET') {
      touch();
      if (!S.art || (u.searchParams.get('k') && u.searchParams.get('k') !== S.art.key)) { res.writeHead(404, { 'cache-control': 'no-store' }); return res.end(); }
      res.writeHead(200, { 'content-type': S.art.type, 'content-length': S.art.body.length, 'cache-control': 'private, max-age=86400' });
      return res.end(S.art.body);
    }
    if (p === '/api/media' && m === 'POST') {
      if (!IS_WIN) return json(res, 400, { error: 'Media control works on Windows only' });
      const c = String(body.cmd || '');
      if (c === 'hold') { if (S.state.playing) { S.held = true; S.state.playing = false; cmd('pause'); } return json(res, 200, view()); }
      if (c === 'release') { if (S.held) { S.held = false; cmd('play'); } return json(res, 200, view()); }
      if (['toggle', 'play', 'pause', 'next', 'prev', 'open'].includes(c)) { S.held = false; cmd(c); return json(res, 200, view()); }
      if (c === 'seek' && Number.isFinite(+body.ms) && +body.ms >= 0) { cmd('seek ' + Math.round(+body.ms)); return json(res, 200, view()); }
      // the player's own volume (lib/appvol.cs, as in Windows' volume mixer): v 0..100; 'vmute' { on }
      if (c === 'volume' && body.v !== '' && body.v !== null && Number.isFinite(+body.v) && +body.v >= 0 && +body.v <= 100) {
        const v = Math.round(+body.v); if (S.state.on && S.state.vol != null) S.state.vol = v; cmd('volume ' + v); return json(res, 200, view());
      }
      if (c === 'vmute') { const on = !!body.on; if (S.state.on && S.state.vol != null) S.state.muted = on; cmd('vmute ' + (on ? 1 : 0)); return json(res, 200, view()); }
      if (c === 'source') { // one line on the helper's stdin: nothing but what an app id is made of
        const id = String(body.id || ''); if (id && !/^[\w.!\-{}\\ ]{1,200}$/.test(id)) return json(res, 400, { error: 'Unknown player' });
        S.held = false; cmd('source ' + id); return json(res, 200, view());
      }
      if (c === 'search') {
        const q = String(body.q || '').trim().slice(0, 200); if (!q) return json(res, 400, { error: 'Nothing to search for' });
        cmd('search ' + encodeURIComponent(q)); return json(res, 200, view());
      }
      return json(res, 400, { error: 'Unknown command' });
    }
    return json(res, 404, { error: 'Not found' });
  }
  function stop() { if (S.ps) try { S.ps.stdin.end(); } catch {} }
  return { api, stop, view };
};
