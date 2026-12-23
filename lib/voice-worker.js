'use strict';
/* Chorus voice worker: holds the speech model and turns audio into text.
 * It runs as its own process, so a problem in the model can never take the terminals down. */
const path = require('path');
const dir = process.env.CHORUS_VOICE_DIR || '';
const f = n => path.join(dir, n);
const say = m => { try { process.send(m); } catch {} };
const MAX = 28, MIN = 14; // seconds: the model is fast and exact on short takes, slow and hungry on long ones

let rec;
function one(samples, rate) {
  const s = rec.createStream();
  s.acceptWaveform({ sampleRate: rate, samples });
  rec.decode(s);
  return rec.getResult(s).text.trim();
}
// where to split a long take: the middle of the quietest 0.3 s between `from` and `to`
function quiet(x, from, to, rate) {
  const win = Math.round(rate * 0.3), hop = Math.round(rate * 0.05);
  let best = Infinity, at = to;
  for (let i = from; i + win <= to; i += hop) {
    let e = 0; for (let k = i; k < i + win; k += 4) e += x[k] * x[k];
    if (e < best) { best = e; at = i + (win >> 1); }
  }
  return at;
}
function decode(samples, rate) {
  const out = []; let a = 0;
  while (samples.length - a > MAX * rate) {
    const c = quiet(samples, a + MIN * rate, a + MAX * rate, rate);
    out.push(one(samples.slice(a, c), rate)); a = c;
  }
  out.push(one(a ? samples.slice(a) : samples, rate));
  return out.filter(Boolean).join(' ');
}

try {
  const t0 = Date.now();
  const sherpa = require('sherpa-onnx-node');
  rec = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: { transducer: { encoder: f('encoder.int8.onnx'), decoder: f('decoder.int8.onnx'), joiner: f('joiner.int8.onnx') }, tokens: f('tokens.txt'), modelType: 'nemo_transducer', numThreads: Number(process.env.CHORUS_VOICE_THREADS) || 4, provider: 'cpu', debug: 0 },
  });
  one(new Float32Array(8000), 16000); // the first run is the slow one: get it done before anyone speaks
  say({ t: 'ready', ms: Date.now() - t0 });
} catch (e) {
  rec = null;
  try { process.send({ t: 'fail', error: String((e && e.message) || e).trim().split('\n')[0] }, () => process.exit(1)); } catch { process.exit(1); }
}

process.on('message', m => {
  if (!m || m.t !== 'tx' || !rec) return;
  const t0 = Date.now();
  try {
    const b = Buffer.isBuffer(m.pcm) ? m.pcm : Buffer.from(m.pcm.buffer, m.pcm.byteOffset, m.pcm.byteLength);
    const samples = new Float32Array(b.length >> 1); // 16-bit little-endian mono in, floats out
    for (let i = 0; i < samples.length; i++) samples[i] = b.readInt16LE(i * 2) / 32768;
    say({ t: 'done', id: m.id, text: decode(samples, m.rate || 16000), ms: Date.now() - t0 });
  } catch (e) { say({ t: 'error', id: m.id, error: String((e && e.message) || e).trim().split('\n')[0] }); }
});
process.on('disconnect', () => process.exit(0)); // the server is gone: don't linger
