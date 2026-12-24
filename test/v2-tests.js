'use strict';
// v2 tests: workspace tabs, move, accounts, API Studio code generation, usage, synced chats.
const http = require('http'), os = require('os'), fs = require('fs'), path = require('path'), assert = require('assert');
const WebSocket = require('ws');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-v2-'));
process.env.KITE_HOME = HOME;
process.env.KITE_MCP = '0'; // leave the MCP settings of your own Claude Code and Codex alone
const { server } = require('../server.js');
let passed = 0; const ok = n => { passed++; console.log('  \x1b[32m✓\x1b[0m ' + n); };
const mock = http.createServer((req, res) => {
  if (req.headers.authorization !== 'Bearer sk-test-123') { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"error":{"message":"Invalid API key"}}'); }
  if (req.url === '/v1/models') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'mock-large' }, { id: 'mock-mini' }] })); }
  res.writeHead(404); res.end();
});
function req(port, method, p, body, cookie) {
  return new Promise((resolve, reject) => {
    const data = body !== undefined ? JSON.stringify(body) : undefined;
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...(data ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) } }, res => {
      let b = ''; res.on('data', c => b += c); res.on('end', () => { let j = null; try { j = JSON.parse(b); } catch {} resolve({ status: res.statusCode, headers: res.headers, json: j, body: b }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
(async () => {
  await new Promise(r => mock.listen(0, '127.0.0.1', r));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const P = server.address().port, M = mock.address().port;
  console.log('\nKite v2 tests\n');
  let r = await req(P, 'POST', '/auth/local', { key: require('fs').readFileSync(require('path').join(process.env.KITE_HOME, 'local-signin.key'), 'utf8').trim() });
  const cookie = ((r.headers['set-cookie'] || [])[0] || '').split(';')[0]; assert.ok(cookie);
  for (const f of ['/v2.js', '/v2.css', '/sw.js', '/icon.png']) { r = await req(P, 'GET', f); assert.equal(r.status, 200, f); }
  ok('v2 assets served');

  const ws = new WebSocket('ws://127.0.0.1:' + P + '/ws', { headers: { cookie } });
  const msgs = []; const out = {};
  ws.on('message', b => { const m = JSON.parse(b); msgs.push(m); if (m.id && typeof m.d === 'string') out[m.id] = (out[m.id] || '') + m.d; });
  const waitFor = (fn, ms = 8000) => new Promise((res, rej) => { const t0 = Date.now(); (function poll() { const f = msgs.find(fn); if (f) return res(f); if (Date.now() - t0 > ms) return rej(new Error('timeout waiting')); setTimeout(poll, 30); })(); });
  const waitOut = (id, re, ms = 8000) => new Promise((res, rej) => { const t0 = Date.now(); (function poll() { if (re.test(out[id] || '')) return res(out[id]); if (Date.now() - t0 > ms) return rej(new Error('timeout ' + re + ' got: ' + JSON.stringify((out[id] || '').slice(-300)))); setTimeout(poll, 30); })(); });
  const send = m => ws.send(JSON.stringify(m));
  const hello = await waitFor(m => m.t === 'hello');
  assert.ok(Array.isArray(hello.tabs) && hello.tabs[0].id === 'main'); assert.ok(hello.accounts && hello.accounts.claude);
  ok('hello includes workspace tabs and accounts');

  send({ t: 'tab-new', name: 'Agents', req: 'tn1' });
  const tabs = await waitFor(m => m.t === 'tabs' && m.req === 'tn1');
  const T2 = tabs.created; assert.ok(T2 && tabs.tabs.some(t => t.id === T2 && t.name === 'Agents'));
  ok('new workspace tab created');
  for (const q of ['x1', 'x2', 'x3']) send({ t: 'create', preset: 'shell', req: q, tab: T2, cols: 90, rows: 24 });
  const made = await Promise.all(['x1', 'x2', 'x3'].map(q => waitFor(m => m.t === 'created' && m.req === q)));
  assert.ok(made.every(m => m.meta.tab === T2)); ok('3 terminals opened in the second tab');
  send({ t: 'tab-layout', tab: T2, layout: '3' });
  await waitFor(m => m.t === 'tabs' && m.tabs.some(t => t.id === T2 && t.layout === '3')); ok('tab layout "3" (1 large + 2) stored');
  send({ t: 'move', id: made[2].meta.id, tab: 'main' });
  await waitFor(m => m.t === 'moved' && m.id === made[2].meta.id && m.tab === 'main'); ok('terminal moved between tabs');
  send({ t: 'tab-rename', tab: T2, name: 'Claude x3' });
  await waitFor(m => m.t === 'tabs' && m.tabs.some(t => t.name === 'Claude x3')); ok('tab renamed');
  send({ t: 'rename', id: made[0].meta.id, name: 'Reviewer' });
  await waitFor(m => m.t === 'renamed' && m.id === made[0].meta.id && m.name === 'Reviewer'); ok('terminal renamed');

  r = await req(P, 'POST', '/api/accounts/claude', { label: 'Work', activate: true }, cookie);
  assert.equal(r.status, 200);
  const work = r.json.accounts.claude.list.find(a => a.label === 'Work'); assert.ok(work);
  assert.equal(r.json.accounts.claude.active, work.id); ok('second Claude account added and activated');
  send({ t: 'create', preset: 'custom', cmd: process.platform === 'win32' ? 'echo CFG=$env:CLAUDE_CONFIG_DIR' : 'echo CFG=$CLAUDE_CONFIG_DIR', req: 'acc' });
  const acc = await waitFor(m => m.t === 'created' && m.req === 'acc');
  await waitOut(acc.meta.id, /CFG=\S*accounts[\\/]claude[\\/]/); ok('terminals get CLAUDE_CONFIG_DIR of the active account');
  r = await req(P, 'POST', '/api/accounts/claude/default/activate', { restart: false }, cookie);
  assert.equal(r.status, 200);
  await waitFor(m => m.t === 'accounts' && m.switched && m.switched.tool === 'claude'); ok('one-click switch back to default broadcasts to all devices');

  r = await req(P, 'POST', '/api/codegen/detect', { key: 'sk-ant-api03-abcdefghijklmnop' }, cookie); assert.equal(r.json.provider, 'anthropic');
  r = await req(P, 'POST', '/api/codegen/detect', { key: 'AIzaSyD-abcdefghijklmnopqrstuvwxyz12345' }, cookie); assert.equal(r.json.provider, 'google');
  r = await req(P, 'POST', '/api/codegen/detect', { key: 'gsk_abcdefghijklmnopqrstuvwxyz' }, cookie); assert.equal(r.json.provider, 'groq');
  ok('API key provider detection (Anthropic, Gemini, Groq)');
  for (const lang of ['node', 'python', 'curl', 'powershell', 'csharp']) for (const provider of ['openai', 'anthropic', 'google']) {
    r = await req(P, 'POST', '/api/codegen', { key: 'sk-x-123456789', provider, lang }, cookie);
    assert.equal(r.status, 200, lang + '/' + provider); assert.ok(r.json.files.length && r.json.run, lang);
    assert.ok(!r.json.files[0].content.includes('sk-x-123456789'), 'key must not be inline by default');
  }
  r = await req(P, 'POST', '/api/codegen', { key: 'sk-x-123456789', provider: 'openai', lang: 'python', inline: true }, cookie);
  assert.ok(r.json.files[0].content.includes('sk-x-123456789')); ok('code generated for 5 languages x 3 providers (env and inline key)');
  r = await req(P, 'POST', '/api/codegen/test', { key: 'sk-test-123', provider: 'custom', baseUrl: 'http://127.0.0.1:' + M + '/v1' }, cookie);
  assert.ok(r.json.ok && r.json.models.length === 2); 
  r = await req(P, 'POST', '/api/codegen/test', { key: 'sk-bad', provider: 'custom', baseUrl: 'http://127.0.0.1:' + M + '/v1' }, cookie);
  assert.ok(!r.json.ok && /Invalid/.test(r.json.error)); ok('key test against live endpoint (valid + invalid)');
  r = await req(P, 'POST', '/api/codegen', { key: 'sk-x', provider: 'openai', lang: 'node' }, cookie);
  const dir = path.join(HOME, 'demo');
  r = await req(P, 'POST', '/api/codegen/save', { dir, files: r.json.files }, cookie);
  assert.ok(fs.existsSync(path.join(dir, r.json.files[0]))); ok('generated files saved to a folder');

  r = await req(P, 'PUT', '/api/chats/abcd1234', { messages: [{ role: 'user', content: 'Hello sync' }, { role: 'assistant', content: 'Hi' }] }, cookie);
  assert.equal(r.status, 200);
  await waitFor(m => m.t === 'chat-sync' && m.id === 'abcd1234');
  r = await req(P, 'GET', '/api/chats', undefined, cookie); assert.ok(r.json.chats.some(c => c.id === 'abcd1234' && /Hello sync/.test(c.title)));
  ok('chat saved on the server and synced to other devices');
  r = await req(P, 'GET', '/api/usage?days=7', undefined, cookie);
  assert.equal(r.status, 200); assert.equal(r.json.daily.length, 7); assert.ok(r.json.totals.terminals >= 4); // the 4 this test opened (x1-x3 and the account check)
  ok('usage dashboard data (' + r.json.totals.terminals + ' terminals counted)');
  r = await req(P, 'GET', '/api/voice', undefined, cookie);
  assert.equal(r.status, 200); assert.equal(r.json.engine, 'local'); ok('voice runs on this computer, no key involved (more in voice-tests.js)');
  r = await req(P, 'PUT', '/api/settings', { restoreSessions: false }, cookie);
  assert.equal(r.json.settings.restoreSessions, false); assert.ok(!('voiceEngine' in r.json.settings)); ok('session settings saved');

  send({ t: 'tab-close', tab: T2 });
  await waitFor(m => m.t === 'tabs' && !m.tabs.some(t => t.id === T2)); ok('tab closed');
  console.log('\n  ' + passed + ' v2 tests passed\n');
  process.exit(0);
})().catch(e => { console.error('\n  \x1b[31m✗ FAILED:\x1b[0m', e); process.exit(1); });
