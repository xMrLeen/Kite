/* Chorus phone remote (public/remote.css). One column, one thumb:
   - head: computer, connection dot, latency → connection sheet (transport, restart the service); inbox; search; new agent
   - a floating bar: the agent (icon ring + name + status), its queued messages as chips, a permission card when it asks,
     the composer with the big mic (public/dictate.js) and the send button; swipe left/right for the next agent
   - sheets you drag down to close: agents/inbox, actions, connection, notifications, new agent, context, sessions, catch-up, skill
   - notifications per device (sound, banner, both, none); a tap opens exactly that agent; never for the one you are looking at
   Sheets also work on the desktop (centred), and the palette (Ctrl+K) gets Inbox, Catch me up, Sessions, New agent. */
(function () {
  'use strict';
  CI18N.add({
    de: {
      'rm.inbox': 'Inbox', 'rm.agents': 'Agenten', 'rm.actions': 'Aktionen', 'rm.search': 'Sitzungen suchen', 'rm.new': 'Neuer Agent', 'rm.conn': 'Verbindung', 'rm.notify': 'Benachrichtigungen',
      'rm.to': 'Nachricht an {name}…', 'rm.answer': 'Antwort an {name}…', 'rm.noagent': 'Starte zuerst einen Agenten', 'rm.send': 'Senden', 'rm.close': 'Schließen', 'rm.keys': 'Tasten',
      'rm.offline': 'Offline. Was du schreibst, wartet und geht raus, sobald die Verbindung steht.', 'rm.offlineFor': 'Offline seit {t}. Was du schreibst, wartet.', 'rm.now': 'Jetzt verbinden',
      'rm.qs.held': 'wartet', 'rm.qs.queued': 'offline', 'rm.qs.sending': 'sendet…', 'rm.qs.sent': 'gesendet ✓', 'rm.qs.failed': 'fehlgeschlagen',
      'rm.q.held': 'wartet bis {name} frei ist', 'rm.q.queued': 'wartet auf Verbindung', 'rm.q.sending': 'wird gesendet', 'rm.q.sent': 'gesendet', 'rm.q.failed': 'fehlgeschlagen', 'rm.q.sendNow': 'Jetzt', 'rm.q.edit': 'Bearbeiten', 'rm.q.remove': 'Entfernen', 'rm.q.retry': 'Nochmal',
      'rm.g.needs': 'Braucht dich', 'rm.g.working': 'Arbeitet', 'rm.g.done': 'Fertig', 'rm.g.idle': 'Ruhig', 'rm.inboxEmpty': 'Nichts offen. Kein Agent wartet auf dich.', 'rm.since': 'seit {t}',
      'rm.perm.title': '{name} fragt', 'rm.perm.once': 'Einmal erlauben', 'rm.perm.always': 'Immer', 'rm.perm.deny': 'Ablehnen', 'rm.perm.runs': 'Das läuft wirklich ({n} Befehle):', 'rm.perm.changed': 'Die Anfrage hat sich geändert. Bitte noch einmal prüfen.', 'rm.perm.offline': 'Offline: Antwort nicht gesendet.', 'rm.perm.manual': 'Die Auswahl ließ sich nicht sicher setzen. Bitte im Terminal wählen.',
      'rm.risk.deletes recursively': 'löscht rekursiv', 'rm.risk.force push': 'Force-Push', 'rm.risk.throws away changes': 'verwirft Änderungen', 'rm.risk.runs code from the internet': 'führt Code aus dem Internet aus', 'rm.risk.publishes': 'veröffentlicht',
      'rm.risk.admin rights': 'Admin-Rechte', 'rm.risk.opens permissions': 'öffnet Rechte', 'rm.risk.disk level': 'Datenträger-Ebene', 'rm.risk.writes to a disk': 'schreibt auf ein Laufwerk', 'rm.risk.shuts down': 'fährt herunter', 'rm.risk.touches secrets': 'berührt Geheimnisse', 'rm.risk.changes the registry': 'ändert die Registry',
      'rm.via.;': 'danach', 'rm.via.&&': 'wenn ok', 'rm.via.||': 'sonst', 'rm.via.|': 'Pipe', 'rm.via.&': 'parallel', 'rm.via.⏎': 'nächste Zeile', 'rm.via.encoded': 'kodiert', 'rm.via.eval': 'eval', 'rm.via.inside': 'innen',
      'rm.a.esc': 'Esc senden', 'rm.a.ctrlc': 'Strg+C (stoppen)', 'rm.a.rename': 'Umbenennen', 'rm.a.restart': 'Neu starten', 'rm.a.close': 'Agent schließen', 'rm.a.context': 'Kontext & Kosten', 'rm.a.skill': 'Als Skill sichern', 'rm.a.catch': 'Catch me up',
      'rm.a.team': 'Team, Skills, Routinen', 'rm.a.lang': 'Sprache: Deutsch', 'rm.a.keys': 'Tastenleiste',
      'rm.c.host': 'Rechner', 'rm.c.addr': 'Adresse', 'rm.c.transport': 'Transport', 'rm.c.latency': 'Latenz', 'rm.c.state': 'Status', 'rm.c.server': 'Chorus', 'rm.c.up': 'läuft seit', 'rm.c.model': 'Modell für Zusammenfassungen',
      'rm.c.online': 'verbunden', 'rm.c.connecting': 'verbindet…', 'rm.c.offline': 'offline', 'rm.c.reconnect': 'Neu verbinden', 'rm.c.restart': 'Dienst neu starten', 'rm.c.restartSure': 'Wirklich? Alle Terminals starten neu',
      'rm.c.restarting': 'Chorus startet neu. Die Terminals kommen mit ihren Sitzungen zurück…', 'rm.c.back': 'Chorus ist wieder da.',
      'rm.t.ts': 'Tailscale (WireGuard, Ende-zu-Ende verschlüsselt)', 'rm.t.tsHttps': 'Tailscale HTTPS (WireGuard + TLS)', 'rm.t.https': 'HTTPS (TLS)', 'rm.t.local': 'Dieser Rechner', 'rm.t.lan': 'WLAN · unverschlüsselt (http)',
      'rm.c.lanNote': 'Im WLAN läuft Chorus über http: jeder im selben Netz könnte mitlesen. Für unterwegs und fremde Netze: Tailscale auf beiden Geräten (Ende-zu-Ende verschlüsselt). Das Mikrofon braucht HTTPS: tailscale serve 7777.',
      'rm.c.none': 'kein Modell verbunden (es gibt dann eine kurze Liste statt eines Absatzes)',
      'rm.n.both': 'Ton und Banner', 'rm.n.banner': 'Nur Banner', 'rm.n.sound': 'Nur Ton', 'rm.n.off': 'Nichts', 'rm.n.when': 'Wann', 'rm.n.allow': 'Benachrichtigungen erlauben', 'rm.n.allowed': 'Erlaubt auf diesem Gerät', 'rm.n.blocked': 'Blockiert. In den Browser-/Systemeinstellungen wieder erlauben.',
      'rm.n.ios': 'Auf dem iPhone: zuerst „Zum Home-Bildschirm" hinzufügen und Chorus von dort öffnen, dann erlauben.', 'rm.n.note': 'Gilt nur für dieses Gerät. Für den Agenten, den du gerade ansiehst, kommt nichts. Benachrichtigungen kommen, solange Chorus offen oder im Hintergrund ist; bei ganz geschlossener App noch nicht (kein Web Push).',
      'rm.n.needs': 'Wenn ein Agent dich braucht', 'rm.n.done': 'Wenn ein Agent fertig ist', 'rm.n.error': 'Bei Fehlern', 'rm.n.title.needs': '{name} braucht dich', 'rm.n.title.done': '{name} ist fertig', 'rm.n.title.error': '{name}: Fehler',
      'rm.new.agent': 'Agent', 'rm.new.folder': 'Ordner', 'rm.new.prompt': 'Erster Prompt (optional)', 'rm.new.start': 'Starten', 'rm.new.approval': 'Darf', 'rm.ap.plan': 'nur planen', 'rm.ap.ask': 'fragt bei jedem Schritt', 'rm.ap.edits': 'Dateien ändern', 'rm.new.mates': 'Teammates',
      'rm.ctx.title': 'Kontext · {name}', 'rm.ctx.used': '{used} von {win} Tokens ({pct} %)', 'rm.ctx.model': 'Modell', 'rm.ctx.msgs': 'Nachrichten', 'rm.ctx.compacts': 'kompaktiert', 'rm.ctx.cost': 'Kosten (API-Listenpreis, Schätzung)',
      'rm.ctx.compact': 'Kompaktieren', 'rm.ctx.clear': 'Neu anfangen (/clear)', 'rm.ctx.none': 'Für diesen Agenten gibt es keine Claude-Code-Sitzung zum Auslesen.', 'rm.ctx.guess': 'Mehrere Claude-Agenten im selben Ordner: das ist die zuletzt aktive Sitzung.', 'rm.ctx.sub': 'Mit Abo: im Plan enthalten.',
      'rm.s.ph': 'Wörter aus früheren Gesprächen…', 'rm.s.none': 'Nichts gefunden.', 'rm.s.resume': 'Fortsetzen', 'rm.s.msgs': '{n} Nachrichten',
      'rm.cu.title': 'Catch me up', 'rm.cu.away': 'Seit {t}', 'rm.cu.read': 'Vorlesen', 'rm.cu.stopRead': 'Stopp', 'rm.cu.nothing': 'Keine Agenten offen.', 'rm.cu.local': 'Kurzfassung ohne Modell:',
      'rm.cu.pill': 'Was ist passiert?',
      'rm.sk.title': 'Als Skill sichern', 'rm.sk.drafting': 'Entwurf aus dem Gespräch…', 'rm.sk.name': 'Name', 'rm.sk.desc': 'Wann gilt er (enger Auslöser)', 'rm.sk.body': 'Schritte, Prüfung, vorher fragen', 'rm.sk.save': 'Skill speichern', 'rm.sk.saved': 'Skill „{name}" gespeichert', 'rm.sk.template': 'Kein Modell verbunden: eine Vorlage zum Ausfüllen.',
      'rm.switched': '{name}', 'rm.started': '{name} gestartet',
    },
    en: {
      'rm.inbox': 'Inbox', 'rm.agents': 'Agents', 'rm.actions': 'Actions', 'rm.search': 'Search sessions', 'rm.new': 'New agent', 'rm.conn': 'Connection', 'rm.notify': 'Notifications',
      'rm.to': 'Message to {name}…', 'rm.answer': 'Reply to {name}…', 'rm.noagent': 'Start an agent first', 'rm.send': 'Send', 'rm.close': 'Close', 'rm.keys': 'Keys',
      'rm.offline': 'Offline. What you write waits and goes out once the connection is back.', 'rm.offlineFor': 'Offline for {t}. What you write waits.', 'rm.now': 'Connect now',
      'rm.qs.held': 'waiting', 'rm.qs.queued': 'offline', 'rm.qs.sending': 'sending…', 'rm.qs.sent': 'sent ✓', 'rm.qs.failed': 'failed',
      'rm.q.held': 'waits until {name} is free', 'rm.q.queued': 'waits for the connection', 'rm.q.sending': 'sending', 'rm.q.sent': 'sent', 'rm.q.failed': 'failed', 'rm.q.sendNow': 'Now', 'rm.q.edit': 'Edit', 'rm.q.remove': 'Remove', 'rm.q.retry': 'Retry',
      'rm.g.needs': 'Needs you', 'rm.g.working': 'Working', 'rm.g.done': 'Done', 'rm.g.idle': 'Quiet', 'rm.inboxEmpty': 'All clear. No agent is waiting for you.', 'rm.since': 'for {t}',
      'rm.perm.title': '{name} asks', 'rm.perm.once': 'Allow once', 'rm.perm.always': 'Always', 'rm.perm.deny': 'Deny', 'rm.perm.runs': 'What really runs ({n} commands):', 'rm.perm.changed': 'The request changed. Please check again.', 'rm.perm.offline': 'Offline: answer not sent.', 'rm.perm.manual': 'Could not set the choice safely. Please pick it in the terminal.',
      'rm.via.;': 'then', 'rm.via.&&': 'if ok', 'rm.via.||': 'else', 'rm.via.|': 'pipe', 'rm.via.&': 'parallel', 'rm.via.⏎': 'next line', 'rm.via.encoded': 'encoded', 'rm.via.eval': 'eval', 'rm.via.inside': 'inside',
      'rm.a.esc': 'Send Esc', 'rm.a.ctrlc': 'Ctrl+C (stop)', 'rm.a.rename': 'Rename', 'rm.a.restart': 'Restart', 'rm.a.close': 'Close agent', 'rm.a.context': 'Context & cost', 'rm.a.skill': 'Save as skill', 'rm.a.catch': 'Catch me up',
      'rm.a.team': 'Team, skills, routines', 'rm.a.lang': 'Language: English', 'rm.a.keys': 'Key row',
      'rm.c.host': 'Computer', 'rm.c.addr': 'Address', 'rm.c.transport': 'Transport', 'rm.c.latency': 'Latency', 'rm.c.state': 'State', 'rm.c.server': 'Chorus', 'rm.c.up': 'running for', 'rm.c.model': 'Model for summaries',
      'rm.c.online': 'connected', 'rm.c.connecting': 'connecting…', 'rm.c.offline': 'offline', 'rm.c.reconnect': 'Reconnect', 'rm.c.restart': 'Restart the service', 'rm.c.restartSure': 'Sure? All terminals restart',
      'rm.c.restarting': 'Chorus is restarting. The terminals come back with their sessions…', 'rm.c.back': 'Chorus is back.',
      'rm.t.ts': 'Tailscale (WireGuard, end-to-end encrypted)', 'rm.t.tsHttps': 'Tailscale HTTPS (WireGuard + TLS)', 'rm.t.https': 'HTTPS (TLS)', 'rm.t.local': 'This computer', 'rm.t.lan': 'Wi-Fi · not encrypted (http)',
      'rm.c.lanNote': 'On Wi-Fi Chorus runs over http: anyone on the same network could read along. On the go and on other networks: Tailscale on both devices (end-to-end encrypted). The microphone needs HTTPS: tailscale serve 7777.',
      'rm.c.none': 'no model connected (you get a short list instead of a paragraph)',
      'rm.n.both': 'Sound and banner', 'rm.n.banner': 'Banner only', 'rm.n.sound': 'Sound only', 'rm.n.off': 'Nothing', 'rm.n.when': 'When', 'rm.n.allow': 'Allow notifications', 'rm.n.allowed': 'Allowed on this device', 'rm.n.blocked': 'Blocked. Allow them again in the browser/system settings.',
      'rm.n.ios': 'On iPhone: first “Add to Home Screen” and open Chorus from there, then allow.', 'rm.n.note': 'For this device only. Nothing comes for the agent you are looking at. Notifications arrive while Chorus is open or in the background; not yet when it is fully closed (no Web Push).',
      'rm.n.needs': 'When an agent needs you', 'rm.n.done': 'When an agent is done', 'rm.n.error': 'On errors', 'rm.n.title.needs': '{name} needs you', 'rm.n.title.done': '{name} is done', 'rm.n.title.error': '{name}: error',
      'rm.new.agent': 'Agent', 'rm.new.folder': 'Folder', 'rm.new.prompt': 'First prompt (optional)', 'rm.new.start': 'Start', 'rm.new.approval': 'May', 'rm.ap.plan': 'only plan', 'rm.ap.ask': 'ask at every step', 'rm.ap.edits': 'change files', 'rm.new.mates': 'Teammates',
      'rm.ctx.title': 'Context · {name}', 'rm.ctx.used': '{used} of {win} tokens ({pct} %)', 'rm.ctx.model': 'Model', 'rm.ctx.msgs': 'Messages', 'rm.ctx.compacts': 'compacted', 'rm.ctx.cost': 'Cost (API list price, estimate)',
      'rm.ctx.compact': 'Compact', 'rm.ctx.clear': 'Start fresh (/clear)', 'rm.ctx.none': 'There is no Claude Code session to read for this agent.', 'rm.ctx.guess': 'Several Claude agents in the same folder: this is the most recently active session.', 'rm.ctx.sub': 'With a subscription: included in the plan.',
      'rm.s.ph': 'Words from earlier conversations…', 'rm.s.none': 'Nothing found.', 'rm.s.resume': 'Resume', 'rm.s.msgs': '{n} messages',
      'rm.cu.title': 'Catch me up', 'rm.cu.away': 'Since {t}', 'rm.cu.read': 'Read aloud', 'rm.cu.stopRead': 'Stop', 'rm.cu.nothing': 'No agents open.', 'rm.cu.local': 'Short version without a model:',
      'rm.cu.pill': 'What happened?',
      'rm.sk.title': 'Save as skill', 'rm.sk.drafting': 'Drafting from the conversation…', 'rm.sk.name': 'Name', 'rm.sk.desc': 'When it applies (narrow trigger)', 'rm.sk.body': 'Steps, check, ask first', 'rm.sk.save': 'Save skill', 'rm.sk.saved': 'Skill “{name}” saved', 'rm.sk.template': 'No model connected: a template to fill in.',
      'rm.switched': '{name}', 'rm.started': '{name} started',
    },
  });
  const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const P = {
    inbox: '<path d="M3 13h5l1.5 3h5L16 13h5"/><path d="M5.5 5h13L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5L5.5 5Z"/>', search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>', plus: '<path d="M12 5v14M5 12h14"/>',
    more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>', send: '<path d="M5 12h13M13 6l6 6-6 6"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>',
    esc: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>', stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>', pen: '<path d="M4 20h4L19 9l-4-4L4 16v4Z"/>', restart: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5"/>',
    gauge: '<path d="M4 18a8 8 0 1 1 16 0"/><path d="m12 18 4-6"/>', star: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4"/><circle cx="12" cy="12" r="3"/>', spark: '<path d="M4 6h16M4 12h10M4 18h6"/>', team: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.5 3-5.5 6.5-5.5s6.5 2 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18.5 14.6c2 .8 3 2.6 3 5.4"/>',
    bell: '<path d="M6 9a6 6 0 1 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9Z"/><path d="M10 20a2 2 0 0 0 4 0"/>', wifi: '<path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.5" r="1"/>', play: '<path d="M7 5v14l11-7Z"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3Z"/>', keys: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>', close: '<path d="M6 6l12 12M18 6 6 18"/>',
  };
  const icon = n => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (P[n] || '') + '</svg>';
  const buzz = p => { try { if (navigator.vibrate) navigator.vibrate(p); } catch {} };
  const phoneMq = matchMedia('(max-width:760px)');
  const isPhone = () => phoneMq.matches;
  const R = { host: '', info: null, awayAt: 0, ready: false, sheet: null, keys: false };
  try { R.awayAt = Number(localStorage.chorusAwayAt) || 0; } catch {}
  const pref = Object.assign({ mode: 'both', needs: true, done: true, error: true }, (() => { try { return JSON.parse(localStorage.chorusNotify || '{}'); } catch { return {}; } })());
  const savePref = () => { try { localStorage.chorusNotify = JSON.stringify(pref); } catch {} };

  // ── sheets ──
  function sheet({ title, body, cls = '', head = '', onClose } = {}) {
    if (R.sheet) R.sheet.close(true);
    const back = document.activeElement;
    const scrim = document.createElement('div'); scrim.className = 'rm-scrim';
    const el = document.createElement('div'); el.className = 'rm-sheet ' + cls; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', title); el.tabIndex = -1;
    el.innerHTML = `<button type="button" class="rm-grab" aria-label="${E(CT('rm.close'))}"></button><div class="rm-sh-head"><h3>${E(title)}</h3>${head}<button type="button" class="rm-close" aria-label="${E(CT('rm.close'))}">${icon('close')}</button></div><div class="rm-sh-body"></div>`;
    const bodyEl = el.querySelector('.rm-sh-body');
    if (typeof body === 'string') bodyEl.innerHTML = body; else if (body) bodyEl.append(body);
    document.body.append(scrim, el);
    requestAnimationFrame(() => { scrim.classList.add('on'); el.classList.add('on'); });
    let closed = false;
    const close = quick => {
      if (closed) return; closed = true; if (R.sheet && R.sheet.el === el) R.sheet = null;
      el.classList.remove('on'); scrim.classList.remove('on'); el.style.transform = '';
      setTimeout(() => { el.remove(); scrim.remove(); }, quick ? 0 : 330);
      document.removeEventListener('keydown', key, true);
      if (onClose) onClose();
      if (back && back.isConnected && !quick) try { back.focus({ preventScroll: true }); } catch {}
    };
    const key = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key !== 'Tab') return; // the focus stays inside the sheet
      const f = [...el.querySelectorAll('button,textarea,input,select,[tabindex]:not([tabindex="-1"]),a[href]')].filter(x => !x.disabled && x.offsetParent);
      if (!f.length) return; const i = f.indexOf(document.activeElement);
      if (e.shiftKey && (i <= 0)) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    };
    document.addEventListener('keydown', key, true);
    scrim.addEventListener('click', () => close());
    el.querySelector('.rm-close').addEventListener('click', () => close());
    el.querySelector('.rm-grab').addEventListener('click', () => close());
    // drag down to dismiss (handle or header)
    let drag = null;
    const startDrag = e => { if (e.target.closest('.rm-close') || isPhone() === false) return; drag = { y: e.clientY, t: performance.now(), id: e.pointerId, dy: 0 }; el.classList.add('drag'); try { e.currentTarget.setPointerCapture(e.pointerId); } catch {} };
    const moveDrag = e => { if (!drag || e.pointerId !== drag.id) return; drag.dy = Math.max(0, e.clientY - drag.y); el.style.transform = 'translateY(' + drag.dy + 'px)'; scrim.style.opacity = String(Math.max(0, 1 - drag.dy / (el.offsetHeight || 400))); };
    const endDrag = e => { if (!drag || e.pointerId !== drag.id) return; const v = drag.dy / Math.max(1, performance.now() - drag.t); el.classList.remove('drag'); scrim.style.opacity = ''; if (drag.dy > el.offsetHeight * 0.3 || v > 0.6) close(); else el.style.transform = ''; drag = null; };
    for (const h of [el.querySelector('.rm-grab'), el.querySelector('.rm-sh-head')]) { h.addEventListener('pointerdown', startDrag); h.addEventListener('pointermove', moveDrag); h.addEventListener('pointerup', endDrag); h.addEventListener('pointercancel', endDrag); }
    setTimeout(() => { const f = el.querySelector('.rm-sh-body input,.rm-sh-body textarea') || el; try { f.focus({ preventScroll: true }); } catch {} }, 60);
    R.sheet = { el, body: bodyEl, close };
    return R.sheet;
  }

  // ── agents ──
  const agents = () => S.order.map(id => S.panes.get(id)).filter(Boolean);
  const cur = () => S.active && S.panes.get(S.active);
  const base = p => { const c = String(p.meta.cwd || ''); return c.split(/[\\/]/).filter(Boolean).pop() || c; };
  function openAgent(id, { from = 0 } = {}) {
    const p = S.panes.get(id); if (!p) return;
    if (S.view !== 'terminals') go('terminals');
    if (p.meta.tab && window.BFv2 && BFv2.switchTab && S.tab && p.meta.tab !== S.tab) { try { BFv2.switchTab(p.meta.tab); } catch {} }
    setActive(id);
    if (from && isPhone()) { p.el.classList.remove('rm-slide'); p.el.style.transform = 'translateX(' + (from * 28) + '%)'; p.el.style.opacity = '0'; requestAnimationFrame(() => requestAnimationFrame(() => { p.el.classList.add('rm-slide'); p.el.style.transform = ''; p.el.style.opacity = ''; })); }
    renderBar();
  }
  function step(dir) {
    const list = agents(); if (list.length < 2) return false;
    const i = Math.max(0, list.findIndex(p => p.meta.id === S.active)), next = list[(i + dir + list.length) % list.length];
    buzz(6); openAgent(next.meta.id, { from: dir }); return true;
  }

  // ── build the phone UI ──
  let top, bar, offline, ta, dict;
  function build() {
    const view = $('#view-terminals');
    top = document.createElement('div'); top.id = 'rmTop';
    top.innerHTML = `<button type="button" class="rm-host" id="rmHost" aria-label="${E(CT('rm.conn'))}"><span class="rm-dot connecting" id="rmDot"></span><b id="rmHostName">…</b><small id="rmLat"></small></button><span class="rm-sp"></span><button type="button" class="rm-catch" id="rmCatch" hidden>${E(CT('rm.cu.pill'))}</button>`
      + `<button type="button" class="rm-ib" id="rmInbox" aria-label="${E(CT('rm.inbox'))}">${icon('inbox')}<span class="rm-badge" id="rmInboxN"></span></button><button type="button" class="rm-ib" id="rmSearch" aria-label="${E(CT('rm.search'))}">${icon('search')}</button><button type="button" class="rm-ib" id="rmNew" aria-label="${E(CT('rm.new'))}">${icon('plus')}</button>`;
    offline = document.createElement('div'); offline.id = 'rmOffline'; offline.setAttribute('role', 'status'); offline.setAttribute('aria-live', 'polite');
    offline.innerHTML = `<span></span><button type="button">${E(CT('rm.now'))}</button>`;
    bar = document.createElement('div'); bar.id = 'rmBar';
    bar.innerHTML = `<div class="rm-perm" id="rmPerm" aria-live="assertive"></div><div class="rm-chips" id="rmChips" aria-live="polite"></div>`
      + `<div class="rm-agent"><button type="button" class="rm-who" id="rmWho"><span id="rmRing"></span><span class="rm-names"><b id="rmName">…</b><span class="rm-sub" id="rmSub"></span></span><span id="rmPill"></span></button><span class="rm-pos" id="rmPos" aria-hidden="true"></span><button type="button" class="rm-ib" id="rmMore" aria-label="${E(CT('rm.actions'))}">${icon('more')}</button></div>`
      + `<div class="rm-composer"><div class="rm-field"><textarea id="rmText" rows="1" enterkeyhint="enter" autocomplete="off" autocapitalize="sentences" spellcheck="true"></textarea></div><span id="rmMicSlot"></span><button type="button" class="rm-send" id="rmSend" aria-label="${E(CT('rm.send'))}">${icon('send')}</button></div>`
      + `<div class="rm-keys" role="group" aria-label="${E(CT('rm.keys'))}">${[['Esc', '\x1b'], ['Tab', '\t'], ['⇧Tab', '\x1b[Z'], ['^C', '\x03'], ['↑', '\x1b[A'], ['↓', '\x1b[B'], ['←', '\x1b[D'], ['→', '\x1b[C'], ['⏎', '\r']].map(([l, k]) => `<button type="button" data-k="${E(k)}" aria-label="${E(l)}">${E(l)}</button>`).join('')}</div>`;
    view.prepend(top); top.after(offline);
    view.append(bar);
    ta = bar.querySelector('#rmText');
    dict = window.BFDictate.attach(ta, { host: bar.querySelector('#rmMicSlot'), row: bar.querySelector('.rm-composer') });
    // events
    top.querySelector('#rmHost').onclick = openConn;
    top.querySelector('#rmInbox').onclick = () => openAgents(true);
    top.querySelector('#rmSearch').onclick = openSessions;
    top.querySelector('#rmNew').onclick = openNew;
    top.querySelector('#rmCatch').onclick = openCatchup;
    offline.querySelector('button').onclick = () => BFNet.reconnect();
    bar.querySelector('#rmWho').onclick = () => openAgents(false);
    bar.querySelector('#rmMore').onclick = openActions;
    bar.querySelector('#rmSend').onclick = sendText;
    bar.querySelector('.rm-keys').addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b && S.active) { BFNet.keys(S.active, b.dataset.k) || toast(CT('rm.perm.offline'), 'bad'); buzz(5); } });
    bar.querySelector('.rm-keys').addEventListener('pointerdown', e => e.preventDefault()); // keeps the keyboard open
    ta.addEventListener('input', grow);
    ta.addEventListener('focus', () => bar.classList.add('typing'));
    ta.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== ta && !bar.contains(document.activeElement)) bar.classList.remove('typing'); }, 150));
    ta.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendText(); } });
    bar.querySelector('#rmPerm').addEventListener('click', permClick);
    bar.querySelector('#rmChips').addEventListener('click', chipClick);
    swipe(bar.querySelector('.rm-agent'));
    swipe($('#grid'));
  }
  function grow() { ta.style.height = 'auto'; ta.style.height = Math.min(132, Math.max(48, ta.scrollHeight)) + 'px'; bar.querySelector('#rmSend').disabled = !ta.value.trim() || !S.active; bar.classList.toggle('dictated', !!ta.value.trim()); }

  function sendText() {
    const p = cur(), text = ta.value.trim();
    if (!p) return toast(CT('rm.noagent'), 'bad');
    if (!text) return;
    const st = BFStatus.get(p.meta.id).state;
    BFNet.say(p.meta.id, text, { hold: st === 'working' }); // the agent is busy: it waits as a chip you can still edit
    ta.value = ''; grow(); dict.sent(); buzz(8);
    renderChips();
  }

  // ── rendering ──
  function renderTop() {
    if (!top) return;
    const s = BFNet.state, lat = BFNet.latency;
    top.querySelector('#rmDot').className = 'rm-dot ' + s;
    top.querySelector('#rmHostName').textContent = R.host || location.hostname;
    top.querySelector('#rmLat').textContent = s === 'online' && lat != null ? lat + ' ms' : '';
    const n = BFStatus.all().filter(a => a.state === 'needs' || a.state === 'error').length;
    top.querySelector('#rmInboxN').textContent = n ? String(n) : '';
    top.querySelector('#rmInbox').setAttribute('aria-label', CT('rm.inbox') + (n ? ' (' + n + ')' : ''));
    const off = s !== 'online' && R.ready;
    offline.classList.toggle('on', off);
    if (off) offline.querySelector('span').textContent = BFNet.downSince && Date.now() - BFNet.downSince > 4000 ? CT('rm.offlineFor', { t: CI18N.ago(BFNet.downSince).replace(/^vor /, '') }) : CT('rm.offline');
  }
  function renderBar() {
    if (!bar) return;
    const p = cur(), list = agents();
    if (!p) {
      bar.querySelector('#rmRing').innerHTML = ''; bar.querySelector('#rmName').textContent = CT('rm.noagent'); bar.querySelector('#rmSub').textContent = '';
      bar.querySelector('#rmPill').innerHTML = ''; bar.querySelector('#rmPos').textContent = ''; ta.placeholder = CT('rm.noagent'); ta.disabled = true;
      bar.querySelector('#rmPerm').innerHTML = ''; renderChips(); grow(); return;
    }
    ta.disabled = false;
    const st = BFStatus.get(p.meta.id);
    bar.querySelector('#rmRing').innerHTML = BFStatus.ring(p.meta.id, 34);
    bar.querySelector('#rmName').textContent = p.meta.name;
    bar.querySelector('#rmSub').textContent = base(p) + (st.state !== 'idle' && st.since ? ' · ' + CT('rm.since', { t: CI18N.ago(st.since).replace(/^vor /, '').replace(/ ago$/, '') }) : '');
    bar.querySelector('#rmPill').innerHTML = BFStatus.pill(st.state, { compact: true });
    const i = list.findIndex(x => x === p);
    bar.querySelector('#rmPos').textContent = list.length > 1 ? (i + 1) + '/' + list.length : '';
    bar.querySelector('#rmWho').setAttribute('aria-label', p.meta.name + ', ' + BFStatus.label(st.state) + ' · ' + CT('rm.agents'));
    ta.placeholder = CT(st.state === 'needs' ? 'rm.answer' : 'rm.to', { name: p.meta.name });
    renderPerm(); renderChips(); grow();
  }

  // ── permission card ──
  let shownPrompt = null;
  function renderPerm() {
    const el = bar.querySelector('#rmPerm'), p = cur();
    const st = p ? BFStatus.get(p.meta.id) : null, pr = st && st.state === 'needs' ? st.prompt : null;
    shownPrompt = pr ? { id: p.meta.id, sig: JSON.stringify([pr.command, pr.options.map(o => o.label)]), pr } : null;
    if (!pr) { el.innerHTML = ''; return; }
    const roles = StatusCore.roles(pr), cmd = StatusCore.joinWrapped(pr.command, 0), an = cmd ? StatusCore.analyse(cmd) : null;
    const opt = n => pr.options.find(o => o.n === n);
    let html = `<h4>${BFStatus.ring(p.meta.id, 24)}<span>${E(CT('rm.perm.title', { name: p.meta.name }))}${pr.title ? ' · ' + E(pr.title) : ''}</span></h4>`;
    if (pr.command.length) html += `<pre>${E(pr.command.join('\n'))}</pre>`;
    if (an && (an.hidden || an.risky)) html += `<p class="rm-q">${E(CT('rm.perm.runs', { n: an.parts.length }))}</p><ul class="rm-parts">${an.parts.map(x => `<li class="${x.risk.length ? 'risk' : ''}"><i>${E(x.via ? CT('rm.via.' + x.via) !== 'rm.via.' + x.via ? CT('rm.via.' + x.via) : x.via : '')}</i><code style="padding-left:${x.depth * 10}px">${E(x.text)}</code>${x.risk.length ? `<b>${E(x.risk.map(r => { const k = 'rm.risk.' + r, t = CT(k); return t === k ? r : t; }).join(', '))}</b>` : ''}</li>`).join('')}</ul>`;
    if (pr.desc) html += `<p class="rm-q">${E(pr.desc)}</p>`;
    if (pr.question) html += `<p class="rm-q">${E(pr.question)}</p>`;
    const btn = (n, cls, label) => n ? `<button type="button" class="${cls}" data-n="${n}" title="${E(opt(n) ? opt(n).label : '')}">${E(label)}</button>` : `<button type="button" disabled aria-hidden="true">–</button>`;
    if (pr.kind === 'yesno') html += `<div class="rm-acts">${btn(2, 'no', CT('rm.perm.deny'))}<span></span>${btn(1, 'yes', CT('rm.perm.once'))}</div>`;
    else html += `<div class="rm-acts">${btn(roles.deny, 'no', CT('rm.perm.deny'))}${btn(roles.always, '', CT('rm.perm.always'))}${btn(roles.once, 'yes', CT('rm.perm.once'))}</div>`;
    el.innerHTML = html;
  }
  function permClick(e) {
    const b = e.target.closest('button[data-n]'); if (!b || !shownPrompt) return;
    const id = shownPrompt.id, sig = shownPrompt.sig;
    if (BFNet.state !== 'online') { toast(CT('rm.perm.offline'), 'bad'); return; }
    buzz(12); bar.querySelectorAll('#rmPerm button').forEach(x => { x.disabled = true; });
    // choose() reads the screen before every key: a different question there (or none) stops it before anything is sent
    choose(id, Number(b.dataset.n), sig).then(r => { if (r !== true) { toast(CT(r === 'changed' ? 'rm.perm.changed' : 'rm.perm.manual'), 'bad'); renderPerm(); } });
  }
  // Picks option n the way a hand would, and looks before it confirms: one arrow key, read the screen, until the marker sits
  // on n; only then Enter. Keys sent in one go can arrive as one unknown key, or late; a wrong answer is worse than none.
  const nap = ms => new Promise(r => setTimeout(r, ms));
  async function choose(id, n, sig) {
    const p = S.panes.get(id); if (!p) return false;
    // straight from the screen (the status waits for quiet; right after a key the agent is still redrawing)
    const read = async () => { for (let i = 0; i < 6; i++) { const pr = StatusCore.parsePrompt(BFStatus.lines(p, 34)); if (pr) return pr; await nap(120); } return null; };
    for (let step = 0; step < 8; step++) {
      const pr = await read();
      if (!pr || JSON.stringify([pr.command, pr.options.map(o => o.label)]) !== sig) return 'changed'; // not the question we answer: never guess
      const idx = pr.options.findIndex(o => o.n === n); if (idx < 0) return false;
      if (pr.kind === 'yesno') { BFNet.keys(id, pr.options[idx].key); await nap(150); BFNet.keys(id, '\r'); return true; }
      if (idx === pr.selected) { BFNet.keys(id, '\r'); return true; }
      if (!BFNet.keys(id, idx > pr.selected ? '\x1b[B' : '\x1b[A')) return false;
      await nap(260);
    }
    return false;
  }

  // ── queued messages ──
  function renderChips() {
    if (!bar) return;
    const p = cur(), el = bar.querySelector('#rmChips');
    const list = p ? BFNet.outbox.items.filter(x => x.term === p.meta.id) : [];
    el.innerHTML = list.map(x => `<div class="rm-chip ${x.state}" data-mid="${E(x.mid)}" role="group" aria-label="${E(x.text + ' · ' + CT('rm.q.' + x.state, { name: p.meta.name }))}"><span title="${E(x.text)}">${E(x.text)}</span><em title="${E(CT('rm.q.' + x.state, { name: p.meta.name }))}">${E(CT('rm.qs.' + x.state))}</em>`
      + (x.state === 'held' ? `<button type="button" data-a="now">${E(CT('rm.q.sendNow'))}</button><button type="button" data-a="edit" aria-label="${E(CT('rm.q.edit'))}">✎</button>` : '')
      + (x.state === 'failed' ? `<button type="button" data-a="retry">${E(CT('rm.q.retry'))}</button>` : '')
      + (['held', 'queued', 'failed'].includes(x.state) ? `<button type="button" data-a="del" aria-label="${E(CT('rm.q.remove'))}">✕</button>` : '') + '</div>').join('');
  }
  function chipClick(e) {
    const b = e.target.closest('button[data-a]'); if (!b) return; const mid = b.closest('[data-mid]').dataset.mid, it = BFNet.outbox.items.find(x => x.mid === mid); if (!it) return;
    if (b.dataset.a === 'now') BFNet.sendNow(mid);
    if (b.dataset.a === 'edit') { BFNet.outbox.remove(mid); ta.value = (ta.value ? ta.value + '\n' : '') + it.text; grow(); dict.sync(); ta.focus(); }
    if (b.dataset.a === 'retry') { BFNet.outbox.retry(mid); BFNet.flush(); }
    if (b.dataset.a === 'del') BFNet.outbox.remove(mid);
    renderChips();
  }

  // ── swipe between agents ──
  function swipe(el) {
    if (!el) return;
    let s = null;
    // capture phase: the terminal's own touch scrolling stops these events before they would bubble up to here
    const opt = { passive: true, capture: true };
    el.addEventListener('touchstart', e => { if (!isPhone() || e.touches.length !== 1 || e.target.closest('textarea,input,.rm-keys,.rm-chips,.rm-perm')) return; const t = e.touches[0]; s = { x: t.clientX, y: t.clientY, t: performance.now(), dx: 0, h: null }; }, opt);
    el.addEventListener('touchmove', e => {
      if (!s) return; const t = e.touches[0], dx = t.clientX - s.x, dy = t.clientY - s.y;
      if (s.h === null && Math.hypot(dx, dy) > 12) s.h = Math.abs(dx) > Math.abs(dy) * 1.4;
      if (!s.h) return;
      s.dx = dx; const p = cur(); if (p && agents().length > 1) { p.el.classList.remove('rm-slide'); p.el.style.transform = 'translateX(' + dx * 0.6 + 'px)'; p.el.style.opacity = String(1 - Math.min(0.5, Math.abs(dx) / 600)); }
    }, opt);
    const end = () => {
      if (!s) return; const v = Math.abs(s.dx) / Math.max(1, performance.now() - s.t), p = cur();
      if (s.h && (Math.abs(s.dx) > 70 || v > 0.45) && agents().length > 1) { if (p) { p.el.style.transform = ''; p.el.style.opacity = ''; } step(s.dx < 0 ? 1 : -1); }
      else if (p) { p.el.classList.add('rm-slide'); p.el.style.transform = ''; p.el.style.opacity = ''; }
      s = null;
    };
    el.addEventListener('touchend', end, true); el.addEventListener('touchcancel', end, true);
  }

  // ── sheets: agents / inbox ──
  function agentRow(p, current) {
    const st = BFStatus.get(p.meta.id), last = (BFStatus.lines(p, 12).filter(l => l.trim()).pop() || '').trim();
    return `<button type="button" class="rm-row${current ? ' cur' : ''}" data-id="${E(p.meta.id)}">${BFStatus.ring(p.meta.id, 38)}<span class="rm-t"><b>${E(p.meta.name)}</b><small>${E(base(p))}${p.meta.model ? ' · ' + E(p.meta.model) : ''}</small>${last ? `<code>${E(last.slice(0, 120))}</code>` : ''}</span><span class="rm-r">${BFStatus.pill(st.state, { compact: true })}${st.since && st.state !== 'idle' ? `<small>${E(CI18N.ago(st.since))}</small>` : ''}</span></button>`;
  }
  function openAgents(inbox) {
    const body = document.createElement('div');
    const draw = () => {
      const list = agents(); if (!list.length) { body.innerHTML = `<p class="rm-empty">${E(CT('rm.noagent'))}</p>`; return; }
      const groups = [['needs', ['needs', 'error']], ['working', ['working']], ['done', ['done']], ...(inbox ? [] : [['idle', ['idle']]])];
      let html = ''; let any = false;
      for (const [g, states] of groups) {
        const ps = list.filter(p => states.includes(BFStatus.get(p.meta.id).state)); if (!ps.length) continue; any = true;
        html += `<div class="rm-group">${E(CT('rm.g.' + g))} · ${ps.length}</div>` + ps.map(p => agentRow(p, p.meta.id === S.active)).join('');
      }
      body.innerHTML = any ? html : `<p class="rm-empty">${E(CT('rm.inboxEmpty'))}</p>`;
    };
    draw();
    const sh = sheet({ title: CT(inbox ? 'rm.inbox' : 'rm.agents'), body, head: `<button type="button" class="rm-catch" data-catch>${E(CT('rm.a.catch'))}</button>` });
    sh.el.querySelector('[data-catch]').onclick = () => openCatchup();
    body.addEventListener('click', e => { const r = e.target.closest('[data-id]'); if (r) { sh.close(); openAgent(r.dataset.id); } });
    const off = BFStatus.on(() => { if (R.sheet === sh) draw(); else off(); });
  }

  // ── actions ──
  function openActions() {
    const p = cur(), claude = p && p.meta.preset === 'claude';
    const A = [
      p && ['esc', 'rm.a.esc', () => BFNet.keys(p.meta.id, '\x1b')], p && ['stop', 'rm.a.ctrlc', () => BFNet.keys(p.meta.id, '\x03')],
      p && ['pen', 'rm.a.rename', () => p.rename(document.getElementById('rmName'))], p && ['restart', 'rm.a.restart', () => send({ t: 'restart', id: p.meta.id })],
      claude && ['gauge', 'rm.a.context', () => openContext(p)], p && window.BFTeam && ['star', 'rm.a.skill', () => openSkill(p)], // skills belong to the Team page (public/team.js), which is not loaded any more
      ['spark', 'rm.a.catch', openCatchup], ['search', 'rm.search', openSessions], ['plus', 'rm.new', openNew], window.BFTeam && ['team', 'rm.a.team', () => BFTeam.open()],
      ['keys', 'rm.a.keys', () => { R.keys = !R.keys; bar.classList.toggle('keys', R.keys); }],
      ['bell', 'rm.notify', openNotify], ['wifi', 'rm.conn', openConn],
      ['globe', CI18N.lang === 'de' ? 'rm.a.lang' : 'rm.a.lang', () => { CI18N.set(CI18N.lang === 'de' ? 'en' : 'de'); relabel(); }],
      p && ['close', 'rm.a.close', () => closePane(p.meta.id), 'danger wide'],
    ].filter(Boolean);
    const body = `<div class="rm-grid">${A.map((a, i) => `<button type="button" class="rm-act ${a[3] || ''}" data-i="${i}">${icon(a[0])}<span>${E(CT(a[1]))}</span></button>`).join('')}</div>`;
    const sh = sheet({ title: p ? p.meta.name : CT('rm.actions'), body });
    sh.body.addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (!b) return; const a = A[+b.dataset.i]; const keep = ['keys'].includes(a[0]); if (!keep) sh.close(true); a[2](); if (keep) sh.close(); });
  }
  function relabel() { // texts in the bar and head after a language switch
    if (!top) return;
    top.querySelector('#rmHost').setAttribute('aria-label', CT('rm.conn')); top.querySelector('#rmCatch').textContent = CT('rm.cu.pill');
    top.querySelector('#rmSearch').setAttribute('aria-label', CT('rm.search')); top.querySelector('#rmNew').setAttribute('aria-label', CT('rm.new'));
    bar.querySelector('#rmMore').setAttribute('aria-label', CT('rm.actions')); bar.querySelector('#rmSend').setAttribute('aria-label', CT('rm.send'));
    offline.querySelector('button').textContent = CT('rm.now'); renderAll();
  }

  // ── connection ──
  function transport() {
    const hn = location.hostname, https = location.protocol === 'https:';
    if (/\.ts\.net$/i.test(hn)) return ['rm.t.tsHttps', 'ok'];
    const m = hn.match(/^100\.(\d+)\./); if (m && +m[1] >= 64 && +m[1] <= 127) return [https ? 'rm.t.tsHttps' : 'rm.t.ts', 'ok'];
    if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(hn)) return ['rm.t.local', 'ok'];
    return https ? ['rm.t.https', 'ok'] : ['rm.t.lan', 'warn'];
  }
  const dur = ms => { const m = Math.floor(ms / 6e4), h = Math.floor(m / 60), d = Math.floor(h / 24); return d ? d + ' d ' + (h % 24) + ' h' : h ? h + ' h ' + (m % 60) + ' min' : m + ' min'; };
  async function openConn() {
    const body = document.createElement('div');
    const draw = () => {
      const [tk, lvl] = transport(), i = R.info;
      body.innerHTML = `<dl class="rm-kv"><dt>${E(CT('rm.c.host'))}</dt><dd>${E(R.host || '…')}</dd><dt>${E(CT('rm.c.addr'))}</dt><dd><code>${E(location.host)}</code></dd><dt>${E(CT('rm.c.transport'))}</dt><dd>${E(CT(tk))}</dd>`
        + `<dt>${E(CT('rm.c.state'))}</dt><dd>${E(CT('rm.c.' + BFNet.state))}</dd><dt>${E(CT('rm.c.latency'))}</dt><dd>${BFNet.latency != null ? BFNet.latency + ' ms' : '–'}</dd>`
        + (i ? `<dt>${E(CT('rm.c.server'))}</dt><dd>${E(i.version)} · ${E(CT('rm.c.up'))} ${E(dur(i.uptime))}</dd><dt>${E(CT('rm.c.model'))}</dt><dd>${E(i.model ? i.model.name : CT('rm.c.none'))}</dd>` : '') + `</dl>`
        + (lvl === 'warn' ? `<p class="rm-note warn">${E(CT('rm.c.lanNote'))}</p>` : '')
        + `<div class="rm-btns"><button type="button" class="rm-btn" data-a="re">${E(CT('rm.c.reconnect'))}</button><button type="button" class="rm-btn danger" data-a="restart">${E(CT('rm.c.restart'))}</button></div><p class="rm-note" data-msg hidden></p>`;
    };
    draw();
    const sh = sheet({ title: CT('rm.conn'), body });
    const offs = [BFNet.on('latency', () => R.sheet === sh && !body.querySelector('[data-a=restart].sure') && draw()), BFNet.on('state', () => R.sheet === sh && draw())];
    sh.el.addEventListener('transitionend', () => { if (R.sheet !== sh) offs.forEach(f => f()); });
    api('/api/remote/info').then(i => { R.info = i; R.host = i.host; if (R.sheet === sh) draw(); }).catch(() => {});
    body.addEventListener('click', async e => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      if (b.dataset.a === 're') { BFNet.reconnect(); buzz(8); }
      if (b.dataset.a === 'restart') {
        if (!b.classList.contains('sure')) { b.classList.add('sure'); b.textContent = CT('rm.c.restartSure'); return; }
        const msg = body.querySelector('[data-msg]'); b.disabled = true;
        try { const before = R.info ? R.info.pid : 0; await api('/api/remote/restart', { method: 'POST' }); msg.hidden = false; msg.textContent = CT('rm.c.restarting');
          const t0 = Date.now(); const poll = async () => { if (Date.now() - t0 > 60000) return; try { const i = await api('/api/remote/info'); if (i.pid !== before) { R.info = i; msg.textContent = CT('rm.c.back'); BFNet.reconnect(); return; } } catch {} setTimeout(poll, 1000); }; setTimeout(poll, 1500);
        } catch (err) { msg.hidden = false; msg.textContent = err.message; b.disabled = false; }
      }
    });
  }

  // ── notifications (this device) ──
  function openNotify() {
    const body = document.createElement('div');
    const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent), standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    const draw = () => {
      const perm = 'Notification' in window ? Notification.permission : 'unsupported';
      body.innerHTML = ['both', 'banner', 'sound', 'off'].map(k => `<button type="button" class="rm-opt" role="radio" aria-checked="${pref.mode === k}" data-mode="${k}"><span class="rm-radio"></span><span>${E(CT('rm.n.' + k))}</span></button>`).join('')
        + `<div class="rm-group">${E(CT('rm.n.when'))}</div>` + ['needs', 'done', 'error'].map(k => `<button type="button" class="rm-opt" role="switch" aria-checked="${!!pref[k]}" data-ev="${k}"><span class="rm-radio"></span><span>${E(CT('rm.n.' + k))}</span>${BFStatus.pill(k, { compact: true })}</button>`).join('')
        + (perm === 'granted' ? `<p class="rm-note">${E(CT('rm.n.allowed'))}</p>` : perm === 'denied' ? `<p class="rm-note warn">${E(CT('rm.n.blocked'))}</p>` : isIOS && !standalone ? `<p class="rm-note warn">${E(CT('rm.n.ios'))}</p>` : perm !== 'unsupported' ? `<div class="rm-btns" style="margin-bottom:12px"><button type="button" class="rm-btn primary" data-allow>${E(CT('rm.n.allow'))}</button></div>` : '')
        + `<p class="rm-note">${E(CT('rm.n.note'))}</p>`;
    };
    draw();
    sheet({ title: CT('rm.notify'), body });
    body.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.mode) pref.mode = b.dataset.mode;
      if (b.dataset.ev) pref[b.dataset.ev] = !pref[b.dataset.ev];
      if ('allow' in b.dataset) { try { await Notification.requestPermission(); } catch {} }
      savePref(); draw();
    });
  }
  let actx = null;
  function chime(kind) {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume().catch(() => {});
      const now = actx.currentTime, notes = kind === 'error' ? [440, 330] : kind === 'needs' ? [660, 880] : [784, 1047];
      notes.forEach((f, i) => { const o = actx.createOscillator(), g = actx.createGain(); o.type = 'sine'; o.frequency.value = f; g.gain.setValueAtTime(0, now + i * 0.13); g.gain.linearRampToValueAtTime(0.06, now + i * 0.13 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.13 + 0.25); o.connect(g).connect(actx.destination); o.start(now + i * 0.13); o.stop(now + i * 0.13 + 0.3); });
    } catch {}
  }
  async function notify(id, kind) {
    if (!isPhone() || pref.mode === 'off' || !pref[kind]) return;
    const p = S.panes.get(id); if (!p) return;
    if (document.visibilityState === 'visible' && S.view === 'terminals' && S.active === id) return; // you are looking at it
    const title = CT('rm.n.title.' + kind, { name: p.meta.name }), st = BFStatus.get(id);
    const bodyText = kind === 'needs' && st.prompt ? (st.prompt.command[0] || st.prompt.question || '') : (BFStatus.lines(p, 8).filter(l => l.trim()).pop() || '').trim();
    if (pref.mode !== 'banner' && document.visibilityState === 'visible') chime(kind);
    if (pref.mode === 'sound' || !('Notification' in window) || Notification.permission !== 'granted') { if (document.visibilityState === 'visible') toast(title, kind === 'error' ? 'bad' : 'ok'); return; }
    const opts = { body: bodyText.slice(0, 140), tag: 'chorus-' + id, renotify: true, silent: pref.mode === 'banner', icon: '/brand/app-192.png', badge: '/brand/badge-96.png', data: { term: id } };
    try { const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration(); if (reg) return reg.showNotification(title, opts); } catch {}
    try { const n = new Notification(title, opts); n.onclick = () => { window.focus(); openAgent(id); n.close(); }; } catch {}
  }

  // ── new agent ──
  async function openNew() {
    const body = document.createElement('div');
    let mates = []; try { mates = (await api('/api/team')).mates || []; } catch {}
    const presets = (S.presets || []).filter(p => p.id !== 'custom');
    let pick = { preset: (presets.find(p => p.id === 'claude') || presets[0] || {}).id, mate: '' }, approval = 'ask';
    const tile = (k, v, label, logo, color, glyph) => `<button type="button" class="rm-pre" data-${k}="${E(v)}" aria-pressed="false">${logo ? `<img src="${E(logo)}" alt="">` : `<b style="background:${E(color || '#3A3A3E')}">${E(glyph || label[0])}</b>`}${E(label)}</button>`;
    body.innerHTML = `<span class="rm-lab">${E(CT('rm.new.agent'))}</span><div class="rm-presets">${presets.map(p => tile('preset', p.id, p.name, p.logo, p.color, p.glyph)).join('')}${mates.map(m => tile('mate', m.id, m.name, '', '#7E6A4A', m.name.slice(0, 2))).join('')}</div>`
      + `<label class="rm-lab" for="rmNewCwd">${E(CT('rm.new.folder'))}</label><input class="rm-in" id="rmNewCwd" spellcheck="false" autocapitalize="off" value="${E((S.settings && S.settings.defaultCwd) || '')}">`
      + `<div data-ap hidden><span class="rm-lab">${E(CT('rm.new.approval'))}</span>${['plan', 'ask', 'edits'].map(k => `<button type="button" class="rm-opt" role="radio" data-apv="${k}" aria-checked="${k === approval}"><span class="rm-radio"></span><span>${E(CT('rm.ap.' + k))}</span></button>`).join('')}</div>`
      + `<label class="rm-lab" for="rmNewPrompt">${E(CT('rm.new.prompt'))}</label><div class="rm-composer" style="margin:0 0 12px"><div class="rm-field"><textarea class="rm-in" id="rmNewPrompt" rows="4" style="margin:0"></textarea></div><span data-mic></span></div>`
      + `<div class="rm-btns"><button type="button" class="rm-btn primary" data-go>${E(CT('rm.new.start'))}</button></div>`;
    const sh = sheet({ title: CT('rm.new'), body });
    const nd = window.BFDictate.attach(body.querySelector('#rmNewPrompt'), { host: body.querySelector('[data-mic]'), row: body.querySelector('[data-mic]').parentNode });
    const mark = () => { body.querySelectorAll('.rm-pre').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.preset ? b.dataset.preset === pick.preset && !pick.mate : b.dataset.mate === pick.mate))); body.querySelector('[data-ap]').hidden = !pick.mate; body.querySelectorAll('[data-apv]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.apv === approval))); };
    mark();
    body.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.preset) { pick = { preset: b.dataset.preset, mate: '' }; mark(); }
      if (b.dataset.mate) { pick = { preset: '', mate: b.dataset.mate }; mark(); }
      if (b.dataset.apv) { approval = b.dataset.apv; mark(); }
      if ('go' in b.dataset) {
        b.disabled = true;
        try {
          const r = await api('/api/team/start', { method: 'POST', body: { preset: pick.preset, mate: pick.mate, cwd: body.querySelector('#rmNewCwd').value.trim(), prompt: body.querySelector('#rmNewPrompt').value, approval, tab: S.tab } });
          nd.sent(); sh.close(); buzz(10);
          const t0 = Date.now(); const wait = () => { if (S.panes.has(r.term)) { openAgent(r.term); toast(CT('rm.started', { name: S.panes.get(r.term).meta.name }), 'ok'); } else if (Date.now() - t0 < 5000) setTimeout(wait, 100); }; wait();
        } catch (err) { toast(err.message, 'bad'); b.disabled = false; }
      }
    });
  }

  // ── context & cost ──
  async function openContext(p) {
    const body = document.createElement('div'); body.innerHTML = '<span class="rm-skel"></span><span class="rm-skel line"></span><span class="rm-skel line"></span>';
    const sh = sheet({ title: CT('rm.ctx.title', { name: p.meta.name }), body });
    let c = null; try { c = (await api('/api/sessions/context?term=' + encodeURIComponent(p.meta.id))).context; } catch (e) { body.innerHTML = `<p class="rm-note warn">${E(e.message)}</p>`; return; }
    if (R.sheet !== sh) return;
    if (!c) { body.innerHTML = `<p class="rm-note">${E(CT('rm.ctx.none'))}</p>`; return; }
    const pct = Math.min(100, Math.round(c.used / c.window * 100)), nf = n => n >= 1e6 ? (n / 1e6).toFixed(2) + ' M' : n >= 1000 ? Math.round(n / 1000) + ' k' : String(n);
    body.innerHTML = `<div class="rm-meter ${pct > 85 ? 'bad' : pct > 65 ? 'warn' : ''}" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${E(CT('rm.ctx.used', { used: nf(c.used), win: nf(c.window), pct }))}"><i style="transform:scaleX(${pct / 100})"></i></div><p class="rm-q" style="margin:0 0 12px">${E(CT('rm.ctx.used', { used: nf(c.used), win: nf(c.window), pct }))}</p>`
      + `<dl class="rm-kv"><dt>${E(CT('rm.ctx.model'))}</dt><dd><code>${E(c.model || '–')}</code></dd><dt>${E(CT('rm.ctx.msgs'))}</dt><dd>${c.msgs}${c.compacts ? ' · ' + c.compacts + '× ' + E(CT('rm.ctx.compacts')) : ''}</dd>`
      + (c.cost != null ? `<dt>${E(CT('rm.ctx.cost'))}</dt><dd>$${c.cost.toFixed(2)}</dd>` : '') + `</dl>` + (c.cost != null ? `<p class="rm-note">${E(CT('rm.ctx.sub'))}</p>` : '') + (c.guess ? `<p class="rm-note warn">${E(CT('rm.ctx.guess'))}</p>` : '')
      + `<div class="rm-btns"><button type="button" class="rm-btn" data-c="/compact">${E(CT('rm.ctx.compact'))}</button><button type="button" class="rm-btn" data-c="/clear">${E(CT('rm.ctx.clear'))}</button><button type="button" class="rm-btn danger" data-restart>${E(CT('rm.a.restart'))}</button></div>`;
    body.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.c) { BFNet.say(p.meta.id, b.dataset.c); sh.close(); openAgent(p.meta.id); } if ('restart' in b.dataset) { send({ t: 'restart', id: p.meta.id }); sh.close(); } });
  }

  // ── sessions ──
  function openSessions() {
    const body = document.createElement('div');
    body.innerHTML = `<input class="rm-in" type="search" id="rmSq" placeholder="${E(CT('rm.s.ph'))}" aria-label="${E(CT('rm.search'))}" enterkeyhint="search"><div id="rmSres"><span class="rm-skel"></span><span class="rm-skel"></span><span class="rm-skel"></span></div>`;
    const sh = sheet({ title: CT('rm.search'), body });
    const res = body.querySelector('#rmSres'); let seq = 0, tm = 0, list = [];
    const load = async () => {
      const q = body.querySelector('#rmSq').value.trim(), my = ++seq;
      try { list = (await api('/api/sessions?q=' + encodeURIComponent(q))).sessions; } catch (e) { res.innerHTML = `<p class="rm-note warn">${E(e.message)}</p>`; return; }
      if (my !== seq || R.sheet !== sh) return;
      res.innerHTML = list.length ? list.map((s, i) => `<button type="button" class="rm-row" data-i="${i}"><span class="rm-t"><b>${E(s.title)}</b><small>${E(s.project || s.cwd)} · ${E(s.tool === 'codex' ? 'Codex' : 'Claude Code')} · ${E(CI18N.ago(s.updated))} · ${E(CT('rm.s.msgs', { n: s.msgs }))}</small>${s.snippet ? `<code>${E(s.snippet)}</code>` : ''}</span><span class="rm-r"><span class="st-pill st-idle compact">${E(CT('rm.s.resume'))}</span></span></button>`).join('') : `<p class="rm-empty">${E(CT('rm.s.none'))}</p>`;
    };
    body.querySelector('#rmSq').addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(load, 250); });
    res.addEventListener('click', async e => {
      const b = e.target.closest('[data-i]'); if (!b) return; const s = list[+b.dataset.i]; b.disabled = true;
      try { const r = await api('/api/sessions/resume', { method: 'POST', body: { tool: s.tool, id: s.id, tab: S.tab } }); sh.close(); const t0 = Date.now(); const wait = () => { if (S.panes.has(r.id)) openAgent(r.id); else if (Date.now() - t0 < 5000) setTimeout(wait, 100); }; wait(); }
      catch (err) { toast(err.message, 'bad'); b.disabled = false; }
    });
    load();
  }

  // ── catch me up ──
  function localSummary(list) {
    const by = s => list.filter(a => a.status === s).map(a => a.name + (a.prompt ? ' (' + a.prompt.slice(0, 60) + ')' : ''));
    const parts = [['needs', by('needs').concat(by('error'))], ['done', by('done')], ['working', by('working')]].filter(([, n]) => n.length);
    return parts.map(([k, n]) => CT('rm.g.' + k) + ': ' + n.join(', ')).join('. ') + (parts.length ? '.' : '');
  }
  async function openCatchup() {
    const body = document.createElement('div');
    const since = R.awayAt || Date.now() - 3600e3;
    body.innerHTML = `<p class="rm-q" style="margin:0 0 10px">${E(CT('rm.cu.away', { t: new Date(since).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }))}</p><div data-sum><span class="rm-skel line" style="width:95%"></span><span class="rm-skel line" style="width:88%"></span><span class="rm-skel line" style="width:70%"></span></div><div data-list></div>`;
    const sh = sheet({ title: CT('rm.cu.title'), body });
    top && (top.querySelector('#rmCatch').hidden = true);
    const ps = agents();
    if (!ps.length) { body.querySelector('[data-sum]').innerHTML = `<p class="rm-empty">${E(CT('rm.cu.nothing'))}</p>`; return; }
    const data = ps.map(p => { const st = BFStatus.get(p.meta.id); return { id: p.meta.id, name: p.meta.name, status: st.state, prompt: st.prompt ? (st.prompt.command[0] || st.prompt.question || '') : '', lines: BFStatus.lines(p, 18).filter(l => l.trim()).slice(-14) }; });
    body.querySelector('[data-list]').innerHTML = ps.sort((a, b) => BFStatus.ORDER.indexOf(BFStatus.get(a.meta.id).state) - BFStatus.ORDER.indexOf(BFStatus.get(b.meta.id).state)).map(p => agentRow(p, false)).join('');
    body.querySelector('[data-list]').addEventListener('click', e => { const r = e.target.closest('[data-id]'); if (r) { sh.close(); openAgent(r.dataset.id); } });
    let text = '', by = 'local';
    try { const r = await api('/api/remote/catchup', { method: 'POST', body: { since, agents: data, lang: CI18N.lang } }); if (r.text) { text = r.text; by = 'model'; } } catch {}
    if (!text) text = localSummary(data);
    if (R.sheet !== sh) return;
    const canRead = 'speechSynthesis' in window;
    body.querySelector('[data-sum]').innerHTML = (by === 'local' ? `<p class="rm-q" style="margin:0 0 6px">${E(CT('rm.cu.local'))}</p>` : '') + `<p class="rm-sum">${E(text)}</p>` + (canRead ? `<div class="rm-btns" style="margin-bottom:14px"><button type="button" class="rm-btn" data-read>${E(CT('rm.cu.read'))}</button></div>` : '');
    const rb = body.querySelector('[data-read]');
    if (rb) rb.onclick = () => { // read aloud with the phone's own voice
      if (speechSynthesis.speaking) { speechSynthesis.cancel(); rb.textContent = CT('rm.cu.read'); return; }
      const u = new SpeechSynthesisUtterance(text); u.lang = CI18N.lang === 'de' ? 'de-DE' : 'en-US'; u.onend = () => { rb.textContent = CT('rm.cu.read'); };
      speechSynthesis.speak(u); rb.textContent = CT('rm.cu.stopRead');
    };
    R.awayAt = Date.now(); try { localStorage.chorusAwayAt = String(R.awayAt); } catch {}
  }

  // ── save as skill ──
  async function openSkill(p) {
    const body = document.createElement('div'); body.innerHTML = `<p class="rm-q">${E(CT('rm.sk.drafting'))}</p><span class="rm-skel"></span><span class="rm-skel" style="height:140px"></span>`;
    const sh = sheet({ title: CT('rm.sk.title'), body });
    let d; try { d = (await api('/api/team/skills/draft', { method: 'POST', body: { term: p.meta.id, lang: CI18N.lang } })).draft; } catch (e) { body.innerHTML = `<p class="rm-note warn">${E(e.message)}</p>`; return; }
    if (R.sheet !== sh) return;
    body.innerHTML = (d.by === 'template' ? `<p class="rm-note warn">${E(CT('rm.sk.template'))}</p>` : '')
      + `<label class="rm-lab" for="skN">${E(CT('rm.sk.name'))}</label><input class="rm-in" id="skN" value="${E(d.name)}"><label class="rm-lab" for="skD">${E(CT('rm.sk.desc'))}</label><input class="rm-in" id="skD" value="${E(d.description)}">`
      + `<label class="rm-lab" for="skB">${E(CT('rm.sk.body'))}</label><textarea class="rm-in" id="skB" rows="10" style="font:500 13px/1.45 var(--mono)">${E(d.body)}</textarea><p class="rm-note warn" data-err hidden></p><div class="rm-btns"><button type="button" class="rm-btn primary" data-save>${E(CT('rm.sk.save'))}</button></div>`;
    body.querySelector('[data-save]').onclick = async e => {
      const name = body.querySelector('#skN').value; e.target.disabled = true;
      try { await api('/api/team/skills', { method: 'POST', body: { name, description: body.querySelector('#skD').value, body: body.querySelector('#skB').value } }); sh.close(); toast(CT('rm.sk.saved', { name }), 'ok'); }
      catch (err) { const m = body.querySelector('[data-err]'); m.hidden = false; m.textContent = err.message; e.target.disabled = false; }
    };
  }

  // ── wiring ──
  function renderAll() { renderTop(); renderBar(); }
  // A held message goes out once the agent waits at its own prompt again: "done" for 1.5 s, and nothing on screen that looks
  // like a menu or a question. Typed into a permission dialog, its Enter would pick an answer for you.
  const MENU = /(^|\n)\s*[❯›▶●>]\s*\d[.)]\s|\(esc\)|esc to (cancel|go back)|enter to (confirm|select)|\(y\/n\)|\[y\/n\]|\[Y\/n\]|\[y\/N\]|do you want to|allow (this|command)/i;
  function releaseLater(id) {
    const since = BFStatus.get(id).since;
    setTimeout(() => {
      const st = BFStatus.get(id), p = S.panes.get(id);
      if (!p || st.state !== 'done' || st.since !== since) return; // it moved on meanwhile: the next "done" tries again
      const tail = BFStatus.lines(p, 16).map(StatusCore.clean).join('\n');
      if (MENU.test(tail)) return;
      BFNet.release(id);
    }, 1500);
  }
  BFStatus.on((id, st, prev, a) => {
    if (st === 'done' && BFNet.outbox.held(id).length) releaseLater(id);
    if (id === S.active) renderBar(); else renderTop();
    if (!R.ready) return;
    if (st === 'needs' && prev !== 'needs') notify(id, 'needs');
    else if (st === 'error' && prev !== 'error') notify(id, 'error');
    else if (st === 'done' && prev === 'working' && a.worked) notify(id, 'done');
    renderTop();
  });
  BFNet.on('state', renderTop); BFNet.on('latency', renderTop);
  BFNet.on('outbox', () => renderChips());
  BFNet.on('ack', m => { if (m.ok === false) toast(CT('rm.q.failed') + ': ' + (m.error || ''), 'bad'); });
  setInterval(() => { if (isPhone() && S.view === 'terminals' && document.visibilityState === 'visible') renderAll(); }, 15000); // "since 4 min" stays true
  const _setActive = setActive;
  setActive = function (id) { const r = _setActive.apply(this, arguments); renderBar(); return r; };
  const _onMsg = onMsg;
  onMsg = function (m) {
    const r = _onMsg.apply(this, arguments);
    if (m && m.t === 'hello') { setTimeout(() => { R.ready = true; renderAll(); }, 4000); renderAll(); } // the first states after connecting are not news
    if (m && (m.t === 'created' || m.t === 'closed' || m.t === 'renamed' || m.t === 'exit')) setTimeout(renderBar, 30);
    return r;
  };
  // away and back: offer a summary after a few minutes
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { R.awayAt = Date.now(); try { localStorage.chorusAwayAt = String(R.awayAt); } catch {} }
    else if (top && R.awayAt && Date.now() - R.awayAt > 3 * 60e3 && agents().length) top.querySelector('#rmCatch').hidden = false;
  });
  // a tapped notification opens exactly that agent
  if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.open) openAgent(e.data.open); });
  function route() {
    const q = new URLSearchParams(location.search);
    const id = q.get('agent'); if (id) { const t0 = Date.now(); const wait = () => { if (S.panes.has(id)) openAgent(id); else if (Date.now() - t0 < 8000) setTimeout(wait, 150); }; wait(); }
    if (q.has('inbox')) setTimeout(() => openAgents(true), 600);
    if (q.has('new')) setTimeout(openNew, 600);
    if (id || q.has('inbox') || q.has('new')) history.replaceState(null, '', location.pathname + location.hash);
  }
  function mode() {
    document.documentElement.classList.toggle('rm', isPhone());
    if (isPhone() && !top) build();
    if (top) renderAll();
  }
  phoneMq.addEventListener ? phoneMq.addEventListener('change', mode) : phoneMq.addListener(mode);
  // the palette (Ctrl+K) on every screen
  const prevPal = window.BFPaletteExtra;
  window.BFPaletteExtra = () => [...(typeof prevPal === 'function' ? prevPal() : []),
    { g: 'Actions', label: CT('rm.inbox'), hint: CT('rm.g.needs') + ' · ' + CT('rm.g.working') + ' · ' + CT('rm.g.done'), run: () => openAgents(true) },
    { g: 'Actions', label: CT('rm.a.catch'), run: openCatchup }, { g: 'Actions', label: CT('rm.search'), run: openSessions }, { g: 'Actions', label: CT('rm.new'), run: openNew },
    ...(S.active && S.panes.get(S.active) && S.panes.get(S.active).meta.preset === 'claude' ? [{ g: 'Actions', label: CT('rm.a.context') + ' · ' + S.panes.get(S.active).meta.name, run: () => openContext(S.panes.get(S.active)) }] : []),
    ...(S.active && S.panes.get(S.active) ? [{ g: 'Actions', label: CT('rm.a.skill') + ' · ' + S.panes.get(S.active).meta.name, run: () => openSkill(S.panes.get(S.active)) }] : []),
    { g: 'Actions', label: CT('rm.notify'), run: openNotify }, { g: 'Actions', label: CT('rm.conn'), run: openConn },
  ];
  fetch('/api/state').then(r => r.json()).then(j => { R.host = j.hostname || ''; renderTop(); }).catch(() => {});
  window.BFRemote = { get notifies() { return isPhone(); }, get dictation() { return dict; }, sheet, openAgent, openAgents, openCatchup, openSessions, openNew, openContext, openSkill, openConn, openNotify, step, choose }; // choose: Allow/Deny on the Agents page (studio.js)
  mode(); route();
})();
