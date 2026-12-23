'use strict';
/* What Chorus takes for "say that again", for a greeting and for goodbye when an agent phones you (lib/call.js, relay calls).
   Fixed here because the spoken tests depend on how a synthetic voice is transcribed that day ("Wie bitte?" came back as
   "We bitte.", "Be bitter." and "We better."). */
const test = require('node:test'), assert = require('node:assert');
const { REPEAT, GREET, BYE, NOISE } = require('../../lib/call.js')._words;

test('say it again: "Wie bitte?" in the ways the speech model writes it', () => {
  for (const t of ['Wie bitte?', 'wie bitte', 'We bitte.', 'Be bitter.', 'We better.', 'Was?', 'Nochmal', 'Noch mal.', 'Wiederholen', 'Bitte wiederholen.', 'What?', 'Repeat that.', 'Say that again', 'Pardon?'])
    assert.ok(REPEAT.test(t), t);
});
test('an answer is not a request to repeat', () => {
  for (const t of ['Ja bitte.', 'Nein bitte nicht', 'Ok bitte', 'Ja.', 'Nein.', 'Ja, mach das.', 'Mach das nochmal von vorne.', 'Wiederhole den Test bitte nicht, veröffentliche direkt.', 'We better wait until tomorrow.', 'Was denkst du?'])
    assert.ok(!REPEAT.test(t), t);
});
test('a greeting on picking up is no answer', () => {
  for (const t of ['Hallo?', 'Hello?', 'Hallo, hallo?', 'Hi', 'Hey!', 'Ja hallo?', 'Wer ist da?', 'Guten Tag.', 'Moin'])
    assert.ok(GREET.test(t), t);
  for (const t of ['Ja.', 'Hallo, ja mach das.', 'Hi, yes go ahead.', 'Nein.', 'Hey, warte noch bis morgen.'])
    assert.ok(!GREET.test(t), t);
});
test('goodbye hangs up, and a bare "Ja" is noise only outside an agent call', () => {
  for (const t of ['Tschüss', 'Leg auf.', 'Bye bye', 'Das wars.']) assert.ok(BYE.test(t), t);
  assert.ok(NOISE.test('Ja.')); assert.ok(NOISE.test('Mhm')); assert.ok(!NOISE.test('Ja, mach das.'));
});
