'use strict';
// End-to-end check of the NeuralAgent parts (NOTICE): the routes need a session, the catalog finds the
// CLIs on PATH, the guard answers, and the browser files are served. Own temp KITE_HOME and a random port.
// Run: node test/neuralagent-tests.js
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

process.env.KITE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-na-test-'));
process.env.KITE_MCP = '0'; // leave the MCP settings of your own Claude Code and Codex alone
process.env.KITE_VOICE_PRELOAD = '0'; process.env.KITE_VOICE_DOWNLOAD = '0';
const { server } = require('../server.js');

const ok = name => console.log('  \x1b[32m✓\x1b[0m ' + name);
function req(port, method, p, body, cookie) {
  return new Promise((resolve, reject) => {
    const data = body !== undefined ? JSON.stringify(body) : undefined;
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...(data ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) } }, res => {
      let b = ''; res.on('data', c => b += c); res.on('end', () => { let j = null; try { j = JSON.parse(b); } catch {} resolve({ status: res.statusCode, headers: res.headers, body: b, json: j }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const P = server.address().port;
  console.log('\nNeuralAgent parts\n');
  let r = await req(P, 'GET', '/api/neuralagent/catalog'); assert.equal(r.status, 401); ok('catalog needs a session');
  r = await req(P, 'POST', '/auth/local', { key: require('fs').readFileSync(require('path').join(process.env.KITE_HOME, 'local-signin.key'), 'utf8').trim() }); assert.equal(r.status, 200);
  const cookie = ((r.headers['set-cookie'] || [])[0] || '').split(';')[0];

  const t0 = Date.now();
  r = await req(P, 'GET', '/api/neuralagent/catalog', undefined, cookie);
  assert.equal(r.status, 200); assert.equal(r.json.agents.length, 13);
  const found = r.json.agents.filter(a => a.installed);
  ok('catalog: ' + found.length + ' of 13 CLIs found in ' + (Date.now() - t0) + ' ms: ' + found.map(a => a.id + ' ' + (a.version || '?')).join(', '));
  const t1 = Date.now(); r = await req(P, 'GET', '/api/neuralagent/catalog', undefined, cookie); assert.ok(Date.now() - t1 < 200); ok('catalog is cached');

  r = await req(P, 'POST', '/api/neuralagent/guard', { command: 'npm test && git status' }, cookie);
  assert.deepEqual(r.json, { kind: 'command', destructive: null, safe: true }); ok('guard: safe check');
  r = await req(P, 'POST', '/api/neuralagent/guard', { command: 'Remove-Item -Recurse -Force dist' }, cookie);
  assert.equal(r.json.destructive, 'deletes files'); ok('guard: destructive command');
  r = await req(P, 'POST', '/api/neuralagent/guard', { text: 'Fix the bug, but never use reset --hard.' }, cookie);
  assert.equal(r.json.destructive, null); ok('guard: a limit in a prompt is not an instruction');
  r = await req(P, 'POST', '/api/neuralagent/guard', {}, cookie); assert.equal(r.status, 400); ok('guard: empty request refused');

  for (const f of ['guard.js', 'observe.js', 'neuralagent.js']) { r = await req(P, 'GET', '/neuralagent/' + f); assert.equal(r.status, 200); assert.match(r.headers['content-type'], /javascript/); }
  ok('browser files served');
  r = await req(P, 'GET', '/'); assert.match(r.body, /\/neuralagent\/neuralagent\.js/); ok('index.html loads them');

  console.log('\n  all passed\n');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
