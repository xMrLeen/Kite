'use strict';
// v4 tests: task board API, snippets, chat rename, quiet-close/voice settings.
const http = require('http'), os = require('os'), fs = require('fs'), path = require('path'), assert = require('assert');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-v4-'));
process.env.KITE_HOME = HOME;
process.env.KITE_MCP = '0'; // leave the MCP settings of your own Claude Code and Codex alone
const { server } = require('../server.js');
let passed = 0; const ok = n => { passed++; console.log('  \x1b[32m\u2713\x1b[0m ' + n); };
function req(port, method, p, body, cookie) {
  return new Promise((resolve, reject) => {
    const data = body !== undefined ? JSON.stringify(body) : (method !== 'GET' ? '{}' : undefined);
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}), ...(cookie ? { cookie } : {}) } }, res => {
      let b = ''; res.on('data', c => b += c); res.on('end', () => { let j = null; try { j = JSON.parse(b); } catch { j = b; } resolve({ status: res.statusCode, headers: res.headers, json: j }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const P = server.address().port;
  let r = await req(P, 'POST', '/auth/local', { key: require('fs').readFileSync(require('path').join(process.env.KITE_HOME, 'local-signin.key'), 'utf8').trim() });
  const ck = ((r.headers['set-cookie'] || [])[0] || '').split(';')[0];
  r = await req(P, 'GET', '/api/tasks'); assert.equal(r.status, 401); ok('tasks require login');
  r = await req(P, 'POST', '/api/tasks', { title: '  Fix   login bug ', priority: 'high' }, ck); assert.equal(r.status, 201);
  const t1 = r.json.task; assert.equal(t1.title, 'Fix login bug'); assert.equal(t1.status, 'todo'); assert.equal(t1.priority, 'high'); ok('create task (todo, priority, trimmed)');
  r = await req(P, 'POST', '/api/tasks', { title: '' }, ck); assert.equal(r.status, 400); ok('empty title rejected');
  r = await req(P, 'POST', '/api/tasks', { title: 'Write docs' }, ck); const t2 = r.json.task;
  r = await req(P, 'PATCH', '/api/tasks/' + t1.id, { status: 'progress', term: 'abc', termName: 'Claude' }, ck); assert.equal(r.json.task.status, 'progress'); assert.equal(r.json.task.termName, 'Claude'); ok('move to in progress + link terminal');
  r = await req(P, 'PATCH', '/api/tasks/' + t1.id, { status: 'weird' }, ck); assert.equal(r.status, 400); ok('invalid status rejected');
  for (const s of ['review', 'done']) { r = await req(P, 'PATCH', '/api/tasks/' + t1.id, { status: s }, ck); assert.equal(r.json.task.status, s); }
  assert.ok(r.json.task.doneAt); ok('review \u2192 done sets doneAt');
  r = await req(P, 'POST', '/api/tasks/order', { ids: [t2.id], status: 'review' }, ck); assert.equal(r.status, 200);
  r = await req(P, 'GET', '/api/tasks', undefined, ck); assert.equal(r.json.tasks.find(t => t.id === t2.id).status, 'review'); ok('drag & drop order endpoint moves column');
  r = await req(P, 'POST', '/api/tasks/clear-done', {}, ck); assert.equal(r.json.removed, 1); ok('clear done');
  r = await req(P, 'DELETE', '/api/tasks/' + t2.id, {}, ck); assert.equal(r.status, 200, JSON.stringify(r.json) + ' ' + t2.id + ' ' + JSON.stringify(t2));
  r = await req(P, 'GET', '/api/tasks', undefined, ck); assert.equal(r.json.tasks.length, 0); ok('delete task');
  const saved = JSON.parse(fs.readFileSync(path.join(HOME, 'tasks.json'), 'utf8')); assert.ok(Array.isArray(saved.tasks)); ok('tasks persisted to disk');
  r = await req(P, 'POST', '/api/snippets', { name: 'Review', text: 'Review my last commit' }, ck); assert.equal(r.status, 201);
  const sn = r.json.snippet; r = await req(P, 'GET', '/api/tasks', undefined, ck); assert.equal(r.json.snippets[0].name, 'Review');
  r = await req(P, 'DELETE', '/api/snippets/' + sn.id, {}, ck); r = await req(P, 'GET', '/api/tasks', undefined, ck); assert.equal(r.json.snippets.length, 0); ok('snippets create/delete');
  // chat rename
  r = await req(P, 'PUT', '/api/chats/abcd1234', { messages: [{ role: 'user', content: 'hello world' }] }, ck); assert.equal(r.status, 200);
  r = await req(P, 'PATCH', '/api/chats/abcd1234', { title: 'My Blender chat' }, ck); assert.equal(r.json.title, 'My Blender chat');
  r = await req(P, 'PUT', '/api/chats/abcd1234', { messages: [{ role: 'user', content: 'hello world' }, { role: 'assistant', content: 'hi' }] }, ck);
  r = await req(P, 'GET', '/api/chats', undefined, ck); assert.equal(r.json.chats[0].title, 'My Blender chat'); ok('chat rename survives new messages');
  r = await req(P, 'PATCH', '/api/chats/zzzz9999', { title: 'x' }, ck); assert.equal(r.status, 404);
  r = await req(P, 'PATCH', '/api/chats/abcd1234', { title: '  ' }, ck); assert.equal(r.status, 400); ok('rename errors (unknown chat, empty name)');
  // settings
  r = await req(P, 'PUT', '/api/settings', { confirmClose: false, voiceHotkey: 'F9', voiceAutoSend: true, notifyDone: true }, ck);
  assert.equal(r.json.settings.confirmClose, false); assert.equal(r.json.settings.voiceHotkey, 'F9'); assert.equal(r.json.settings.voiceAutoSend, true);
  r = await req(P, 'PUT', '/api/settings', { voiceHotkey: '<script>' }, ck); assert.equal(r.json.settings.voiceHotkey, 'F9'); ok('close-warning + voice hotkey settings');
  for (const k of ['Mouse4', 'Ctrl+Alt+Backquote', 'Shift+Mouse3', 'Numpad0']) { r = await req(P, 'PUT', '/api/settings', { voiceHotkey: k }, ck); assert.equal(r.json.settings.voiceHotkey, k); }
  ok('custom voice triggers (mouse buttons, any key combo) are saved');
  r = await req(P, 'GET', '/api/discord', undefined, ck); assert.equal(r.json.hasId, false); assert.equal(r.json.connected, false);
  r = await req(P, 'PUT', '/api/settings', { discordClientId: '12<x>', discordPresence: false }, ck); assert.ok(!r.json.settings.discordClientId); assert.equal(r.json.settings.discordPresence, false);
  r = await req(P, 'GET', '/api/discord', undefined, ck); assert.equal(r.json.enabled, false); ok('Discord presence: off without an Application ID, bad IDs rejected');
  console.log('\n  ' + passed + ' v4 tests passed'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
