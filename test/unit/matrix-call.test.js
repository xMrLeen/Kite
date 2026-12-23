'use strict';
/* Chorus calls your phone through Matrix (lib/matrix-call.js): the events Element needs to ring. Element X rings only when the room
   has a call (an active org.matrix.msc3401.call.member) and an rtc.notification of type "ring" arrives; Element Call then matches
   Chorus's LiveKit participant "<user>:<device>" against the membership. The whole flow (real LiveKit server, fake homeserver,
   a phone that answers and speaks) was tested end to end on 2026-11-13; this keeps the event shapes from drifting. */
const test = require('node:test'), assert = require('node:assert');
const { to48k, membership, ringContent, stateKeyOf, validUser, RING_MS } = require('../../lib/matrix-call.js')._parts;

test('membership: the legacy state event matrix-js-sdk sends without sticky events', () => {
  const m = membership({ user: '@chorus:matrix.org', device: 'DEV', service: 'https://livekit-jwt.call.matrix.org', room: '!r:matrix.org' });
  assert.equal(m.application, 'm.call'); assert.equal(m.call_id, ''); assert.equal(m.scope, 'm.room');
  assert.equal(m.device_id, 'DEV'); assert.equal(m.membershipID, '@chorus:matrix.org:DEV');
  assert.deepEqual(m.focus_active, { type: 'livekit', focus_selection: 'multi_sfu' });
  assert.deepEqual(m.foci_preferred, [{ type: 'livekit', livekit_service_url: 'https://livekit-jwt.call.matrix.org', livekit_alias: '!r:matrix.org' }]);
  assert.equal(m['m.call.intent'], 'audio'); assert.ok(m.expires > 0); assert.equal('created_ts' in m, false);
  assert.equal(stateKeyOf('@chorus:matrix.org', 'DEV'), '_@chorus:matrix.org_DEV_m.call');
});
test('ring: an rtc.notification that names you, refers to the membership and lives 90 s', () => {
  const r = ringContent({ memberEvent: '$m', user: '@me:matrix.org', now: 1000 });
  assert.equal(r.notification_type, 'ring'); assert.equal(r['m.call.intent'], 'audio');
  assert.deepEqual(r['m.relates_to'], { event_id: '$m', rel_type: 'm.reference' });
  assert.deepEqual(r['m.mentions'], { user_ids: ['@me:matrix.org'], room: true });
  assert.equal(r.sender_ts, 1000); assert.equal(r.lifetime, RING_MS); assert.ok(RING_MS <= 120000, 'Element caps the lifetime at 2 minutes');
  assert.equal(r.slot_id, 'm.call#ROOM'); assert.equal(r.msc4354_sticky_key, 'm.call#ROOM');
});
test('Matrix accounts: what counts as one', () => {
  for (const u of ['@me:matrix.org', '@chorus-calls-4k7:matrix.org', '@a.b_c=d/e:example.com:8448']) assert.ok(validUser(u), u);
  for (const u of ['me', 'me:matrix.org', '@me', '@me matrix.org', '', null]) assert.ok(!validUser(u), String(u));
});
test('speech goes out at 48 kHz: length and values survive the resampling', () => {
  const pcm = Buffer.alloc(24000 * 2); for (let i = 0; i < 24000; i++) pcm.writeInt16LE(Math.round(Math.sin(i / 10) * 10000), i * 2);
  const out = to48k(pcm, 24000);
  assert.equal(out.length, 48000);
  assert.ok(Math.abs(out[200] - pcm.readInt16LE(200)) < 600, 'every other sample is the original one');
  assert.equal(to48k(Buffer.alloc(0), 44100).length, 0);
});
