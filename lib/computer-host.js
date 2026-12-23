'use strict';
/* The line to the PC-control host (lib/computer.cs): builds it once into <DATA_DIR>\computer\host-<hash>.exe (lib/computer.ps1 -Build),
   starts it detached and talks to it over \\.\pipe\chorus-computer-<hash>-<user>, one JSON object per line.
   Used by lib/computer-mcp.js (Claude's tools) and lib/pilot.js (the Kite card and its hotkeys, in the Chorus server).
     const host = require('./computer-host')({ key, onEvent });  await host.cmd('screenshot', { … })
   `key` is whose yes it is (the host lets only the session that got the yes act); onEvent gets { ev: 'stop' | 'hotkey', … }. */
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), crypto = require('crypto');
const { spawn, execFile } = require('child_process');

const HASH = (() => { try { return crypto.createHash('sha1').update(fs.readFileSync(path.join(__dirname, 'computer.cs'))).update(fs.readFileSync(path.join(__dirname, 'computer.ps1'))).digest('hex').slice(0, 10); } catch { return '0'; } })();
const USER = String(process.env.USERNAME || (() => { try { return os.userInfo().username; } catch { return 'u'; } })()).replace(/[^A-Za-z0-9_-]/g, '') || 'u';
const PIPE_NAME = 'chorus-computer-' + HASH + '-' + USER, PIPE = '\\\\.\\pipe\\' + PIPE_NAME;
const DATA_DIR = process.env.CHORUS_HOME || process.env.BRIDGEFORGE_HOME || ['.chorus', '.bridgeforge'].map(d => path.join(os.homedir(), d)).find(d => fs.existsSync(d)) || path.join(os.homedir(), '.chorus');
const BIN = path.join(DATA_DIR, 'computer'), EXE = path.join(BIN, 'host-' + HASH + '.exe');
const sleep = ms => new Promise(r => setTimeout(r, ms));

let building = null;
function build() {
  if (fs.existsSync(EXE)) return Promise.resolve();
  if (building) return building;
  try { fs.mkdirSync(BIN, { recursive: true }); } catch {}
  const tmp = path.join(BIN, 'host-' + HASH + '.' + process.pid + '.tmp.exe');
  building = new Promise((res, rej) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'computer.ps1'), '-Build', tmp],
    { windowsHide: true, timeout: 120000 }, (e, so, se) => {
      if (fs.existsSync(EXE)) { try { fs.unlinkSync(tmp); } catch {} return res(); } // another session built it meanwhile
      if (e || !fs.existsSync(tmp)) { try { fs.unlinkSync(tmp); } catch {} return rej(new Error('The control program could not be built: ' + (String(se || '').trim().split('\n').slice(-2).join(' ') || (e && e.message) || 'unknown error'))); }
      try { fs.renameSync(tmp, EXE); } catch { try { fs.unlinkSync(tmp); } catch {} }
      if (!fs.existsSync(EXE)) return rej(new Error('The control program could not be saved in ' + BIN));
      // older builds that are no longer running
      try { for (const f of fs.readdirSync(BIN)) if (/^host-[0-9a-f]+\.exe$/.test(f) && path.join(BIN, f) !== EXE) try { fs.unlinkSync(path.join(BIN, f)); } catch {} } catch {}
      res();
    })).finally(() => { building = null; });
  return building;
}
const dial = () => new Promise((res, rej) => { const s = net.connect(PIPE); s.once('connect', () => { s.removeAllListeners('error'); res(s); }); s.once('error', rej); });

module.exports = function host({ key, onEvent = () => {}, onClose = () => {} } = {}) {
  let sock = null, connecting = null, seq = 0, inbuf = '';
  const waiting = new Map();
  async function ensure() {
    if (sock) return sock;
    if (connecting) return connecting;
    connecting = (async () => {
      const t0 = Date.now(); let started = false, died = '';
      for (;;) {
        try { const s = await dial(); attach(s); return s; }
        catch (e) {
          if (died) throw new Error('The control program stopped right away (' + died + ').');
          if (Date.now() - t0 > 30000) throw new Error('The control program does not answer (' + (e.code || e.message) + ').');
          if (!started && e.code === 'ENOENT') {
            await build();
            const p = spawn(EXE, ['--pipe', PIPE_NAME], { detached: true, stdio: 'ignore', windowsHide: true });
            p.on('error', er => { died = er.message; });
            p.on('exit', code => { if (code && code !== 0) died = 'code ' + code; });
            p.unref(); started = true;
          }
          await sleep(150);
        }
      }
    })();
    try { return await connecting; } finally { connecting = null; }
  }
  function attach(s) {
    sock = s; inbuf = '';
    s.setEncoding('utf8');
    s.on('data', d => {
      inbuf += d; let i;
      while ((i = inbuf.indexOf('\n')) >= 0) {
        const l = inbuf.slice(0, i).trim(); inbuf = inbuf.slice(i + 1); if (!l) continue;
        let m; try { m = JSON.parse(l); } catch { continue; }
        if (m.ev) { try { onEvent(m); } catch {} continue; }
        const w = waiting.get(m.id); if (w) { waiting.delete(m.id); m.ok ? w.res(m) : w.rej(new Error(m.error || 'failed')); }
      }
    });
    const gone = () => { if (sock !== s) return; sock = null; for (const w of waiting.values()) w.rej(new Error('The control program ended.')); waiting.clear(); try { onClose(); } catch {} };
    s.on('close', gone); s.on('error', gone);
  }
  async function cmd(op, args = {}, ms = 60000) {
    const s = await ensure(), id = ++seq;
    return new Promise((res, rej) => {
      const t = setTimeout(() => { waiting.delete(id); rej(new Error('No answer from the control program.')); }, ms);
      waiting.set(id, { res: v => { clearTimeout(t); res(v); }, rej: e => { clearTimeout(t); rej(e); } });
      s.write(JSON.stringify({ id, op, key, ...args }) + '\n');
    });
  }
  const close = () => { const s = sock; sock = null; if (s) try { s.destroy(); } catch {} };
  return { cmd, ensure, close, connected: () => !!sock, DATA_DIR, EXE };
};
module.exports.DATA_DIR = DATA_DIR;
