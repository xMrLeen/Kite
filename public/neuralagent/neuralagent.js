/* NeuralAgent parts in the Chorus window (idea from LePro10/NeuralAgent, see NOTICE; rules in guard.js and observe.js next to this file).
   - A permission prompt gets a second small pill in its pane head: "Safe check" (sage) when the guard would let it run
     unasked (tests, builds, reads), or what makes it destructive (clay), e.g. "Deletes files".
   - An agent that works for 15 minutes without visible progress (same screen apart from timers) gets one notice.
   - A short log of what happened to the agents (waiting, done, error, stuck): BFNeural.log.list().
   Needs public/status.js (BFStatus) before it. */
(function () {
  'use strict';
  const G = window.NAGuard, O = window.NAObserve;
  if (!G || !O || !window.BFStatus || !window.CI18N) return;

  CI18N.add({
    de: { 'na.safe': 'Sichere Prüfung', 'na.safeTip': 'Nur lesen, testen oder bauen: das ließe NeuralAgent ohne Rückfrage laufen.', 'na.risk': 'Achtung: {why}', 'na.riskTip': 'Die Guard-Regeln aus NeuralAgent halten das für zerstörerisch.',
      'na.stuck': '{name} scheint festzuhängen: seit {min} Minuten arbeitet es ohne sichtbaren Fortschritt.',
      'na.why.deletes files': 'löscht Dateien', 'na.why.force-pushes': 'Force-Push', 'na.why.throws away changes': 'verwirft Änderungen', 'na.why.deletes a branch': 'löscht einen Branch', 'na.why.deletes data': 'löscht Daten', 'na.why.overwrites a disk': 'überschreibt einen Datenträger', 'na.why.changes system permissions': 'ändert Systemrechte', 'na.why.skips safety checks': 'umgeht Sicherheitsprüfungen', 'na.why.publishes or deletes a release': 'veröffentlicht oder löscht ein Release', 'na.why.tears down infrastructure': 'baut Infrastruktur ab' },
    en: { 'na.safe': 'Safe check', 'na.safeTip': 'Only reads, tests or builds: NeuralAgent would let this run without asking.', 'na.risk': 'Careful: {why}', 'na.riskTip': 'The guard rules from NeuralAgent call this destructive.',
      'na.stuck': '{name} seems stuck: working for {min} minutes without visible progress.',
      'na.why.deletes files': 'deletes files', 'na.why.force-pushes': 'force push', 'na.why.throws away changes': 'throws away changes', 'na.why.deletes a branch': 'deletes a branch', 'na.why.deletes data': 'deletes data', 'na.why.overwrites a disk': 'overwrites a disk', 'na.why.changes system permissions': 'changes system permissions', 'na.why.skips safety checks': 'skips safety checks', 'na.why.publishes or deletes a release': 'publishes or deletes a release', 'na.why.tears down infrastructure': 'tears down infrastructure' },
  });

  const css = document.createElement('style');
  css.textContent = '.pane-head .na-guard{display:inline-flex;margin-left:4px}.pane-head .na-guard:empty{display:none}'
    + '.st-pill.na-safe{--c:var(--rm-done,#8CC2A3)}.st-pill.na-risk{--c:var(--rm-error,#DA957A)}'; // the status pills' own colours (remote.css)
  document.head.appendChild(css);

  const log = new O.ObsLog(), stuck = new O.Stuck();
  const name = id => { const p = S.panes.get(id); return (p && p.meta && p.meta.name) || 'An agent'; };
  const E = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const SHIELD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6l-7-3Z"/></svg>';

  function badge(id, a) {
    const p = S.panes.get(id); if (!p || !p.el) return;
    const head = p.el.querySelector('.pane-head'); if (!head) return;
    let el = head.querySelector('.na-guard');
    const v = a && a.state === 'needs' && a.prompt && a.prompt.kind === 'permission' ? G.verdict(a.prompt) : null;
    let html = '';
    if (v && v.destructive) html = `<span class="st-pill compact na-risk" role="status" title="${E(CT('na.riskTip'))}">${SHIELD}<span>${E(CT('na.risk', { why: CT('na.why.' + v.destructive) }))}</span></span>`;
    else if (v && v.safe) html = `<span class="st-pill compact na-safe" role="status" title="${E(CT('na.safeTip'))}">${SHIELD}<span>${E(CT('na.safe'))}</span></span>`;
    if (!el) { if (!html) return; el = document.createElement('span'); el.className = 'na-guard'; const anchor = head.querySelector('.st-pill-wrap') || head.querySelector('.status'); if (!anchor) return; anchor.after(el); }
    if (el.innerHTML !== html) el.innerHTML = html;
  }

  const KIND = { needs: 'waiting', done: 'done', error: 'error' };
  BFStatus.on((id, state, prev, a) => {
    badge(id, a);
    const kind = KIND[state];
    if (kind && state !== prev) log.push({ id, kind, label: name(id), text: O.agentText(name(id), kind, kind === 'waiting' ? O.describePrompt(a.prompt) : '') });
  });
  CI18N.on(() => { for (const id of S.panes.keys()) badge(id, { ...BFStatus.get(id) }); });

  setInterval(() => {
    if (typeof S === 'undefined' || !S.panes || document.hidden) return; // S: app.js (a top-level const, not on window)
    const now = Date.now(), list = [];
    for (const [id, p] of S.panes) list.push({ id, working: BFStatus.get(id).state === 'working', print: O.screenPrint(BFStatus.lines(p, 40)) });
    for (const id of stuck.check(list, now)) {
      const min = Math.round(stuck.still(id, now) / 60000);
      log.push({ id, kind: 'stuck', label: name(id), text: O.agentText(name(id), 'stuck', min + ' min without visible progress') });
      if (typeof toast === 'function') toast(CT('na.stuck', { name: name(id), min }), 'bad');
    }
  }, 10000);

  window.BFNeural = { guard: G, observe: O, log, stuck, badge };
})();
