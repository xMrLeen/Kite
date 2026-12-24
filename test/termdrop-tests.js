'use strict';
// Drag and drop onto a terminal (lib/termdrop.js, public/termdrop.js), end to end against a real server on a random port:
// a file arrives in parts in the terminal's temp folder, names do not collide, the folder goes when the terminal closes.
// Run: node test/termdrop-tests.js
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const WebSocket = require('ws');

process.env.KITE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-td-test-'));
process.env.KITE_MCP = '0'; // leave the MCP settings of your own Claude Code and Codex alone
process.env.KITE_VOICE_PRELOAD = '0'; process.env.KITE_VOICE_DOWNLOAD = '0';
const { server } = require('../server.js');

const ok = name => console.log('  \x1b[32m✓\x1b[0m ' + name);
function req(port, method, p, body, cookie) {
  return new Promise((resolve, reject) => {
    const data = body !== undefined ? JSON.stringify(body) : undefined;
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...(data ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) } }, res => {
      let b = ''; res.on('data', c => b += c); res.on('end', () => { let j = null; try { j = JSON.parse(b); } catch {} resolve({ status: res.statusCode, json: j, headers: res.headers }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
const until = async (f, ms = 8000) => { const t = Date.now(); for (;;) { const v = f(); if (v) return v; if (Date.now() - t > ms) throw new Error('timeout'); await new Promise(r => setTimeout(r, 30)); } };

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const P = server.address().port;
  console.log('\nTerminal drag and drop\n');
  let r = await req(P, 'POST', '/api/term-drop', { term: 'abcd1234', name: 'x', size: 1, data: 'eA==' }); assert.equal(r.status, 401); ok('needs a session');
  r = await req(P, 'POST', '/auth/local', { key: require('fs').readFileSync(require('path').join(process.env.KITE_HOME, 'local-signin.key'), 'utf8').trim() });
  const cookie = ((r.headers['set-cookie'] || [])[0] || '').split(';')[0];

  const msgs = [], ws = new WebSocket('ws://127.0.0.1:' + P + '/ws', { headers: { cookie } });
  ws.on('message', d => msgs.push(JSON.parse(d)));
  await new Promise(res => ws.on('open', res));
  ws.send(JSON.stringify({ t: 'create', preset: 'shell', req: 'd1', cols: 90, rows: 24 }));
  const id = (await until(() => msgs.find(m => m.t === 'created' && m.req === 'd1'))).meta.id;

  r = await req(P, 'POST', '/api/term-drop', { term: 'ffff0000', name: 'x.txt', size: 1, data: 'eA==' }, cookie); assert.equal(r.status, 404); ok('unknown terminal refused');
  r = await req(P, 'POST', '/api/term-drop', { term: id, name: 'x', size: 5 * 2 ** 30, data: '' }, cookie); assert.equal(r.status, 413); ok('more than 4 GB refused');

  // a file in two parts, with a name that needs cleaning
  const a = Buffer.from('hello '), b = Buffer.from('world');
  r = await req(P, 'POST', '/api/term-drop', { term: id, name: 'my shot?.png', size: a.length + b.length, data: a.toString('base64') }, cookie);
  assert.equal(r.status, 200); assert.equal(r.json.done, false);
  const up = r.json.up;
  r = await req(P, 'POST', '/api/term-drop', { up, data: b.toString('base64') }, cookie);
  assert.equal(r.json.done, true);
  const file = r.json.path;
  assert.equal(path.basename(file), 'my shot_.png');
  assert.equal(path.basename(path.dirname(file)), id);
  assert.ok(file.startsWith(path.join(os.tmpdir(), 'kite-drops')));
  assert.equal(fs.readFileSync(file, 'utf8'), 'hello world'); ok('file arrives in parts in %TEMP%\\kite-drops\\<terminal>: ' + file);
  r = await req(P, 'POST', '/api/term-drop', { up, data: 'eA==' }, cookie); assert.equal(r.status, 404); ok('a finished upload takes no more data');

  r = await req(P, 'POST', '/api/term-drop', { term: id, name: 'my shot?.png', size: 2, data: Buffer.from('hi').toString('base64') }, cookie);
  assert.equal(path.basename(r.json.path), 'my shot_ (2).png'); ok('same name again: "my shot_ (2).png", nothing overwritten');
  r = await req(P, 'POST', '/api/term-drop', { term: id, name: 'empty.txt', size: 0, data: '' }, cookie);
  assert.equal(r.json.done, true); assert.equal(fs.statSync(r.json.path).size, 0); ok('empty file');
  r = await req(P, 'POST', '/api/term-drop', { term: id, name: '../../evil.txt', size: 1, data: 'eA==' }, cookie);
  assert.equal(path.dirname(r.json.path), path.dirname(file)); ok('no way out of the folder: ' + path.basename(r.json.path));
  r = await req(P, 'POST', '/api/term-drop', { term: id, name: 'x', size: 1, data: Buffer.from('toolong').toString('base64') }, cookie);
  assert.equal(r.status, 400); ok('more data than announced refused');

  ws.send(JSON.stringify({ t: 'close', id }));
  await until(() => msgs.find(m => m.t === 'closed' && m.id === id));
  await until(() => !fs.existsSync(path.dirname(file)), 3000); ok('closing the terminal deletes its folder');

  console.log('\n  all passed\n');
  ws.close(); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
