/* Start animation (styles and timeline: public/intro.css). Loaded first thing in <body>, so it covers the page before the first
   frame. Always 3 seconds; the only choice is on or off (Settings → General → Start and window, localStorage kiteBoot {on},
   on unless switched off). A reload in the same window and a window that comes back from the background sleep (?woke=1,
   desktop/main.js) skip it; ?intro or #intro shows it anyway. BFIntro.play() shows it again (the settings button). */
(function () {
  'use strict';
  const LEN = 3000;
  const read = () => { try { return JSON.parse(localStorage.getItem('kiteBoot') || '{}') || {}; } catch { return {}; } };
  const on = () => read().on !== false;
  const setOn = v => { try { localStorage.setItem('kiteBoot', JSON.stringify({ on: !!v })); } catch {} };

  // the logo of public/brand/kite-sail.svg, kite-wing.svg and kite-tail.svg in its three pieces; the tail is also a cursor
  const MARK = '<svg class="in-mark" viewBox="0 0 1000 1000" role="img" aria-label="Kite">'
    + '<path class="in-sail" d="M729.2 24.1Q757.3 20 741 43.2L258.3 732.6Q242 755.8 243 727.5L262.5 121Q263.4 92.7 291.5 88.5Z"/>'
    + '<path class="in-wing" d="M785.5 74.4Q801.8 51.2 807.5 79L896.7 512.3Q902.5 540.1 876.1 550.7L312.9 776.5Q286.6 787 302.8 763.8Z"/>'
    + '<path class="in-tail" d="M178.4 807.6Q185.7 797.2 196.1 804.5L256.6 846.8Q267 854.1 259.7 864.6L186.2 969.5Q178.9 980 168.4 972.7L108 930.4Q97.5 923.1 104.9 912.6Z"/></svg>';

  let cur = null;
  function play() {
    if (cur && cur.isConnected) return;
    cur = document.createElement('div'); cur.id = 'intro'; cur.setAttribute('aria-hidden', 'true');
    cur.innerHTML = MARK;
    (document.body || document.documentElement).appendChild(cur);
    const el = cur;
    setTimeout(() => { el.remove(); if (cur === el) cur = null; }, LEN + 50); // by the clock, so it can never stay on screen
  }
  window.BFIntro = { get on() { return on(); }, setOn, play, LEN };

  let seen = false; try { seen = sessionStorage.getItem('kiteIntroSeen') === '1'; sessionStorage.setItem('kiteIntroSeen', '1'); } catch {}
  const force = /[?&#]intro\b/.test(location.search + location.hash);
  if (force || (on() && !seen && !/[?&]woke=1\b/.test(location.search))) play();
})();
