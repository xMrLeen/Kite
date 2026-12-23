/* Studio look (public/studio.css): Chorus in the manner of NeuralAgent's desktop app, in Chorus's warm colours.
   It is the one appearance, always on (html.sx, set by the inline script in index.html; no switch, no wallpaper). This file
   makes the warm ground behind the app, adds to the rail a search row, the workspaces and a pin that keeps it open, slides a
   thumb under the chosen tab / segment / page, gives the Helper its orb, lights cards where the pointer is, and adds the pin's
   switch to Settings → General and the palette. Nothing here changes what a button does: rows it adds only click the real controls. */
(function () {
  'use strict';
  const doc = document.documentElement;
  const ls =k => { try { return localStorage.getItem(k); } catch { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const on = () => doc.classList.contains('sx');
  const raf = fn => requestAnimationFrame(fn);
  const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = {
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-3.6-3.6"/>',
    pin: '<rect x="3.5" y="4.5" width="17" height="15" rx="3.5"/><path d="M9.5 4.5v15"/>',
    folder: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z"/><path d="m10 12.5 1.8 1.6-1.8 1.6M13.5 15.7h2.5"/>',
    plus: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z"/><path d="M12 11v5M9.5 13.5h5"/>',
  };
  const refit = () => { try { window.dispatchEvent(new Event('resize')); if (typeof window.fitAll === 'function') window.fitAll(); } catch {} };

  /* ── the ground: dark, four slow warm lights and a fine grain ── */
  function ground() {
    let g = $('#sxGround');
    if (!g) {
      g = document.createElement('div'); g.id = 'sxGround'; g.setAttribute('aria-hidden', 'true');
      g.innerHTML = '<i class="sx-blob b1"></i><i class="sx-blob b2"></i><i class="sx-blob b3"></i><i class="sx-blob b4"></i><i class="sx-grain"></i>';
      document.body.appendChild(g);
    }
  }

  /* ── the rail: search, workspaces, pin ── */
  function rail() {
    const side = $('#app>.sidebar'); if (!side) return;
    const brand = $('.brand', side);
    if (brand && !$('.sx-pinbtn', brand)) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'sx-pinbtn';
      b.innerHTML = svg(I.pin); b.onclick = e => { e.stopPropagation(); setPin(!doc.classList.contains('sx-pin')); };
      brand.appendChild(b); pinTitle();
    }
    if (brand && !$('.sx-search', side)) {
      const s = document.createElement('button'); s.type = 'button'; s.className = 'sx-search';
      s.innerHTML = `${svg(I.search)}<span>Search</span><kbd>Ctrl K</kbd>`; // the rail's words are English like its other rows
      s.title = 'Commands and pages (Ctrl+K)';
      s.onclick = openPalette;
      brand.after(s);
    }
    const nav = $('#nav', side);
    if (nav && !$('.sx-ws', side)) {
      const w = document.createElement('div'); w.className = 'sx-ws'; w.setAttribute('aria-label', 'Workspaces');
      nav.after(w);
    }
    const ear = $('.cl-ear', side);
    if (ear && !$('.sx-lbl', ear)) { const l = document.createElement('span'); l.className = 'sx-lbl'; l.textContent = '“Hey Chorus”'; ear.appendChild(l); }
    if (nav && !$('.sx-ind', nav)) { const i = document.createElement('i'); i.className = 'sx-ind'; i.setAttribute('aria-hidden', 'true'); nav.prepend(i); nav.classList.add('sx-ind-on'); }
    wsList(); indices(); counts();
  }
  function pinTitle() { const b = $('.sx-pinbtn'); if (b) b.title = doc.classList.contains('sx-pin') ? 'Let the sidebar fold away' : 'Keep the sidebar open'; }
  function setPin(v) { doc.classList.toggle('sx-pin', v); lsSet('sxPin', v ? '1' : '0'); pinTitle(); later(); setTimeout(refit, 560); }
  function openPalette() {
    const b = $('#palBtn'); if (b) return b.click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true }));
  }
  // one row per workspace tab; a click opens the Workspace on that tab
  let wsSig = '';
  function wsList() {
    const box = $('.sx-ws'), bar = $('#wsTabs'); if (!box || !bar) return;
    const tabs = $$('.wstab:not(.add)', bar), view = $('#view-terminals.active');
    const rows = tabs.map((b, i) => {
      const name = ($('.wsname', b) || b).textContent.trim(), n = ($('.wscount', b) || {}).textContent || '';
      const live = !!$('.wscount.live', b), news = !!$('.v5-tdot:not([hidden])', b);
      return { i, name, n: n.trim(), live, news, active: b.classList.contains('active') && !!view };
    });
    const sig = JSON.stringify(rows); if (sig === wsSig && box.childElementCount) return; wsSig = sig;
    box.innerHTML = `<div class="sx-wsh">Workspaces</div>` + rows.map(r =>
      `<button type="button" class="sx-wsi${r.active ? ' on' : ''}" data-i="${r.i}" title="${esc(r.name)}">${svg(I.folder)}<i class="${r.news ? '' : 'busy'}"${r.news || r.live ? '' : ' hidden'}></i><span>${esc(r.name)}</span>${r.n && r.n !== '0' ? `<b>${esc(r.n)}</b>` : ''}</button>`).join('') +
      `<button type="button" class="sx-wsi sx-wsadd">${svg(I.plus)}<span>New workspace</span></button>`;
    for (const b of $$('.sx-wsi', box)) b.onclick = () => {
      if (b.classList.contains('sx-wsadd')) { goTo('terminals'); const a = $('#wsTabs .wstab.add'); if (a) a.click(); return; }
      goTo('terminals'); const tb = $$('#wsTabs .wstab:not(.add)')[+b.dataset.i]; if (tb && !tb.classList.contains('active')) tb.click(); later();
    };
    indices();
  }
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function goTo(v) { const b = $(`#nav [data-view="${v}"]`); if (b) b.click(); else if (typeof window.go === 'function') window.go(v); }
  // the labels open one after another: each row gets its place in the rail
  function indices() { let i = 0; for (const el of $$('#app>.sidebar :is(.brand,.sx-search,.nav>button,.sx-wsh,.sx-wsi,.cl-go,.cl-ear,.v6-talk,.conn,.side-foot .nav>button)')) el.style.setProperty('--sx-i', i++); }
  // counts: "0" hides the badge on the icon
  function counts() { for (const c of $$('#app>.sidebar .nav .count')) { const n = c.textContent.trim(); if (c.dataset.n !== n) { if (c.dataset.n != null && n !== '0' && on()) roll(c); c.dataset.n = n; } } }
  function roll(el) { el.classList.remove('sx-count'); void el.offsetWidth; el.classList.add('sx-count'); }

  /* ── sliding thumbs: under the chosen page in the rail, the chosen segment, the chosen workspace tab ── */
  const last = new WeakMap();
  function thumb(box, active, cls) {
    let th = box.querySelector(':scope>.sx-thumb, :scope>.sx-ind');
    if (!th) { th = document.createElement('i'); th.className = cls; th.setAttribute('aria-hidden', 'true'); box.prepend(th); const p = last.get(box); if (p) { th.classList.add('sx-jump'); place(th, p); void th.offsetWidth; th.classList.remove('sx-jump'); } }
    if (!active || active.offsetParent === null) { th.style.opacity = '0'; return; }
    const r = { x: active.offsetLeft, y: active.offsetTop, w: active.offsetWidth, h: active.offsetHeight };
    const first = th.style.opacity === '0' || !th.style.width;
    if (first) th.classList.add('sx-jump');
    place(th, r); th.style.opacity = '1'; last.set(box, r);
    if (first) { void th.offsetWidth; th.classList.remove('sx-jump'); }
  }
  function place(th, r) { th.style.transform = `translate(${r.x}px,${r.y}px)`; th.style.width = r.w + 'px'; th.style.height = r.h + 'px'; }
  function thumbs() {
    if (!on()) return;
    const nav = $('#nav'); if (nav) { const a = $(':scope>button.active', nav); const ind = $(':scope>.sx-ind', nav); if (ind) { if (a && a.offsetParent) { ind.style.transform = `translateY(${a.offsetTop}px)`; ind.style.height = a.offsetHeight + 'px'; ind.style.opacity = '1'; } else ind.style.opacity = '0'; } }
    for (const s of $$('.view .seg, .modal .seg')) { if (!s.offsetParent) continue; s.classList.add('sx-th'); thumb(s, $(':scope>button.active', s), 'sx-thumb'); }
    const bar = $('#wsTabs'); if (bar && bar.offsetParent) { bar.classList.add('sx-th'); thumb(bar, $(':scope>.wstab.active', bar), 'sx-thumb'); }
  }
  let pend = 0;
  function later() { if (pend) return; pend = raf(() => { pend = 0; if (!on()) return; wsList(); counts(); thumbs(); helperHead(); agents(); sideBtns(); termBg(); }); }

  /* ── the Workspace top bar: the workspace tabs sit where the title was ── */
  function tabsUp() {
    const bar = $('#wsTabs'), title = $('#view-terminals>.topbar .title'); if (!bar || !title) return;
    if (on() && window.innerWidth > 760) {
      if (bar.parentElement !== title) { title.prepend(bar); title.classList.add('sx-has-tabs'); }
    } else if (bar.parentElement === title) {
      const strip = $('#tabstrip'); if (strip) strip.before(bar); title.classList.remove('sx-has-tabs');
    }
  }

  /* ── the Helper's head: an orb and a name, like a person you talk to ── */
  function helperHead() {
    const title = $('#view-helper>.topbar .title'); if (!title) return;
    let h = $('.sx-hhead', title);
    if (!h) { h = document.createElement('div'); h.className = 'sx-hhead'; h.style.cssText = 'display:flex;align-items:center;gap:11px;margin-right:8px'; h.innerHTML = '<span class="sx-orb" aria-hidden="true"></span><div class="sx-hname"><b>Chorus</b><small></small></div>'; title.prepend(h); }
    const n = +(($('#termCount') || {}).textContent || 0) || 0;
    const s = n ? `Watching ${n} ${n === 1 ? 'terminal' : 'terminals'}` : 'Ready'; // English like the rest of the Helper page
    const sm = $('small', h); if (sm.textContent !== s) sm.textContent = s;
  }

  /* ── cards light up a little where the pointer is ── */
  const SHEEN = '.panel, .card, .note, .suggest>button, #view-helper .hp-run, #view-terminals .quick>button, .pcard, #insights .ins-card';
  let lit = null, mv = 0, ev = null;
  document.addEventListener('pointermove', e => { ev = e; if (!mv) mv = raf(sheen); }, { passive: true });
  function sheen() {
    mv = 0; if (!on() || !ev || ev.pointerType === 'touch') return;
    const el = ev.target && ev.target.closest ? ev.target.closest(SHEEN) : null;
    if (lit && lit !== el) { lit.classList.remove('sx-sheen'); lit = null; }
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', (ev.clientX - r.left) + 'px'); el.style.setProperty('--my', (ev.clientY - r.top) + 'px');
    if (lit !== el) { el.classList.add('sx-sheen'); lit = el; }
  }
  document.addEventListener('pointerleave', () => { if (lit) { lit.classList.remove('sx-sheen'); lit = null; } });

  /* ── Agents: every terminal at a glance, grouped by workspace (a page of its own, #view-sxagents) ── */
  const AG = { sig: '', seen: new Set() };
  const hasS = () => typeof S !== 'undefined' && S && S.panes;
  const stOf = id => (window.BFStatus ? BFStatus.get(id) : { state: 'idle', since: 0 });
  const ST = { needs: 'Needs you', error: 'Error', working: 'Working', done: 'Done', idle: 'Ready' };
  const ago = ms => { if (!ms) return ''; const s = Math.max(0, (Date.now() - ms) / 1000); return s < 45 ? 'now' : s < 3600 ? Math.round(s / 60) + 'm' : s < 86400 ? Math.round(s / 3600) + 'h' : Math.round(s / 86400) + 'd'; };
  function agentsView() {
    const main = $('#app>.main'); if (!main || $('#view-sxagents')) return;
    const v = document.createElement('section'); v.className = 'view'; v.id = 'view-sxagents';
    // NeuralHub's layout: a small title with the counts in the top bar, then two cards (what needs you and what works | what is finished)
    v.innerHTML = `<header class="topbar"><div class="title"><h2>Agents</h2><span class="muted sx-agmeta" id="sxAgMeta"></span></div>
      <div class="actions"><button class="btn primary" type="button" id="sxAgNew">${svg('<path d="M12 5v14M5 12h14"/>')}<span>New terminal</span></button></div></header>
      <div class="scroll"><div class="sx-ag hub-ag" id="sxAgGroups"></div></div>`;
    main.appendChild(v);
    $('#sxAgNew', v).onclick = () => { const b = $('#newTermBtn'); if (b) b.click(); };
    const box = $('#sxAgGroups', v);
    box.addEventListener('click', e => {
      const r = e.target.closest('[data-pane]'); if (!r) return;
      const ans = e.target.closest('button[data-n]');
      if (ans) { e.stopPropagation(); answer(r.dataset.pane, +ans.dataset.n, r); return; }
      openPane(r.dataset.pane);
    });
    box.addEventListener('keydown', e => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[data-pane]')) { e.preventDefault(); openPane(e.target.dataset.pane); }
    });
  }
  function openPane(id) {
    const p = hasS() && S.panes.get(id); if (!p) return;
    goTo('terminals');
    try { if (typeof switchTab === 'function' && typeof paneTab === 'function') switchTab(paneTab(p)); if (typeof setActive === 'function') setActive(id); } catch {}
  }
  // Allow / Deny straight from the list: public/remote.js choose() reads the screen before every key and stops if the question changed
  async function answer(id, n, row) {
    const pr = stOf(id).prompt, R = window.BFRemote;
    if (!pr || !R || typeof R.choose !== 'function') return openPane(id);
    for (const b of $$('button[data-n]', row)) b.disabled = true;
    let r = false; try { r = await R.choose(id, n, JSON.stringify([pr.command, pr.options.map(o => o.label)])); } catch {}
    if (r === true) return;
    if (typeof toast === 'function') toast(r === 'changed' ? 'The question changed. Have another look.' : 'Could not answer from here, opening the agent.', 'bad');
    AG.sig = ''; agents(true);
    if (r !== 'changed') openPane(id);
  }
  function agentsNav() {
    const nav = $('#nav'), ws = nav && $(':scope>[data-view="terminals"]', nav); if (!ws || $('[data-view="sxagents"]', nav)) return;
    const b = document.createElement('button'); b.dataset.view = 'sxagents'; b.type = 'button';
    b.innerHTML = `<i data-icon="sxagents">${svg('<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/>')}</i><span>Agents</span><b class="count sx-agcount" hidden>0</b>`;
    b.title = 'All agents at a glance';
    b.addEventListener('click', () => { if (typeof window.go === 'function') window.go('sxagents'); });
    const first = $(':scope>button', nav); (first || ws).before(b); indices(); // Agents heads the rail: Agents, Helper, Workspace, Chat, Code…
  }
  // the agent's last words worth reading: a question it asks, else the last line with real text on its screen
  function lastLine(p, st) {
    if (st.prompt) return st.prompt.question || st.prompt.command || '';
    let ls = []; try { ls = BFStatus.lines(p, (p.term && p.term.rows) || 40) || []; } catch {}
    for (let i = ls.length - 1; i >= 0; i--) { const s = ls[i].replace(/[─━│┃╭╮╰╯┌┐└┘├┤┬┴┼═║▌▐█░▒▓⏵⏴›❯>$#]+/g, ' ').replace(/\s+/g, ' ').trim(); if (/[A-Za-zÄÖÜäöü]{3}/.test(s) && !/^(PS )?[A-Z]:\\[^ ]*>?$/.test(s) && !/for shortcuts|esc to interrupt|\? for/.test(s)) return s.slice(0, 180); }
    return '';
  }
  function agents(force) {
    const v = $('#view-sxagents'); if (!v || !hasS()) return;
    const list = [...S.panes.values()].map(p => ({ p, id: p.meta.id, st: stOf(p.meta.id) }));
    const n = { needs: 0, working: 0, done: 0 };
    for (const a of list) { const s = a.st.state; if (s === 'needs' || s === 'error') n.needs++; else if (s === 'working') n.working++; else if (s === 'done') n.done++; }
    const nb = $('#nav .sx-agcount'); if (nb) { nb.hidden = !n.needs; nb.textContent = n.needs; }
    const act = v.classList.contains('active'), opened = act && !AG.act; AG.act = act;
    if (!act && !force) return;
    if (opened) { AG.sig = ''; AG.seen.clear(); } // coming in: the rows rise again
    const total = list.length, meta = $('#sxAgMeta', v);
    const mt = total ? `${total} ${total === 1 ? 'agent' : 'agents'}` + (n.needs ? ` · ${n.needs} ${n.needs === 1 ? 'needs' : 'need'} you` : n.working ? ` · ${n.working} working` : '') : '';
    if (meta && meta.textContent !== mt) meta.textContent = mt;
    const tabs = (S.tabs || [{ id: 'main', name: 'Workspace' }]);
    const tabOf = p => { try { return typeof paneTab === 'function' ? paneTab(p) : (p.meta.tab || tabs[0].id); } catch { return tabs[0].id; } };
    const wsName = p => ((tabs.find(t => t.id === tabOf(p)) || {}).name || '');
    const by = ks => list.filter(a => ks.includes(a.st.state)).sort((a, b) => (b.st.since || 0) - (a.st.since || 0));
    const cards = [
      { empty: 'Nobody needs you right now.', secs: [['Needs you', by(['needs', 'error'])], ['Working', by(['working'])]] },
      { empty: 'Nothing finished yet.', secs: [['Finished', by(['done'])], ['Ready', by(['idle'])]] },
    ];
    const canAnswer = !!(window.BFRemote && typeof BFRemote.choose === 'function' && window.StatusCore);
    const box = $('#sxAgGroups', v);
    const sig = JSON.stringify([canAnswer, cards.map(c => c.secs.map(([h, it]) => [h, it.map(a => [a.id, a.st.state, a.p.meta.name, wsName(a.p), a.st.prompt ? [a.st.prompt.command, (a.st.prompt.options || []).map(o => o.label)] : 0])]))]);
    if (sig !== AG.sig) {
      AG.sig = sig;
      let ri = 0;
      const btn = (n, cls, label) => n ? `<button type="button" class="btn sm ${cls}" data-n="${n}">${label}</button>` : '';
      const row = a => {
        const pr = (S.presets || []).find(x => x.id === a.p.meta.preset) || {}, s = a.st.state, fresh = !AG.seen.has(a.id);
        const ico = pr.logo ? `<img src="${esc(pr.logo)}" alt="" draggable="false">` : `<b style="background:${esc(pr.color || '#3A3A3E')}">${esc(pr.glyph || '›_')}</b>`;
        const ws = wsName(a.p), dir = (a.p.meta.cwd || '').split(/[\\/]/).filter(Boolean).pop() || '';
        const q = s === 'needs' ? a.st.prompt : null;
        let ask = '';
        if (q && canAnswer && (q.options || []).length) {
          const ro = StatusCore.roles(q), yes = q.kind === 'yesno' ? 1 : ro.once, no = q.kind === 'yesno' ? 2 : ro.deny;
          const cmd = (q.command || []).join(' ').trim();
          if (yes || no) ask = `<div class="hub-ask">${q.title ? `<small>${esc(q.title)}</small>` : ''}${cmd ? `<code title="${esc(cmd)}">${esc(cmd.slice(0, 220))}</code>` : ''}
            <div class="hub-acts">${btn(yes, 'primary', 'Allow')}${btn(no, '', 'Deny')}</div></div>`;
        }
        return `<div class="sx-agent hub-row${fresh ? ' sx-new' : ''}" role="button" tabindex="0" style="--ri:${fresh ? ri++ : 0}" data-pane="${a.id}" data-st="${s}">
          <div class="hub-r1"><span class="hub-ico" aria-hidden="true">${ico}</span><b>${esc(a.p.meta.name || pr.name || 'Terminal')}</b><span class="hub-t"></span></div>
          <div class="hub-r2"><span class="hub-pill hub-st">${window.BFStatus && BFStatus.svg ? BFStatus.svg(s) : ''}<span>${ST[s] || s}</span></span>${ws ? `<span class="hub-pill">${esc(ws)}</span>` : ''}${dir && dir !== ws ? `<span class="hub-dir">${esc(dir)}</span>` : ''}</div>
          <div class="sx-al"></div>${ask}</div>`;
      };
      box.innerHTML = total ? cards.map((c, ci) => {
        const secs = c.secs.filter(([, it]) => it.length);
        return `<section class="hub-card" style="--gi:${ci}">${secs.length ? secs.map(([h, it]) => `<div class="hub-sec"><h3>${h}</h3>${it.map(row).join('')}</div>`).join('') : `<p class="hub-none">${c.empty}</p>`}</section>`;
      }).join('')
        : `<div class="sx-agempty"><div class="sx-orb sx-orb-lg" aria-hidden="true"></div><h3>No agents running</h3><p>Start Claude Code, Codex or a shell, and every one of them shows up here with what it is doing.</p></div>`;
      for (const a of list) AG.seen.add(a.id);
    }
    for (const a of list) { // the parts that change all the time, in place
      const r = box.querySelector(`[data-pane="${a.id}"]`); if (!r) continue;
      const tm = $('.hub-t', r), t = a.st.since ? ago(a.st.since) : ''; if (tm.textContent !== t) tm.textContent = t;
      const q = a.st.state === 'needs' && $('.hub-ask', r) ? a.st.prompt : null;
      const l = $('.sx-al', r), s = q ? (q.question || q.desc || '') : lastLine(a.p, a.st); if (l.textContent !== s) l.textContent = s;
    }
  }
  /* ── NeuralHub touches: a sidebar button at the start of every page's top bar; terminals painted in the pane's own colour ── */
  function sideBtns() {
    for (const tb of $$('#app>.main>.view>.topbar')) {
      if ($(':scope>.hub-side', tb)) continue;
      const b = document.createElement('button'); b.type = 'button'; b.className = 'icon-btn hub-side'; b.setAttribute('aria-label', 'Sidebar');
      b.innerHTML = svg(I.pin); b.onclick = () => setPin(!doc.classList.contains('sx-pin'));
      tb.prepend(b);
    }
    for (const b of $$('.hub-side')) b.title = doc.classList.contains('sx-pin') ? 'Fold the sidebar' : 'Open the sidebar';
  }
  const hex = c => { const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(c || ''); return m && (m[4] == null || +m[4] === 1) ? '#' + [m[1], m[2], m[3]].map(x => (+x).toString(16).padStart(2, '0')).join('') : ''; };
  function termBg() {
    if (!hasS()) return;
    for (const p of S.panes.values()) {
      const body = p.el && p.el.querySelector('.pane-body'), t = p.term; if (!body || !t || !t.options || !body.offsetParent) continue;
      const bg = hex(getComputedStyle(body).backgroundColor); if (!bg || p.hubBg === bg) continue;
      try { t.options.theme = Object.assign({}, t.options.theme, { background: bg, cursorAccent: bg }); p.hubBg = bg; } catch {}
    }
  }

  /* ── start-up ── */
  function apply() {
    ground(); rail(); agentsView(); agentsNav(); tabsUp(); helperHead(); later();
    setTimeout(refit, 60); setTimeout(refit, 600);
    paint();
  }

  function settings() {
    const wrap = $('#view-settings .wrap'); if (!wrap || $('#sxPanel')) return;
    const tg = (id, title, sub) => `<label class="toggle"><input type="checkbox" id="${id}"><span class="track"></span><span><b>${title}</b><br><span class="muted sm">${sub}</span></span></label>`;
    const p = document.createElement('div'); p.className = 'panel'; p.id = 'sxPanel';
    // English, like the Appearance panel next to it
    p.innerHTML = `<h3>Sidebar</h3>
      ${tg('sxPinOn', 'Keep the sidebar open', 'The rail always shows its names. Off: icons only, and it opens when you point at it.')}
      <p class="muted sm">Saved right away, on this device.</p>`;
    const first = wrap.querySelector('.panel'); if (first) first.before(p); else wrap.prepend(p);
    $('#sxPinOn').onchange = e => setPin(e.target.checked);
    paint();
  }
  function paint() {
    if (!$('#sxPanel')) return;
    $('#sxPinOn').checked = doc.classList.contains('sx-pin');
  }

  /* ── start ── */
  doc.classList.add('sx'); doc.classList.remove('glass'); // no glass since 2026-12-14: public/flat.css is the look
  if (ls('sxPin') !== '0') doc.classList.add('sx-pin'); // open by default, like NeuralHub's sidebar; '0' = the user folded it
  // what the removed appearance switches, wallpaper and the old start animation kept on this device (chorusBoot is the new start
  // animation's on/off, public/intro.js)
  for (const k of ['chorusStudio', 'sxWall', 'chorusGlass', 'chorusBootSound', 'chorusBootBuild']) { try { localStorage.removeItem(k); } catch {} }
  try { sessionStorage.removeItem('chorusBootSeen'); } catch {}
  agentsView(); // now, before app.js boots: it opens the page the address names (#sxagents) only if it exists
  function start() {
    apply(); settings();
    if (window.BFStatus) BFStatus.on(() => later());
    document.addEventListener('click', e => { if (e.target.closest && e.target.closest('[data-view]')) setTimeout(later, 0); }, true); // after go() ran
    // what moves the thumbs: clicks, keys, the workspace tabs being redrawn, the page changing, the window
    document.addEventListener('click', () => { later(); setTimeout(later, 220); }, true);
    document.addEventListener('keyup', later, true);
    window.addEventListener('resize', () => { tabsUp(); later(); });
    const watch = () => {
      const bar = $('#wsTabs'); if (bar && !bar.sxObs) { bar.sxObs = 1; new MutationObserver(later).observe(bar, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'], characterData: true }); }
      const side = $('#app>.sidebar'); if (side && !side.sxObs) { side.sxObs = 1; new MutationObserver(ms => { if (ms.some(m => m.target.closest && !m.target.closest('.mz'))) later(); }).observe(side, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] }); }
      if (on()) { rail(); tabsUp(); }
    };
    watch(); setTimeout(watch, 800); setTimeout(watch, 2500);
    setInterval(() => { if (on() && !document.hidden) later(); }, 2000);
    const prev = window.BFPaletteExtra;
    window.BFPaletteExtra = () => [...(typeof prev === 'function' ? prev() : []),
      { g: 'Actions', label: 'Agents: all agents at a glance', run: () => window.go && window.go('sxagents') },
      { g: 'Actions', label: doc.classList.contains('sx-pin') ? 'Let the sidebar fold away' : 'Keep the sidebar open', run: () => setPin(!doc.classList.contains('sx-pin')) }];
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  window.BFStudio = { get on() { return true; }, setPin };
})();
