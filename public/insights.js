'use strict';
/* Chorus Insights: live dashboard next to the terminals (Claude 5-hour window, Codex limits, tokens today). */
(function () {
  const IC = {
    panel: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M15 4v16"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  };
  const svgI = n => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + IC[n] + '</svg>';
  const N = n => { n = Math.round(n || 0); return n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + 'k' : String(n); };
  const E = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const money = c => c == null ? '–' : c < 0.01 && c > 0 ? '<$0.01' : '$' + c.toFixed(c >= 100 ? 0 : 2);
  const dur = ms => { if (ms == null || ms < 0) return '–'; const m = Math.floor(ms / 60000), h = Math.floor(m / 60); return h ? h + 'h ' + String(m % 60).padStart(2, '0') + 'm' : m + 'm'; };
  const clock = ts => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const ago = ts => { const s = (Date.now() - ts) / 1000; return s < 60 ? 'just now' : s < 3600 ? Math.floor(s / 60) + ' min ago' : s < 86400 ? Math.floor(s / 3600) + ' h ago' : Math.floor(s / 86400) + ' d ago'; };
  const el = html => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };

  const I = { data: null, fetchedAt: 0, account: localStorage.bfInsAcc || '', plan: localStorage.bfPlan || 'pro', timer: null, tick: null, busy: false };
  window.BFInsights = I;

  function mount() {
    const view = document.getElementById('view-terminals'); if (!view || document.getElementById('insights')) return;
    const top = view.querySelector('.topbar');
    const body = el('<div class="ws-body"><div class="ws-main"></div></div>');
    const main = body.firstChild;
    for (const n of [...view.children]) if (n !== top) main.appendChild(n);
    view.appendChild(body);
    body.appendChild(el(`<aside class="insights" id="insights" aria-label="Live dashboard">
      <div class="ins-head"><div><div class="ins-eyebrow"><span class="ins-live"></span>Live</div><h3>Dashboard</h3></div>
        <button class="icon-btn ins-x" id="insClose" title="Hide (Ctrl+Shift+D)">${svgI('close')}</button></div>
      <div class="ins-scroll" id="insBody"><div class="ins-skel"></div><div class="ins-skel s"></div><div class="ins-skel s"></div></div>
      <div class="ins-foot" id="insFoot">Updating…</div></aside>`));
    const btn = el(`<button class="icon-btn ins-toggle" id="insBtn" title="Dashboard (Ctrl+Shift+D)" aria-pressed="false">${svgI('panel')}<span class="ins-badge" id="insBadge" hidden></span></button>`);
    const anchor = document.getElementById('accPill') || document.getElementById('newTermBtn');
    anchor.parentNode.insertBefore(btn, anchor);
    btn.onclick = () => toggle();
    document.getElementById('insClose').onclick = () => toggle(false);
    document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'D' || e.key === 'd')) { e.preventDefault(); toggle(); } });
    document.getElementById('insBody').addEventListener('click', onClick);
    document.getElementById('insBody').addEventListener('contextmenu', e => { const b = e.target.closest('[data-pane]'), p = b && S.panes.get(b.dataset.pane); if (p) p.menu(e, () => document.querySelector('#insBody [data-pane="' + p.meta.id + '"] .tname')); });
    document.getElementById('insBody').addEventListener('change', e => { if (e.target.id === 'insPlan') { I.plan = localStorage.bfPlan = e.target.value; refresh(true); } });
    document.getElementById('insights').addEventListener('transitionend', e => { if (e.propertyName === 'width' || e.propertyName === 'margin-right') fitAll(); });
    const open = localStorage.bfIns != null ? localStorage.bfIns === '1' : window.innerWidth >= 1280;
    toggle(open, true);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && isOpen()) refresh(); });
  }
  const isOpen = () => document.body.classList.contains('ins-open');
  function fitAll() { try { if (typeof renderLayout === 'function') renderLayout(); for (const p of S.panes.values()) p.fit && p.fit(); } catch {} }
  function toggle(force, initial) {
    const open = force == null ? !isOpen() : !!force;
    document.body.classList.toggle('ins-open', open);
    const b = document.getElementById('insBtn'); if (b) { b.classList.toggle('on', open); b.setAttribute('aria-pressed', open); }
    if (!initial) localStorage.bfIns = open ? '1' : '0';
    clearInterval(I.timer); clearInterval(I.tick);
    if (open) { refresh(); I.timer = setInterval(() => { if (!document.hidden) refresh(); }, 20000); I.tick = setInterval(tick, 1000); }
    setTimeout(fitAll, 420); setTimeout(fitAll, 60);
  }
  async function refresh(force) {
    if (I.busy && !force) return; I.busy = true;
    try { I.data = await api('/api/insights?plan=' + encodeURIComponent(I.plan)); I.fetchedAt = Date.now(); render(); }
    catch (e) { const f = document.getElementById('insFoot'); if (f) f.textContent = 'Could not update: ' + e.message; }
    finally { I.busy = false; }
  }
  function pickClaude() {
    const list = (I.data && I.data.claude) || [];
    return list.find(a => a.account === I.account) || list.find(a => a.active) || list[0] || null;
  }
  function ring(pct, proj, size = 132) {
    const r = size / 2 - 11, C = 2 * Math.PI * r, p = Math.min(100, pct), q = Math.min(100, Math.max(pct, proj || 0));
    return `<svg class="ring${pct >= 90 ? ' hot' : ''}" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="ring-bg"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="ring-proj" stroke-dasharray="${C * q / 100} ${C}"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="ring-fg" stroke-dasharray="${C * p / 100} ${C}" style="--c:${C}"/>
    </svg>`;
  }
  // the person behind an account: name and e-mail from the login itself, the label only when Chorus cannot read the login
  const userName = (x, fb) => x && x.user && (x.user.name || x.user.email) || fb || 'Default';
  function whoLine(u, fb) {
    if (!u) return `<small>${E(fb || 'Not signed in')}</small>`;
    return `<small>${E(u.name && u.email ? u.email : u.org && !/'s Organization$/i.test(u.org) ? u.org : 'Signed in')}</small>`;
  }
  function limitRow(l) {
    return `<div class="lim"><div class="lim-top"><span>${E(l.label)}</span><b>${l.percent}%</b></div><div class="ins-bar sm ${l.percent >= 90 ? 'hot' : ''}"><i style="width:${Math.min(100, l.percent)}%"></i></div>
      <small>${l.resetAt ? 'Resets ' + (l.msLeft > 20 * H ? new Date(l.resetAt).toLocaleDateString([], { weekday: 'short' }) + ' ' : '') + clock(l.resetAt) + (l.msLeft > 24 * H ? ' · in ' + days(l.msLeft) : ' · in <b data-left="' + l.resetAt + '">' + dur(l.msLeft) + '</b>') : 'Not started'}</small></div>`;
  }
  const H = 3600e3, days = ms => '<b>' + Math.floor(ms / 24 / H) + 'd ' + Math.floor(ms / H % 24) + 'h</b>';
  function spark(vals) {
    const max = Math.max(1, ...vals), w = 8, gap = 3;
    return `<svg class="spark" viewBox="0 0 ${vals.length * (w + gap)} 44" preserveAspectRatio="none">${vals.map((v, i) => { const h = v ? Math.max(3, v / max * 40) : 2; return `<rect x="${i * (w + gap)}" y="${44 - h}" width="${w}" height="${h}" rx="2.5" class="${v ? '' : 'z'}"><title>${23 - i === 0 ? 'this hour' : (23 - i) + ' h ago'}: ${N(v)} tokens</title></rect>`; }).join('')}</svg>`;
  }
  function claudeCard(a, all) {
    const accSeg = all.length > 1 ? `<div class="ins-seg">${all.map(x => `<button data-acc="${E(x.account)}" class="${x.account === a.account ? 'on' : ''}" title="${E(x.label)}">${E(userName(x, x.label))}${x.active ? ' •' : ''}</button>`).join('')}</div>` : '';
    const plan = a.planKnown ? `<span class="ins-planb" title="Your Claude plan, read from the login">${E(a.planName)}</span>`
      : `<select id="insPlan" class="ins-plan" title="Your Claude plan (sets the estimated 5-hour budget)">${Object.entries(I.data.plans).map(([k, p]) => `<option value="${k}" ${k === I.plan ? 'selected' : ''}>${E(p.name)}</option>`).join('')}</select>`;
    const head = `<header><div><b>${E(userName(a, 'Claude Code'))}</b>${a.user ? whoLine(a.user) : '<small>Claude Code</small>'}</div>${plan}</header>`;
    const L = a.live, lims = L && L.limits || [];
    if (lims.length) { // the real numbers, straight from Anthropic
      const s = lims.find(l => l.id === 'session'), b = a.block;
      const top = s ? `<div class="ins-ring">${ring(s.percent, 0)}<div class="ring-c"><b>${s.percent}%</b><span>session</span></div></div>
        <div class="ins-reset">${s.resetAt ? 'Resets at <b>' + clock(s.resetAt) + '</b> · in <b data-left="' + s.resetAt + '">' + dur(s.msLeft) + '</b>' : 'No session running · starts with your next message'}</div>` : '';
      const local = b ? `<div class="ins-stats"><div><span>Tokens</span><b>${N(b.tokens)}</b><small>this session</small></div><div><span>Messages</span><b>${b.messages}</b><small>this session</small></div><div><span>Value</span><b>${money(b.cost)}</b><small>at API prices</small></div></div>` : '';
      const ex = L.extra && L.extra.percent != null ? limitRow({ label: 'Extra usage', percent: L.extra.percent }) : '';
      return `<section class="wcard claude">${head}${accSeg}${top}<div class="ins-lims">${lims.filter(l => l !== s).map(limitRow).join('')}${ex}</div>${local}
        <div class="ins-src">${L.stale ? 'Last known numbers · Anthropic is not answering right now' : 'Live from your Claude account · same as /usage'}</div></section>`;
    }
    const why = !a.user ? 'Sign in with /login in Claude Code and your real limits show up here.'
      : L && L.error === 'expired' ? 'Estimate from local logs. Your real limits come back as soon as Claude Code runs once (it renews its login then).'
      : L && L.error ? 'Estimate from local logs · Anthropic could not be reached.' : a.user.subscription === false ? 'This account uses an API key: there is no subscription limit.' : '';
    let inner;
    if (!a.found) inner = `<div class="ins-empty"><div class="ins-empty-ring"></div><b>No Claude Code activity yet</b><span>Start Claude Code in a terminal. Your 5-hour window shows up here automatically.</span></div>`;
    else if (!a.block) inner = `<div class="ins-empty"><div class="ins-empty-ring ok"></div><b>Full limit available</b><span>No active 5-hour window. A new one starts with your next message${a.last ? ' · last used ' + ago(a.last) : ''}.</span></div>`;
    else {
      const b = a.block, left = b.end - Date.now();
      const hitIn = b.burnPerMin > 0 && b.tokens < a.limit ? (a.limit - b.tokens) / b.burnPerMin * 60000 : null;
      const warn = b.percent >= 100 ? 'bad' : (hitIn != null && hitIn < left) ? 'warn' : 'ok';
      const msg = b.percent >= 100 ? 'Estimated budget used. Claude may pause until the reset.' : warn === 'warn' ? 'At this pace you reach the limit in ~' + dur(hitIn) + ', before the reset.' : 'At this pace you end at ~' + b.projectedPercent + '% by the reset.';
      inner = `<div class="ins-ring">${ring(b.percent, b.projectedPercent)}<div class="ring-c"><b data-left="${b.end}">${dur(left)}</b><span>left</span></div></div>
        <div class="ins-reset">Resets at <b>${clock(b.end)}</b> · started ${clock(b.start)}</div>
        <div class="ins-bar"><i style="width:${Math.min(100, b.percent)}%"></i><em style="left:${Math.min(100, b.projectedPercent)}%"></em></div>
        <div class="ins-barlbl"><span><b>${b.percent}%</b> used</span><span>${N(b.tokens)} / ~${N(a.limit)} tokens</span></div>
        <div class="ins-stats"><div><span>Burn rate</span><b>${N(b.burnPerMin)}</b><small>tokens/min</small></div><div><span>Messages</span><b>${b.messages}</b><small>this window</small></div><div><span>Value</span><b>${money(b.cost)}</b><small>at API prices</small></div></div>
        <div class="ins-msg ${warn}">${E(msg)}</div>
        ${b.models.length ? `<div class="ins-models">${b.models.slice(0, 3).map(m => `<span>${E(m.name)} <b>${N(m.tokens)}</b></span>`).join('')}</div>` : ''}`;
    }
    return `<section class="wcard claude">${head}${accSeg}${inner}${why ? `<div class="ins-src">${E(why)}</div>` : ''}</section>`;
  }
  function codexCard(list) {
    const found = list.filter(a => a.found || a.user); if (!found.length) return '';
    const a = found.find(x => x.active) || found[0], u = a.user;
    if (!a.found) return `<section class="wcard"><header><div><b>Codex</b><small>${E(u.email || u.name || a.label)}</small></div>${u.planName ? `<span class="ins-planb">${E(u.planName)}</span>` : ''}</header><div class="ins-sub">Limits show up after your first Codex message.</div></section>`;
    const bar = (w, name) => w ? `<div class="lim"><div class="lim-top"><span>${name}</span><b>${w.percent}%</b></div><div class="ins-bar sm ${w.percent >= 90 ? 'hot' : ''}"><i style="width:${Math.min(100, w.percent)}%"></i></div><small>${w.resetAt ? 'Resets in <b data-left="' + w.resetAt + '">' + dur(w.msLeft) + '</b> · ' + clock(w.resetAt) : 'Reset'}</small></div>` : '';
    return `<section class="wcard"><header><div><b>Codex</b><small>${E(u && (u.email || u.name) || a.label)} · updated ${ago(a.updated)}</small></div>${u && u.planName ? `<span class="ins-planb">${E(u.planName)}</span>` : ''}</header>${bar(a.primary, '5-hour limit')}${bar(a.secondary, 'Weekly limit')}</section>`;
  }
  function todayCard(a) {
    const api = I.data.api || {}, apiTok = (api.tokens != null ? api.tokens : (api.input || 0) + (api.output || 0)) || 0;
    const ct = a && a.today ? a.today : { tokens: 0, total: 0, cost: 0, messages: 0 };
    return `<section class="wcard"><header><div><b>Today</b><small>tokens in + out, from local logs</small></div></header>
      <div class="big"><b>${N(ct.tokens + apiTok)}</b><span>tokens</span></div>
      <div class="ins-stats two"><div><span>Claude Code</span><b>${N(ct.tokens)}</b><small>${ct.messages} msgs · ${N(ct.total)} incl. cache</small></div><div><span>API chats</span><b>${N(apiTok)}</b><small>${api.requests || 0} requests · ${money(api.cost || 0)}</small></div></div>
      ${a && a.hourly ? `<div class="spark-wrap">${spark(a.hourly)}<div class="spark-lbl"><span>24 h ago</span><span>now</span></div></div>` : ''}
      ${a && a.week ? `<div class="ins-sub">Last 7 days: <b>${N(a.week.tokens)}</b> tokens in ${a.week.blocks} window${a.week.blocks === 1 ? '' : 's'}</div>` : ''}</section>`;
  }
  function termsCard() {
    const panes = [...S.panes.values()].filter(p => !S.tab || !p.meta.tab || p.meta.tab === S.tab);
    const t = I.data.terminals || {};
    return `<section class="wcard"><header><div><b>Terminals</b><small>${t.live || 0} running · ${t.total || 0} total</small></div></header>
      ${panes.length ? `<div class="tlist">${panes.map(p => `<button data-pane="${E(p.meta.id)}" class="${S.active === p.meta.id ? 'on' : ''}"><span class="tdot ${p.meta.status === 'exited' ? 'off' : ''}"></span><span class="tname">${E(p.meta.name)}</span><small data-up="${p.meta.created}">${dur(Date.now() - p.meta.created)}</small></button>`).join('')}</div>` : '<div class="ins-sub">No terminals in this tab.</div>'}</section>`;
  }
  function render() {
    const box = document.getElementById('insBody'); if (!box || !I.data) return;
    const a = pickClaude(), st = box.scrollTop;
    box.innerHTML = claudeCard(a || { found: false, label: 'Default', account: '' }, I.data.claude || []) + codexCard(I.data.codex || []) + todayCard(a) + termsCard();
    box.scrollTop = st;
    const badge = document.getElementById('insBadge');
    if (badge) { const s = a && a.live && (a.live.limits || []).find(l => l.id === 'session'), b = s ? (s.resetAt ? s : null) : a && a.block; badge.hidden = !b; if (b) { badge.textContent = b.percent + '%'; badge.className = 'ins-badge ' + (b.percent >= 90 ? 'hot' : b.percent >= 60 ? 'mid' : ''); } }
    tick();
  }
  function tick() {
    const now = Date.now();
    document.querySelectorAll('#insights [data-left]').forEach(n => { const ms = +n.dataset.left - now; n.textContent = dur(ms); if (ms <= 0) refresh(); });
    document.querySelectorAll('#insights [data-up]').forEach(n => { n.textContent = dur(now - +n.dataset.up); });
    const f = document.getElementById('insFoot'); if (f && I.fetchedAt) f.innerHTML = 'Updated ' + ago(I.fetchedAt);
  }
  function onClick(e) {
    const acc = e.target.closest('[data-acc]'); if (acc) { I.account = localStorage.bfInsAcc = acc.dataset.acc; return render(); }
    const pane = e.target.closest('[data-pane]'); if (pane) { const p = S.panes.get(pane.dataset.pane); if (p) { try { if (typeof setActive === 'function') setActive(p.meta.id); p.focus(); } catch {} render(); } }
  }
  // keep the terminal list current
  const prevRT = typeof renderTabs === 'function' ? renderTabs : null;
  if (prevRT) renderTabs = function () { const r = prevRT.apply(this, arguments); if (isOpen() && I.data) { clearTimeout(I.rt); I.rt = setTimeout(render, 150); } return r; };
  window.addEventListener('resize', () => { if (window.innerWidth < 760 && isOpen() && !I.mobileShown) {} });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(mount, 0)); else setTimeout(mount, 0);
})();
