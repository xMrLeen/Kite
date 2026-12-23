'use strict';
/* Chorus voice: speech to text on this computer. No API key, no cloud, nothing leaves the PC.
 * The model is NVIDIA Parakeet v3 (25 European languages, picks the language by itself, writes punctuation).
 * It runs on sherpa-onnx in a helper process (voice-worker.js) that starts when you first speak. */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { fork, execFile } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const PARAKEET = {
  id: 'parakeet-tdt-0.6b-v3', name: 'Parakeet v3',
  base: 'https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/main/',
  archive: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2',
  files: [ // name, bytes, sha256
    ['tokens.txt', 93939, 'd58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d'],
    ['decoder.int8.onnx', 11845275, '179e50c43d1a9de79c8a24149a2f9bac6eb5981823f2a2ed88d655b24248db4e'],
    ['joiner.int8.onnx', 6355277, '3164c13fc2821009440d20fcb5fdc78bff28b4db2f8d0f0b329101719c0948b3'],
    ['encoder.int8.onnx', 652184281, 'acfc2b4456377e15d04f0243af540b7fe7c992f8d898d751cf134c3a55fd2247'],
  ],
};
const sizeOf = M => M.files.reduce((n, x) => n + x[1], 0);
const complete = (M, dir) => !!dir && M.files.every(([n, size]) => { try { return fs.statSync(path.join(dir, n)).size === size; } catch { return false; } });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function sha256(file) { const h = crypto.createHash('sha256'); for await (const c of fs.createReadStream(file)) h.update(c); return h.digest('hex'); }

// ───────────── getting the model (once) ─────────────
// One file into `part`. With a known size a broken download picks up where it stopped.
async function pull(url, part, size, at) {
  let have = 0; try { have = fs.statSync(part).size; } catch {}
  if (!size || have > size) have = 0;
  if (size && have === size) return at(have, size);
  const ctrl = new AbortController(); let stall;
  const alive = () => { clearTimeout(stall); stall = setTimeout(() => ctrl.abort(), 30000); }; // no data for 30 s = give up, try again
  alive();
  try {
    const r = await fetch(url, { headers: have ? { range: 'bytes=' + have + '-' } : {}, signal: ctrl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    if (have && r.status !== 206) have = 0;
    const all = size || have + Number(r.headers.get('content-length') || 0);
    await pipeline(Readable.fromWeb(r.body), async function* (src) { for await (const c of src) { alive(); have += c.length; at(have, all); yield c; } }, fs.createWriteStream(part, { flags: have ? 'a' : 'w' }), { signal: ctrl.signal });
  } catch (e) { throw ctrl.signal.aborted ? new Error('the connection stopped') : e; }
  finally { clearTimeout(stall); }
}
async function checked(M, dir) { for (const [n, , sha] of M.files) if (await sha256(path.join(dir, n)) !== sha) return false; return true; }
// the plain files, one by one
async function fetchFiles(M, dir, progress) {
  const got = {}, sum = sizeOf(M);
  const at = n => have => { got[n] = have; progress(Object.values(got).reduce((a, x) => a + x, 0) / sum); };
  for (const [name, size, sha] of M.files) {
    const dest = path.join(dir, name), part = dest + '.part';
    try { if (fs.statSync(dest).size === size) { at(name)(size); continue; } } catch {}
    for (let i = 0; ; i++) {
      try {
        await pull(M.base + name, part, size, at(name));
        if (await sha256(part) !== sha) { fs.rmSync(part, { force: true }); throw new Error('the download was damaged'); }
        fs.renameSync(part, dest); break;
      } catch (e) { if (i >= 2) throw e; await sleep(1000 * (i + 1)); }
    }
  }
}
// second source: the packed archive, unpacked with the system's tar
async function fetchArchive(M, dir, progress) {
  const pack = path.join(dir, 'model.tar.bz2');
  try {
    await pull(M.archive, pack, 0, (have, all) => progress(all ? have / all * 0.98 : 0));
    await new Promise((res, rej) => execFile('tar', ['-xjf', path.basename(pack), '--strip-components=1'], { cwd: dir, windowsHide: true }, e => e ? rej(new Error('could not unpack the model')) : res()));
  } finally { fs.rmSync(pack, { force: true }); }
  fs.rmSync(path.join(dir, 'test_wavs'), { recursive: true, force: true });
  if (!complete(M, dir) || !(await checked(M, dir))) throw new Error('the download was damaged');
}
async function fetchModel(M, dir, progress = () => {}) {
  fs.mkdirSync(dir, { recursive: true });
  try { await fetchFiles(M, dir, progress); }
  catch (e) { if (!M.archive) throw e; try { await fetchArchive(M, dir, progress); } catch { throw e; } }
}

module.exports = function voice(ctx) {
  const { DATA_DIR, ROOT, broadcast = () => {}, record = () => {} } = ctx;
  const M = ctx.model || PARAKEET;
  // the model can ship with the app (models/), or is fetched once into the data folder
  const dirs = ctx.modelDirs || (process.env.CHORUS_VOICE_MODEL ? [process.env.CHORUS_VOICE_MODEL] : [path.join(ROOT, 'models', M.id), path.join(DATA_DIR, 'models', M.id)]);
  const canFetch = ctx.download !== false && process.env.CHORUS_VOICE_DOWNLOAD !== '0';
  const threads = Math.max(1, Math.min(4, os.cpus().length >> 1));
  const st = { state: 'missing', progress: 0, error: '' };
  let dir = null, getting = null;
  let child = null, up = null, loaded = false, job = null, queue = [], seq = 0, idle = null, errTail = '';

  const find = () => (dir = dirs.find(d => complete(M, d)) || null);
  const status = () => ({ engine: 'local', model: M.name, state: st.state, progress: Math.round(st.progress * 100) / 100, error: st.error, loaded, mb: Math.round(sizeOf(M) / 1048576) });
  const set = p => { Object.assign(st, p); broadcast({ t: 'voice', ...status() }); };
  if (find()) Object.assign(st, { state: 'ready', progress: 1 });

  // a look at the disk without starting a download (the model may have been copied in or removed)
  function peek() {
    if (getting) return;
    if (find()) { if (st.state !== 'ready') set({ state: 'ready', progress: 1, error: '' }); }
    else if (st.state === 'ready') set({ state: 'missing', progress: 0, error: '' });
  }
  // makes sure the model is on disk; resolves true when it is
  function prepare() {
    if (find()) { if (st.state !== 'ready') set({ state: 'ready', progress: 1, error: '' }); return Promise.resolve(true); }
    if (getting) return getting;
    if (!canFetch) { if (st.state !== 'missing') set({ state: 'missing', progress: 0, error: '' }); return Promise.resolve(false); }
    set({ state: 'downloading', progress: 0, error: '' });
    let shown = 0;
    const progress = p => { p = Math.min(1, p); if (p - shown >= 0.01 || p < shown) { shown = p; set({ progress: p }); } };
    getting = fetchModel(M, dirs[dirs.length - 1], progress)
      .then(() => { if (!find()) throw new Error('the files are incomplete'); set({ state: 'ready', progress: 1, error: '' }); return true; })
      .catch(e => { set({ state: 'error', progress: 0, error: 'The voice model could not be downloaded (' + e.message + '). Check the internet connection and try again.' }); return false; })
      .finally(() => { getting = null; });
    return getting;
  }

  // ───────────── the worker ─────────────
  function drop(err) {
    const c = child; child = null; up = null; loaded = false; clearTimeout(idle);
    if (c) try { c.kill(); } catch {}
    if (job) { clearTimeout(job.timer); job.rej(err); job = null; }
    for (const q of queue.splice(0)) q.rej(err);
  }
  function start() {
    if (child) return up;
    if (!find()) return Promise.reject(new Error('The voice model is not on this computer yet.'));
    const env = { ...process.env, CHORUS_VOICE_DIR: dir, CHORUS_VOICE_THREADS: String(threads) };
    if (process.platform !== 'win32') { // macOS and Linux look for the engine's libraries through this variable
      const k = process.platform === 'darwin' ? 'DYLD_LIBRARY_PATH' : 'LD_LIBRARY_PATH';
      try { env[k] = path.dirname(require.resolve('sherpa-onnx-' + process.platform + '-' + process.arch + '/package.json')) + path.delimiter + (env[k] || ''); } catch {}
    }
    const c = child = fork(path.join(__dirname, 'voice-worker.js'), [], { env, execArgv: [], serialization: 'advanced', stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true });
    errTail = '';
    c.stderr.on('data', d => { errTail = (errTail + d).slice(-400); });
    const why = m => /Could not find sherpa-onnx-node|Cannot find module/.test(m) ? 'Local voice is not installed for this system (' + process.platform + '-' + process.arch + '). Run “npm install” in the Chorus folder.' : 'Voice could not start: ' + m;
    up = new Promise((res, rej) => {
      c.on('message', m => {
        if (child !== c) return;
        if (m.t === 'ready') { loaded = true; res(); rest(); pump(); }
        else if (m.t === 'fail') { const e = new Error(why(m.error)); rej(e); drop(e); }
        else if (job && m.id === job.id) { const j = job; job = null; clearTimeout(j.timer); if (m.t === 'done') j.res(m); else j.rej(new Error(m.error)); pump(); }
      });
      c.on('error', e => { if (child === c) { rej(e); drop(new Error(why(e.message))); } });
      c.on('exit', () => { if (child === c) { const e = new Error(why(errTail.trim().split('\n').pop() || 'the speech engine stopped')); rej(e); drop(e); } });
    });
    up.catch(() => {});
    return up;
  }
  // Gives the memory back when nobody speaks: the model holds 700–1000 MB and loads again in under 2 s (measured: 1.6 s), so it
  // stays only KEEP minutes after the last word (CHORUS_VOICE_KEEP_MIN, 4 unless set; it used to be 15, and loaded at every start).
  const KEEP = Math.max(1, Math.min(120, Number(process.env.CHORUS_VOICE_KEEP_MIN) || 4)) * 60000;
  function rest() { clearTimeout(idle); idle = setTimeout(() => { if (!job && !queue.length) stop(); else rest(); }, KEEP); idle.unref(); }
  function pump() {
    if (job || !queue.length || !child || !loaded) return;
    const j = job = queue.shift(), c = child;
    j.timer = setTimeout(() => { if (child === c) drop(new Error('Transcription took too long. Try again.')); }, 60000);
    c.send({ t: 'tx', id: j.id, pcm: j.pcm, rate: j.rate });
    rest();
  }
  // pcm: 16-bit mono. A newer request makes waiting previews pointless, so they are skipped.
  function transcribe(pcm, rate = 16000, partial = false) {
    return new Promise((res, rej) => {
      for (let i = queue.length - 1; i >= 0; i--) if (queue[i].partial) queue.splice(i, 1)[0].res({ text: '', skipped: true });
      queue.push({ id: ++seq, pcm, rate, partial, res, rej });
      start().then(pump, drop);
    });
  }
  const warm = () => prepare().then(ok => { if (ok) return start(); }).catch(() => {});
  function stop() { const c = child; child = null; up = null; loaded = false; clearTimeout(idle); if (c) try { c.kill(); } catch {} }

  async function api(req, res, p, m, body, json) {
    if (p === '/api/voice' && m === 'GET') { peek(); return json(res, 200, status()); }
    if (p === '/api/voice/warm' && m === 'POST') { warm(); return json(res, 200, status()); }
    if (p === '/api/transcribe' && m === 'POST') {
      const pcm = Buffer.from(typeof body.pcm === 'string' ? body.pcm : '', 'base64');
      const rate = Number(body.rate) || 16000;
      if (pcm.length < 3200 || rate < 8000 || rate > 48000) return json(res, 400, { error: 'No audio received' });
      if (!find()) {
        prepare();
        return json(res, 503, { ...status(), error: st.state === 'downloading' ? 'The voice model is still downloading (' + Math.round(st.progress * 100) + '%). Try again in a moment.' : st.error || 'The voice model is not on this computer yet.' });
      }
      try {
        const r = await transcribe(pcm, rate, !!body.partial);
        if (!body.partial && !r.skipped) record({ type: 'voice', provider: 'local', model: M.id, seconds: Math.round(pcm.length / 2 / rate), ms: r.ms });
        return json(res, 200, { text: r.text, ms: r.ms, skipped: r.skipped || undefined });
      } catch (e) { return json(res, 500, { error: e.message }); }
    }
    return false;
  }

  return { api, status, warm, prepare, transcribe, stop, dirs, get pid() { return child ? child.pid : null; } };
};
module.exports.fetchModel = fetchModel;
module.exports.MODEL = PARAKEET;

// `node lib/voice.js [folder]` puts the model next to the app, so a build can ship it
if (require.main === module) {
  const to = path.resolve(process.argv[2] || path.join(__dirname, '..', 'models', PARAKEET.id));
  if (complete(PARAKEET, to)) { console.log('Voice model is already in ' + to); process.exit(0); }
  let last = -1;
  console.log('Getting the voice model (' + Math.round(sizeOf(PARAKEET) / 1048576) + ' MB) into ' + to);
  fetchModel(PARAKEET, to, p => { const n = Math.floor(p * 20); if (n !== last) { last = n; process.stdout.write('  ' + n * 5 + '%\r'); } })
    .then(() => { console.log('  done.'); }, e => { console.error('\n  Failed: ' + e.message); process.exit(1); });
}
