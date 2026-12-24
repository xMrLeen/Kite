'use strict';
/* Kite calls: talk with Kite like on the phone, and "Hey Kite" to start one without touching anything.
 *
 *   microphone (page, 16 kHz) ──ws /ws/call──► wake word spotter ──"Hey Kite"──► a call starts
 *   in a call:  Silero VAD cuts what you say ─► Parakeet writes it down (lib/voice.js) ─► the Kite Helper answers (lib/helper.js,
 *               the same conversations as the Helper page, so it can start agents) ─► Supertonic 3 speaks it ─► back to the page
 *
 * All speech runs on this computer (lib/call-worker.js); only the Helper's thinking goes to the model you chose. You can interrupt:
 * as soon as you speak, Kite stops talking. A call started by "Hey Kite" hangs up by itself after 20 s of quiet.
 * The same call can run over Discord (lib/discord-call.js): a bot joins a voice channel and talks with you there.
 * Or on your phone through Matrix (lib/matrix-call.js): the Element app rings like a real phone call ("Kite · incoming audio call").
 * Which one rings you (agents, "call me when done"): settings.phone, 'auto' = Element when it is set up, else Discord.
 * Settings: <DATA_DIR>/call/settings.json. The page is public/call.js. */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { fork, execFile } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const { WebSocketServer } = require('ws');

const BASE = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/';
const MODELS = [
  { id: 'wake', name: 'Wake word spotter', purpose: 'Listens for “Hey Kite”', url: 'kws-models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01.tar.bz2', sha: 'f170013b4716e41b62b9bfd809687c207cef798ef9bc6534d524e17af9b6561a', size: 17626723,
    dir: 'wake-zipformer-3.3M', inner: 'sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01', need: ['tokens.txt', 'encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx', 'decoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx', 'joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx'] },
  { id: 'vad', name: 'Silero VAD', purpose: 'Hears where you start and stop speaking', url: 'asr-models/silero_vad.onnx', sha: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6', size: 643854, dir: 'silero-vad', file: 'silero_vad.onnx', need: ['silero_vad.onnx'] },
  { id: 'tts', name: 'Supertonic 3', purpose: 'Speaks the answers, 31 languages', url: 'tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2', sha: '82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427', size: 128774318,
    dir: 'supertonic-3', inner: 'sherpa-onnx-supertonic-3-tts-int8-2026-05-11', need: ['tts.json', 'unicode_indexer.bin', 'voice.bin', 'duration_predictor.int8.onnx', 'text_encoder.int8.onnx', 'vector_estimator.int8.onnx', 'vocoder.int8.onnx'] },
];
// "Hey Kite" in the wake model's word pieces, with what it hears for fast or accented speech. Measured on 70 spoken
// samples (65 wake) and 76 look-alikes: only "Hey Kate", "Hey Katie", "Hey Kai" and one "Hey Mike" wake too. '▁HE Y ▁K A I' would add "Hey, keine Ahnung"
const HEY = ['▁HE Y ▁K IT E', '▁HE Y ▁K I TE', '▁HE Y ▁K IT A', '▁HE Y ▁K ATE', '▁HE Y ▁K Y E', '▁HE Y ▁K IGHT', '▁HA Y ▁K IT E', '▁HI ▁K IT E'].map(l => l + ' @hey_kite');
const LANGS = ['auto', 'de', 'en', 'fr', 'es', 'it', 'pt', 'nl', 'pl'];
const DEF = { ear: true, voice: 0, speed: 1.05, lang: 'auto', brain: 'work', model: 'claude-haiku-5-5', provider: '', chatModel: '', sensitivity: 'normal', learned: [],
  discord: { guild: '', channel: '', user: '', onFinish: false, agents: true }, phone: 'auto', matrix: { user: '' } };
const WAKE_IDLE = 20000, CALL_IDLE = 180000; // quiet for this long: the call ends by itself
// an agent's call (call_user): quiet this long after the question and it hangs up; it never lasts longer than RELAY_MAX
// (the agent's tool waits for the answer, and its request gives up after 280 s: ringing 90 s + joining 20 s + this)
const RELAY_IDLE = 45000, RELAY_MAX = 140000, AGENT_GAP = 120000;
// "Wie bitte?" is often written "We bitte", "Be bitter" or "We better" by the speech model: a short word before it counts, a yes/no does not
const REPEAT = /^(wie bitte|(?!ja\b|nein\b|no\b|ok\b|oh\b)\w{1,3} b[ie]tter?|was|nochmal|noch ?mal|wiederhol\w*|bitte wiederhol\w*|sorry|pardon|what|repeat( that)?|say (that|it) again|come again|again)[.!?,]*$/i;
// what people say when they pick up or did not catch it: never the answer to an agent's question (the first real call ended on a "Hello?")
const GREET = /^((hallo+|hello+|hi|hey|moin|servus|ja hallo|wer ist da|ist da (wer|jemand)|guten (tag|morgen|abend)|anyone there|who is (this|there))[\s.!?,]*)+$/i;
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ── words ── */
function edits(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i++) { const cur = [i + 1]; for (let j = 0; j < b.length; j++) cur[j + 1] = Math.min(prev[j] + (a[i] !== b[j] ? 1 : 0), prev[j + 1] + 1, cur[j] + 1); prev = cur; }
  return prev[b.length];
}
// "Hey Kite, how are the agents?" → "How are the agents?" (the speech model writes the name in many ways)
function stripWake(text) {
  const m = String(text || '').match(/^\s*((?:hey|hi|hay|hei|he|ey|hallo|hello|okay|ok)[\s,.!]+[^\s,.!?]+)[\s,.!?]*/i);
  if (!m) return String(text || '').trim();
  const got = m[1].toLowerCase().replace(/[^a-zäöüß]/g, ''), name = got.replace(/^(hey|hi|hay|hei|he|ey|hallo|hello|okay|ok)/, '');
  if (edits(got, 'heykite') <= 1 || /^(k[aeiy]+t+e?s?|k[ae]i[td]e?|kight|ka[iy]|c[aeiy]+te?)$/.test(name)) { const rest = text.slice(m[0].length).trim(); return rest ? rest[0].toUpperCase() + rest.slice(1) : ''; }
  return text.trim();
}
const DE = /[äöüß]|\b(der|die|das|und|ich|nicht|ist|ein|eine|zu|mit|für|auf|wie|was|kannst|bitte|ja|nein|mal|noch|schon|sind|habe|hast|wir|mir|dir|den|dem|von|oder|aber|jetzt|gerade|fertig|gut|danke|hallo|mach|starte|zeig|sag)\b/gi;
const EN = /\b(the|and|you|is|are|what|how|can|please|yes|no|of|for|with|this|that|it|have|has|do|does|i|my|your|we|they|was|will|would|should|now|done|okay|thanks|hello|start|show|tell)\b/gi;
function guessLang(text) { const d = (String(text).match(DE) || []).length, e = (String(text).match(EN) || []).length; return d > e ? 'de' : e > d ? 'en' : ''; }
const NOISE = /^(m+h*m*|u+h+m*|ä+h*m*|e+h+m*|h+m+|oh+|ah+|ja+|yeah|okay|ok)[.!?,]*$/i;   // what the speech model writes for a cough or a hum: no turn of its own
const BYE = /^(leg(e)? (bitte )?auf|auflegen|tschüss|tschau|ciao|bye( bye)?|goodbye|good bye|hang up|das war'?s|das wars|that'?s all|that is all|ende)[.!?,]*$/i;
const unfinished = t => /(,|\b(und|oder|aber|weil|dass|also|ähm|äh|and|or|but|because|so|that|um|uh))\s*$/i.test(t) || !/[.!?…]\s*$/.test(t);
// Kite hearing itself: a phone on speaker without echo cancelling sends Kite's words back (first real Element call, 2026-11-13:
// the "answer" was the question itself, "Hier ist Korus Close. Wenn du mich hörst, …"). It counts as echo when most heard words are
// in something Kite said a moment ago and a run of them comes in the same order; repeating a few words of the question does not.
const wordsOf = t => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
function echoOf(heard, said) {
  const h = wordsOf(heard); if (h.length < 3) return false;
  for (const s of said) {
    const w = Array.isArray(s) ? s : wordsOf(s), set = new Set(w);
    const share = h.filter(x => set.has(x)).length / h.length, short = h.length <= 5;
    if (share < (short ? 1 : 0.7)) continue; // a short answer counts as echo only when every word of it was said
    let run = 0;
    for (let i = 0; i < h.length; i++) for (let j = 0; j < w.length; j++) { let k = 0; while (i + k < h.length && j + k < w.length && h[i + k] === w[j + k]) k++; if (k > run) run = k; }
    if (run >= (short ? h.length - 1 : 4)) return true;
  }
  return false;
}
// what can be spoken of an answer: no code, no Markdown marks, no links
function speakable(raw) {
  let t = String(raw || '');
  t = t.replace(/```[\s\S]*?```/g, ' ');
  const open = t.indexOf('```'); if (open >= 0) t = t.slice(0, open);
  return t.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, ' ')
    .replace(/^\s{0,3}(#{1,6}|>+|[-*+]|\d+[.)])\s+/gm, '').replace(/^\s*\|?[-:| ]{3,}\|?\s*$/gm, ' ').replace(/\s*\|\s*/g, ', ')
    .replace(/(\*\*|__|\*|_|`|~~)/g, '').replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '').replace(/[ \t]+/g, ' ');
}
function sentences(text) {
  const out = [];
  for (const p of String(text).split(/(?<=[.!?…:;])\s+|\n+/)) {
    const s = p.trim(); if (!s) continue;
    if (out.length && (out[out.length - 1].length < 12 || s.length < 4)) out[out.length - 1] += ' ' + s; else out.push(s);
  }
  return out;
}
function wav(pcm, rate) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

module.exports = function calls(ctx) {
  const { DATA_DIR, ROOT, VC, HELPER, broadcast = () => {}, providers = () => [], log = () => {} } = ctx;
  const PILOT = () => (typeof ctx.PILOT === 'function' ? ctx.PILOT() : null); // PC control (lib/pilot.js): a call whose brain works the PC
  const DIR = path.join(DATA_DIR, 'call'), SET_FILE = path.join(DIR, 'settings.json');
  fs.mkdirSync(DIR, { recursive: true });
  const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const saved = readJson(SET_FILE, {});
  const S = { ...DEF, ...saved, discord: { ...DEF.discord, ...(saved.discord || {}) }, matrix: { ...DEF.matrix, ...(saved.matrix || {}) }, learned: Array.isArray(saved.learned) ? saved.learned.filter(l => / @hey_kite$/.test(l)).slice(0, 12) : [] };
  const saveSet = () => { try { fs.writeFileSync(SET_FILE, JSON.stringify(S, null, 1)); } catch {} };

  /* ───────────── the models: shipped with the app (models/) or fetched once into the data folder ───────────── */
  const roots = [path.join(ROOT, 'models'), path.join(DATA_DIR, 'models')];
  const dirOf = M => roots.map(r => path.join(r, M.dir)).find(d => M.need.every(n => { try { return fs.statSync(path.join(d, n)).size > 0; } catch { return false; } })) || null;
  const got = {}; // id -> { progress, error }
  const model = id => MODELS.find(m => m.id === id);
  const modelsView = () => MODELS.map(M => ({ id: M.id, name: M.name, purpose: M.purpose, mb: Math.max(1, Math.round(M.size / 1048576)), installed: !!dirOf(M), ...(got[M.id] || {}) }));
  const ready = (...ids) => ids.every(id => dirOf(model(id)));
  async function fetchModel(M) {
    const root = roots[1], part = path.join(root, '.' + M.id + '.part'), stage = path.join(root, '.' + M.id + '.unpack'), dest = path.join(root, M.dir);
    fs.mkdirSync(root, { recursive: true });
    try {
      const ctrl = new AbortController(); let stall; const alive = () => { clearTimeout(stall); stall = setTimeout(() => ctrl.abort(), 30000); };
      alive();
      const r = await fetch(BASE + M.url, { signal: ctrl.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const hash = crypto.createHash('sha256'); let have = 0, shown = 0;
      await pipeline(Readable.fromWeb(r.body), async function* (src) { for await (const c of src) { alive(); hash.update(c); have += c.length; const p = Math.min(1, have / M.size); if (p - shown >= 0.02) { shown = p; got[M.id] = { progress: Math.round(p * 100) / 100 }; changed(); } yield c; } }, fs.createWriteStream(part), { signal: ctrl.signal });
      clearTimeout(stall);
      if (hash.digest('hex') !== M.sha) throw new Error('the download was damaged');
      fs.rmSync(dest, { recursive: true, force: true });
      if (M.inner) {
        fs.rmSync(stage, { recursive: true, force: true }); fs.mkdirSync(stage, { recursive: true });
        await new Promise((res, rej) => execFile('tar', ['-xjf', path.join('..', path.basename(part))], { cwd: stage, windowsHide: true }, e => e ? rej(new Error('could not unpack it')) : res()));
        fs.renameSync(path.join(stage, M.inner), dest);
      } else { fs.mkdirSync(dest, { recursive: true }); fs.renameSync(part, path.join(dest, M.file)); }
      if (!dirOf(M)) throw new Error('the files are incomplete');
      delete got[M.id];
    } catch (e) { got[M.id] = { error: M.name + ' could not be downloaded (' + (e.name === 'AbortError' ? 'the connection stopped' : e.message) + ').' }; }
    finally { fs.rmSync(part, { force: true }); fs.rmSync(stage, { recursive: true, force: true }); }
    changed();
  }
  let getting = null;
  function download() {
    if (getting) return getting;
    getting = (async () => { for (const M of MODELS) if (!dirOf(M)) { got[M.id] = { progress: 0 }; changed(); await fetchModel(M); } })()
      .finally(() => { getting = null; restartWorker(); pickEar(); });
    return getting;
  }

  /* ───────────── the worker ───────────── */
  let child = null, childDirs = '', wid = 0, wakeOn = false, wakeLoading = null;
  const waits = new Map(), loads = {};
  const dirsNow = () => JSON.stringify({ wake: dirOf(model('wake')), vad: dirOf(model('vad')), tts: dirOf(model('tts')) });
  function worker() {
    if (child) return child;
    childDirs = dirsNow();
    const c = child = fork(path.join(__dirname, 'call-worker.js'), [], { env: { ...process.env, KITE_CALL_DIRS: childDirs, KITE_CALL_THREADS: String(Math.max(1, Math.min(4, os.cpus().length >> 1))) }, execArgv: [], serialization: 'advanced', stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true });
    let err = '';
    c.stderr.on('data', d => { err = (err + d).slice(-600); });
    c.on('message', m => { if (child === c) onWorker(m); });
    const gone = () => {
      if (child !== c) return; child = null; wakeOn = false; wakeLoading = null;
      for (const k of Object.keys(loads)) delete loads[k];
      for (const w of waits.values()) w({ error: 'The speech engine stopped' + (err.trim() ? ': ' + err.trim().split('\n').pop() : '') }); waits.clear();
      if (call) call.end('error', 'The speech engine stopped.');
    };
    c.on('exit', gone); c.on('error', gone);
    return c;
  }
  // After a call (or a voice sample) the worker still holds the voice and the pause detector, about 50 MB. Three minutes later it is
  // started anew with only what "Hey Kite" needs, or not at all when no page listens for it.
  let trimT = null;
  function trimSoon() {
    clearTimeout(trimT);
    trimT = setTimeout(() => {
      if (call) return trimSoon();
      if (!child || (!loads.tts && !loads.vad)) return;
      const c = child; child = null; wakeOn = false; wakeLoading = null;
      for (const k of Object.keys(loads)) delete loads[k];
      try { c.kill(); } catch {}
      pickEar();
    }, 3 * 60000);
    if (trimT.unref) trimT.unref();
  }
  function restartWorker() { if (child && childDirs !== dirsNow() && !call) { const c = child; child = null; wakeOn = false; wakeLoading = null; for (const k of Object.keys(loads)) delete loads[k]; try { c.kill(); } catch {} } }
  const tell = m => { try { worker().send(m); } catch {} };
  const ask = (m, ms = 60000) => new Promise((res, rej) => {
    const id = ++wid, t = setTimeout(() => { waits.delete(id); rej(new Error('The speech engine did not answer')); }, ms);
    waits.set(id, r => { clearTimeout(t); r && r.error ? rej(new Error(r.error)) : res(r); });
    tell({ ...m, id });
  });
  function load(what, extra, again) { // each model loads once; `again` loads it anew (other wake words)
    if (!ready(what)) return Promise.reject(new Error(model(what).name + ' is not on this computer yet'));
    if (!loads[what] || again) { loads[what] = ask({ t: 'load', what, ...extra }); loads[what].catch(() => { delete loads[what]; }); }
    if (what !== 'wake') trimSoon(); // the voice and the pause detector leave again when no call needs them
    return loads[what];
  }
  function onWorker(m) {
    if (m.id && waits.has(m.id) && (m.t === 'loaded' || m.t === 'failed' || m.t === 'learned' || m.t === 'spoken')) { const w = waits.get(m.id); waits.delete(m.id); return w(m.t === 'failed' ? { error: m.error } : m); }
    if (m.t === 'wake') return onWake(m);
    if (call && (m.t === 'speech' || m.t === 'segment')) return m.t === 'speech' ? call.onSpeech(m.on) : call.onSegment(m.pcm);
    if (m.t === 'error') log('call worker: ' + m.error);
  }
  const speakOnce = (text, o = {}) => ask({ t: 'tts', text, lang: o.lang || 'en', sid: o.voice == null ? S.voice : o.voice, speed: o.speed || S.speed, keep: !!o.keep });

  /* ───────────── listening for "Hey Kite" ───────────── */
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
  const conns = new Set();
  let ear = null, call = null;
  const keywords = () => [...HEY, ...S.learned].join('\n');
  const threshold = () => S.sensitivity === 'low' ? 0.4 : S.sensitivity === 'high' ? 0.15 : 0.25;
  function wakeStart(again) {
    if (!ready('wake')) return Promise.resolve(false);
    if (wakeOn && !again) return Promise.resolve(true);
    if (wakeLoading && !again) return wakeLoading;
    wakeLoading = load('wake', { keywords: keywords(), threshold: threshold() }, true).then(() => { wakeOn = true; return true; }, e => { log('wake word: ' + e.message); return false; }).finally(() => { wakeLoading = null; });
    return wakeLoading;
  }
  function pickEar() {
    const can = S.ear && ready('wake');
    if (!can || !ear || !conns.has(ear) || !ear.wantEar) ear = can ? [...conns].find(c => c.wantEar) || null : null;
    if (ear) wakeStart().then(ok => { if (!ok && ear) { ear = null; } for (const c of conns) earTell(c); });
    for (const c of conns) earTell(c);
  }
  const earTell = c => c.send({ t: 'ear', on: c === ear && wakeOn, wanted: !!c.wantEar, enabled: S.ear, ready: ready('wake'), busy: !!call });
  function onWake() {
    if (call || !ear || !S.ear) return;
    const c = ear, pre = c.ring.splice(0); c.ringN = 0;
    c.send({ t: 'wake' });
    start(c, { wake: true, preroll: pre });
  }
  function upgrade(req, socket, head) {
    wss.handleUpgrade(req, socket, head, ws => {
      const c = { ws, ring: [], ringN: 0, wantEar: false, session: null, muted: false, via: 'app', local: /^(::1|127\.|::ffff:127\.)/.test(String((req.socket && req.socket.remoteAddress) || '')),
        send(m) { if (ws.readyState === 1) try { ws.send(JSON.stringify(m)); } catch {} },
        audio(seq, pcm, rate) { if (ws.readyState !== 1) return; const h = Buffer.alloc(8); h.writeUInt32LE(seq, 0); h.writeUInt32LE(rate, 4); try { ws.send(Buffer.concat([h, pcm]), { binary: true }); } catch {} } };
      conns.add(c);
      c.send({ t: 'hello', ...view() }); earTell(c);
      ws.on('message', (data, binary) => {
        if (binary) {
          if (c.session) { if (!c.muted) c.session.audioIn(data); return; }
          if (process.env.KITE_CALL_DEBUG && !(c.dbg = (c.dbg || 0) + 1 & 63)) log('ear frame ' + data.length + ' ear=' + (c === ear) + ' wakeOn=' + wakeOn + ' call=' + !!call);
          if (c !== ear || !wakeOn || call) return;
          c.ring.push(data); c.ringN += data.length; while (c.ringN > 64000 && c.ring.length > 1) c.ringN -= c.ring.shift().length; // the last 2 s: a call started by the wake word hears what came with it
          tell({ t: 'audio', to: 'wake', pcm: data });
          return;
        }
        let m; try { m = JSON.parse(data); } catch { return; }
        if (m.t === 'ear') { c.wantEar = !!m.on; c.ring = []; c.ringN = 0; pickEar(); }
        else if (m.t === 'call') start(c, { chat: typeof m.chat === 'string' ? m.chat : '', pilot: !!m.pilot && !!PILOT() });
        else if (m.t === 'hangup') { if (c.session) c.session.end('you'); }
        else if (m.t === 'played') { if (c.session) c.session.played(m.seq); }
        else if (m.t === 'mute') { c.muted = !!m.on; }
        else if (m.t === 'ping') c.send({ t: 'pong' });
      });
      const bye = () => { conns.delete(c); if (c.session) c.session.end('gone'); if (ear === c) { ear = null; pickEar(); } };
      ws.on('close', bye); ws.on('error', bye);
    });
  }

  /* ───────────── a call ───────────── */
  const callChats = () => HELPER.list().filter(c => /^Call · /.test(c.title || ''));
  function pickChat(id) {
    const given = id && HELPER.get(id); if (given) return given;
    const last = callChats()[0]; // a call soon after the last one carries on with it
    if (last && Date.now() - last.updated < 30 * 60000 && HELPER.get(last.id)) return HELPER.get(last.id);
    const c = HELPER.create({ mode: S.brain === 'chat' ? 'chat' : 'work', model: S.model });
    c.title = 'Call · ' + new Date().toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    return c;
  }
  function start(io, o = {}) {
    if (call) call.end('moved', 'The call continues on another device.');
    const s = { state: 'connecting', wake: !!o.wake, via: io.via || 'app', at: Date.now(), gen: 0, chat: null, pilot: !!o.pilot };
    // PC control: its brain instead of the Helper, and it sees what the page sees (the card at the top of the screen shows it)
    const B = o.pilot ? PILOT() : HELPER, ioSend = io.send;
    if (o.pilot) io.send = m => { ioSend.call(io, m); try { B.fromCall(m); } catch {} };
    // an agent's call (agentCall below): Kite says the agent's message, and what you answer goes back to the agent, not to the Helper
    const relay = o.relay || null; if (relay) relay.started = true;
    let ended = false, hearing = false, pending = '', firstSeg = !!o.wake, userLang = '', early = [], earlyN = 0, maxT = null;
    let holdT = null, idleT = null, fillerT = null, cur = null, raw = '', said = 0, turnOpen = false, muteMsg = null, seq = 0, waiting = 0, untap = null, spokeThisTurn = false;
    const out = new Set(); // audio the caller has not heard to the end yet
    const spoke = []; // what Kite said in the last moments: { words, at }, for the echo check
    let echoy = false; // this line has sent Kite's own voice back (a phone on speaker without echo cancelling)
    const after = new Map(); // seq → what to do once that audio has been heard to its end
    const lang = text => S.lang !== 'auto' ? S.lang : guessLang(text) || userLang || 'en';
    const set = st => { if (ended || s.state === st) return; s.state = st; io.send({ t: 'state', state: st }); idle(); tellAll(); };
    function idle() {
      clearTimeout(idleT);
      if (ended || s.state !== 'listening' || hearing || pending) return;
      idleT = setTimeout(() => end('idle'), relay ? RELAY_IDLE : s.pilot ? 10 * 60000 : s.wake ? WAKE_IDLE : CALL_IDLE);
    }
    // how long a pause ends what you say: an answer for an agent gets more time (people think while they answer)
    const pause = () => relay ? (unfinished(pending) ? 2200 : 1200) : unfinished(pending) ? 1200 : 300;
    const settle = () => {
      if (!ended && relay && relay.closing && !out.size && !waiting) return end('done'); // the goodbye has been heard
      if (!ended && !turnOpen && !out.size && !waiting && s.state !== 'listening' && s.state !== 'connecting') set('listening');
    };
    function speak(text, o2 = {}) {
      text = String(text || '').trim(); if (!text || ended) return;
      if (s.pilot && !B.voiceOn()) { if (o2.filler) return; spokeThisTurn = true; io.send({ t: 'say', text, seq: ++seq, silent: true }); if (o2.onPlayed) o2.onPlayed(); return settle(); }
      const gen = s.gen, n = ++seq; waiting++;
      speakOnce(text, { lang: o2.lang || lang(text) }).then(r => {
        if (ended || gen !== s.gen) return; // the caller spoke meanwhile: unsaid
        waiting--; clearTimeout(fillerT); if (!o2.filler) spokeThisTurn = true;
        if (o2.onPlayed) after.set(n, o2.onPlayed);
        out.add(n); io.send({ t: 'say', text, seq: n, filler: !!o2.filler }); io.audio(n, r.pcm, r.rate); set('speaking');
        spoke.push({ words: wordsOf(text), at: Date.now() + r.pcm.length / 2 / r.rate * 1000 }); if (spoke.length > 8) spoke.shift();
      }, () => { if (gen === s.gen) { waiting--; if (o2.onPlayed) o2.onPlayed(); settle(); } });
    }
    function feed(rawText, done) { // the answer as it is written: every finished sentence is spoken at once
      const list = sentences(speakable(rawText)), upto = done ? list.length : list.length - 1;
      for (; said < upto; said++) speak(list[said]);
    }
    function onHelper(c, ev) {
      if (ended || c !== s.chat) return;
      if (ev.type === 'msg' && ev.msg && ev.msg.role === 'assistant') { cur = ev.msg.id; raw = ''; said = 0; turnOpen = true; spokeThisTurn = false; if (s.state === 'listening') set('thinking'); filler(); }
      else if (ev.type === 'delta' && ev.id === cur) { raw += ev.d; if (muteMsg !== cur) feed(raw, false); }
      else if (ev.type === 'step' && ev.id === cur && ev.step) io.send({ t: 'step', label: ev.step.label });
      else if (ev.type === 'end' && ev.msg && ev.msg.id === cur) {
        if (muteMsg !== cur) { feed(ev.msg.text || raw, true); if (ev.msg.error) speak((lang(pending) === 'de' ? 'Das hat nicht geklappt. ' : 'That did not work. ') + String(ev.msg.error).slice(0, 200), { lang: lang(pending) === 'de' ? 'de' : 'en' }); }
        cur = null; turnOpen = false; clearTimeout(fillerT); settle();
      }
      else if (ev.type === 'drop' && ev.id === cur) { cur = null; turnOpen = false; clearTimeout(fillerT); settle(); }
      else if (ev.type === 'stopped') { cur = null; turnOpen = false; clearTimeout(fillerT); settle(); }
    }
    function filler() { // the answer takes a while: say so, once
      clearTimeout(fillerT); if (s.pilot) return; // Kite's card shows what it does
      fillerT = setTimeout(() => { if (!ended && s.state === 'thinking' && !spokeThisTurn && !out.size && !waiting) speak((userLang || (S.lang !== 'auto' ? S.lang : 'en')) === 'de' ? 'Einen Moment.' : 'One moment.', { filler: true, lang: (userLang || (S.lang !== 'auto' ? S.lang : 'en')) === 'de' ? 'de' : 'en' }); }, 2600);
    }
    function interrupt() { // the caller speaks: stop talking, and leave the rest of this answer unsaid
      s.gen++; tell({ t: 'tts-cancel' }); out.clear(); waiting = 0; if (cur) muteMsg = cur;
      io.send({ t: 'stop' }); set(turnOpen ? 'thinking' : 'listening');
    }
    function relayTurn(text) {
      if (relay.lang === 'de' || guessLang(text) === 'de') text = text.replace(/^yeah\b/i, 'Ja'); // the speech model writes a short German "Ja" as "Yeah"
      io.send({ t: 'heard', text });
      // said while the message was still being spoken for the first time (a "Hello?" on picking up): you have not heard the question yet,
      // so it is no answer. Kite keeps talking (onSpeech) and this is dropped.
      if (!relay.heard) { if (BYE.test(text)) end('you'); return; }
      const de = (guessLang(text) || relay.lang) === 'de', L = de ? 'de' : 'en';
      if (REPEAT.test(text) || (GREET.test(text) && (relay.greets = (relay.greets || 0) + 1) <= 3)) return speak(relay.message, { lang: relay.lang });
      if (BYE.test(text)) { if (relay.answers.length) end('done'); else end('you'); return; }
      relay.answers.push(text);
      const all = relay.answers.join(' ').replace(/[\s.!?…]+$/, '');
      relay.closing = true; // you can still go on or correct yourself while it says goodbye: speaking cancels this (onSpeech)
      speak(all.length <= 220 ? (de ? 'Okay, ich sage ' + relay.from + ': ' + all + '. Tschüss!' : 'Okay, I will tell ' + relay.from + ': ' + all + '. Bye!')
        : (de ? 'Okay, ich gebe das an ' + relay.from + ' weiter. Tschüss!' : 'Okay, I will pass that on to ' + relay.from + '. Bye!'), { lang: L });
    }
    function submit() {
      clearTimeout(holdT); const text = pending.trim(); pending = '';
      if (!text || ended) return idle();
      if (relay) return relayTurn(text);
      if (BYE.test(text)) { io.send({ t: 'heard', text }); return end('you'); }
      userLang = guessLang(text) || userLang;
      if (userLang && userLang !== S.lastLang) { S.lastLang = userLang; saveSet(); } // the language of the next "Yes?"
      io.send({ t: 'heard', text });
      const body = S.brain === 'chat' && S.provider ? { text, mode: 'chat', provider: S.provider, model: S.chatModel } : { text, mode: 'work', model: S.model };
      try { B.say(s.chat, s.pilot ? { text } : body); turnOpen = true; set('thinking'); }
      catch (e) { speak((userLang === 'de' ? 'Das ging nicht: ' : 'That did not work: ') + e.message); }
    }
    Object.assign(s, {
      audioIn(b) { if (ended) return; if (s.state === 'connecting') { early.push(b); earlyN += b.length; while (earlyN > 960000 && early.length > 1) earlyN -= early.shift().length; } else tell({ t: 'audio', to: 'call', pcm: b }); },
      onSpeech(on) {
        if (ended) return; hearing = on; io.send({ t: 'hearing', on });
        if (on) {
          clearTimeout(holdT); clearTimeout(idleT);
          // a line that has sent Kite's own voice back once: Kite only stops when the words turn out not to be its own (onSegment)
          if (echoy && (s.state === 'speaking' || out.size || waiting)) return;
          if (relay) relay.closing = false; if ((s.state === 'speaking' || out.size || waiting) && !(relay && !relay.heard)) interrupt(); // an agent's message is said to its end once, whatever you say on picking up
        }
        else if (pending) { clearTimeout(holdT); holdT = setTimeout(submit, pause()); }
        else idle();
      },
      async onSegment(pcm) {
        const began = Date.now() - pcm.length / 32 - 650; // when you started saying it (16 kHz, 16 bit; the VAD waits 0.65 s of quiet)
        let text = '';
        try { text = String((await VC().transcribe(pcm, 16000, false)).text || '').trim(); }
        catch (e) { if (!ended) io.send({ t: 'note', text: e.message }); return; }
        if (ended) return;
        if (text && echoOf(text, spoke.filter(x => Date.now() - x.at < 20000).map(x => x.words))) { // Kite heard itself
          echoy = true;
          if (relay && relay.answers.length && !relay.closing) { relay.closing = true; settle(); } // its own goodbye had cancelled the goodbye
          return idle();
        }
        // an agent's call: what began while its message was still playing is no answer to it (you had not heard the question yet)
        if (text && relay && relay.heardAt && began < relay.heardAt && !BYE.test(text)) return idle();
        if (text && echoy && (s.state === 'speaking' || out.size || waiting) && !(relay && !relay.heard)) { if (relay) relay.closing = false; interrupt(); } // really you: now stop
        if (firstSeg) { // "Hey Kite" and nothing after it: answer, so you know it listens without looking at the screen
          firstSeg = false; text = stripWake(text);
          if (!text && !pending) { const l = S.lang !== 'auto' ? S.lang : S.lastLang || 'en'; speak(l === 'de' ? 'Ja?' : l === 'fr' ? 'Oui ?' : l === 'es' ? '¿Sí?' : l === 'it' ? 'Sì?' : 'Yes?', { lang: l, filler: true }); return; }
        }
        if (!text || (NOISE.test(text) && !pending && !(relay && /^(ja+|yeah|okay|ok)[.!?,]*$/i.test(text)))) return idle(); // to an agent's question "yes" is the answer
        pending = (pending + ' ' + text).trim(); io.send({ t: 'heard', text: pending, part: true });
        clearTimeout(holdT); if (!hearing) holdT = setTimeout(submit, pause()); // an unfinished sentence gets a moment more
      },
      played(n) { out.delete(n); const f = after.get(n); if (f) { after.delete(n); f(); } settle(); },
      say(text, o2) { speak(text, o2); },
      end,
      view: () => ({ state: s.state, via: s.via, wake: s.wake, chat: s.chat && !s.pilot ? s.chat.id : null, since: s.at, ...(s.pilot ? { pilot: true } : {}), ...(relay ? { from: relay.from } : {}) }),
    });
    function end(reason, text) {
      if (ended) return; ended = true;
      clearTimeout(holdT); clearTimeout(idleT); clearTimeout(fillerT); clearTimeout(maxT);
      if (relay && relay.done) { const d = relay.done; relay.done = null; try { d({ answer: relay.answers.join(' ').trim(), reason, text: text || '' }); } catch {} }
      if (untap) untap(); if (s.chat) B.voice(s.chat, false);
      if (s.pilot) { try { B.detach(s.link); } catch {} }
      tell({ t: 'tts-cancel' }); tell({ t: 'wake-reset' });
      if (call === s) call = null; if (io.session === s) io.session = null; io.muted = false;
      trimSoon();
      io.send({ t: 'ended', reason, text: text || '' });
      if (s.pilot) io.send = ioSend;
      if (io.ring) { io.ring = []; io.ringN = 0; }
      tellAll(); for (const c of conns) earTell(c);
    }
    call = s; io.session = s;
    io.send({ t: 'state', state: 'connecting', wake: s.wake }); tellAll(); for (const c of conns) earTell(c);
    (async () => {
      try {
        if (!ready('vad', 'tts')) throw new Error('The voice models for calls are not on this computer yet. Get them under Settings → Calls.');
        const stt = VC().status();
        if (stt.state !== 'ready') { VC().prepare(); throw new Error(stt.state === 'downloading' ? 'The speech model is still downloading (' + Math.round(stt.progress * 100) + '%). Try again in a moment.' : 'The speech model (Parakeet) is not on this computer yet. Get it under Settings → Voice.'); }
        VC().warm();
        if (loads.vad) { await loads.vad; tell({ t: 'vad-reset', silence: 0.65 }); } else await load('vad', { silence: 0.65 });
        await load('tts');
        if (ended) return;
        if (s.pilot) { // Kite: its own conversation; hush() stops the voice at once (text only switched on)
          s.chat = B.chat; untap = B.tap(onHelper); io.send({ t: 'chat', chat: '', title: 'Kite', pilot: true });
          s.link = { end: r => end(r), hush: () => { s.gen++; tell({ t: 'tts-cancel' }); out.clear(); waiting = 0; io.send({ t: 'stop' }); settle(); } };
          B.attach(s.link);
        } else if (!relay) { s.chat = pickChat(o.chat); HELPER.voice(s.chat, true); untap = HELPER.tap(onHelper); io.send({ t: 'chat', chat: s.chat.id, title: s.chat.title }); }
        else maxT = setTimeout(() => end('time'), RELAY_MAX);
        set('listening');
        for (const b of [...(o.preroll || []), ...early]) tell({ t: 'audio', to: 'call', pcm: b }); early = [];
        if (o.say) speak(o.say, { ...(o.sayLang ? { lang: o.sayLang } : {}), ...(relay ? { onPlayed: () => { relay.heard = true; relay.heardAt = Date.now(); } } : {}) });
      } catch (e) { end('error', e.message); }
    })();
    return s;
  }

  /* ───────────── what the pages see ───────────── */
  const settingsView = () => ({ ...S, learned: S.learned.length, discord: { ...S.discord }, matrix: { ...S.matrix } });
  const view = () => ({ models: modelsView(), stt: VC().status(), settings: settingsView(), active: call ? call.view() : null, langs: LANGS, voices: 10, wakeWord: 'Hey Kite', helperModels: HELPER.models, providers: providers(), discord: DC ? DC.status() : { available: false }, matrix: MX ? MX.status() : { available: false }, rings: ringer() ? ringer().name : '' });
  let chT = null;
  function changed() { clearTimeout(chT); chT = setTimeout(() => broadcast({ t: 'call', models: modelsView(), active: call ? call.view() : null }), 150); }
  const tellAll = () => broadcast({ t: 'call', active: call ? call.view() : null });

  /* ───────────── Discord: the same call in a voice channel ───────────── */
  let DC = null;
  try { DC = require('./discord-call')({ ...ctx, settings: () => S.discord, startCall: (io, o) => start(io, o), busy: () => !!call, log }); }
  catch (e) { log('discord calls: ' + e.message); }
  /* ───────────── your phone: Element rings you like a real call (Matrix) ───────────── */
  let MX = null;
  try { MX = require('./matrix-call')({ ...ctx, settings: () => S.matrix, startCall: (io, o) => start(io, o), busy: () => !!call, log, avatarFile: path.join(ROOT, 'public', 'brand', 'app-512.png') }); }
  catch (e) { log('matrix calls: ' + e.message); }
  // who rings you when Kite calls by itself: Element when it is set up (a real call screen), else Discord; or the one you chose.
  // `only`: the way you named this time ("call me over Discord"): that one, or none when it is not set up
  function ringer(only) {
    const el = MX && MX.status(), dc = DC && DC.status();
    const E = el && el.hasLogin && el.user ? { name: 'element', ring: o => MX.ring(o), where: 'in Element' } : null;
    const D = dc && dc.hasToken ? { name: 'discord', ring: o => DC.ring(o), where: 'on Discord' } : null;
    if (only === 'discord' || only === 'element') return only === 'discord' ? D : E;
    if (S.phone === 'discord') return D || E;
    if (S.phone === 'element') return E || D;
    return E && el.ready ? E : D || E;
  }
  // "call me when my agents are done": the Helper's report is spoken to you on the phone
  const reports = new Map();
  HELPER.tap((c, ev) => {
    if (!S.discord.onFinish || !ringer()) return;
    if (ev.type === 'msg' && ev.msg && ev.msg.role === 'event') reports.set(c.id, true);
    else if (ev.type === 'end' && ev.msg && ev.msg.role === 'assistant' && reports.delete(c.id) && !call && !ev.msg.error) {
      const text = sentences(speakable(ev.msg.text || '')).slice(0, 6).join(' '), R = ringer();
      if (text && R) R.ring({ chat: c.id, say: text }).catch(e => log(R.name + ' call: ' + e.message));
    }
  });
  // An agent calls you (the call_user tool, lib/agents-mcp.js → lib/subagents.js): Kite rings you on Discord, says the agent's message,
  // and what you answer goes back to the agent as the tool's result. Not picked up within 90 s: you get the message as a text (Element or Discord).
  // One call per agent every 2 minutes at most, and you can switch agent calls off (Settings → Calls). The words are never logged.
  const agentCalls = new Map(); // who called → when
  async function agentCall({ from, message, answer = true, via = '', chat = '' } = {}) {
    if (!DC && !MX) throw new Error('Phone calls are not installed in this copy of Kite.');
    // the Helper (its conversation): not a message passed on, a real call that carries on with that conversation; it returns while it rings
    if (chat && HELPER.get(chat)) { const r = callMe({ chat, via, say: message }); return { ringing: true, via: r.via, note: 'It is ringing ' + r.where + '. End your turn with one short line; when the user picks up, the call carries on in this conversation and your answers are spoken. If they miss it, Kite tells them here.' }; }
    if (S.discord.agents === false) throw new Error('The user has switched off calls from agents (Kite → Settings → Calls). Ask in your terminal instead.');
    via = via === 'discord' || via === 'element' ? via : '';
    const R = via ? ringer(via) : ringer();
    if (!R) throw new Error(via ? notSetUp(via) + ' Tell the user, and ask in your terminal meanwhile.' : 'Phone calls are not set up yet. Tell the user: Kite → Settings → General → Calls → "Kite calls your phone" (the Element app) or "Kite calls you on Discord". Ask in your terminal meanwhile.');
    if (call) throw new Error('The user is on a call with Kite right now. Try again in a few minutes, or ask in your terminal.');
    const who = String(from || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 60) || 'An agent';
    const msg = speakable(String(message || '')).replace(/\s+/g, ' ').trim().slice(0, 600);
    if (!msg) throw new Error('Say what the call is about: message is empty.');
    const last = agentCalls.get(who) || 0;
    if (Date.now() - last < AGENT_GAP) throw new Error('You called the user less than 2 minutes ago. Do not call again so soon; carry on with what you can, or ask in your terminal.');
    agentCalls.set(who, Date.now());
    const L = S.lang !== 'auto' ? S.lang : guessLang(msg) || S.lastLang || 'en', de = L === 'de';
    const say = (de ? 'Hallo, hier ist Kite. ' + who + (answer ? ' fragt: ' : ' sagt: ') : 'Hi, this is Kite. ' + who + (answer ? ' asks: ' : ' says: ')) + msg;
    return new Promise((resolve, reject) => {
      let over = false; const finish = (f, v) => { if (!over) { over = true; f(v); } };
      const relay = { from: who, message: msg, lang: L, answers: [], started: false, closing: false,
        done: r => finish(resolve, r.reason === 'error' ? { picked_up: true, answer: r.answer, ended: 'error', error: r.text || 'the call broke off' }
          : r.answer ? { picked_up: true, answer: r.answer, ended: r.reason } : { picked_up: true, answer: '', ended: r.reason, note: 'The user picked up but said nothing to pass on.' }) };
      R.ring({ say, sayLang: L, lang: L, relay, from: who,
        missed: (de ? 'Verpasster Anruf von Kite. ' + who + (answer ? ' fragt: ' : ' sagt: ') : 'You missed a call from Kite. ' + who + (answer ? ' asks: ' : ' says: ')) + msg })
        .then(() => { if (!relay.started) finish(resolve, { picked_up: false, note: 'The call was cancelled before the user joined.' }); })
        .catch(e => { if (/did not pick up|declined/i.test(e.message)) return finish(resolve, { picked_up: false, note: (/declined/i.test(e.message) ? 'The user declined the call.' : 'The user did not pick up within 90 seconds.') + ' Your message was sent to them as a message ' + R.where + '; carry on with what you can and do not call again right away.' });
          agentCalls.delete(who); finish(reject, e); }); // it never rang: no waiting time for the next try
    });
  }

  // "Call me (over Discord)": typed or dictated in the Helper or in the Chat view (lib/callme.js), or the Helper's call_user tool.
  // Kite rings you the way you named (else the usual one), and once you pick up the call carries on with that conversation (none given:
  // a "Call · …" one, as with "Hey Kite"). It returns at once, while it rings, with a line that says so. Not picked up, declined or
  // Discord unreachable: the conversation gets a line from Kite saying what happened (HELPER.notice).
  const notSetUp = via => via === 'discord' ? 'Discord calls are not set up yet: Settings → Calls → "Kite calls you on Discord" (a bot of your own).'
    : via === 'element' ? 'Calls to your phone are not set up yet: Settings → Calls → "Kite calls your phone" (the Element app).'
    : 'Calls are not set up yet: Settings → Calls → "Kite calls your phone" (the Element app) or "Kite calls you on Discord".';
  function callMe({ chat = '', via = '', say = '', lang = '' } = {}) {
    if (!DC && !MX) throw new Error('Phone calls are not installed in this copy of Kite.');
    via = via === 'discord' || via === 'element' ? via : '';
    const R = via ? ringer(via) : ringer();
    if (!R) throw new Error(notSetUp(via));
    if (call) throw new Error('You are on a call with Kite right now. Hang up first, then ask again.');
    const c = chat ? HELPER.get(chat) : null;
    const said = speakable(String(say || '')).replace(/\s+/g, ' ').trim().slice(0, 600);
    const L = lang === 'de' || lang === 'en' ? lang : S.lang !== 'auto' ? S.lang : guessLang(said) || S.lastLang || 'en', de = L === 'de';
    const text = said || (de ? 'Hallo, hier ist Kite. Was kann ich für dich tun?' : 'Hi, this is Kite. What can I do for you?');
    const dc = R.name === 'discord' && DC.status(), there = !!(dc && (dc.guilds || []).some(g => g.here)); // you sit in a voice channel: the bot comes to you
    R.ring({ chat: c ? c.id : '', say: text, sayLang: L, lang: L, missed: (de ? 'Verpasster Anruf von Kite.' : 'You missed a call from Kite.') + (said ? '\n\n' + said : '') })
      .catch(e => {
        log(R.name + ' call: ' + e.message);
        if (c && HELPER.notice) HELPER.notice(c, /did not pick up|declined/i.test(e.message) ? e.message : (de ? 'Der Anruf hat nicht geklappt: ' : 'The call did not go through: ') + e.message);
      });
    const reply = R.name === 'discord'
      ? there ? (de ? 'Ich rufe dich auf Discord an und komme jetzt in deinen Sprachkanal.' : 'Calling you on Discord: joining your voice channel now.')
        : de ? 'Ich rufe dich auf Discord an. Du bekommst gleich eine Nachricht mit dem Link zum Sprachkanal: komm innerhalb von 90 Sekunden rein.' : 'Calling you on Discord. You will get a message with a link to the voice channel: join it within 90 seconds to talk.'
      : de ? 'Ich rufe jetzt dein Handy an (Element).' : 'Calling your phone now (Element).';
    return { via: R.name, where: R.where, reply };
  }

  async function api(req, res, p, m, b, json) {
    try {
      if (p === '/api/call' && m === 'GET') return json(res, 200, view()), true;
      if (p === '/api/call/settings' && m === 'PUT') {
        const before = JSON.stringify([S.ear, S.sensitivity]);
        if (typeof b.ear === 'boolean') S.ear = b.ear;
        if (Number.isInteger(b.voice) && b.voice >= 0 && b.voice < 10) S.voice = b.voice;
        if (typeof b.speed === 'number' && b.speed >= 0.7 && b.speed <= 1.6) S.speed = Math.round(b.speed * 100) / 100;
        if (LANGS.includes(b.lang)) S.lang = b.lang;
        if (['low', 'normal', 'high'].includes(b.sensitivity)) S.sensitivity = b.sensitivity;
        if (b.brain === 'work' || b.brain === 'chat') S.brain = b.brain;
        if (typeof b.model === 'string' && HELPER.models.some(x => x[0] === b.model)) S.model = b.model;
        if (typeof b.provider === 'string') S.provider = b.provider.slice(0, 40);
        if (typeof b.chatModel === 'string') S.chatModel = b.chatModel.slice(0, 200);
        if (b.discord && typeof b.discord === 'object') for (const k of ['guild', 'channel', 'user']) if (typeof b.discord[k] === 'string' && /^\d{0,22}$/.test(b.discord[k])) S.discord[k] = b.discord[k];
        if (b.discord && typeof b.discord.onFinish === 'boolean') S.discord.onFinish = b.discord.onFinish;
        if (b.discord && typeof b.discord.agents === 'boolean') S.discord.agents = b.discord.agents;
        if (['auto', 'element', 'discord'].includes(b.phone)) S.phone = b.phone;
        saveSet();
        if (before !== JSON.stringify([S.ear, S.sensitivity])) { if (S.ear && wakeOn) await wakeStart(true); pickEar(); }
        return json(res, 200, view()), true;
      }
      if (p === '/api/call/models' && m === 'POST') { download(); return json(res, 200, view()), true; }
      if (p === '/api/call/sample' && m === 'POST') {
        if (!ready('tts')) return json(res, 400, { error: 'The voice is not on this computer yet' }), true;
        await load('tts');
        const lang = LANGS.includes(b.lang) && b.lang !== 'auto' ? b.lang : guessLang(b.text || '') || 'en';
        const text = String(b.text || (lang === 'de' ? 'Hallo, ich bin Kite. So klinge ich, wenn wir telefonieren.' : 'Hi, I am Kite. This is how I sound when we talk.')).slice(0, 400);
        const r = await speakOnce(text, { lang, voice: Number.isInteger(b.voice) ? Math.max(0, Math.min(9, b.voice)) : S.voice, speed: typeof b.speed === 'number' ? Math.max(0.7, Math.min(1.6, b.speed)) : S.speed, keep: true });
        res.writeHead(200, { 'content-type': 'audio/wav', 'cache-control': 'no-store' }); res.end(wav(r.pcm, r.rate)); return true;
      }
      if (p === '/api/call/learn' && m === 'POST') { // your own way of saying the wake word
        const pcm = Buffer.from(typeof b.pcm === 'string' ? b.pcm : '', 'base64');
        if (pcm.length < 9600 || pcm.length > 320000) return json(res, 400, { error: 'Say “Hey Kite” once, clearly' }), true;
        if (!ready('wake')) return json(res, 400, { error: 'The wake word spotter is not on this computer yet' }), true;
        const r = await ask({ t: 'learn', pcm });
        if (!HEY.includes(r.line) && !S.learned.includes(r.line)) { S.learned.push(r.line); S.learned = S.learned.slice(-12); saveSet(); if (wakeOn) await wakeStart(true); }
        return json(res, 200, { heard: r.text, learned: S.learned.length }), true;
      }
      if (p === '/api/call/learn' && m === 'DELETE') { S.learned = []; saveSet(); if (wakeOn) await wakeStart(true); return json(res, 200, view()), true; }
      if (p === '/api/call/hangup' && m === 'POST') { if (call) call.end('you'); else { try { MX && MX.hangup(); } catch {} } return json(res, 200, view()), true; }
      if (p.startsWith('/api/call/discord')) {
        if (!DC) return json(res, 400, { error: 'Discord calls are not installed. Run “npm install” in the Kite folder.' }), true;
        if (p === '/api/call/discord' && m === 'POST') { await DC.connect(typeof b.token === 'string' ? b.token.trim() : ''); return json(res, 200, view()), true; }
        if (p === '/api/call/discord' && m === 'DELETE') { DC.forget(); return json(res, 200, view()), true; }
        if (p === '/api/call/discord/places' && m === 'GET') return json(res, 200, await DC.places()), true;
        if (p === '/api/call/discord/ring' && m === 'POST') { await DC.ring({ say: typeof b.say === 'string' ? b.say.slice(0, 600) : '' }); return json(res, 200, view()), true; }
        if (p === '/api/call/discord/hangup' && m === 'POST') { DC.hangup(); return json(res, 200, view()), true; }
      }
      if (p.startsWith('/api/call/matrix')) {
        if (!MX) return json(res, 400, { error: 'Phone calls through Element are not installed. Run “npm install” in the Kite folder.' }), true;
        const str = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';
        if (p === '/api/call/matrix' && m === 'POST') { await MX.connect({ server: str(b.server, 200), user: str(b.user, 200), password: typeof b.password === 'string' ? b.password.slice(0, 500) : '', token: str(b.token, 1000) }); return json(res, 200, view()), true; }
        if (p === '/api/call/matrix' && m === 'DELETE') { MX.forget(); return json(res, 200, view()), true; }
        if (p === '/api/call/matrix/user' && m === 'PUT') { // your account: Kite opens a private chat with you and invites you to it
          const u = str(b.user, 200);
          if (u) await MX.chat(u);
          S.matrix.user = u; saveSet();
          return json(res, 200, view()), true;
        }
        if (p === '/api/call/matrix/ring' && m === 'POST') { await MX.ring({ say: str(b.say, 600) }); return json(res, 200, view()), true; }
        if (p === '/api/call/matrix/hangup' && m === 'POST') { MX.hangup(); return json(res, 200, view()), true; }
      }
    } catch (e) { return json(res, 400, { error: e.message }), true; }
    return false;
  }
  function stop() { if (call) call.end('gone'); try { DC && DC.stop(); } catch {} try { MX && MX.stop(); } catch {} const c = child; child = null; if (c) try { c.kill(); } catch {} for (const x of conns) try { x.ws.close(); } catch {} }
  if (DC) DC.boot();
  if (MX) MX.boot();
  // a login handed over once (an agent set up Kite's Matrix account for you): <DATA_DIR>/call/matrix-login.json { user, password, me? }.
  // Kite logs in with it and deletes the file at once; afterwards only the encrypted login token is kept, as with the Settings form.
  const PENDING = path.join(DIR, 'matrix-login.json');
  if (MX && fs.existsSync(PENDING)) (async () => {
    let j = null; try { j = JSON.parse(fs.readFileSync(PENDING, 'utf8')); } catch {}
    fs.rmSync(PENDING, { force: true });
    if (!j || typeof j.user !== 'string' || typeof j.password !== 'string') return;
    if (typeof j.me === 'string' && /^@[^:\s]+:\S+$/.test(j.me)) { S.matrix.user = j.me.trim(); saveSet(); }
    for (let i = 0; i < 4; i++) {
      try { await MX.connect({ user: j.user, password: j.password }); log('matrix: logged in as ' + j.user); return; }
      catch (e) { log('matrix login: ' + e.message); if (/wrong|own account/i.test(e.message)) return; await sleep(15000); }
    }
  })();
  // PC control on by its hotkey (lib/pilot.js): the page on this computer opens the microphone and starts its call
  function pilotStart() {
    if (call && call.pilot) return;
    const open = [...conns].filter(c => c.ws.readyState === 1 && c.via === 'app' && c.local);
    const c = (ear && open.includes(ear) ? ear : null) || open[open.length - 1];
    if (!c) throw new Error('Open the Kite window on this computer first: PC control listens through it.');
    if (call) call.end('moved', 'PC control took over the call.');
    c.send({ t: 'pilot' });
  }
  return { api, upgrade, stop, view, start, agentCall, callMe, pilotStart, get active() { return call; }, _test: { stripWake, speakable, sentences, guessLang, unfinished } };
};
module.exports.MODELS = MODELS;
module.exports._words = { stripWake, speakable, sentences, guessLang, unfinished, NOISE, BYE, REPEAT, GREET, echoOf };
