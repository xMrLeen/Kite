'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const N = require('../../public/net-core.js');

test('backoff: 0.5 s doubling to the 8 s cap', () => {
  const b = N.backoff({ rand: () => 0.5 }); // no jitter at the midpoint
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(() => b.next()), [500, 1000, 2000, 4000, 8000, 8000, 8000]);
  b.reset(); assert.equal(b.next(), 500);
});
test('backoff: jitter stays inside ±30 % and never above the cap', () => {
  for (const r of [0, 0.01, 0.99, 1]) {
    const b = N.backoff({ rand: () => r });
    for (let i = 0; i < 12; i++) { const d = b.next(), raw = Math.min(8000, 500 * 2 ** i); assert.ok(d <= 8000 && d >= raw * 0.7 - 1 && d <= raw * 1.3 + 1, `r=${r} i=${i} d=${d}`); }
  }
});
test('backoff: real randomness spreads the retries (no thundering herd)', () => {
  const ds = new Set(); for (let i = 0; i < 20; i++) ds.add(N.backoff().next());
  assert.ok(ds.size > 5);
});

test('stream: duplicates are dropped, overlaps cut, gaps reported', () => {
  const s = N.stream();
  assert.equal(s.accept('a', 'hello', 5), 'hello');
  assert.equal(s.accept('a', 'hello', 5), '');        // same chunk again (resent after reconnect)
  assert.equal(s.accept('a', 'lo wor', 9), ' wor');   // bytes 3..9, 3..5 already here: only the new part
  assert.equal(s.accept('a', 'ld', 11), 'ld');
  assert.equal(s.accept('a', 'xyz', 20), null);       // 11..17 missing → full replay
  assert.equal(s.get('a'), 11);
  assert.equal(s.accept('b', 'x', undefined), 'x');   // old server without offsets
});
test('stream: since() is what a reconnect asks to continue from', () => {
  const s = N.stream(); s.accept('a', 'abc', 3); s.accept('b', 'de', 2); s.accept('a', 'd', 4);
  assert.deepEqual(s.since(), { a: 4, b: 2 });
});

test('seen: remembers ids, forgets the oldest past its limit', () => {
  const s = N.seen(3);
  assert.equal(s.add('1'), true); assert.equal(s.add('1'), false);
  s.add('2'); s.add('3'); s.add('4');
  assert.equal(s.has('1'), false); assert.equal(s.has('4'), true); assert.equal(s.size, 3);
});

function clock() { let t = 0; return { now: () => t, go: ms => { t += ms; } }; }

test('outbox: offline messages wait and go out once, in order, when back online', () => {
  const c = clock(), o = N.outbox({ now: c.now }), wire = [];
  o.add('t1', 'first'); o.add('t1', 'second');
  assert.equal(o.flush(() => false), 0); // offline: nothing leaves, nothing is lost
  assert.deepEqual(o.items.map(x => x.state), ['queued', 'queued']);
  assert.equal(o.flush(it => { wire.push(it.text); return true; }), 2);
  assert.deepEqual(wire, ['first', 'second']);
  assert.equal(o.flush(it => { wire.push(it.text); return true; }), 0); // in flight: not sent twice
  o.items.forEach(it => o.ack(it.mid));
  assert.deepEqual(o.items.map(x => x.state), ['sent', 'sent']);
});
test('outbox: no ack → resent with the SAME id, failed after 3 tries, retry works', () => {
  const c = clock(), o = N.outbox({ now: c.now, ackTimeout: 1000 }), mids = [];
  const it = o.add('t1', 'x');
  for (let i = 0; i < 3; i++) { o.flush(m => { mids.push(m.mid); return true; }); c.go(1000); o.tick(); }
  assert.deepEqual(new Set(mids), new Set([it.mid])); // the server dedupes on this id
  assert.equal(o.items[0].state, 'failed');
  assert.equal(o.retry(it.mid), true); assert.equal(o.items[0].state, 'queued');
});
test('outbox: a dropped connection puts in-flight messages back in the queue', () => {
  const o = N.outbox(); o.add('t', 'a'); o.flush(() => true);
  assert.equal(o.items[0].state, 'sending');
  o.requeue(); assert.equal(o.items[0].state, 'queued');
});
test('outbox: survives a reload (localStorage) without losing or doubling', () => {
  const o = N.outbox(); o.add('t', 'a'); o.add('t', 'b'); o.flush(it => it.text === 'a'); // a in flight, b waiting
  const saved = JSON.parse(JSON.stringify(o.toJSON()));
  const o2 = N.outbox(); o2.load(saved);
  assert.deepEqual(o2.items.map(x => [x.text, x.state]), [['a', 'queued'], ['b', 'queued']]);
  assert.equal(o2.items[0].mid, o.items[0].mid); // same id → the server drops it if it already wrote it
});
test('outbox: held messages (agent busy) are editable chips, released one at a time', () => {
  const o = N.outbox(); const a = o.add('t', 'one', { hold: true }); o.add('t', 'two', { hold: true });
  assert.equal(o.flush(() => true), 0);
  assert.equal(o.edit(a.mid, 'one!'), true);
  assert.equal(o.release('t'), true);
  assert.deepEqual(o.items.map(x => [x.text, x.state]), [['one!', 'queued'], ['two', 'held']]);
  o.flush(() => true); assert.equal(o.edit(a.mid, 'too late'), false); // already on its way
});
test('outbox: a rejected message is marked failed with its reason', () => {
  const o = N.outbox(); const a = o.add('t', 'x'); o.flush(() => true); o.ack(a.mid, false, 'terminal closed');
  assert.equal(o.items[0].state, 'failed'); assert.equal(o.items[0].error, 'terminal closed');
});
test('outbox: sent messages drop out of the list after a while', () => {
  const c = clock(), o = N.outbox({ now: c.now }); const a = o.add('t', 'x'); o.flush(() => true); o.ack(a.mid);
  c.go(16000); o.tick(); assert.equal(o.items.length, 0);
});
