/* Chorus Lyrics on the desktop (public/lyrics-float.html in the window of lib/desktop-lyrics.js). Runs an engine of its own
   (public/lyrics-core.js), so it goes on while the Chorus window sleeps. A free object, like the bomb timers: the window lets the
   mouse through everywhere except over the words' box, its corner and the button row, which show while the mouse is near.
   Grab the box to move it anywhere (any screen); pull the corner to scale it (the window grows with it, lib/desktop-lyrics.js). */
'use strict';
(() => {
  const L = window.ChorusLyrics, C = window.chorusLyricsWin;
  if (!L || !C) return;
  let P = L.prefs(), over = false, near = false, held = false; // held: being dragged or scaled
  const el = document.createElement('div'); document.body.append(el);
  const V = L.view(el, { where: 'desktop', onAct });
  const E = L.engine({ onState: st => V.show(st) });
  const reel = el.querySelector('.lyr-reel'), tools = el.querySelector('.lyr-tools'), corner = el.querySelector('.lyr-size');
  if (!C.scale) corner.remove(); // the app is older than this page (until Chorus restarts once): moving works, scaling not yet
  let fs = L.fsOf(P);
  function look(p) {
    if (p) { const { demo, ...rest } = p; P = { ...P, ...rest }; }
    fs = L.fsOf(P); el.style.setProperty('--ls', fs + 'px'); el.classList.toggle('plate', P.plate !== false);
    align(); V.place();
    if (p && p.demo) V.demo();
  }
  function align() { // left, middle or right of its screen sets the alignment
    const s = window.screen, left = typeof s.availLeft === 'number' ? s.availLeft : 0, w = s.availWidth || s.width || 1;
    const c = (window.screenX + window.innerWidth / 2 - left) / w;
    const a = c < 0.38 ? 'left' : c > 0.62 ? 'right' : 'center';
    if (el.dataset.align !== a) { el.dataset.align = a; V.place(); }
  }
  C.onPrefs(p => look(p));
  look();
  E.start();

  function onAct(a, e) {
    if (a === 'grip') return drag(e);
    if (a === 'size') return scale(e);
    if (a === 'earlier') return E.nudge(250);
    if (a === 'later') return E.nudge(-250);
    if (a === 'where') { L.savePrefs({ where: 'app' }); return C.act('app'); }  // kept here too: the Chorus window may be asleep
    if (a === 'off') { L.savePrefs({ on: false }); return C.act('off'); }
  }
  const catchMouse = on => { if (on !== over) { over = on; C.mouse(on); } };
  const setNear = v => { if (v !== near) { near = v; el.classList.toggle('near', v); } };
  const inside = (r, x, y, m = 0) => x >= r.left - m && x <= r.right + m && y >= r.top - m && y <= r.bottom + m;
  document.addEventListener('mousemove', e => {
    if (held) return;
    const shown = el.classList.contains('on') || el.classList.contains('noted');
    const b = reel.getBoundingClientRect(), x = e.clientX, y = e.clientY;
    const isNear = shown && x > b.left - 12 && x < b.right + 12 && y > b.top - 46 && y < b.bottom + 12;
    setNear(isNear);
    // the box, its corner and the buttons catch the mouse; the gaps around them let it through to the program behind
    catchMouse(isNear && (inside(b, x, y) || inside(tools.getBoundingClientRect(), x, y) || (corner.isConnected && inside(corner.getBoundingClientRect(), x, y, 2))));
  });
  document.addEventListener('mouseleave', () => { if (!held) { setNear(false); catchMouse(false); } });
  // the pointer stays with the element that was grabbed until it is let go, even outside the window
  function hold(g, e, cls, mv, done) {
    held = true; el.classList.add(cls);
    try { g.setPointerCapture(e.pointerId); } catch {}
    const up = () => {
      g.removeEventListener('pointermove', mv); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up);
      held = false; el.classList.remove(cls); done();
    };
    g.addEventListener('pointermove', mv); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
  }
  function drag(e) { // grab the box: move it anywhere, onto another screen too
    const ox = e.screenX - window.screenX, oy = e.screenY - window.screenY, sx = e.screenX, sy = e.screenY; // where in the window it was grabbed
    let moved = false;
    hold(reel, e, 'drag', ev => {
      if (!moved && Math.abs(ev.screenX - sx) + Math.abs(ev.screenY - sy) < 3) return;
      moved = true; C.move(ev.screenX - ox, ev.screenY - oy);
    }, () => { if (moved) { C.act('moved'); setTimeout(align, 60); } });
  }
  function scale(e) { // pull the corner: the words get bigger or smaller, the box and the window with them
    if (!C.scale) return;
    const sx = e.screenX, sy = e.screenY, fs0 = fs, side = el.dataset.align || 'right';
    const kx = side === 'right' ? -1 : side === 'center' ? 2 : 1; // the corner is on the left when it sits on the right; in the middle both sides grow
    hold(corner, e, 'sizing', ev => {
      const byX = kx * (ev.screenX - sx) / 22, byY = (ev.screenY - sy) / 3.3; // the box is 22 × 3.3 font sizes (lib/desktop-lyrics.js)
      const n = Math.max(L.FS_MIN, Math.min(L.FS_MAX, Math.round(fs0 + (Math.abs(byX) > Math.abs(byY) ? byX : byY))));
      if (n === fs) return;
      fs = n; el.style.setProperty('--ls', fs + 'px'); C.scale(fs, side);
    }, () => { P = L.savePrefs({ fs }); C.act('moved'); setTimeout(() => { align(); V.place(); }, 80); });
  }
  window.addEventListener('resize', () => { align(); V.place(); });
})();
