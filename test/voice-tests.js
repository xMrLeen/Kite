'use strict';
// Voice tests: speech to text on this computer (no key), long takes, engine restart, and the one-time model download.
const http = require('http'), os = require('os'), fs = require('fs'), path = require('path'), assert = require('assert'), crypto = require('crypto');
const { execFileSync } = require('child_process');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-voice-'));
process.env.KITE_HOME = HOME;
process.env.KITE_MCP = '0'; // leave the MCP settings of your own Claude Code and Codex alone
const { server } = require('../server.js');
const voice = require('../lib/voice');
let passed = 0; const ok = n => { passed++; console.log('  \x1b[32m✓\x1b[0m ' + n); };
const skip = n => console.log('  \x1b[33m–\x1b[0m ' + n);
function req(port, method, p, body, cookie) {
  return new Promise((resolve, reject) => {
    const data = body !== undefined ? JSON.stringify(body) : undefined;
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...(data ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) } }, res => {
      let b = ''; res.on('data', c => b += c); res.on('end', () => { let j = null; try { j = JSON.parse(b); } catch {} resolve({ status: res.statusCode, json: j, headers: res.headers }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
// the samples of a 16-bit mono wav file
function wavPcm(file) {
  const b = fs.readFileSync(file); let i = 12;
  while (b.toString('ascii', i, i + 4) !== 'data') i += 8 + b.readUInt32LE(i + 4);
  return b.subarray(i + 8, i + 8 + b.readUInt32LE(i + 4));
}
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const P = server.address().port;
  console.log('\nKite voice tests\n');
  let r = await req(P, 'POST', '/auth/local', { key: require('fs').readFileSync(require('path').join(process.env.KITE_HOME, 'local-signin.key'), 'utf8').trim() });
  const cookie = ((r.headers['set-cookie'] || [])[0] || '').split(';')[0]; assert.ok(cookie);

  r = await req(P, 'GET', '/voice-worklet.js'); assert.equal(r.status, 200); ok('microphone worklet served');
  r = await req(P, 'GET', '/api/voice'); assert.equal(r.status, 401);
  r = await req(P, 'POST', '/api/transcribe', { pcm: 'AAAA' }); assert.equal(r.status, 401); ok('voice needs a sign-in');
  r = await req(P, 'GET', '/api/voice', undefined, cookie);
  assert.equal(r.status, 200); assert.equal(r.json.engine, 'local'); assert.ok(['ready', 'missing'].includes(r.json.state)); ok('voice status: local engine, model ' + r.json.state);
  r = await req(P, 'POST', '/api/transcribe', { pcm: 'AAAA', rate: 16000 }, cookie);
  assert.equal(r.status, 400); assert.ok(r.json.error); ok('empty audio is refused');

  // a 16 kHz mono 16-bit WAV of a sentence with the words "unit test" and "login page"; no recording ships with the repository
  const WAV = process.env.KITE_TEST_WAV || path.join(__dirname, 'fixtures', 'voice-en.wav');
  const speech = fs.existsSync(WAV) ? wavPcm(WAV) : null;
  if (r = await req(P, 'GET', '/api/voice', undefined, cookie), speech && r.json.state === 'ready') {
    r = await req(P, 'POST', '/api/voice/warm', {}, cookie); assert.equal(r.json.state, 'ready');
    let t0 = Date.now();
    r = await req(P, 'POST', '/api/transcribe', { pcm: speech.toString('base64'), rate: 16000 }, cookie);
    assert.equal(r.status, 200, JSON.stringify(r.json)); assert.match(r.json.text, /unit test/i); assert.match(r.json.text, /login page/i);
    ok('speech turned into text without any key: “' + r.json.text + '” (' + (Date.now() - t0) + ' ms incl. model load)');
    t0 = Date.now();
    r = await req(P, 'POST', '/api/transcribe', { pcm: speech.toString('base64'), rate: 16000, partial: true }, cookie);
    assert.match(r.json.text, /unit test/i); const warmMs = Date.now() - t0; assert.ok(warmMs < 5000, 'warm request took ' + warmMs + ' ms');
    ok('once loaded, ' + (speech.length / 32000).toFixed(1) + ' s of speech take ' + warmMs + ' ms');
    r = await req(P, 'POST', '/api/transcribe', { pcm: Buffer.alloc(32000 * 3).toString('base64'), rate: 16000 }, cookie);
    assert.equal(r.status, 200); assert.equal(r.json.text, ''); ok('silence gives no text');
    const gap = Buffer.alloc(16000), long = Buffer.concat(Array.from({ length: 12 }, () => [speech, gap]).flat());
    r = await req(P, 'POST', '/api/transcribe', { pcm: long.toString('base64'), rate: 16000 }, cookie);
    const hits = (r.json.text.match(/unit test/gi) || []).length; assert.ok(hits >= 11, 'found ' + hits + ' of 12 sentences');
    ok('a ' + Math.round(long.length / 32000) + ' s take is split at pauses and comes back complete (' + r.json.ms + ' ms)');
    const many = await Promise.all([1, 2, 3, 4].map(i => req(P, 'POST', '/api/transcribe', { pcm: speech.toString('base64'), rate: 16000, partial: i < 4 }, cookie)));
    assert.ok(many.every(x => x.status === 200)); assert.match(many[3].json.text, /unit test/i); assert.ok(many.some(x => x.json.skipped));
    ok('requests at the same time: the final one is answered, stale previews are skipped');
    r = await req(P, 'GET', '/api/usage?days=1', undefined, cookie); assert.equal(r.status, 200);

    // the engine on its own: it comes back after a crash
    const v = voice({ DATA_DIR: HOME, ROOT: path.join(__dirname, '..') });
    assert.ok(await v.prepare());
    assert.match((await v.transcribe(speech)).text, /unit test/i);
    const pid = v.pid; assert.ok(pid); process.kill(pid);
    await sleep(400);
    assert.match((await v.transcribe(speech)).text, /unit test/i); assert.notEqual(v.pid, pid);
    v.stop(); ok('the speech engine restarts by itself after a crash');
  } else skip(speech ? 'transcription tests skipped: the voice model is not downloaded (run “npm run voice:model”)' : 'transcription tests skipped: no recording (set KITE_TEST_WAV)');

  // the one-time download, against a small stand-in model
  const files = { 'tokens.txt': crypto.randomBytes(900), 'encoder.int8.onnx': crypto.randomBytes(300000) };
  const packDir = path.join(HOME, 'pack'); fs.mkdirSync(path.join(packDir, 'model'), { recursive: true });
  for (const [n, b] of Object.entries(files)) fs.writeFileSync(path.join(packDir, 'model', n), b);
  let archive = null; try { execFileSync('tar', ['-cjf', 'model.tar.bz2', 'model'], { cwd: packDir, stdio: 'ignore' }); archive = fs.readFileSync(path.join(packDir, 'model.tar.bz2')); } catch {}
  let cut = true, filesUp = true; const ranges = [];
  const mock = http.createServer((q, s) => {
    const name = q.url.split('/').pop(), body = name === 'model.tar.bz2' ? archive : filesUp && files[name];
    if (!body) { s.writeHead(404); return s.end(); }
    const m = /bytes=(\d+)-/.exec(q.headers.range || ''), from = m ? +m[1] : 0;
    if (m) ranges.push(from);
    s.writeHead(m ? 206 : 200, { 'content-length': body.length - from });
    if (cut && name === 'encoder.int8.onnx' && !m) { cut = false; s.write(body.subarray(0, 120000)); return setTimeout(() => s.destroy(), 50); } // the connection drops once
    s.end(body.subarray(from));
  });
  await new Promise(r => mock.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + mock.address().port + '/';
  const model = { id: 'tiny', name: 'Tiny', base: base + 'files/', files: Object.entries(files).map(([n, b]) => [n, b.length, sha(b)]) };

  const empty = path.join(HOME, 'none');
  let v = voice({ DATA_DIR: HOME, ROOT: HOME, model, modelDirs: [empty], download: false });
  assert.equal(v.status().state, 'missing'); assert.equal(await v.prepare(), false);
  await assert.rejects(v.transcribe(speech || Buffer.alloc(32000)), /not on this computer/); ok('without a model and without downloads: clear “missing” state');

  const seen = []; const dl = path.join(HOME, 'dl');
  v = voice({ DATA_DIR: HOME, ROOT: HOME, model, modelDirs: [dl], broadcast: m => seen.push(m) });
  assert.equal(await v.prepare(), true, v.status().error);
  for (const [n, b] of Object.entries(files)) assert.ok(fs.readFileSync(path.join(dl, n)).equals(b), n);
  assert.ok(ranges.length && ranges[0] > 0, 'resumed from ' + ranges[0]);
  assert.equal(seen[0].state, 'downloading'); assert.equal(seen[seen.length - 1].state, 'ready'); assert.ok(seen.some(m => m.progress > 0 && m.progress < 1));
  assert.ok(!fs.readdirSync(dl).some(n => n.endsWith('.part')));
  ok('model downloads once with progress, and a dropped connection resumes at byte ' + ranges[0]);

  const bad = path.join(HOME, 'bad');
  v = voice({ DATA_DIR: HOME, ROOT: HOME, model: { ...model, files: model.files.map(f => [f[0], f[1], sha('x')]) }, modelDirs: [bad] });
  assert.equal(await v.prepare(), false); assert.equal(v.status().state, 'error'); assert.match(v.status().error, /damaged/);
  assert.ok(!fs.existsSync(path.join(bad, 'tokens.txt'))); ok('a damaged download is thrown away, not used');

  if (archive) {
    filesUp = false; const alt = path.join(HOME, 'alt');
    v = voice({ DATA_DIR: HOME, ROOT: HOME, model: { ...model, archive: base + 'model.tar.bz2' }, modelDirs: [alt] });
    assert.equal(await v.prepare(), true, v.status().error);
    for (const [n, b] of Object.entries(files)) assert.ok(fs.readFileSync(path.join(alt, n)).equals(b), n);
    assert.ok(!fs.existsSync(path.join(alt, 'model.tar.bz2'))); ok('second download source (packed archive) works when the first is down');
  } else skip('archive test skipped: no tar on this system');

  console.log('\n  ' + passed + ' voice tests passed\n');
  process.exit(0);
})().catch(e => { console.error('\n  \x1b[31m✗ FAILED:\x1b[0m', e); process.exit(1); });
