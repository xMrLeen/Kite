/* A bomb timer on the desktop (public/bomb-float.html in a window of lib/desktop-bombs.js). The Chorus window keeps the time and plays
   the bang; this shows the bomb and sends its clicks back. The window lets the mouse through except over the bomb itself. */
'use strict';
(() => {
  const A = window.BombArt, C = window.chorusBomb;
  if (!A || !C) return;
  const tools = [['pause', 'Hold the fuse'], ['more', '5 more minutes'], ['done', 'Mark the task done'], ['in', 'Back into Chorus'], ['x', 'Stop and remove']];
  let b = null, el = null, P = null, over = false, dragging = false, hideT = 0;
  const paint = () => { if (b) A.draw(el, P, b, 'Drag to move · double-click: open Chorus'); };
  C.onState(s => {
    if (!el) { ({ el, P } = A.build(s, tools)); document.body.append(el); wire(); }
    const was = b && b.state; b = s;
    if (s.state === 'boom' && was && was !== 'boom' && Date.now() - (s.boomAt || 0) < 3000) A.blast(el);
    paint();
  });
  setInterval(paint, 250);
  const catchMouse = on => { if (on !== over) { over = on; C.mouse(on); } };
  const open = on => { clearTimeout(hideT); if (on) el.classList.add('open'); else hideT = setTimeout(() => el.classList.remove('open'), 450); };
  function wire() {
    document.addEventListener('mousemove', e => { if (dragging) return; const hit = !!e.target.closest('.bm-hit'); catchMouse(hit); open(hit); });
    document.addEventListener('mouseleave', () => { if (!dragging) { catchMouse(false); open(false); } });
    el.addEventListener('click', e => { const a = e.target.closest('[data-a]'); if (a) C.act(a.dataset.a); });
    el.addEventListener('dblclick', e => { if (!e.target.closest('button')) C.act('show'); });
    el.addEventListener('pointerdown', e => {
      if (e.button || e.target.closest('button')) return;
      const ox = e.screenX - window.screenX, oy = e.screenY - window.screenY; // where in the window it was grabbed
      let moved = false; dragging = true;
      try { el.setPointerCapture(e.pointerId); } catch {}
      const mv = ev => {
        if (!moved && Math.abs(ev.screenX - e.screenX) + Math.abs(ev.screenY - e.screenY) < 3) return;
        moved = true; el.classList.add('drag'); C.move(ev.screenX - ox, ev.screenY - oy);
      };
      const up = () => {
        el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
        el.classList.remove('drag'); dragging = false; if (moved) C.act('moved');
      };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    });
  }
})();
