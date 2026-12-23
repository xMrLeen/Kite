/* Chorus on the iPhone (public/mobile.css): the phone layout as an app of its own, on top of the phone remote (public/remote.js).
   - a tab bar: Agents · Helper · Call · Chat · More (Code, sessions, catch-up, notifications, connection, look, language, settings)
   - Agents is the home: every agent, grouped by workspace; workspace chips switch (hold one to rename or close it); what needs you first
   - an agent opens full screen with a back button (or a swipe from the left edge) to the overview; its composer stays at the bottom
   - a call fills the screen like a phone call and can shrink to a pill while you keep looking at your agents
   - iPhone details: safe areas, the keyboard (visualViewport), no zoom on focus, an "Add to Home Screen" hint, toasts from the top
   Only on phone widths (html.rm, set by remote.js); the desktop is untouched. Everything here only calls the app's own functions. */
(function () {
  'use strict';
  if (!window.BFRemote || !window.BFStatus || !window.BFNet || typeof S === 'undefined') return;
  const doc = document.documentElement;
  const mq = matchMedia('(max-width:760px)');
  const phone = () => mq.matches;
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ls = k => { try { return localStorage.getItem(k); } catch { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

  CI18N.add({
    en: {
      'mb.agents': 'Agents', 'mb.helper': 'Helper', 'mb.call': 'Call Chorus', 'mb.chat': 'Chat', 'mb.more': 'More', 'mb.all': 'All', 'mb.newWs': 'New workspace', 'mb.back': 'Agents',
      'mb.needs': 'Need you', 'mb.working': 'Working', 'mb.done': 'Done', 'mb.ready': 'Ready', 'mb.error': 'Error',
      'mb.empty.t': 'No agents yet', 'mb.empty.b': 'Start Claude Code, Codex or a shell. Every agent shows up here with what it is doing, and you can answer it from here.',
      'mb.emptyWs.t': 'Nothing in {name} yet', 'mb.emptyWs.b': 'Start an agent in this workspace, or pick another one above.', 'mb.start': 'Start an agent',
      'mb.ws.open': 'Show this workspace', 'mb.ws.rename': 'Rename', 'mb.ws.new': 'New agent here', 'mb.ws.close': 'Close workspace', 'mb.ws.sure': 'Tap again: closes {n} agents', 'mb.ws.name': 'Name', 'mb.save': 'Save',
      'mb.ws.sub': 'Sub-agents', 'mb.ws.hold': 'Hold a workspace to rename or close it',
      'mb.install.t': 'Put Chorus on your Home Screen', 'mb.install.b': 'Tap {share} below, then “Add to Home Screen”. Chorus then opens full screen like an app and can send you notifications.',
      'mb.catch': 'What happened while you were away?',
      'mb.m.tools': 'Tools', 'mb.m.code': 'Code', 'mb.m.sessions': 'Earlier sessions', 'mb.m.catch': 'Catch me up', 'mb.m.desk': 'Workspace grid',
      'mb.m.device': 'This iPhone', 'mb.m.device2': 'This device', 'mb.m.notify': 'Notifications', 'mb.m.conn': 'Connection', 'mb.m.look': 'Appearance', 'mb.m.lang': 'Language', 'mb.m.settings': 'All settings', 'mb.m.out': 'Sign out',
      'mb.look.dark': 'Dark', 'mb.look.light': 'Light', 'mb.look.system': 'Auto',
      'mb.call.t': 'Talk with Chorus', 'mb.call.https': 'The iPhone only lets a page use the microphone over a secure (HTTPS) address. This one is {addr}.',
      'mb.call.how': 'Open Chorus through its HTTPS address (for example Tailscale: run “tailscale serve 7777” on the computer, then open the https://….ts.net address here).',
      'mb.call.ring': 'Ring my phone instead', 'mb.call.ringVia': 'Chorus rings you {where} and you talk there.', 'mb.call.ringing': 'Ringing your phone…', 'mb.call.none': 'Or set up Element or Discord in Settings → Calls: then Chorus can ring this phone like a real call.',
      'mb.move': 'Move to workspace', 'mb.moved': 'Moved to {name}', 'mb.folders': 'Recent folders', 'mb.minimize': 'Minimise', 'mb.mute': 'Mute', 'mb.unmute': 'Unmute', 'mb.openChat': 'Chat', 'mb.hang': 'End',
      'mb.offline': 'Your computer is not reachable', 'mb.retry': 'Try again',
    },
    de: {
      'mb.agents': 'Agenten', 'mb.helper': 'Helper', 'mb.call': 'Chorus anrufen', 'mb.chat': 'Chat', 'mb.more': 'Mehr', 'mb.all': 'Alle', 'mb.newWs': 'Neuer Workspace', 'mb.back': 'Agenten',
      'mb.needs': 'Brauchen dich', 'mb.working': 'Arbeiten', 'mb.done': 'Fertig', 'mb.ready': 'Bereit', 'mb.error': 'Fehler',
      'mb.empty.t': 'Noch keine Agenten', 'mb.empty.b': 'Starte Claude Code, Codex oder eine Shell. Jeder Agent erscheint hier mit dem, was er gerade tut, und du kannst ihm von hier antworten.',
      'mb.emptyWs.t': 'In {name} ist noch nichts', 'mb.emptyWs.b': 'Starte einen Agenten in diesem Workspace oder wähle oben einen anderen.', 'mb.start': 'Agent starten',
      'mb.ws.open': 'Diesen Workspace zeigen', 'mb.ws.rename': 'Umbenennen', 'mb.ws.new': 'Neuer Agent hier', 'mb.ws.close': 'Workspace schließen', 'mb.ws.sure': 'Nochmal tippen: schließt {n} Agenten', 'mb.ws.name': 'Name', 'mb.save': 'Sichern',
      'mb.ws.sub': 'Sub-Agenten', 'mb.ws.hold': 'Halte einen Workspace gedrückt, um ihn umzubenennen oder zu schließen',
      'mb.install.t': 'Chorus auf den Home-Bildschirm', 'mb.install.b': 'Tippe unten auf {share} und dann „Zum Home-Bildschirm“. Chorus öffnet sich dann im Vollbild wie eine App und kann dir Mitteilungen schicken.',
      'mb.catch': 'Was ist passiert, während du weg warst?',
      'mb.m.tools': 'Werkzeuge', 'mb.m.code': 'Code', 'mb.m.sessions': 'Frühere Sitzungen', 'mb.m.catch': 'Catch me up', 'mb.m.desk': 'Workspace-Raster',
      'mb.m.device': 'Dieses iPhone', 'mb.m.device2': 'Dieses Gerät', 'mb.m.notify': 'Mitteilungen', 'mb.m.conn': 'Verbindung', 'mb.m.look': 'Darstellung', 'mb.m.lang': 'Sprache', 'mb.m.settings': 'Alle Einstellungen', 'mb.m.out': 'Abmelden',
      'mb.look.dark': 'Dunkel', 'mb.look.light': 'Hell', 'mb.look.system': 'Auto',
      'mb.call.t': 'Mit Chorus sprechen', 'mb.call.https': 'Das iPhone gibt das Mikrofon nur über eine sichere Adresse (HTTPS) frei. Diese hier ist {addr}.',
      'mb.call.how': 'Öffne Chorus über seine HTTPS-Adresse (zum Beispiel Tailscale: „tailscale serve 7777“ auf dem Rechner, dann hier die https://….ts.net-Adresse öffnen).',
      'mb.call.ring': 'Stattdessen mein Handy anrufen', 'mb.call.ringVia': 'Chorus ruft dich {where} an und ihr sprecht dort.', 'mb.call.ringing': 'Dein Handy klingelt…', 'mb.call.none': 'Oder richte Element oder Discord ein (Einstellungen → Calls): dann kann Chorus dieses Handy wie bei einem echten Anruf klingeln lassen.',
      'mb.move': 'In Workspace verschieben', 'mb.moved': 'Verschoben nach {name}', 'mb.folders': 'Letzte Ordner', 'mb.minimize': 'Verkleinern', 'mb.mute': 'Stumm', 'mb.unmute': 'Ton an', 'mb.openChat': 'Chat', 'mb.hang': 'Auflegen',
      'mb.offline': 'Dein Rechner ist nicht erreichbar', 'mb.retry': 'Nochmal',
    },
  });
  const T = (k, v) => CT('mb.' + k, v);

  const svg = (d, w = 1.9) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = {
    agents: '<rect x="3.5" y="3.5" width="7" height="7" rx="2.2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2.2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2.2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2.2"/>',
    helper: '<circle cx="12" cy="12" r="4.2"/><path d="M4.6 15.2A8 8 0 0 1 15.2 4.6M19.4 8.8a8 8 0 0 1-10.6 10.6"/>',
    call: '<path d="M5.5 3.5h3l1.6 4.2-2 1.3a12 12 0 0 0 6.9 6.9l1.3-2 4.2 1.6v3a2 2 0 0 1-2.2 2A17 17 0 0 1 3.5 5.7a2 2 0 0 1 2-2.2Z"/>',
    chat: '<path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12Z"/>',
    more: '<circle cx="5.5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="18.5" cy="12" r="1.5"/>',
    back: '<path d="m14.5 5-7 7 7 7"/>', chev: '<path d="m9.5 6 6 6-6 6"/>', down: '<path d="m6 9.5 6 6 6-6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>', search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-3.6-3.6"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>',
    share: '<path d="M12 3v12M7.5 7.5 12 3l4.5 4.5"/><path d="M7 11H5.5v9.5h13V11H17"/>',
    code: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>', spark: '<path d="M4 6h16M4 12h10M4 18h6"/>', grid: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M12 4.5v15M3.5 12h17"/>',
    bell: '<path d="M6 9a6 6 0 1 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9Z"/><path d="M10 20a2 2 0 0 0 4 0"/>', wifi: '<path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.5" r="1"/>',
    moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z"/>', globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3Z"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
    out: '<path d="M15 4h3.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H15M10 8l-4 4 4 4M6 12h10"/>', folder: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z"/>',
    move: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z"/><path d="M10 13.5h5M13 11l2.5 2.5L13 16"/>',
    pen: '<path d="M4 20h4L19 9l-4-4L4 16v4Z"/>', trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>',
  };
  const ic = (n, w) => svg(I[n] || '', w);

  const M = { ws: ls('mbWs') || 'all', built: false, sig: '', host: '', booted: false, newWsAt: 0, lastView: '', kb: false };
  const agentsAll = () => S.order.map(id => S.panes.get(id)).filter(Boolean);
  const tabs = () => (S.tabs && S.tabs.length ? S.tabs : [{ id: 'main', name: 'Workspace' }]);
  const tabOf = p => { try { return typeof paneTab === 'function' ? paneTab(p) : (p.meta.tab || tabs()[0].id); } catch { return tabs()[0].id; } };
  const stOf = id => BFStatus.get(id) || { state: 'idle' };
  const folder = p => { const c = String(p.meta.cwd || ''); return c.split(/[\\/]/).filter(Boolean).pop() || c; };
  const presetOf = p => (S.presets || []).find(x => x.id === p.meta.preset) || {};
  const short = ms => { if (!ms) return ''; const s = Math.max(0, (Date.now() - ms) / 1000); return s < 45 ? (CI18N.lang === 'de' ? 'jetzt' : 'now') : s < 3600 ? Math.round(s / 60) + ' min' : s < 86400 ? Math.round(s / 3600) + ' h' : Math.round(s / 86400) + ' d'; };
  const RANK = { needs: 0, error: 1, working: 2, done: 3, idle: 4 };
  const stLabel = s => T(s === 'idle' ? 'ready' : s === 'needs' ? 'needs' : s);
  // the agent's last words worth reading: the question it asks, else the last line with real text on its screen
  function lastLine(p, st) {
    if (st.prompt) return st.prompt.question || (st.prompt.command || [])[0] || st.prompt.title || '';
    let L = []; try { L = BFStatus.lines(p, (p.term && p.term.rows) || 40) || []; } catch {}
    for (let i = L.length - 1; i >= 0; i--) {
      const s = L[i].replace(/[─━│┃╭╮╰╯┌┐└┘├┤┬┴┼═║▌▐█░▒▓⏵⏴›❯>$#]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (/[A-Za-zÄÖÜäöü]{3}/.test(s) && !/^(PS )?[A-Z]:\\[^ ]*>?$/.test(s) && !/for shortcuts|esc to interrupt|\? for|Copyright \(C\)|aka\.ms\/PS/.test(s)) return s.slice(0, 200);
    }
    return '';
  }

  /* ───────── the shell: tab bar, home, the agent's nav bar ───────── */
  let tabsEl, home, nav;
  function build() {
    if (M.built) return; M.built = true;
    const app = $('#app');
    tabsEl = document.createElement('nav'); tabsEl.id = 'mbTabs'; tabsEl.setAttribute('aria-label', 'Chorus');
    tabsEl.innerHTML = [['agents', 'agents'], ['helper', 'helper'], ['call', 'call'], ['chat', 'chat'], ['more', 'more']].map(([k, i]) =>
      `<button type="button" class="mb-tab${k === 'call' ? ' mb-calltab' : ''}" data-mb="${k}"><span class="mb-ti">${ic(i, k === 'call' ? 2 : 1.9)}</span><span class="mb-tl" data-l="${k}"></span><b class="mb-badge" hidden></b></button>`).join('');
    app.appendChild(tabsEl);
    tabsEl.addEventListener('click', e => { const b = e.target.closest('[data-mb]'); if (b) tab(b.dataset.mb); });

    const v = $('#view-sxagents');
    home = document.createElement('div'); home.id = 'mbHome';
    home.innerHTML = `<div class="mb-hbar"><button type="button" class="mb-conn" id="mbConn"><i class="mb-dot"></i><b id="mbHost"></b><small id="mbLat"></small></button><span class="mb-htitle" id="mbHTitle"></span>
        <span class="mb-hacts"><button type="button" class="mb-ib" id="mbSearch">${ic('search')}</button><button type="button" class="mb-ib mb-ib-acc" id="mbNew">${ic('plus', 2.2)}</button></span></div>
      <div class="mb-scroll" id="mbScroll">
        <h1 class="mb-lt" id="mbLT"></h1>
        <div class="mb-off" id="mbOff" hidden><span></span><button type="button"></button></div>
        <div class="mb-install" id="mbInstall" hidden></div>
        <button type="button" class="mb-catch" id="mbCatch" hidden>${ic('spark')}<span></span>${ic('chev')}</button>
        <div class="mb-chips" id="mbChips" role="tablist"></div>
        <div class="mb-stats" id="mbStats"></div>
        <div id="mbList"></div>
        <p class="mb-foot" id="mbFoot"></p>
      </div>`;
    v.appendChild(home);
    $('#mbConn', home).onclick = () => BFRemote.openConn();
    $('#mbSearch', home).onclick = () => BFRemote.openSessions();
    $('#mbNew', home).onclick = () => newAgent();
    $('#mbCatch', home).onclick = () => { $('#mbCatch').hidden = true; BFRemote.openCatchup(); };
    $('#mbOff button', home).onclick = () => { try { BFNet.reconnect(); } catch {} };
    const sc = $('#mbScroll', home);
    sc.addEventListener('scroll', () => home.classList.toggle('scrolled', sc.scrollTop > 34), { passive: true });
    $('#mbList', home).addEventListener('click', e => {
      const a = e.target.closest('[data-n]'), r = e.target.closest('[data-id]');
      if (a && r) return answer(r.dataset.id, +a.dataset.n, r);
      if (r) return openAgent(r.dataset.id);
      if (e.target.closest('[data-start]')) newAgent();
    });
    $('#mbList', home).addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role=button]')) { e.preventDefault(); e.target.click(); } });
    chipsEvents($('#mbChips', home));

    nav = document.createElement('div'); nav.id = 'mbNav';
    nav.innerHTML = `<button type="button" class="mb-back" id="mbBack">${ic('back', 2.3)}<span></span></button>
      <button type="button" class="mb-ttl" id="mbTtl"><b></b><small><i class="mb-dot"></i><span></span></small></button>
      <span class="mb-nacts"><button type="button" class="mb-ib" id="mbMore">${ic('more', 2.4)}</button></span>`;
    $('#view-terminals').prepend(nav);
    $('#mbBack', nav).onclick = back;
    $('#mbTtl', nav).onclick = () => BFRemote.openAgents(false);
    $('#mbMore', nav).onclick = actions;

    edgeBack();
    labels();
  }
  function labels() {
    if (!M.built) return;
    for (const l of $$('.mb-tl', tabsEl)) l.textContent = l.dataset.l === 'call' ? '' : T(l.dataset.l);
    $('[data-mb="call"]', tabsEl).setAttribute('aria-label', T('call'));
    $('#mbLT').textContent = T('agents'); $('#mbHTitle').textContent = T('agents');
    $('#mbBack span').textContent = T('back'); $('#mbBack').setAttribute('aria-label', T('back'));
    $('#mbSearch').setAttribute('aria-label', CT('rm.search')); $('#mbNew').setAttribute('aria-label', CT('rm.new')); $('#mbMore').setAttribute('aria-label', CT('rm.actions'));
    $('#mbOff button').textContent = T('retry'); $('#mbCatch span').textContent = T('catch');
    M.sig = ''; render();
  }

  /* ───────── navigation ───────── */
  const VIEW_TAB = v => v === 'sxagents' || v === 'terminals' ? 'agents' : v === 'helper' ? 'helper' : v === 'chat' ? 'chat' : 'more';
  function tab(k) {
    if (k === 'call') return callTap();
    if (k === 'more') return more();
    const v = k === 'agents' ? 'sxagents' : k;
    if (S.view === v) { const sc = v === 'sxagents' ? $('#mbScroll') : $('#view-' + v + ' .scroll, #view-' + v + ' .chat-scroll'); if (sc) sc.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    go(v);
  }
  function goHome() { if (S.view !== 'sxagents') go('sxagents'); }
  function back() {
    if (history.state && history.state.mbAgent) { history.back(); return; } // the browser's own back goes the same way
    slide('back'); goHome();
  }
  function openAgent(id) {
    if (!S.panes.has(id)) return;
    slide('in');
    BFRemote.openAgent(id);
    try { if (!(history.state && history.state.mbAgent)) history.pushState({ mbAgent: id }, '', location.pathname + location.search + '#terminals'); } catch {}
  }
  window.addEventListener('popstate', () => { if (phone() && S.view === 'terminals') { slide('back'); goHome(); } });
  // the page you go to comes in from the side it is on: an agent from the right, the overview back from the left
  function slide(dir) {
    if (!phone() || doc.classList.contains('calm') || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const el = dir === 'in' ? $('#view-terminals') : $('#view-sxagents'); if (!el) return;
    el.classList.remove('mb-in', 'mb-back'); void el.offsetWidth; el.classList.add(dir === 'in' ? 'mb-in' : 'mb-back');
    setTimeout(() => el.classList.remove('mb-in', 'mb-back'), 420);
  }
  // swipe right from the left edge of an agent: back to the overview (before the terminal and the agent swipe see the touch)
  function edgeBack() {
    let s = null;
    const v = () => $('#view-terminals');
    window.addEventListener('touchstart', e => {
      if (!phone() || S.view !== 'terminals' || e.touches.length !== 1) return;
      const t = e.touches[0]; if (t.clientX > 22) return;
      s = { x: t.clientX, y: t.clientY, t: performance.now(), dx: 0, h: null };
      e.stopPropagation();
    }, { capture: true, passive: true });
    window.addEventListener('touchmove', e => {
      if (!s) return; const t = e.touches[0], dx = t.clientX - s.x, dy = t.clientY - s.y;
      if (s.h === null && Math.hypot(dx, dy) > 10) s.h = dx > Math.abs(dy);
      if (!s.h) return; e.stopPropagation();
      s.dx = Math.max(0, dx); const el = v(); el.classList.add('mb-drag'); el.style.transform = 'translateX(' + s.dx + 'px)'; el.style.opacity = String(1 - Math.min(.35, s.dx / 900));
    }, { capture: true, passive: true });
    const end = e => {
      if (!s) return; const el = v(), go_ = s.h && (s.dx > 90 || s.dx / Math.max(1, performance.now() - s.t) > .5);
      if (s.h) e.stopPropagation();
      el.classList.remove('mb-drag');
      if (go_) { el.style.transition = 'transform .22s cubic-bezier(.2,.8,.2,1),opacity .22s'; el.style.transform = 'translateX(100%)'; el.style.opacity = '0'; setTimeout(() => { el.style.transition = el.style.transform = el.style.opacity = ''; back(); }, 200); }
      else { el.style.transition = 'transform .25s cubic-bezier(.2,.8,.2,1),opacity .25s'; el.style.transform = el.style.opacity = ''; setTimeout(() => { el.style.transition = ''; }, 260); }
      s = null;
    };
    window.addEventListener('touchend', end, { capture: true }); window.addEventListener('touchcancel', end, { capture: true });
  }

  /* ───────── Agents (home) ───────── */
  function scopeList() {
    const all = agentsAll(); if (M.ws === 'all') return all;
    return all.filter(p => tabOf(p) === M.ws);
  }
  function render() {
    if (!M.built || !phone()) return;
    if (M.ws !== 'all' && !tabs().some(t => t.id === M.ws)) { M.ws = 'all'; lsSet('mbWs', 'all'); }
    renderTop(); renderChips(); renderStats(); renderList(); renderTabs(); renderNav();
  }
  function renderTop() {
    const s = BFNet.state, lat = BFNet.latency;
    $('#mbConn .mb-dot').className = 'mb-dot ' + s;
    $('#mbHost').textContent = M.host || location.hostname;
    $('#mbLat').textContent = s === 'online' && lat != null ? lat + ' ms' : s === 'online' ? '' : CT('rm.c.' + s);
    const off = $('#mbOff'), down = s !== 'online' && M.booted;
    off.hidden = !down;
    if (down) $('span', off).textContent = BFNet.downSince && Date.now() - BFNet.downSince > 4000 ? CT('rm.offlineFor', { t: CI18N.ago(BFNet.downSince).replace(/^vor /, '').replace(/ ago$/, '') }) : T('offline');
    const inst = $('#mbInstall'), want = isIOS && !standalone() && ls('mbA2HS') !== '1';
    if (inst.hidden === want) {
      inst.hidden = !want;
      if (want) {
        inst.innerHTML = `<span class="mb-inst-ic"><img src="/brand/apple-touch-icon.png" alt=""></span><span class="mb-inst-t"><b>${E(T('install.t'))}</b><small>${E(T('install.b')).replace('{share}', `<i class="mb-share">${ic('share', 2)}</i>`)}</small></span><button type="button" class="mb-x" aria-label="${E(CT('rm.close'))}">${ic('x', 2)}</button>`;
        $('.mb-x', inst).onclick = () => { lsSet('mbA2HS', '1'); inst.hidden = true; };
      }
    }
    $('#mbFoot').textContent = agentsAll().length ? T('ws.hold') : '';
  }
  function renderChips() {
    const box = $('#mbChips'), all = agentsAll();
    const dotOf = list => list.some(p => ['needs', 'error'].includes(stOf(p.meta.id).state)) ? 'needs' : list.some(p => stOf(p.meta.id).state === 'working') ? 'working' : '';
    const chips = [{ id: 'all', name: T('all'), list: all }, ...tabs().map(t => ({ id: t.id, name: t.name, sub: !!(t.parent && tabs().some(x => x.id === t.parent)), list: all.filter(p => tabOf(p) === t.id) }))];
    const sig = JSON.stringify([M.ws, chips.map(c => [c.id, c.name, c.list.length, dotOf(c.list)])]);
    if (box.dataset.sig === sig) return; box.dataset.sig = sig;
    box.innerHTML = chips.map(c => `<button type="button" role="tab" class="mb-chip${c.id === M.ws ? ' on' : ''}${c.sub ? ' sub' : ''}" data-ws="${E(c.id)}" aria-selected="${c.id === M.ws}">${c.sub ? '<span class="mb-sub">↳</span>' : ''}${dotOf(c.list) ? `<i class="mb-cdot ${dotOf(c.list)}"></i>` : ''}<span>${E(c.name)}</span><small>${c.list.length}</small></button>`).join('')
      + `<button type="button" class="mb-chip mb-chip-add" data-add aria-label="${E(T('newWs'))}">${ic('plus', 2.2)}</button>`;
    const on = $('.mb-chip.on', box); if (on) { const l = on.offsetLeft - 16, r = on.offsetLeft + on.offsetWidth - box.clientWidth + 16; if (box.scrollLeft > l) box.scrollLeft = l; else if (box.scrollLeft < r) box.scrollLeft = r; }
  }
  function chipsEvents(box) {
    let hold = 0, fired = false, start = null;
    box.addEventListener('pointerdown', e => {
      const c = e.target.closest('[data-ws]'); if (!c || c.dataset.ws === 'all') return;
      fired = false; start = { x: e.clientX, y: e.clientY };
      clearTimeout(hold); hold = setTimeout(() => { fired = true; c.classList.add('held'); setTimeout(() => c.classList.remove('held'), 260); wsSheet(c.dataset.ws); }, 480);
    });
    box.addEventListener('pointermove', e => { if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) { clearTimeout(hold); start = null; } });
    const stop = () => { clearTimeout(hold); start = null; };
    box.addEventListener('pointerup', stop); box.addEventListener('pointercancel', stop); box.addEventListener('pointerleave', stop);
    box.addEventListener('contextmenu', e => e.preventDefault());
    box.addEventListener('click', e => {
      if (fired) { fired = false; return; }
      if (e.target.closest('[data-add]')) { M.newWsAt = Date.now(); if (typeof newTab === 'function') newTab(); return; }
      const c = e.target.closest('[data-ws]'); if (c) pickWs(c.dataset.ws);
    });
  }
  function pickWs(id) {
    M.ws = id; lsSet('mbWs', id);
    if (id !== 'all' && S.tab !== id && typeof switchTab === 'function') { try { switchTab(id); } catch {} }
    M.sig = ''; render();
  }
  function renderStats() {
    const list = scopeList(), n = { needs: 0, working: 0, done: 0 };
    for (const p of list) { const s = stOf(p.meta.id).state; if (s === 'needs' || s === 'error') n.needs++; else if (s === 'working') n.working++; else if (s === 'done') n.done++; }
    const box = $('#mbStats'), sig = JSON.stringify([n, CI18N.lang, list.length]);
    if (box.dataset.sig === sig) return; box.dataset.sig = sig;
    box.hidden = !list.length;
    box.innerHTML = ['needs', 'working', 'done'].map(k => `<div class="mb-stat ${k}${n[k] ? ' hot' : ''}"><b>${n[k]}</b><span><i></i>${E(T(k))}</span></div>`).join('');
  }
  function row(p) {
    const st = stOf(p.meta.id), pr = presetOf(p), s = st.state;
    // a question it asks can be answered right here (remote.js choose(): it reads the screen before every key)
    let ask = '';
    const q = s === 'needs' ? st.prompt : null;
    if (q && (q.options || []).length && typeof BFRemote.choose === 'function' && window.StatusCore) {
      const ro = StatusCore.roles(q), yes = q.kind === 'yesno' ? 1 : ro.once, no = q.kind === 'yesno' ? 2 : ro.deny;
      if (yes || no) ask = `<span class="mb-ask">${no ? `<span role="button" tabindex="0" class="mb-a no" data-n="${no}">${E(CT('rm.perm.deny'))}</span>` : ''}${yes ? `<span role="button" tabindex="0" class="mb-a yes" data-n="${yes}">${E(CT('rm.perm.once'))}</span>` : ''}</span>`;
    }
    return `<div role="button" tabindex="0" class="mb-row" data-id="${E(p.meta.id)}" data-st="${s}">${BFStatus.ring(p.meta.id, 42)}
      <span class="mb-rb"><span class="mb-r1"><b>${E(p.meta.name || pr.name || 'Terminal')}</b><time></time></span>
      <span class="mb-r2"><em class="mb-st ${s}">${E(stLabel(s))}</em><span>${E([pr.name, folder(p), p.meta.model].filter(Boolean).join(' · '))}</span></span>
      <span class="mb-r3"></span>${ask}</span>${ic('chev', 2.2)}</div>`;
  }
  function renderList() {
    const box = $('#mbList'), all = agentsAll(), list = scopeList();
    const sortSt = (a, b) => (RANK[stOf(a.meta.id).state] ?? 5) - (RANK[stOf(b.meta.id).state] ?? 5);
    let groups;
    if (M.ws === 'all') {
      const attn = all.filter(p => ['needs', 'error'].includes(stOf(p.meta.id).state));
      groups = (attn.length ? [{ id: '_needs', name: T('needs'), items: attn, hot: true }] : [])
        .concat(tabs().map(t => ({ id: t.id, name: t.name, sub: !!(t.parent && tabs().some(x => x.id === t.parent)), items: all.filter(p => tabOf(p) === t.id && !attn.includes(p)) })).filter(g => g.items.length));
    } else groups = [{ id: M.ws, name: '', items: list.slice().sort(sortSt) }].filter(g => g.items.length);
    const sig = JSON.stringify([M.ws, CI18N.lang, groups.map(g => [g.id, g.name, g.items.map(p => { const st = stOf(p.meta.id); return [p.meta.id, st.state, p.meta.name, p.meta.model, p.meta.cwd, st.prompt ? [st.prompt.command, (st.prompt.options || []).map(o => o.label)] : 0]; })])]);
    if (sig !== M.sig) {
      M.sig = sig;
      if (!groups.length) {
        const t = tabs().find(x => x.id === M.ws);
        box.innerHTML = `<div class="mb-empty"><div class="mb-orb" aria-hidden="true"><i></i></div><h3>${E(all.length && t ? T('emptyWs.t', { name: t.name }) : T('empty.t'))}</h3><p>${E(all.length && t ? T('emptyWs.b') : T('empty.b'))}</p><button type="button" class="mb-btn mb-btn-acc" data-start>${ic('plus', 2.2)}<span>${E(T('start'))}</span></button></div>`;
      } else {
        box.innerHTML = groups.map(g => `<section class="mb-sec${g.hot ? ' hot' : ''}">${g.name ? `<h3>${g.sub ? '<span class="mb-sub">↳</span>' : ''}<span>${E(g.name)}</span><small>${g.items.length}</small></h3>` : ''}<div class="mb-group">${g.items.map(row).join('')}</div></section>`).join('');
      }
    }
    for (const p of list) { // the parts that change all the time, in place
      const r = box.querySelector(`[data-id="${CSS.escape(p.meta.id)}"]`); if (!r) continue;
      const st = stOf(p.meta.id), t = st.since && st.state !== 'idle' ? short(st.since) : '';
      const tm = $('time', r); if (tm.textContent !== t) tm.textContent = t;
      const l = $('.mb-r3', r), s = lastLine(p, st); if (l.textContent !== s) l.textContent = s;
      l.hidden = !s;
    }
  }
  function renderTabs() {
    if (!tabsEl) return;
    const v = S.view, active = VIEW_TAB(v);
    for (const b of $$('.mb-tab', tabsEl)) { const on = b.dataset.mb === active; b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
    const n = BFStatus.all().filter(a => a.state === 'needs' || a.state === 'error').length;
    const ab = $('[data-mb="agents"] .mb-badge', tabsEl); ab.hidden = !n; ab.textContent = n;
    const hp = $('#nav [data-view="helper"]'), hb = $('[data-mb="helper"] .mb-badge', tabsEl);
    hb.hidden = !(hp && hp.classList.contains('hp-unread')); hb.classList.add('dot');
    const cs = window.BFCall ? BFCall.state : {}, live = !!(cs.call || cs.remote);
    $('[data-mb="call"]', tabsEl).classList.toggle('live', live);
    doc.classList.toggle('mb-detail', v === 'terminals');
    doc.classList.toggle('mb-oncall', live);
  }
  function renderNav() {
    if (!nav || S.view !== 'terminals') return;
    const p = S.active && S.panes.get(S.active);
    const b = $('#mbTtl b', nav), sm = $('#mbTtl small span', nav), d = $('#mbTtl .mb-dot', nav);
    if (!p) { b.textContent = T('agents'); sm.textContent = ''; d.className = 'mb-dot'; return; }
    const st = stOf(p.meta.id), t = tabs().find(x => x.id === tabOf(p)), list = agentsAll(), i = list.indexOf(p);
    b.textContent = p.meta.name;
    sm.textContent = stLabel(st.state) + (tabs().length > 1 && t ? ' · ' + t.name : '') + (list.length > 1 ? ' · ' + (i + 1) + '/' + list.length : '');
    d.className = 'mb-dot st-' + st.state;
  }

  async function answer(id, n, row) {
    const pr = stOf(id).prompt; if (!pr) return openAgent(id);
    if (BFNet.state !== 'online') return toast(CT('rm.perm.offline'), 'bad');
    for (const b of $$('[data-n]', row)) b.setAttribute('aria-disabled', 'true');
    row.classList.add('mb-answering');
    let r = false; try { r = await BFRemote.choose(id, n, JSON.stringify([pr.command, pr.options.map(o => o.label)])); } catch {}
    row.classList.remove('mb-answering');
    if (r === true) return;
    toast(CT(r === 'changed' ? 'rm.perm.changed' : 'rm.perm.manual'), 'bad');
    M.sig = ''; renderList();
    if (r !== 'changed') openAgent(id);
  }

  /* ───────── a new agent: the remote's sheet, plus the folders you used lately ───────── */
  async function newAgent() {
    await BFRemote.openNew();
    const inp = $('.rm-sheet #rmNewCwd'); if (!inp || inp.nextElementSibling && inp.nextElementSibling.classList.contains('mb-folders')) return;
    const seen = new Map();
    let saved = []; try { saved = JSON.parse(ls('mbFolders') || '[]'); } catch {}
    for (const c of [...agentsAll().map(p => p.meta.cwd), ...saved, S.settings && S.settings.defaultCwd]) { const k = String(c || '').trim(); if (k && !seen.has(k.toLowerCase())) seen.set(k.toLowerCase(), k); }
    const list = [...seen.values()].slice(0, 10); if (!list.length) return;
    const box = document.createElement('div'); box.className = 'mb-folders'; box.setAttribute('aria-label', T('folders'));
    box.innerHTML = list.map(c => `<button type="button" data-cwd="${E(c)}" title="${E(c)}">${ic('folder')}<span>${E(c.split(/[\\/]/).filter(Boolean).pop() || c)}</span></button>`).join('');
    inp.after(box);
    const mark = () => $$('button', box).forEach(b => b.classList.toggle('on', b.dataset.cwd === inp.value.trim()));
    box.addEventListener('click', e => { const b = e.target.closest('[data-cwd]'); if (!b) return; inp.value = b.dataset.cwd; mark(); });
    inp.addEventListener('input', mark); mark();
    const go_ = $('.rm-sheet [data-go]');
    if (go_) go_.addEventListener('click', () => { const v = inp.value.trim(); if (!v) return; const l = [v, ...saved.filter(x => x.toLowerCase() !== v.toLowerCase())].slice(0, 12); lsSet('mbFolders', JSON.stringify(l)); }, true);
  }

  /* ───────── a workspace: hold its chip ───────── */
  function wsSheet(id) {
    const t = tabs().find(x => x.id === id); if (!t) return;
    const n = agentsAll().filter(p => tabOf(p) === id).length;
    const body = document.createElement('div');
    body.innerHTML = `<div class="mb-list">
        <button type="button" class="mb-li" data-a="open"><span class="mb-ic" style="--c:var(--honey)">${ic('agents', 2)}</span><span>${E(T('ws.open'))}</span></button>
        <button type="button" class="mb-li" data-a="new"><span class="mb-ic" style="--c:var(--sage)">${ic('plus', 2.2)}</span><span>${E(T('ws.new'))}</span></button>
      </div>
      <label class="rm-lab" for="mbWsName">${E(T('ws.name'))}</label>
      <div class="mb-inrow"><input class="rm-in" id="mbWsName" maxlength="40" value="${E(t.name)}" enterkeyhint="done" autocomplete="off"><button type="button" class="rm-btn" data-a="rename">${E(T('save'))}</button></div>
      ${tabs().length > 1 ? `<div class="rm-btns"><button type="button" class="rm-btn danger" data-a="close">${ic('trash', 2)}<span>${E(T('ws.close'))}</span></button></div>` : ''}`;
    const sh = BFRemote.sheet({ title: t.name, body });
    const rename = () => { const v = $('#mbWsName', body).value.trim(); if (v && v !== t.name) send({ t: 'tab-rename', tab: id, name: v }); sh.close(); };
    $('#mbWsName', body).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); rename(); } });
    body.addEventListener('click', e => {
      const b = e.target.closest('[data-a]'); if (!b) return; const a = b.dataset.a;
      if (a === 'open') { sh.close(); pickWs(id); }
      if (a === 'new') { sh.close(true); pickWs(id); newAgent(); }
      if (a === 'rename') rename();
      if (a === 'close') {
        if (n && !b.classList.contains('sure')) { b.classList.add('sure'); $('span', b).textContent = T('ws.sure', { n }); return; }
        send({ t: 'tab-close', tab: id }); if (M.ws === id) pickWs('all'); sh.close();
      }
    });
  }

  /* ───────── the agent's "…": the remote's actions, plus moving it to another workspace ───────── */
  function actions() {
    const more = $('#rmMore'); if (!more) return;
    more.click();
    const p = S.active && S.panes.get(S.active), grid = $('.rm-sheet .rm-grid');
    if (!p || !grid) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'rm-act'; b.innerHTML = ic('move') + `<span>${E(T('move'))}</span>`;
    const close = grid.querySelector('.rm-act.danger'); if (close) close.before(b); else grid.append(b);
    b.onclick = () => {
      const body = document.createElement('div'); const here = tabOf(p);
      body.innerHTML = `<div class="mb-list">${tabs().filter(t => t.id !== here).map(t => `<button type="button" class="mb-li" data-tab="${E(t.id)}"><span class="mb-ic" style="--c:var(--slate)">${ic('folder', 2)}</span><span>${E(t.name)}</span>${ic('chev', 2)}</button>`).join('')}
        <button type="button" class="mb-li" data-tab=""><span class="mb-ic" style="--c:var(--sage)">${ic('plus', 2.2)}</span><span>${E(T('newWs'))}</span></button></div>`;
      const sh = BFRemote.sheet({ title: T('move'), body });
      body.addEventListener('click', e => {
        const r = e.target.closest('[data-tab]'); if (!r) return;
        if (!r.dataset.tab) { S.moveAfterTab = p.meta.id; M.newWsAt = Date.now(); newTab(); sh.close(); return; }
        send({ t: 'move', id: p.meta.id, tab: r.dataset.tab }); toast(T('moved', { name: (tabs().find(x => x.id === r.dataset.tab) || {}).name || '' }), 'ok'); sh.close();
      });
    };
  }

  /* ───────── More ───────── */
  function more() {
    const th = window.BFTheme ? BFTheme.state : { mode: 'dark' }, mode = th.mode || (th.light ? 'light' : 'dark');
    const li = (a, icon, c, label, right = ic('chev', 2)) => `<button type="button" class="mb-li" data-a="${a}"><span class="mb-ic" style="--c:${c}">${ic(icon, 2)}</span><span>${E(label)}</span>${right}</button>`;
    const seg = (k, opts, cur) => `<span class="mb-seg" data-seg="${k}">${opts.map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${v === cur}">${E(l)}</button>`).join('')}</span>`;
    const body = document.createElement('div');
    body.innerHTML = `<h4 class="mb-lh">${E(T('m.tools'))}</h4><div class="mb-list">
        ${$('#view-code') ? li('code', 'code', 'var(--clay)', T('m.code')) : ''}
        ${li('sessions', 'clock', 'var(--slate)', T('m.sessions'))}${li('catch', 'spark', 'var(--honey)', T('m.catch'))}
      </div>
      <h4 class="mb-lh">${E(T(isIOS ? 'm.device' : 'm.device2'))}</h4><div class="mb-list">
        ${li('notify', 'bell', '#FF5A4F', T('m.notify'))}${li('conn', 'wifi', 'var(--rm-done)', T('m.conn'))}
        ${window.BFTheme ? `<div class="mb-li"><span class="mb-ic" style="--c:#6E6E80">${ic('moon', 2)}</span><span>${E(T('m.look'))}</span>${seg('look', [['dark', T('look.dark')], ['light', T('look.light')], ['system', T('look.system')]], mode)}</div>` : ''}
        <div class="mb-li"><span class="mb-ic" style="--c:var(--slate)">${ic('globe', 2)}</span><span>${E(T('m.lang'))}</span>${seg('lang', [['de', 'Deutsch'], ['en', 'English']], CI18N.lang)}</div>
      </div>
      <div class="mb-list">${li('settings', 'gear', '#8E8E93', T('m.settings'))}${li('out', 'out', 'var(--rm-error)', T('m.out'), '')}</div>
      <p class="mb-ver" id="mbVer">${E(M.host || location.host)}</p>`;
    const sh = BFRemote.sheet({ title: T('more'), body, cls: 'mb-more' });
    body.addEventListener('click', e => {
      const sg = e.target.closest('[data-seg] [data-v]');
      if (sg) {
        const k = sg.parentElement.dataset.seg, v = sg.dataset.v;
        if (k === 'look' && window.BFTheme) BFTheme.set({ mode: v });
        if (k === 'lang') { CI18N.set(v); }
        $$('button', sg.parentElement).forEach(x => x.setAttribute('aria-pressed', String(x === sg)));
        return;
      }
      const b = e.target.closest('[data-a]'); if (!b) return;
      const a = b.dataset.a; sh.close(true);
      if (a === 'code' || a === 'settings') go(a);
      if (a === 'sessions') BFRemote.openSessions();
      if (a === 'catch') BFRemote.openCatchup();
      if (a === 'notify') BFRemote.openNotify();
      if (a === 'conn') BFRemote.openConn();
      if (a === 'out') { const o = $('#logout'); if (o) o.click(); }
    });
    api('/api/remote/info').then(i => { const v = $('#mbVer', body); if (v) v.textContent = [i.host, 'Chorus ' + (i.version || ''), location.host].filter(Boolean).join(' · '); }).catch(() => {});
  }

  /* ───────── calls on the phone ───────── */
  async function callTap() {
    const cs = window.BFCall ? BFCall.state : null; if (!cs) return;
    const go_ = $('#clGo');
    if (cs.call || cs.remote) { const p = $('#clPanel'); if (p) p.classList.remove('cl-min'); if (go_) go_.click(); return; }
    if (window.isSecureContext && navigator.mediaDevices) { if (go_) go_.click(); else BFCall.start(); return; }
    // http on a phone: no microphone. Chorus can still ring this phone (Element or Discord) and talk there.
    let info = cs.info; try { info = await api('/api/call'); } catch {}
    const via = info && info.rings, where = via === 'element' ? 'Element' : via === 'discord' ? 'Discord' : '';
    const body = document.createElement('div');
    body.innerHTML = `<div class="mb-callhero"><div class="mb-orb" aria-hidden="true"><i></i></div></div>
      <p class="rm-note warn">${E(T('call.https', { addr: location.origin }))}</p><p class="rm-note">${E(T('call.how'))}</p>
      ${via ? `<p class="rm-q">${E(T('call.ringVia', { where: CI18N.lang === 'de' ? 'über ' + where : 'on ' + where }))}</p><div class="rm-btns"><button type="button" class="rm-btn primary" data-ring>${ic('call', 2)}<span>${E(T('call.ring'))}</span></button></div>` : `<p class="rm-note">${E(T('call.none'))}</p>`}`;
    const sh = BFRemote.sheet({ title: T('call.t'), body });
    const r = $('[data-ring]', body);
    if (r) r.onclick = async () => {
      r.disabled = true;
      try { await api(via === 'element' ? '/api/call/matrix/ring' : '/api/call/discord/ring', { method: 'POST', body: {} }); toast(T('call.ringing'), 'ok'); sh.close(); }
      catch (err) { toast(err.message, 'bad'); r.disabled = false; }
    };
  }
  // the call card: a full screen on the phone, with a button that shrinks it to a pill at the top
  let lock = null;
  function callPanel() {
    const p = $('#clPanel'); if (!p || p.dataset.mb) return; p.dataset.mb = '1';
    const head = $('.cl-head', p);
    const min = document.createElement('button'); min.type = 'button'; min.className = 'mb-clmin'; min.innerHTML = ic('down', 2.4);
    head.prepend(min);
    min.onclick = e => { e.stopPropagation(); p.classList.add('cl-min'); };
    p.addEventListener('click', e => { if (p.classList.contains('cl-min') && !e.target.closest('#clHang')) p.classList.remove('cl-min'); });
    const lab = () => {
      min.setAttribute('aria-label', T('minimize'));
      const mu = $('#clMute', p); if (mu) mu.dataset.label = mu.classList.contains('on') ? T('unmute') : T('mute');
      const op = $('#clOpen', p); if (op) op.dataset.label = T('openChat');
      const hg = $('#clHang', p); if (hg) hg.dataset.label = T('hang');
    };
    lab();
    const mu = $('#clMute', p); if (mu) mu.addEventListener('click', () => setTimeout(lab, 0)); // its icon and colour change on a tap
    new MutationObserver(() => {
      lab();
      const on = !p.hidden;
      if (on && !lock && navigator.wakeLock && phone()) navigator.wakeLock.request('screen').then(l => { lock = l; l.addEventListener('release', () => { if (lock === l) lock = null; }); }).catch(() => {});
      if (!on && lock) { lock.release().catch(() => {}); lock = null; }
      // only a real change: classList.remove writes the attribute even when nothing changes, and that would wake this observer again, forever
      if (!on && p.classList.contains('cl-min')) p.classList.remove('cl-min');
      const pill = on && p.classList.contains('cl-min');
      if (pill !== doc.classList.contains('mb-pill')) { doc.classList.toggle('mb-pill', pill); if (typeof fitAll === 'function') setTimeout(() => { try { fitAll(); } catch {} }, 60); }
      renderTabs();
    }).observe(p, { attributes: true, attributeFilter: ['hidden', 'class', 'data-state'] });
  }

  /* ───────── the keyboard and the visible part of the screen (iOS does not shrink the page for the keyboard) ───────── */
  const vv = window.visualViewport;
  let base = 0, wide = innerWidth;
  function fit() {
    if (!phone()) { doc.style.removeProperty('--mb-vh'); doc.style.removeProperty('--mb-vt'); doc.classList.remove('mb-kb'); return; }
    const h = vv ? vv.height : innerHeight, top = vv ? vv.offsetTop : 0;
    base = Math.max(base, innerHeight, h);
    const kb = base - h > 140; // a keyboard, not the browser's bars
    doc.style.setProperty('--mb-vh', Math.round(h) + 'px');
    doc.style.setProperty('--mb-vt', Math.round(top) + 'px');
    if (kb !== M.kb) { M.kb = kb; doc.classList.toggle('mb-kb', kb); if (typeof fitAll === 'function') requestAnimationFrame(() => { try { fitAll(); } catch {} }); }
    if (kb && (window.scrollY || document.scrollingElement && document.scrollingElement.scrollTop)) window.scrollTo(0, 0);
  }
  if (vv) { vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); }
  window.addEventListener('resize', () => { if (innerWidth !== wide) { wide = innerWidth; base = 0; } fit(); }); // only a turn of the phone starts over: the keyboard can shrink innerHeight too
  window.addEventListener('orientationchange', () => { base = 0; setTimeout(() => { wide = innerWidth; base = 0; fit(); }, 300); });
  document.addEventListener('focusout', () => setTimeout(fit, 60));

  /* ───────── wiring ───────── */
  const _go = go;
  go = function (view) {
    const prev = S.view;
    if (phone() && view === 'terminals' && !agentsAll().length) view = 'sxagents'; // no agent to show: the overview
    const r = _go.apply(this, [view].concat([].slice.call(arguments, 1)));
    if (phone()) {
      if (prev !== view && view !== 'terminals' && history.state && history.state.mbAgent) { try { history.replaceState(null, '', location.pathname + location.search + location.hash); } catch {} }
      M.sig = ''; render();
    }
    return r;
  };
  const _setActive = setActive;
  setActive = function () { const r = _setActive.apply(this, arguments); if (phone()) { renderNav(); } return r; };
  const _onMsg = onMsg;
  onMsg = function (m) {
    const r = _onMsg.apply(this, arguments);
    if (!m) return r;
    if (m.t === 'tabs' && m.created && Date.now() - M.newWsAt < 6000) { M.newWsAt = 0; pickWs(m.created); }
    if (/^(hello|created|closed|renamed|exit|tabs|moved|replaced)$/.test(m.t)) { M.sig = ''; setTimeout(render, 30); }
    if (m.t === 'closed' && phone() && S.view === 'terminals' && !agentsAll().length) goHome();
    return r;
  };
  BFStatus.on(() => { if (phone()) { renderTabs(); if (S.view === 'sxagents') { renderChips(); renderStats(); renderList(); } else renderNav(); } });
  BFNet.on('state', () => phone() && renderTop()); BFNet.on('latency', () => phone() && renderTop());
  CI18N.on(() => labels());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !M.built) return;
    const away = Number(ls('chorusAwayAt')) || 0;
    if (away && Date.now() - away > 3 * 60e3 && agentsAll().length) $('#mbCatch').hidden = false;
    fit(); render();
  });
  setInterval(() => { if (phone() && document.visibilityState === 'visible') { renderTabs(); if (S.view === 'sxagents') renderList(); } }, 5000);
  setInterval(() => { if (phone() && document.visibilityState === 'visible') renderTabs(); }, 1200); // the Helper's dot, the call
  fetch('/api/state').then(r => r.json()).then(j => { M.host = j.hostname || ''; if (M.built) renderTop(); }).catch(() => {});

  // the phone opens on the overview (the desktop opens with the Helper), unless the address names an agent or another page
  if (phone() && !/[?&]agent=/.test(location.search) && /^(#helper|#terminals|#sxagents|)$/.test(location.hash)) {
    try { history.replaceState(null, '', location.pathname + location.search + '#sxagents'); } catch {}
    if (S.view && S.view !== 'sxagents' && $('#view-sxagents')) go('sxagents'); // the app was quicker than this file
  }
  setTimeout(() => { M.booted = true; if (M.built) render(); }, 4000); // the first seconds after connecting are not news
  function mode() {
    if (phone()) { build(); callPanel(); render(); }
    else doc.classList.remove('mb-detail', 'mb-kb', 'mb-oncall');
    fit();
  }
  mq.addEventListener ? mq.addEventListener('change', mode) : mq.addListener(mode);
  mode();
  setTimeout(() => { callPanel(); }, 1500);
  window.BFMobile = { render, openAgent, goHome, pickWs, more, callTap, newAgent, get ws() { return M.ws; } };
})();
