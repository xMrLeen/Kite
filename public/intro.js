/* Start animation (styles and timeline: public/intro.css). Loaded first thing in <body>, so it covers the page before the first
   frame. Always 3 seconds; the only choice is on or off (Settings → General → Start and window, localStorage chorusBoot {on},
   on unless switched off). A reload in the same window and a window that comes back from the background sleep (?woke=1,
   desktop/main.js) skip it; ?intro or #intro shows it anyway. BFIntro.play() shows it again (the settings button). */
(function () {
  'use strict';
  const LEN = 3000;
  const read = () => { try { return JSON.parse(localStorage.getItem('chorusBoot') || '{}') || {}; } catch { return {}; } };
  const on = () => read().on !== false;
  const setOn = v => { try { localStorage.setItem('chorusBoot', JSON.stringify({ on: !!v })); } catch {} };

  // the logo of public/brand/c.svg, c-gt.svg and c-bar.svg in its three pieces: the C, the prompt ">" and the cursor "|"
  const MARK = '<svg class="in-mark" viewBox="260 112 678 704" role="img" aria-label="Chorus">'
    + '<path class="in-c" d="M538 120H910Q930 120 930 140V258Q930 278 910 278H535A130 132 0 0 0 405 410V530A130 130 0 0 0 535 660H910Q930 660 930 680V788Q930 808 910 808H538A270 270 0 0 1 268 538V390A270 270 0 0 1 538 120Z"/>'
    + '<path class="in-gt" d="M498 368Q498 357 508 362L647 451Q661 465 647 479L508 575Q498 581 498 570V525L584 469L498 413Z"/>'
    + '<path class="in-bar" d="M733 354Q733 352 735 352H776Q778 352 778 354V585Q778 587 776 587H735Q733 587 733 585Z"/></svg>';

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

  let seen = false; try { seen = sessionStorage.getItem('chorusIntroSeen') === '1'; sessionStorage.setItem('chorusIntroSeen', '1'); } catch {}
  const force = /[?&#]intro\b/.test(location.search + location.hash);
  if (force || (on() && !seen && !/[?&]woke=1\b/.test(location.search))) play();
})();
