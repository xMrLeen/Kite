/* The desktop window (desktop/main.js). In a browser, or with a desktop app from before this existed, this file does nothing.
   - Chorus starts in real full screen, every time. F11 switches to a window and back; so do the command palette (Ctrl+K) and the tray
     menu, where "start in full screen" can also be switched off (and in Settings → General → Look and motion, public/motion.js).
   - In the tray or minimised, the page is never throttled (agents' pages and "Hey Chorus" live in it), so it could not tell that nobody
     looks. The app says so now, and document.hidden / visibilitychange behave as in a browser tab that is not in front: what only
     draws or polls (music card, dashboards, wallpaper, animations) stops, and the helper processes behind it end.
   - window.chorusBusy(): a call or a dictation runs, so "save memory in the background" must not unload the page now. */
(function () {
  'use strict';
  const D = window.chorusDesktop; if (!D) return;
  const de = /^de\b/i.test((() => { try { return localStorage.chorusLang || navigator.language || ''; } catch { return navigator.language || ''; } })());
  const t = (d, e) => de ? d : e;

  // ── nobody looks ──
  if (D.onWindow) {
    let away = false;
    const hid = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden'), vis = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
    try {
      Object.defineProperty(document, 'hidden', { configurable: true, get() { return away || (hid ? hid.get.call(document) : false); } });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get() { return away ? 'hidden' : (vis ? vis.get.call(document) : 'visible'); } });
    } catch {}
    D.onWindow(v => {
      const was = away; away = !!(v && v.hidden);
      document.documentElement.classList.toggle('bg', away); // public/motion.css pauses every animation
      if (was !== away) document.dispatchEvent(new Event('visibilitychange'));
    });
  }
  window.chorusBusy = () => {
    try {
      if (window.BFCall && BFCall.state && BFCall.state.call) return true;
      if (window.BFv2 && BFv2.V && BFv2.V.on) return true;
      if (document.querySelector('#v4Voice.on, .dc-panel:not([hidden])')) return true;
    } catch {}
    return false;
  };

  // ── full screen ──
  if (!D.fullscreen) return;
  let F = null; // { on, atStart }
  const set = v => { if (!v) return; F = v; document.documentElement.classList.toggle('fs', !!v.on); };
  function hint() { // the first three times: how to get out, since full screen has no title bar
    if (!F || !F.on) return;
    let n = 0; try { n = +localStorage.chorusFsHint || 0; } catch {}
    if (n >= 3) return; try { localStorage.chorusFsHint = String(n + 1); } catch {}
    const wait = () => { // after the start animation, whatever its length
      if (document.getElementById('boot')) return setTimeout(wait, 400);
      if (F && F.on && typeof toast === 'function') toast(t('Vollbild · F11 wechselt zum Fenster', 'Full screen · F11 switches to a window'));
    };
    setTimeout(wait, 1200);
  }
  D.fullscreen({}).then(v => { set(v); hint(); });
  if (D.onFullscreen) D.onFullscreen(set);
  const prev = window.BFPaletteExtra;
  window.BFPaletteExtra = () => [...(typeof prev === 'function' ? prev() : []), ...(F ? [
    { g: 'Actions', label: F.on ? t('Vollbild verlassen', 'Leave full screen') : t('Vollbild', 'Full screen'), hint: 'F11', run: () => D.fullscreen({ toggle: true }).then(set) },
    { g: 'Actions', label: F.atStart ? t('Nicht mehr im Vollbild starten', 'Do not start in full screen any more') : t('Immer im Vollbild starten', 'Always start in full screen'), run: () => D.fullscreen({ atStart: !F.atStart }).then(set) },
  ] : [])];
})();
