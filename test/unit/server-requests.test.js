'use strict';
/* Requests that cannot be read must not stop the server (every terminal lives in it). Found in a review on 2026-11-12:
   "GET /%E0%A4%A" threw out of the request handler and ended the process, without any sign-in. */
const test = require('node:test'), assert = require('node:assert');
const { spawn } = require('child_process');
const net = require('net'), fs = require('fs'), os = require('os'), path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const PORT = 7000 + (process.pid % 500) + 300;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const raw = (line, extra = '') => new Promise(res => { // one request by hand: fetch() would refuse to send these
  const s = net.connect(PORT, '127.0.0.1'); let got = '';
  s.on('connect', () => s.write(line + '\r\nHost: 127.0.0.1:' + PORT + '\r\n' + extra + 'Connection: close\r\n\r\n'));
  s.on('data', d => { got += d; }); s.on('close', () => res(got.split('\r\n')[0] || 'closed without an answer')); s.on('error', () => res('error'));
  setTimeout(() => { s.destroy(); }, 3000);
});

test('unreadable requests get an answer and the server lives on', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kite-req-'));
  const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', KITE_HOME: home, KITE_VOICE_PRELOAD: '0', KITE_MCP: '0' }, stdio: 'ignore' });
  let exited = false; srv.on('exit', () => { exited = true; });
  t.after(() => { try { srv.kill(); } catch {} try { fs.rmSync(home, { recursive: true, force: true }); } catch {} });
  for (let i = 0; i < 60; i++) { try { if ((await fetch('http://127.0.0.1:' + PORT + '/api/state')).ok) break; } catch {} await sleep(250); }

  assert.match(await raw('GET /%E0%A4%A HTTP/1.1'), / 400 /, 'a broken %-code in the path');
  assert.match(await raw('GET /vendor/monaco/vs/%E0%A4%A HTTP/1.1'), / 400 /, 'a broken %-code in a vendor path');
  assert.match(await raw('GET /api/providers HTTP/1.1', 'Cookie: bf_session=%E0%A4%A\r\n'), / 401 /, 'a broken %-code in the cookie');
  assert.match(await raw('GET /ws HTTP/1.1', 'Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\nCookie: bf_session=%E0%A4%A\r\n'), / 401 /, 'a broken cookie on the socket');
  assert.match(await raw('GET /..%2f..%2fserver.js HTTP/1.1'), / 403 /, 'no file outside public');
  await sleep(300);
  assert.equal(exited, false, 'the server is still running');
  assert.equal((await fetch('http://127.0.0.1:' + PORT + '/api/state')).status, 200);
  assert.equal((await fetch('http://127.0.0.1:' + PORT + '/boot')).status, 200);
});
