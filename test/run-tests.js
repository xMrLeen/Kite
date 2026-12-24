'use strict';
// End-to-end tests: auth, providers (mock OpenAI-compatible API), streaming chat, terminals over WS, phone pairing.
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const WebSocket = require('ws');

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-test-'));
process.env.KITE_HOME = HOME;
process.env.KITE_MCP = '0'; // leave the MCP settings of your own Claude Code and Codex alone
const { server } = require('../server.js');

let passed = 0;
const ok = name => { passed++; console.log('  \x1b[32m✓\x1b[0m ' + name); };

const mock = http.createServer((req, res) => {
  if (req.headers.authorization !== 'Bearer sk-test-123') { res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { message: 'Invalid API key' } })); }
  if (req.url === '/v1/models') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'mock-large' }, { id: 'mock-mini' }] })); }
  if (req.url === '/v1/chat/completions') {
    let b = ''; req.on('data', c => b += c); req.on('end', () => {
      const body = JSON.parse(b);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const words = ['Hello', ' from', ' ', body.model, '!', ' (' + body.messages.length + ' msgs)'];
      words.forEach((w, i) => setTimeout(() => res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: w } }] }) + '\n\n'), i * 10));
      setTimeout(() => { res.write('data: [DONE]\n\n'); res.end(); }, words.length * 10 + 10);
    });
    return;
  }
  res.writeHead(404); res.end();
});

function req(port, method, p, body, cookie) {
  return new Promise((resolve, reject) => {
    const data = body !== undefined ? JSON.stringify(body) : undefined;
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...(data ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) } }, res => {
      let b = ''; res.on('data', c => b += c); res.on('end', () => { let j = null; try { j = JSON.parse(b); } catch {} resolve({ status: res.statusCode, headers: res.headers, body: b, json: j }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
const cookieOf = r => ((r.headers['set-cookie'] || [])[0] || '').split(';')[0];

(async () => {
  await new Promise(r => mock.listen(0, '127.0.0.1', r));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const P = server.address().port, M = mock.address().port;
  console.log('\nKite tests\n');

  let r = await req(P, 'GET', '/api/state');
  assert.equal(r.json.authed, false); assert.ok(r.json.auth && Array.isArray(r.json.auth.providers)); ok('state reports sign-in options');
  r = await req(P, 'GET', '/api/providers'); assert.equal(r.status, 401); ok('API blocked without session');
  r = await req(P, 'POST', '/api/setup', { password: 'correct-horse-1' }); assert.equal(r.status, 401); ok('password setup is gone');
  r = await req(P, 'POST', '/api/login', { password: 'correct-horse-1' }); assert.equal(r.status, 401); ok('password login is gone');
  r = await req(P, 'GET', '/auth/github'); assert.equal(r.status, 302); assert.match(r.headers.location, /auth_error=not_configured/); ok('unconfigured OAuth provider refused');
  r = await req(P, 'GET', '/auth/github/callback?code=x&state=forged'); assert.match(r.headers.location || '', /auth_error=/); ok('OAuth callback with a forged state refused');
  r = await req(P, 'POST', '/auth/local', { key: 'f'.repeat(64) }); assert.equal(r.status, 403); ok('wrong local key refused');
  const LKEY = fs.readFileSync(path.join(HOME, 'local-signin.key'), 'utf8').trim();
  r = await new Promise(res => { const d = JSON.stringify({ key: LKEY }); const x = http.request({ host: '127.0.0.1', port: P, method: 'POST', path: '/auth/local', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' } }, rr => { rr.resume(); res({ status: rr.statusCode }); }); x.end(d); });
  assert.equal(r.status, 403); ok('local key refused through a proxy');
  r = await req(P, 'POST', '/auth/local', { key: LKEY }); assert.equal(r.status, 200);
  const cookie = cookieOf(r); assert.ok(cookie); assert.match(r.headers['set-cookie'][0], /HttpOnly/); assert.match(r.headers['set-cookie'][0], /SameSite=Strict/); ok('local key creates an HttpOnly, SameSite=Strict session');
  r = await new Promise(res => { const d = '{}'; const x = http.request({ host: '127.0.0.1', port: P, method: 'POST', path: '/api/settings', headers: { cookie, 'content-type': 'application/json', origin: 'https://evil.example' } }, rr => { rr.resume(); res({ status: rr.statusCode }); }); x.end(d); });
  assert.equal(r.status, 403); ok('cross-site mutation refused (Origin check)');
  r = await req(P, 'POST', '/auth/local', { key: LKEY, link: true }); assert.match(r.json.link, /\/pair\?t=/); ok('local key gives a one-time sign-in link');
  r = await new Promise(res => { const x = http.request({ host: '127.0.0.1', port: P, method: 'POST', path: '/api/logout', headers: { cookie, 'content-type': 'text/plain' } }, rr => { rr.resume(); res({ status: rr.statusCode }); }); x.end('x'); });
  assert.equal(r.status, 415); ok('non-JSON mutations refused (CSRF guard)');

  r = await req(P, 'GET', '/api/providers', undefined, cookie);
  assert.ok(r.json.providers.length >= 9); ok('provider catalog lists ' + r.json.providers.length + ' providers');
  r = await req(P, 'PUT', '/api/providers/custom', { apiKey: 'sk-test-123', baseUrl: 'ftp://nope' }, cookie); assert.equal(r.status, 400); ok('invalid endpoint rejected');
  r = await req(P, 'PUT', '/api/providers/custom', { apiKey: 'sk-wrong', baseUrl: 'http://127.0.0.1:' + M + '/v1', model: 'mock-large' }, cookie); assert.equal(r.status, 200);
  r = await req(P, 'POST', '/api/providers/custom/test', {}, cookie); assert.equal(r.json.ok, false); assert.match(r.json.error, /Invalid API key/); ok('bad key surfaces provider error');
  r = await req(P, 'PUT', '/api/providers/custom', { apiKey: 'sk-test-123' }, cookie);
  assert.equal(r.json.provider.keyHint, 'sk-t…-123'); ok('key saved and masked');
  assert.ok(!fs.readFileSync(path.join(HOME, 'config.json'), 'utf8').includes('sk-test-123')); ok('key encrypted at rest');
  r = await req(P, 'POST', '/api/providers/custom/test', {}, cookie); assert.equal(r.json.ok, true); assert.equal(r.json.count, 2); ok('connection test lists models');
  r = await req(P, 'POST', '/api/chat', { provider: 'custom', model: 'mock-large', system: 'be brief', messages: [{ role: 'user', content: 'hi' }] }, cookie);
  const ev = r.body.split('\n\n').filter(Boolean).map(l => JSON.parse(l.slice(5)));
  assert.equal(ev.filter(d => d.delta).map(d => d.delta).join(''), 'Hello from mock-large! (2 msgs)'); assert.ok(ev[ev.length - 1].done); ok('chat streams tokens (system prompt included)');
  r = await req(P, 'POST', '/api/chat', { provider: 'anthropic', messages: [] }, cookie); assert.equal(r.status, 400); ok('chat refuses unconnected provider');

  const ws = new WebSocket('ws://127.0.0.1:' + P + '/ws', { headers: { cookie } });
  const msgs = [];
  ws.on('message', d => msgs.push(JSON.parse(d)));
  const until = (fn, ms = 8000) => new Promise((res, rej) => { const t0 = Date.now(); const iv = setInterval(() => { const v = fn(); if (v) { clearInterval(iv); res(v); } else if (Date.now() - t0 > ms) { clearInterval(iv); rej(new Error('timeout')); } }, 20); });
  const outOf = id => msgs.filter(m => m.t === 'out' && m.id === id).map(m => m.d).join('');
  await new Promise(r => ws.on('open', r));
  await until(() => msgs.find(m => m.t === 'hello')); ok('websocket authenticated');
  const bad = new WebSocket('ws://127.0.0.1:' + P + '/ws');
  await new Promise(r => { bad.on('error', r); bad.on('unexpected-response', r); }); ok('websocket rejects missing session');

  const ids = [];
  for (const q of ['a', 'b', 'c']) ws.send(JSON.stringify({ t: 'create', preset: 'shell', req: q, cols: 90, rows: 24 }));
  for (const q of ['a', 'b', 'c']) ids.push((await until(() => msgs.find(m => m.t === 'created' && m.req === q))).meta.id);
  ok('three terminals running in parallel');
  ids.forEach((id, i) => ws.send(JSON.stringify({ t: 'input', id, d: 'echo BF_$((40+' + i + '))\r' })));
  for (const [i, id] of ids.entries()) await until(() => outOf(id).includes('BF_' + (40 + i)));
  ok('each terminal executes its own commands');
  ws.send(JSON.stringify({ t: 'resize', id: ids[0], cols: 133, rows: 41 }));
  await new Promise(r => setTimeout(r, 200));
  ws.send(JSON.stringify({ t: 'input', id: ids[0], d: 'stty size\r' }));
  await until(() => outOf(ids[0]).includes('41 133')); ok('resize reaches the PTY (stty size = 41 133)');
  ws.send(JSON.stringify({ t: 'create', preset: 'custom', cmd: 'echo CUSTOM_OK', req: 'cust' }));
  const cid = (await until(() => msgs.find(m => m.t === 'created' && m.req === 'cust'))).meta.id;
  await until(() => outOf(cid).includes('CUSTOM_OK')); ok('preset command auto-runs (Claude Code style)');
  ws.send(JSON.stringify({ t: 'input', id: ids[1], d: (process.platform === 'win32' ? 'echo X$env:KITE' : 'echo X$KITE') + '\r' })); // the default shell on Windows is PowerShell
  await until(() => outOf(ids[1]).includes('X1')); ok('terminal env prepared');

  r = await req(P, 'GET', '/api/remote', undefined, cookie); const tok = r.json.token; assert.ok(tok); ok('pairing code issued');
  const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';
  r = await new Promise(res => http.get({ host: '127.0.0.1', port: P, path: '/pair?t=' + tok, headers: { 'user-agent': ua } }, rr => { rr.resume(); res(rr); }));
  assert.equal(r.statusCode, 302); const phone = cookieOf(r); assert.ok(phone); ok('phone pairs via QR link');
  r = await new Promise(res => http.get({ host: '127.0.0.1', port: P, path: '/pair?t=' + tok }, rr => { rr.resume(); res(rr); }));
  assert.equal(r.statusCode, 410); ok('pairing link is single-use');
  const pws = new WebSocket('ws://127.0.0.1:' + P + '/ws', { headers: { cookie: phone } });
  const pm = []; pws.on('message', d => pm.push(JSON.parse(d)));
  await new Promise(r => pws.on('open', r)); await new Promise(r => setTimeout(r, 300));
  assert.equal(pm.find(m => m.t === 'hello').terms.length, 4); assert.ok(pm.some(m => m.t === 'replay' && m.d.includes('BF_40'))); ok('phone sees all terminals with scrollback');
  pws.send(JSON.stringify({ t: 'input', id: ids[2], d: 'echo FROM_PHONE\r' }));
  await until(() => outOf(ids[2]).includes('FROM_PHONE')); ok('phone input mirrors live to desktop');
  r = await req(P, 'GET', '/api/devices', undefined, cookie);
  const ph = r.json.devices.find(d => d.device === 'Safari on iPhone'); assert.ok(ph && ph.online); ok('device list shows iPhone online');
  const closed = new Promise(r => pws.on('close', code => r(code)));
  await req(P, 'DELETE', '/api/devices/' + ph.id, {}, cookie);
  assert.equal(await closed, 4001); ok('revoking a device disconnects it instantly');
  r = await req(P, 'PUT', '/api/settings', { defaultCwd: '/definitely/not/here' }, cookie); assert.equal(r.status, 400); ok('settings validate folders');

  ws.send(JSON.stringify({ t: 'close', id: cid }));
  await until(() => msgs.find(m => m.t === 'closed' && m.id === cid)); ok('terminal close');
  ws.send(JSON.stringify({ t: 'input', id: ids[0], d: 'exit\r' }));
  await until(() => msgs.find(m => m.t === 'exit' && m.id === ids[0])); ok('shell exit is reported');

  console.log('\n  ' + passed + ' passed\n');
  process.exit(0);
})().catch(e => { console.error('\n  \x1b[31m✗ FAILED:\x1b[0m', e); process.exit(1); });
