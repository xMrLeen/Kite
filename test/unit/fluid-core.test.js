'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../../public/animations/fluid-core.js');

test('a spring starts at 0, overshoots a little and rests at 1', () => {
  const { pts, duration } = F.spring({ stiffness: 260, damping: 18 });
  assert.equal(pts[0], 0); assert.equal(pts[pts.length - 1], 1);
  assert.ok(Math.max(...pts) > 1.01, 'it overshoots'); assert.ok(Math.max(...pts) < 1.4, 'but not wildly');
  assert.ok(duration > 200 && duration < 1500, `rests in reasonable time (${duration} ms)`);
});

test('a heavily damped spring never overshoots', () => {
  const { pts } = F.spring({ stiffness: 100, damping: 40 });
  assert.ok(Math.max(...pts) <= 1.0001);
});

test('springEasing is a valid CSS linear() with rising stops from 0 % to 100 %', () => {
  const { easing, duration } = F.springEasing({ stiffness: 170, damping: 14 }, 30);
  assert.match(easing, /^linear\(0, .* 1 100%\)$/);
  const stops = easing.slice(7, -1).split(', ').slice(1).map(s => parseFloat(s.split(' ')[1]));
  for (let i = 1; i < stops.length; i++) assert.ok(stops[i] > stops[i - 1], 'positions rise');
  assert.ok(stops.length <= 32);
  assert.ok(duration > 0);
});

test('goo keyframes start and end exactly on the rects', () => {
  const from = { x: 3, y: 3, w: 40, h: 28 }, to = { x: 120, y: 3, w: 60, h: 28 };
  const { frames, duration } = F.gooFrames(from, to);
  assert.ok(duration > 100);
  assert.equal(frames[0].transform, 'translate(3px,3px)'); assert.equal(frames[0].width, '40px'); assert.equal(frames[0].height, '28px');
  const last = frames[frames.length - 1];
  assert.equal(last.transform, 'translate(120px,3px)'); assert.equal(last.width, '60px'); assert.equal(last.height, '28px');
});

test('on the way the thumb stretches and gets thinner, never thicker', () => {
  const from = { x: 0, y: 0, w: 40, h: 28 }, to = { x: 200, y: 0, w: 40, h: 28 };
  const { frames } = F.gooFrames(from, to);
  const ws = frames.map(f => parseFloat(f.width)), hs = frames.map(f => parseFloat(f.height));
  assert.ok(Math.max(...ws) > 60, 'it stretches like a drop');
  assert.ok(Math.min(...hs) < 28 && Math.min(...hs) >= 28 * 0.78, 'thinner while long, within limits');
  assert.ok(Math.max(...hs) <= 28.001);
});

test('moving left, the left edge leads', () => {
  const from = { x: 200, y: 0, w: 40, h: 28 }, to = { x: 0, y: 0, w: 40, h: 28 };
  const { frames } = F.gooFrames(from, to);
  const f = frames[3], x = parseFloat(/translate\(([-\d.]+)px/.exec(f.transform)[1]), w = parseFloat(f.width);
  const leftMoved = 200 - x, rightMoved = 240 - (x + w);
  assert.ok(leftMoved > 20, 'the left edge already moved on');
  assert.ok(leftMoved > rightMoved * 1.3, `the right edge hangs back (${leftMoved.toFixed(1)} vs ${rightMoved.toFixed(1)})`);
});

test('rounded rect distance: inside negative, on the edge 0, normals point out', () => {
  assert.ok(F.roundRect(50, 50, 100, 100, 10).d < 0);
  const e = F.roundRect(100, 50, 100, 100, 10); assert.ok(Math.abs(e.d) < 1e-9); assert.equal(e.nx, 1); assert.equal(e.ny, 0);
  const c = F.roundRect(99, 99, 100, 100, 20); assert.ok(c.nx > 0 && c.ny > 0);
});

test('refraction map: flat middle, pulled-in rim, nothing outside the corner', () => {
  const m = F.refractMap(120, 80, 20, 16);
  const px = (x, y) => { const i = (y * m.w + x) * 4; return [m.data[i], m.data[i + 1], m.data[i + 2], m.data[i + 3]]; };
  assert.deepEqual(px(60, 40), [128, 128, 128, 255], 'middle does not move');
  const left = px(0, 40); assert.ok(left[0] > 200 && left[1] === 128, 'at the left rim the backdrop is pulled from the right (inwards)');
  const right = px(119, 40); assert.ok(right[0] < 60, 'at the right rim from the left');
  const top = px(60, 0); assert.ok(top[1] > 200 && top[0] === 128, 'at the top from below');
  assert.deepEqual(px(0, 0), [128, 128, 128, 255], 'the very corner is outside the rounded glass');
  assert.equal(m.data.length, 120 * 80 * 4);
});

test('the fast path for the middle gives the same map as the full geometry', () => {
  const w = 90, h = 70, r = 24, b = 12, m = F.refractMap(w, h, r, b);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = F.roundRect(x + 0.5, y + 0.5, w, h, r), inside = -s.d;
    if (inside >= b) { const i = (y * w + x) * 4; assert.equal(m.data[i], 128); assert.equal(m.data[i + 1], 128); }
  }
});
