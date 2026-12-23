'use strict';
/* Chorus hearing itself (lib/call.js echoOf). The first real Element call (2026-11-13) came back with the question as the "answer":
   the phone sent Chorus's voice back. Echo is dropped; an answer that repeats a few words of the question is not. */
const test = require('node:test'), assert = require('node:assert');
const { echoOf } = require('../../lib/call.js')._words;
const Q = 'Hallo, hier ist Chorus. Claude Code fragt: Zweiter Testanruf über Element. Wenn du mich hörst, sag kurz, wie die Verbindung klingt.';
const Q2 = 'Hallo, hier ist Chorus. Claude Code fragt: Die Tests laufen durch. Soll ich die Version jetzt veröffentlichen?';

test('its own words coming back are echo, also as the speech model mangles them', () => {
  assert.ok(echoOf('Hier ist Korus Close. Wenn du mich hörst, sag kurz, wie die Verbindung klingt.', [Q]));
  assert.ok(echoOf('wenn du mich hörst sag kurz wie die verbindung', [Q]));
  assert.ok(echoOf('Okay, ich sage Claude Code: Ja, mach das. Tschüss!', ['Okay, ich sage Claude Code: Ja, mach das. Tschüss!']));
  assert.ok(echoOf('die Verbindung klingt', [Q]), 'a short piece, every word said');
});
test('answers are not echo, even when they repeat words of the question', () => {
  for (const a of ['Ja.', 'Ja, mach das.', 'Klingt gut, ich höre dich klar.', 'Ja, veröffentliche die Version jetzt.', 'Ja, die Tests laufen durch.', 'Nein, warte bis morgen, die Tests laufen noch.', 'Die Verbindung klingt etwas blechern, aber ich verstehe dich.'])
    assert.ok(!echoOf(a, [Q, Q2]), a);
  assert.ok(!echoOf('Hier ist Korus Close. Wenn du mich hörst, sag kurz, wie die Verbindung klingt.', []), 'nothing said: no echo');
});
