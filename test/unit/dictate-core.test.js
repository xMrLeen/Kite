'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../../public/dictate-core.js');

function run(m, steps) { for (const [ev, p] of steps) assert.equal(m.send(ev, p), true, ev + ' in ' + m.state); }

test('the happy path: idle → permission → recording → finalizing → draft → sent', () => {
  const m = D.machine({ mode: 'replace' }), seen = [];
  m.on(s => seen.push(s.state));
  run(m, [['START'], ['GRANTED'], ['PARTIAL', { text: 'ähm mach die' }], ['PARTIAL', { text: 'ähm mach die Tests grün' }], ['STOP'], ['FINAL', { text: 'ähm mach die Tests grün' }]]);
  assert.equal(m.state, 'draft');
  assert.equal(m.snapshot().text, 'Mach die Tests grün');
  run(m, [['SEND']]);
  assert.deepEqual(seen, ['permission', 'recording', 'recording', 'recording', 'finalizing', 'draft', 'sent']);
});
test('it never sends by itself: FINAL lands in draft, SEND only from draft', () => {
  const m = D.machine();
  assert.equal(m.send('SEND'), false);
  run(m, [['START'], ['GRANTED'], ['STOP'], ['FINAL', { text: 'hallo' }]]);
  assert.equal(m.state, 'draft');
  assert.equal(m.send('SEND'), true);
});
test('an empty draft cannot be sent', () => {
  const m = D.machine(); run(m, [['START'], ['GRANTED'], ['STOP'], ['FINAL', { text: 'ähm' }]]);
  assert.equal(m.snapshot().text, ''); assert.equal(m.send('SEND'), false);
});
test('live transcript shows next to what was there (append mode)', () => {
  const m = D.machine({ mode: 'append', text: 'Fix the login.' });
  run(m, [['START'], ['GRANTED'], ['COMMIT', { text: 'Then run' }], ['PARTIAL', { text: 'the tests' }]]);
  const s = m.snapshot();
  assert.equal(s.base, 'Fix the login.'); assert.equal(s.live, 'Fix the login. Then run the tests');
  run(m, [['STOP'], ['FINAL', { text: 'the tests' }]]);
  assert.equal(m.snapshot().text, 'Fix the login. Then run the tests');
});
test('replace mode starts from empty, cancel brings the old text back', () => {
  const m = D.machine({ mode: 'replace', text: 'old draft' });
  run(m, [['START'], ['GRANTED'], ['PARTIAL', { text: 'new words' }]]);
  assert.equal(m.snapshot().live, 'new words');
  run(m, [['CANCEL']]);
  assert.equal(m.state, 'draft'); assert.equal(m.snapshot().text, 'old draft');
});
test('cancel works from permission, recording and finalizing', () => {
  for (const upTo of [['START'], ['START', 'GRANTED'], ['START', 'GRANTED', 'STOP']]) {
    const m = D.machine(); run(m, upTo.map(e => [e]));
    assert.equal(m.send('CANCEL'), true); assert.equal(m.state, 'idle');
  }
});
test('microphone denied → error, the old text stays', () => {
  const m = D.machine({ text: 'keep me' });
  run(m, [['START'], ['DENIED', { code: 'denied' }]]);
  assert.equal(m.state, 'error'); assert.equal(m.snapshot().error.code, 'denied'); assert.equal(m.snapshot().text, 'keep me');
});
test('interrupted (screen locked / app switched): words kept, the next take is appended even in replace mode', () => {
  const m = D.machine({ mode: 'replace' });
  run(m, [['START'], ['GRANTED'], ['COMMIT', { text: 'erster Teil' }], ['INTERRUPT', { reason: 'hidden' }], ['FINAL', { text: '' }]]);
  assert.equal(m.snapshot().text, 'Erster Teil'); assert.equal(m.snapshot().interrupted, 'hidden'); // the draft says why it stopped
  run(m, [['START']]); assert.equal(m.snapshot().interrupted, '');
  run(m, [['GRANTED'], ['STOP'], ['FINAL', { text: 'und zweiter Teil' }]]);
  assert.equal(m.snapshot().text, 'Erster Teil und zweiter Teil'); // mid-sentence: no capital
  m.setMode('append'); // (replace mode would rightly replace it)
  run(m, [['EDIT', { text: 'Erster Teil.' }], ['START'], ['GRANTED'], ['STOP'], ['FINAL', { text: 'dritter Satz' }]]);
  assert.equal(m.snapshot().text, 'Erster Teil. Dritter Satz'); // after a full stop: a capital
});
test('a final pass that comes back empty keeps the words shown live', () => {
  const m = D.machine();
  run(m, [['START'], ['GRANTED'], ['PARTIAL', { text: 'yeah do it' }], ['INTERRUPT', { reason: 'hidden' }], ['FINAL', { text: '' }]]);
  assert.equal(m.snapshot().text, 'Yeah do it');
});
test('a failure keeps every word heard so far', () => {
  const m = D.machine();
  run(m, [['START'], ['GRANTED'], ['COMMIT', { text: 'bis hier' }], ['PARTIAL', { text: 'und dann' }], ['FAIL', { code: 'network' }]]);
  assert.equal(m.state, 'error'); assert.equal(m.snapshot().text, 'Bis hier und dann');
  run(m, [['CANCEL']]); assert.equal(m.state, 'draft');
});
test('rewrite as a clear prompt can be undone', () => {
  const m = D.machine(); run(m, [['START'], ['GRANTED'], ['STOP'], ['FINAL', { text: 'mach mal die tests' }], ['REWRITTEN', { text: 'Run the tests.' }]]);
  assert.equal(m.snapshot().canUndo, true);
  run(m, [['UNDO']]); assert.equal(m.snapshot().text, 'Mach mal die tests');
  assert.equal(m.send('UNDO'), false);
});
test('events that do not fit the state are refused', () => {
  const m = D.machine();
  for (const e of ['STOP', 'FINAL', 'PARTIAL', 'GRANTED', 'UNDO']) assert.equal(m.send(e), false, e);
  run(m, [['START']]); assert.equal(m.send('START'), false); assert.equal(m.send('STOP'), false);
});

test('clean: fillers out, doubled words once, punctuation tidied', () => {
  assert.equal(D.clean('ähm also äh wir bauen , das das Login ähm neu .'), 'Also wir bauen, das Login neu.');
  assert.equal(D.clean('um so I think uh we should, um, fix it', 'en'), 'So I think we should, fix it');
});
test('clean: German "um" stays German', () => {
  assert.equal(D.clean('treffen um 5 Uhr', 'de'), 'Treffen um 5 Uhr');
});
test('clean: links, paths, files, flags and identifiers are untouched', () => {
  const t = 'ähm öffne src/app.js und  https://example.com/a,b?x=1 und C:\\Users\\me\\x.txt mit --dry-run für getUserMedia und my_var , ok';
  const c = D.clean(t);
  for (const k of ['src/app.js', 'https://example.com/a,b?x=1', 'C:\\Users\\me\\x.txt', '--dry-run', 'getUserMedia', 'my_var']) assert.ok(c.includes(k), k + ' in ' + c);
  assert.ok(!/ähm/.test(c));
});
test('merge: replace and append', () => {
  assert.equal(D.merge('a', 'b', 'replace'), 'b');
  assert.equal(D.merge('Fix it.', 'Then test', 'append'), 'Fix it. Then test');
  assert.equal(D.merge('line\n', 'next', 'append'), 'line\nnext');
  assert.equal(D.merge('', 'x', 'append'), 'x');
});
test('checkRewrite: a rewrite that changed a path or name is rejected', () => {
  const o = 'fix the bug in src/auth/login.ts where getToken returns null, see https://x.dev/issue/7';
  assert.equal(D.checkRewrite(o, 'In src/auth/login.ts, make getToken stop returning null (https://x.dev/issue/7).').ok, true);
  const bad = D.checkRewrite(o, 'Fix the bug in the login file where get_token returns null.');
  assert.equal(bad.ok, false); assert.ok(bad.lost.includes('src/auth/login.ts') && bad.lost.includes('getToken'));
});
