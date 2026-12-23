/* The live clock (public/clock.css): time + short date at the right end of the open view's top bar, in the system's timezone.
   One element, moved into whichever view is active ; a view without one gets it in the top right corner.
   Click it for 12h/24h and seconds on/off; the choice is kept in localStorage.chorusClock. */
(function () {
  'use strict';
  const KEY = 'chorusClock';
  let pref = { h12: false, sec: true };
  try { Object.assign(pref, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ h12: !!pref.h12, sec: !!pref.sec })); } catch (e) {} };

  const wrap = document.createElement('div'); wrap.className = 'ch-clock';
  const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'ch-clock-btn';
  btn.setAttribute('aria-haspopup', 'menu'); btn.setAttribute('aria-expanded', 'false'); btn.title = 'Clock: click for 12h/24h and seconds';
  const timeEl = document.createElement('time'); timeEl.className = 'ch-clock-time';
  const dateEl = document.createElement('span'); dateEl.className = 'ch-clock-date';
  btn.append(timeEl, dateEl);

  const menu = document.createElement('div'); menu.className = 'ch-clock-menu'; menu.setAttribute('role', 'menu'); menu.hidden = true;
  function item(label, get, set) {
    const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'menuitemcheckbox');
    b.innerHTML = '<span></span><i aria-hidden="true"></i>'; b.firstChild.textContent = label;
    b.sync = () => b.setAttribute('aria-checked', String(!!get()));
    b.onclick = e => { e.stopPropagation(); set(!get()); save(); b.sync(); tick(); };
    menu.append(b); return b;
  }
  const items = [
    item('12-hour time', () => pref.h12, v => { pref.h12 = v; }),
    item('Show seconds', () => pref.sec, v => { pref.sec = v; })];
  wrap.append(btn, menu);

  function open(v) {
    menu.hidden = !v; btn.setAttribute('aria-expanded', String(v));
    if (v) { items.forEach(i => i.sync()); items[0].focus(); }
  }
  btn.onclick = e => { e.stopPropagation(); open(menu.hidden); };
  document.addEventListener('click', e => { if (!menu.hidden && !wrap.contains(e.target)) open(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) { open(false); btn.focus(); } });

  // the time: Intl in the system's timezone; 24h shows 09:05:07, 12h shows 9:05:07 PM
  let fmtKey = '', fmt, dfmt;
  function formats() {
    const k = (pref.h12 ? 1 : 0) + '' + (pref.sec ? 1 : 0); if (k === fmtKey) return; fmtKey = k;
    fmt = new Intl.DateTimeFormat(undefined, { hour: pref.h12 ? 'numeric' : '2-digit', minute: '2-digit', second: pref.sec ? '2-digit' : undefined, hourCycle: pref.h12 ? 'h12' : 'h23' });
    dfmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  }
  let timer = 0;
  function tick() {
    clearTimeout(timer); formats();
    const now = new Date(), t = fmt.format(now), d = dfmt.format(now);
    if (timeEl.textContent !== t) timeEl.textContent = t;
    if (dateEl.textContent !== d) dateEl.textContent = d;
    timeEl.dateTime = now.toISOString();
    btn.setAttribute('aria-label', 'Time ' + t + ', ' + d + '. Clock settings');
    timer = setTimeout(tick, 1000 - now.getMilliseconds() + 5); // on the second, so it never skips or lags
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  addEventListener('storage', e => { // changed in another Chorus window: follow it
    if (e.key !== KEY) return; try { Object.assign(pref, JSON.parse(e.newValue || '{}')); } catch (x) {} items.forEach(i => i.sync()); tick(); });

  // where it lives: the end of the active view's top bar
  const main = document.querySelector('#app>.main'); if (!main) return;
  function place() {
    const v = main.querySelector(':scope>.view.active'), tb = v && v.querySelector(':scope>.topbar');
    const host = tb || main, float = !tb;
    if (wrap.parentNode !== host) { open(false); host.append(wrap); }
    if (wrap.classList.contains('ch-clock-float') !== float) wrap.classList.toggle('ch-clock-float', float);
  }
  // views switch by their class; a view (Agents) or its top bar can be added later. Only the views themselves are watched,
  // not their insides, so terminals and animations do not wake this up.
  const watched = new WeakSet();
  const viewObs = new MutationObserver(place);
  function watch() {
    for (const v of main.querySelectorAll(':scope>.view')) if (!watched.has(v)) { watched.add(v); viewObs.observe(v, { attributes: true, attributeFilter: ['class'], childList: true }); }
    place();
  }
  new MutationObserver(watch).observe(main, { childList: true });
  watch(); tick();
})();
