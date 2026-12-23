/* Start and window (Settings → General).
   - The animations are fixed as they are: the interface animations (public/motion.css, html.fx) and the slow breathing in the
     background (public/breathe.css) are always on, with no switch; only a system asking for less motion tones them down.
   - Start animation (public/intro.js): on or off, always 3 seconds, and a button that plays it now.
   - In the desktop app also: start in full screen, and "save memory in the background" (desktop/main.js). */
(function () {
  'use strict';
  const doc = document.documentElement, D = window.chorusDesktop || null;
  const de = /^de\b/i.test((() => { try { return localStorage.chorusLang || navigator.language || ''; } catch { return navigator.language || ''; } })());
  const t = (d, e) => de ? d : e;
  doc.classList.add('fx'); doc.classList.remove('calm');
  // what the removed switches kept on this device (animations off, background animations off, fluid motion, glass rim)
  for (const k of ['chorusFx', 'bfCalm', 'bfGoo', 'bfGlassRefract']) { try { localStorage.removeItem(k); } catch {} }

  let desk = { fs: null, bg: null }; // what the desktop app says: { on, atStart }, { sleep, asleep, after }
  function settings() {
    const wrap = document.querySelector('#view-settings .wrap');
    if (!wrap || document.getElementById('lmPanel')) return;
    const tg = (id, title, sub) => `<label class="toggle"><input type="checkbox" id="${id}"><span class="track"></span><span><b>${title}</b><br><span class="muted sm">${sub}</span></span></label>`;
    const panel = document.createElement('div'); panel.className = 'panel'; panel.id = 'lmPanel';
    panel.innerHTML = `<h3>${t('Start und Fenster', 'Start and window')}</h3>
      ${tg('lmIntro', t('Startanimation', 'Start animation'), t('Das Logo setzt sich beim Öffnen zusammen, drei Sekunden lang.', 'The logo comes together when Chorus opens, for three seconds.'))}
      <div class="row" style="margin:-4px 0 10px 52px"><button class="btn sm" type="button" id="lmIntroPlay">${t('Jetzt abspielen', 'Play it now')}</button></div>
      <div id="lmDesk" hidden>
      ${tg('lmFs', t('Im Vollbild starten', 'Start in full screen'), t('Ohne Titelleiste und Taskleiste. F11 wechselt jederzeit zum Fenster und zurück.', 'No title bar, no taskbar. F11 switches to a window and back at any time.'))}
      ${tg('lmSleep', t('Im Hintergrund Speicher sparen', 'Save memory in the background'), t('Fünf Minuten nachdem Chorus im Tray verschwunden ist, wird die Oberfläche entladen: einige hundert MB weniger. Terminals und Agenten laufen weiter und sind beim Öffnen wieder da. Solange pausieren „Hey Chorus“, Desktop-Benachrichtigungen und Desktop-Timer.', 'Five minutes after Chorus went to the tray, its interface is unloaded: a few hundred MB less. Terminals and agents run on and are back when you open it. Meanwhile “Hey Chorus”, desktop notifications and desktop timers pause.'))}
      </div>
      <p class="muted sm">${t('Sofort gespeichert, auf diesem Gerät.', 'Saved right away, on this device.')}</p>`;
    const first = wrap.querySelector('.panel'); if (first) first.after(panel); else wrap.prepend(panel);
    const $ = id => document.getElementById(id);
    $('lmIntro').onchange = e => { if (window.BFIntro) BFIntro.setOn(e.target.checked); paint(); };
    $('lmIntroPlay').onclick = () => window.BFIntro && BFIntro.play();
    $('lmFs').onchange = e => D.fullscreen({ atStart: e.target.checked }).then(v => { if (v) desk.fs = v; paint(); });
    $('lmSleep').onchange = e => D.background({ sleep: e.target.checked }).then(v => { if (v) desk.bg = v; paint(); });
    paint();
  }
  function paint() {
    const $ = id => document.getElementById(id); if (!$('lmPanel')) return;
    $('lmIntro').checked = !!(window.BFIntro && BFIntro.on);
    $('lmDesk').hidden = !(desk.fs || desk.bg);
    $('lmFs').closest('label').hidden = !desk.fs; if (desk.fs) $('lmFs').checked = !!desk.fs.atStart;
    $('lmSleep').closest('label').hidden = !desk.bg; if (desk.bg) $('lmSleep').checked = !!desk.bg.sleep;
  }
  if (D && D.fullscreen) D.fullscreen({}).then(v => { desk.fs = v; paint(); });
  if (D && D.background) D.background({}).then(v => { desk.bg = v; paint(); });

  document.addEventListener('DOMContentLoaded', () => {
    settings();
    const prev = window.BFPaletteExtra;
    window.BFPaletteExtra = () => [...(typeof prev === 'function' ? prev() : []),
      { g: 'Actions', label: t('Startanimation abspielen', 'Play the start animation'), run: () => window.BFIntro && BFIntro.play() },
      { g: 'Actions', label: window.BFIntro && BFIntro.on ? t('Startanimation ausschalten', 'Turn the start animation off') : t('Startanimation einschalten', 'Turn the start animation on'), run: () => { if (window.BFIntro) BFIntro.setOn(!BFIntro.on); paint(); } }];
  });
  window.BFMotion = { get fx() { return true; } };
})();
