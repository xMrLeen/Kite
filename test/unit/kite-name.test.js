'use strict';
/* The name: "Hey Kite" as the wake word and in front of a request, what starts PC control, and what was set up while the app was
   called Chorus. The spellings are what the models really wrote for spoken samples (2026-12-24). */
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const { stripWake } = require('../../lib/call.js')._words, { looseMatch, targetsOf } = require('../../lib/call-worker.js'), { wantsPilot } = require('../../lib/pilot.js');

test('"Hey Kite" is taken off the front of what you say', () => {
  for (const t of ['Hey Kite, how are the agents?', 'Hey Kate, how are the agents?', 'Hey Kayet, how are the agents?', 'hey kite how are the agents?', 'Hallo Kite, how are the agents?']) assert.equal(stripWake(t), 'How are the agents?', t);
  for (const t of ['Hey Kite.', 'Hey Kite', 'Hey Kate.', 'Hey Kai.', 'Hey Cat']) assert.equal(stripWake(t), '', t);
  for (const t of ['Hey, get the status', 'Hey, quite right', 'Hey, cut it out now.', 'Hey, keine Ahnung.', 'Hey, kein Problem', 'Hey, can I go?', 'Hey Mike, can you hear me?', 'Hey, kind of', 'Kite is great']) assert.equal(stripWake(t), t);
});
test('the wake word: near misses wake, everyday words do not', () => {
  const T = targetsOf(['▁HE Y ▁K IT E @hey_kite', '▁HE Y ▁K IT A @hey_kite']);
  for (const t of ['hey kite', 'hey kyte', 'they said hey kite', 'hey kita']) assert.ok(looseMatch(t.split(' '), T), t);
  for (const t of ['the kite', 'hey it is', 'hey quite', 'hey mike', 'hey guys', 'hey keine', 'high kick', 'hey kid']) assert.ok(!looseMatch(t.split(' '), T), t);
});
test('PC control starts when you ask for it, not when you say the name', () => {
  for (const t of ['kontrolliere meinen PC', 'Hey Kite, kontrolliere meinen PC', 'take over my PC', 'PC control', 'start PC control', 'Hey Kite, take over', 'start Kite', 'Kite mode', 'PC-Steuerung an', 'Kite, control my computer']) assert.ok(wantsPilot(t), t);
  assert.equal(wantsPilot('take over my PC, open Spotify').first, 'open Spotify');
  for (const t of ['Kite', 'Hey Kite', 'Kite, how are the agents?', 'Hey Kite, start the tests', 'Hey Kite start two agents', 'Kite, open the readme', 'what is a kite?', 'How do I start PC control?']) assert.equal(wantsPilot(t), null, t);
});
test('what was set up as Chorus keeps working', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kite-name-'));
  const run = (env, code) => { const e = { ...process.env }; for (const k of Object.keys(e)) if (/^(KITE|CHORUS|BRIDGEFORGE)/.test(k)) delete e[k]; const r = spawnSync(process.execPath, ['-e', code], { env: { ...e, USERPROFILE: home, HOME: home, ...env }, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  const L = JSON.stringify(path.join(__dirname, '..', '..', 'lib', 'legacy.js')), A = JSON.stringify(path.join(__dirname, '..', '..', 'lib', 'auth.js'));
  const dir = env => run(env, `process.stdout.write(require('path').basename(require(${L}).dataDir()))`);
  assert.equal(dir({}), '.kite');
  fs.mkdirSync(path.join(home, '.bridgeforge')); assert.equal(dir({}), '.bridgeforge');
  fs.mkdirSync(path.join(home, '.chorus')); assert.equal(dir({}), '.chorus');
  fs.mkdirSync(path.join(home, '.kite')); assert.equal(dir({}), '.kite');
  assert.equal(dir({ CHORUS_HOME: path.join(home, 'old') }), 'old'); assert.equal(dir({ CHORUS_HOME: 'old', KITE_HOME: 'new' }), 'new');
  fs.writeFileSync(path.join(home, '.chorus', 'chorus.env'), 'CHORUS_PUBLIC_URL=https://a.example\nPORT=1234\nCHORUS_HOST="127.0.0.1"\n');
  assert.equal(run({}, `require(${A}).loadEnvFile(${JSON.stringify(path.join(home, '.chorus'))}); process.stdout.write([process.env.KITE_PUBLIC_URL, process.env.KITE_HOST].join(' '))`), 'https://a.example 127.0.0.1');
  fs.rmSync(home, { recursive: true, force: true });
});
