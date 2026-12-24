'use strict';
/* Kite call worker: the three small speech models a call needs, in a process of their own (like voice-worker.js).
 *  - wake:  a tiny streaming keyword spotter that listens for "Hey Kite". Two ways on the same model: the spotter itself (exact
 *           word pieces of one of its keyword lines) and a loose one that lets the model write what it hears and compares the words
 *           by spelling, which catches accents the spotter just misses.
 *  - vad:   Silero, cuts the microphone audio of a call into what was said.
 *  - tts:   Supertonic 3, speaks the answers (31 languages).
 * Everything runs on this computer. Each part loads when it is first asked for. lib/call.js talks to it. */
const fs = require('fs');
const path = require('path');
const DIRS = JSON.parse(process.env.KITE_CALL_DIRS || '{}'); // { wake, vad, tts }
const THREADS = Number(process.env.KITE_CALL_THREADS) || 2;
const say = m => { try { process.send(m); } catch {} };
const first = e => String((e && e.message) || e).trim().split('\n')[0];
const pick = (dir, part) => { const all = fs.readdirSync(dir).filter(f => f.startsWith(part) && f.endsWith('.onnx')); return path.join(dir, all.find(f => f.includes('int8')) || all[0] || part + '.onnx'); };
const floats = b => { const x = new Float32Array(b.length >> 1); for (let i = 0; i < x.length; i++) x[i] = b.readInt16LE(i * 2) / 32768; return x; };
const ints = x => { const b = Buffer.alloc(x.length * 2); for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767))), i * 2); return b; };
const buf = p => Buffer.isBuffer(p) ? p : Buffer.from(p.buffer, p.byteOffset, p.byteLength);

let sherpa;
const lib = () => sherpa || (sherpa = require('sherpa-onnx-node'));

/* ───────────── wake word ───────────── */
const W = { kws: null, ks: null, rec: null, rs: null, targets: [], known: null };
const wakeModel = () => ({ transducer: { encoder: pick(DIRS.wake, 'encoder'), decoder: pick(DIRS.wake, 'decoder'), joiner: pick(DIRS.wake, 'joiner') }, tokens: path.join(DIRS.wake, 'tokens.txt'), numThreads: 1, provider: 'cpu', debug: 0 });
const feat = { sampleRate: 16000, featureDim: 80 };
function pieces() { // the word pieces this model knows: a keyword line with any other piece would stop the spotter from loading
  if (!W.known) W.known = new Set(fs.readFileSync(path.join(DIRS.wake, 'tokens.txt'), 'utf8').split('\n').map(l => l.split(' ')[0]).filter(Boolean));
  return W.known;
}
const linePieces = l => l.trim().split(/\s+/).filter(p => !/^[:#@]/.test(p));
function okLines(text) {
  const k = pieces(), out = [];
  for (const l of String(text || '').split('\n')) { const p = linePieces(l); if (p.length >= 3 && p.every(x => k.has(x)) && !out.includes(l.trim())) out.push(l.trim()); }
  return out;
}
// what each keyword line reads like as words: "▁HE Y ▁C HO RU S @x" → "hey kite"
function targetsOf(lines) {
  const out = [];
  for (const l of lines) { const t = linePieces(l).join('').replace(/▁/g, ' ').toLowerCase().trim().replace(/\s+/g, ' '); if (t.replace(/ /g, '').length >= 6 && !out.includes(t)) out.push(t); }
  return out;
}
function edits(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i++) { const cur = [i + 1]; for (let j = 0; j < b.length; j++) cur[j + 1] = Math.min(prev[j] + (a[i] !== b[j] ? 1 : 0), prev[j + 1] + 1, cur[j] + 1); prev = cur; }
  return prev[b.length];
}
// true when a run of the latest words reads like a keyword: same first and last letter, a short first word (the greeting), and at most
// one differing letter per five. "hey kyte", "hey kiter" pass; "the kite", "hey quite", "hey mike" do not.
function looseMatch(words, targets) {
  const tail = words.slice(-6);
  return targets.some(t => {
    const want = t.replace(/ /g, ''), firstLen = t.split(' ')[0].length, allowed = want.length < 7 ? 0 : Math.floor(want.length / 5); // "hey kit" must not take "hey, it"
    for (let i = 0; i < tail.length; i++) {
      if (tail[i][0] !== want[0] || tail[i].length > Math.max(4, firstLen)) continue;
      for (let n = 2; n <= 3 && i + n <= tail.length; n++) {
        const got = tail.slice(i, i + n).join('');
        if (Math.abs(got.length - want.length) <= 2 && got[got.length - 1] === want[want.length - 1] && edits(got, want) <= allowed) return true;
      }
    }
    return false;
  });
}
function wakeLoad(m) {
  const lines = okLines(m.keywords);
  if (!lines.length) throw new Error('no usable wake word');
  const text = lines.join('\n');
  W.kws = new (lib().KeywordSpotter)({ featConfig: feat, modelConfig: wakeModel(), keywordsBuf: text, keywordsBufSize: Buffer.byteLength(text), keywordsThreshold: m.threshold || 0.25, keywordsScore: m.score || 1.5 });
  if (!W.rec) W.rec = new (lib().OnlineRecognizer)({ featConfig: feat, modelConfig: wakeModel(), decodingMethod: 'greedy_search', enableEndpoint: true, rule1MinTrailingSilence: 1.2, rule2MinTrailingSilence: 0.8, rule3MinUtteranceLength: 12 });
  wakeStreams();
  W.targets = m.loose === false ? [] : targetsOf(lines);
}
// The model reads the audio in blocks of a third of a second, and where a word falls on those blocks decides whether a borderline
// "Hey Kite" is caught (measured: the same recording was missed with 1.0 s of silence before it and caught with 0.8 s or 1.9 s).
// So two listeners run half a block apart, and either one may wake.
const HALF = new Float32Array(2560); // 160 ms
function wakeStreams() {
  W.ks = [W.kws.createStream(), W.kws.createStream()]; W.ks[1].acceptWaveform({ sampleRate: 16000, samples: HALF });
  if (W.rec) { W.rs = [W.rec.createStream(), W.rec.createStream()]; W.rs[1].acceptWaveform({ sampleRate: 16000, samples: HALF }); }
}
function wakePush(x) {
  if (!W.kws) return;
  let heard = '';
  for (const s of W.ks) {
    s.acceptWaveform({ sampleRate: 16000, samples: x });
    while (W.kws.isReady(s)) {
      W.kws.decode(s);
      const r = W.kws.getResult(s);
      if (r && r.keyword) { heard = 'exact'; W.kws.reset(s); break; }
    }
  }
  if (W.targets.length) for (let i = 0; i < W.rs.length; i++) {
    const s = W.rs[i];
    s.acceptWaveform({ sampleRate: 16000, samples: x });
    while (W.rec.isReady(s)) W.rec.decode(s);
    const words = String(W.rec.getResult(s).text || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!heard && looseMatch(words, W.targets)) heard = 'loose';
    if (!heard && W.rec.isEndpoint(s)) { W.rs[i] = W.rec.createStream(); if (i) W.rs[i].acceptWaveform({ sampleRate: 16000, samples: HALF }); } // one utterance at a time, so old words never match
  }
  if (heard) { wakeStreams(); say({ t: 'wake', how: heard }); }
}
// what the model itself hears in a recording of the wake word, as a keyword line: teaches the spotter how this person says it
function learn(x) {
  const rec = new (lib().OnlineRecognizer)({ featConfig: feat, modelConfig: wakeModel(), decodingMethod: 'greedy_search', enableEndpoint: false });
  const s = rec.createStream(), a = new Float32Array(4000 + x.length + 9600); a.set(x, 4000);
  s.acceptWaveform({ sampleRate: 16000, samples: a }); s.inputFinished();
  while (rec.isReady(s)) rec.decode(s);
  const r = rec.getResult(s), p = (r.tokens || []).filter(t => t.trim()).map(t => t.startsWith(' ') ? '▁' + t.trim() : t.trim());
  if (p.length < 3) throw new Error('That was too short to tell apart from other speech. Say it again, a little slower.');
  if (p.length > 12) throw new Error('That was more than the wake word. Say only “Hey Kite”.');
  return { line: p.join(' ') + ' @hey_kite', text: String(r.text || '').toLowerCase() };
}

/* ───────────── what was said (VAD) ───────────── */
const V = { vad: null, rest: new Float32Array(0), on: false };
function vadLoad(m) {
  V.vad = new (lib().Vad)({ sileroVad: { model: path.join(DIRS.vad, 'silero_vad.onnx'), threshold: 0.5, minSpeechDuration: 0.2, minSilenceDuration: (m && m.silence) || 0.65, maxSpeechDuration: 25, windowSize: 512 }, sampleRate: 16000, numThreads: 1, debug: false }, 60);
  V.rest = new Float32Array(0); V.on = false;
}
function vadPush(x) {
  if (!V.vad) return;
  const all = new Float32Array(V.rest.length + x.length); all.set(V.rest); all.set(x, V.rest.length);
  let i = 0;
  for (; i + 512 <= all.length; i += 512) V.vad.acceptWaveform(all.subarray(i, i + 512));
  V.rest = all.slice(i);
  const on = V.vad.isDetected();
  if (on !== V.on) { V.on = on; say({ t: 'speech', on }); }
  while (!V.vad.isEmpty()) { const seg = V.vad.front(false); V.vad.pop(); if (seg && seg.samples && seg.samples.length > 1600) say({ t: 'segment', pcm: ints(seg.samples) }); }
}

/* ───────────── speaking (TTS) ───────────── */
const T = { tts: null, queue: [], busy: false, gen: 0 };
function ttsLoad() {
  const d = DIRS.tts;
  T.tts = new (lib().OfflineTts)({ model: { supertonic: { durationPredictor: pick(d, 'duration_predictor'), textEncoder: pick(d, 'text_encoder'), vectorEstimator: pick(d, 'vector_estimator'), vocoder: pick(d, 'vocoder'), ttsJson: path.join(d, 'tts.json'), unicodeIndexer: path.join(d, 'unicode_indexer.bin'), voiceStyle: path.join(d, 'voice.bin') }, numThreads: THREADS, debug: false, provider: 'cpu' } });
  T.tts.generate({ text: 'Okay.', enableExternalBuffer: false, generationConfig: { sid: 0, speed: 1, numSteps: 2, extra: { lang: 'en' } } }); // the first run is the slow one
}
async function ttsPump() {
  if (T.busy) return; T.busy = true;
  while (T.queue.length) {
    const j = T.queue.shift(), gen = T.gen, t0 = Date.now();
    try {
      const req = { text: j.text, enableExternalBuffer: false, generationConfig: { sid: j.sid || 0, speed: j.speed || 1.05, numSteps: j.steps || 4, extra: { lang: j.lang || 'en' } } };
      const a = T.tts.generateAsync ? await T.tts.generateAsync(req) : T.tts.generate(req); // async: the microphone keeps being heard meanwhile
      if (gen !== T.gen && !j.keep) { say({ t: 'spoken', id: j.id, error: 'cancelled' }); continue; } // cancelled meanwhile (the caller spoke)
      say({ t: 'spoken', id: j.id, pcm: ints(a.samples), rate: a.sampleRate, ms: Date.now() - t0 });
    } catch (e) { say({ t: 'spoken', id: j.id, error: first(e) }); }
  }
  T.busy = false;
}

/* ───────────── messages ───────────── */
const LOAD = { wake: wakeLoad, vad: vadLoad, tts: ttsLoad };
process.on('message', m => {
  if (!m) return;
  try {
    if (m.t === 'load') { const t0 = Date.now(); try { LOAD[m.what](m); say({ t: 'loaded', what: m.what, id: m.id, ms: Date.now() - t0 }); } catch (e) { say({ t: 'failed', what: m.what, id: m.id, error: first(e) }); } }
    else if (m.t === 'audio') { const x = floats(buf(m.pcm)); if (m.to === 'wake') wakePush(x); else vadPush(x); }
    else if (m.t === 'wake-off') { W.kws = null; W.ks = null; }
    else if (m.t === 'wake-reset') { if (W.kws) wakeStreams(); }
    else if (m.t === 'vad-reset') { if (V.vad) vadLoad(m); }
    else if (m.t === 'vad-flush') { if (V.vad) { V.vad.flush(); vadPush(new Float32Array(0)); } }
    else if (m.t === 'tts') { T.queue.push(m); ttsPump(); }
    else if (m.t === 'tts-cancel') { T.gen++; for (const j of T.queue) if (!j.keep) say({ t: 'spoken', id: j.id, error: 'cancelled' }); T.queue = T.queue.filter(j => j.keep); }
    else if (m.t === 'learn') { try { say({ t: 'learned', id: m.id, ...learn(floats(buf(m.pcm))) }); } catch (e) { say({ t: 'learned', id: m.id, error: first(e) }); } }
  } catch (e) { say({ t: 'error', error: first(e) }); }
});
process.on('disconnect', () => process.exit(0)); // the server is gone: don't linger
say({ t: 'up' });
if (require.main === module && !process.send) console.log('This file is started by lib/call.js.');
module.exports = { looseMatch, targetsOf, edits };
