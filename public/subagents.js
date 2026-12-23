/* Sub-agents (lib/subagents.js, lib/agents-mcp.js):
   - In "New terminal": one switch that gives Claude Code and Codex the chorus-agents tools, how many helpers a lead may have working at once,
     which model the helpers run on, and which model a Claude Code / Codex opened here runs on (the lead only plans and hands out work,
     so it can be a cheaper model than its helpers).
   - In the workspace: the helpers are real terminals like any other, in their lead's workspace. The lead is on top and keeps most of the
     room; its helpers hang under it like a tail, smaller (the more there are, the smaller they get, down to a tiny font), in a sage ring
     with a "↳ sub-agent" tag that says how far each one is. That workspace belongs to the lead and its helpers (enforced by the server).
   - Model tags in the terminal heads ("lead · Sonnet 5.5 · 1/3 done", "↳ sub-agent · working"), and a button on the lead to stop its helpers. */
'use strict';
(function () {
ICONS.agents = '<circle cx="12" cy="6" r="2.6"/><circle cx="5.5" cy="17.5" r="2.4"/><circle cx="12" cy="17.5" r="2.4"/><circle cx="18.5" cy="17.5" r="2.4"/><path d="M12 8.6v6.5M12 11.5H5.5v3.6M12 11.5h6.5v3.6"/>';
const TOOL = { claude: 'Claude Code', codex: 'Codex' };
const SA = { set: null, runs: [], next: 0 };
const online = () => S.ws && S.ws.readyState === 1; // signed in and connected (api() before sign-in would show the sign-in screen)

/* ── models ── */
const MODELS = { claude: [['', 'Default'], ['claude-opus-5-5', 'Opus 5.5'], ['claude-sonnet-5-5', 'Sonnet 5.5'], ['claude-fable-5-1', 'Fable 5.1'], ['claude-haiku-4-5', 'Haiku 4.5']], codex: [['', 'Default']] };
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:\-[\]/]{0,79}$/;
function label(m) {
  if (!m) return 'Default';
  for (const list of Object.values(MODELS)) { const k = list.find(x => x[0] === m); if (k) return k[1]; }
  const mm = String(m).match(/^(?:claude-)?(opus|sonnet|haiku|fable)(?:-(\d+)-(\d+))?/i);
  return mm ? mm[1][0].toUpperCase() + mm[1].slice(1).toLowerCase() + (mm[2] ? ' ' + mm[2] + '.' + mm[3] : '') : m;
}
// a <select> of models for a tool; "Other…" takes any name the CLI knows
function modelSelect(tool, value, onPick) {
  const opts = [...MODELS[tool]]; if (value && !opts.some(o => o[0] === value)) opts.push([value, value]);
  const sel = h('select', { 'aria-label': TOOL[tool] + ' model' }, opts.map(([v, l]) => h('option', { value: v }, l)), h('option', { value: '__other' }, 'Other…'));
  sel.value = value || '';
  sel.onchange = async () => {
    if (sel.value !== '__other') return onPick(sel.value);
    const name = await editName(sel, { label: 'Model name, as ' + TOOL[tool] + ' expects it', max: 80 });
    if (name && MODEL_RE.test(name)) onPick(name); else { if (name) toast('Use letters, digits, dots and dashes only', 'bad'); sel.value = value || ''; }
  };
  return sel;
}
async function loadSet() { try { SA.set = await api('/api/subagents/settings'); } catch {} return SA.set; }
async function saveSet(patch) {
  try { SA.set = await api('/api/subagents/settings', { method: 'PUT', body: patch }); } catch (e) { toast(e.message, 'bad'); }
  leadField(); planLine();
}

/* ── New terminal: the lead's model, remembered per tool ── */
const _launch = launch;
launch = function (preset, opts = {}) {
  if ((preset === 'claude' || preset === 'codex') && opts.model === undefined && SA.set && SA.set.lead[preset]) opts = { ...opts, model: SA.set.lead[preset] };
  return _launch.call(this, preset, opts);
};
const leadWrap = h('label', { class: 'field sa-leadf', hidden: true }, h('span', {}, 'Model'), h('span', { class: 'sa-leadsel' }));
$('#launchCount').closest('.field').after(leadWrap);
function leadField() {
  const tool = S.launchPreset;
  leadWrap.hidden = !(tool === 'claude' || tool === 'codex') || !SA.set;
  if (leadWrap.hidden) return;
  leadWrap.querySelector('.sa-leadsel').replaceChildren(modelSelect(tool, SA.set.lead[tool], m => saveSet({ lead: { [tool]: m } })));
  leadWrap.title = 'The model ' + TOOL[tool] + ' runs on when you open it in Chorus. Remembered.';
}
const _rp = renderPresets;
renderPresets = function () { const r = _rp.apply(this, arguments); leadField(); planLine(); return r; };

/* ── New terminal: the sub-agents card ── */
const card = h('section', { class: 'sa-card' });
$('#installHint').after(card);
let plan = null;
function planLine() {
  if (!plan || !SA.set) return;
  const tool = S.launchPreset === 'codex' ? 'codex' : 'claude';
  plan.innerHTML = esc(TOOL[tool]) + ' on <b class="lead">' + esc(label(SA.set.lead[tool])) + '</b> plans and hands out work → up to <b>' + SA.set.max + '</b> helper' + (SA.set.max === 1 ? '' : 's') + ' on <b class="help">' + esc(label(SA.set.model[tool])) + '</b> do it.';
}
async function draw(busy) {
  let s = null; try { s = await api('/api/subagents'); } catch {}
  if (!SA.set) await loadSet();
  const list = s ? s.agents : [], on = list.length && list.every(a => a.connected), some = list.some(a => a.connected);
  const btn = h('button', { class: on ? 'btn sm' : 'btn primary sm', type: 'button', disabled: !!busy }, busy ? 'Working…' : on ? 'Connect again' : 'Turn on');
  btn.onclick = () => connect(true);
  const off = some ? h('button', { class: 'btn ghost sm', type: 'button', disabled: !!busy, onclick: () => connect(false) }, 'Turn off') : null;
  let set = null;
  if (SA.set) {
    const n = h('b', {}, String(SA.set.max));
    const step = d => () => { const v = Math.max(1, Math.min(12, SA.set.max + d)); if (v === SA.set.max) return; n.textContent = v; saveSet({ max: v }); };
    set = h('div', { class: 'sa-set' },
      h('label', {}, 'Helpers at once', h('span', { class: 'sa-step' }, h('button', { type: 'button', 'aria-label': 'Fewer', onclick: step(-1) }, '−'), n, h('button', { type: 'button', 'aria-label': 'More', onclick: step(1) }, '+'))),
      h('label', {}, 'Helper model', modelSelect('claude', SA.set.model.claude, m => saveSet({ model: { claude: m } }))),
      h('label', {}, 'Codex helpers', modelSelect('codex', SA.set.model.codex, m => saveSet({ model: { codex: m } }))));
  }
  plan = h('div', { class: 'sa-plan' });
  card.innerHTML = '';
  card.append(
    h('i', { class: 'sa-ico', html: svg('agents') }),
    h('div', { class: 'sa-txt' },
      h('b', {}, 'Sub-agents', h('span', { class: 'pill' + (on ? ' on' : some ? ' warn' : '') }, on ? 'On' : some ? 'Partly' : 'Off')),
      h('span', { class: 'muted sm' }, 'Claude Code and Codex can start helpers that work in parallel, each in its own terminal right under theirs. The agent needs a workspace of its own for that: it and its helpers, nothing else. Ask for example: “Split this into 3 sub-agents.”'),
      set, plan,
      list.length ? h('small', { class: 'muted' }, list.map(a => TOOL[a.tool] + ' (' + a.label + ')' + (a.connected ? ' ✓' : '')).join(' · ')) : null),
    h('div', { class: 'sa-act' }, btn, off));
  planLine(); leadField();
}
async function connect(on) {
  draw(true);
  try {
    const r = await api('/api/subagents/connect', { method: 'POST', body: { on } }), bad = r.result.filter(x => !x.ok);
    toast(bad.length ? bad.map(x => TOOL[x.tool] + ' · ' + x.label + ': ' + x.error).join('\n') : on ? 'Sub-agents are on. Terminals opened from now on have them; restart one that was already open.' : 'Sub-agents are off.', bad.length ? 'bad' : 'ok');
  } catch (e) { toast(e.message, 'bad'); }
  draw();
}
$('#newTermBtn').addEventListener('click', () => draw());

/* ── the workspace: the lead on top, its helpers under it, smaller ── */
const STATE = { working: 'working', quiet: 'waiting', done: 'done ✓', exited: 'stopped', closed: 'closed' };
const baseFont = () => isMobile() ? 12 : 13; // what app.js gives every terminal
const helperFont = n => n <= 2 ? 12 : n <= 4 ? 11 : n <= 6 ? 10 : n <= 9 ? 9 : 8; // the more helpers, the smaller each one
// how n helpers sit under the lead in a W×H grid: c columns, r rows, and the share of the height they get. Cells as big as possible
// for a terminal (twice as wide as tall reads best); more rows take more of the height, but the lead always keeps at least 40 %.
function arrange(n, W, H) {
  let best = null;
  for (let c = 1; c <= n; c++) {
    const r = Math.ceil(n / c), band = Math.min(.6, .26 + .1 * r);
    const s = Math.min(W / c / 2, H * band / r);
    if (!best || s > best.s + .5) best = { c, r, band, s };
  }
  return best;
}
// the lead of the workspace on screen: a pane that has helpers there (the server lets only one agent and its helpers into it)
function teamHere(vis) {
  const ids = new Set(vis);
  for (const id of vis) { const p = S.panes.get(id), l = p.meta.lead; if (l && ids.has(l)) return l; }
  return null;
}
function setFont(p, px) { const o = p.term && p.term.options; if (o && o.fontSize !== px) o.fontSize = px; } // fitAll() then gives the PTY its new size
function team() {
  const g = $('#grid'), vis = S.order.filter(id => { const p = S.panes.get(id); return p && !p.el.classList.contains('off-tab'); });
  g.style.gridTemplateColumns = ''; for (const p of S.panes.values()) p.el.style.gridColumn = '';
  const lead = !S.maxed && !isMobile() ? teamHere(vis) : null, band = lead ? vis.filter(id => id !== lead) : [];
  $('#layoutSeg').style.display = lead ? 'none' : ''; // the team has its own layout
  for (const p of S.panes.values()) if (!p.el.classList.contains('off-tab')) setFont(p, band.includes(p.meta.id) ? helperFont(band.length) : baseFont());
  if (!lead) return;
  const n = band.length, W = g.clientWidth || innerWidth - 280, H = g.clientHeight || innerHeight - 180;
  const { c, r, band: share } = arrange(n, W, H), first = c * (r - 1), last = n - first;
  g.classList.add('sa-team');
  g.style.gridTemplateColumns = 'repeat(' + 2 * c + ',minmax(0,1fr))'; // half-columns, so a shorter last row can sit in the middle
  g.style.gridTemplateRows = 'minmax(0,' + Math.round((1 - share) * 100) + 'fr)' + (' minmax(0,' + Math.round(share * 100 / r) + 'fr)').repeat(r);
  const lp = S.panes.get(lead); lp.el.style.gridColumn = '1 / -1'; lp.el.style.gridRow = '1';
  band.forEach((id, i) => { const p = S.panes.get(id); p.el.style.gridRow = ''; p.el.style.gridColumn = i === first && last < c ? (c - last + 1) + ' / span 2' : 'span 2'; }); // every helper the same size
}
const _rl = renderLayout;
renderLayout = function () { const r = _rl.apply(this, arguments); team(); paint(); return r; }; // v2.js fits every terminal in the next frame, after this

// the heads: "lead · Sonnet 5.5 · 1/3 done" with a button for its helpers, "↳ sub-agent · working" in the sage ring
function paint() {
  const st = new Map(); for (const r of SA.runs) for (const a of r.agents) if (a.id) st.set(a.id, a);
  const kids = new Map(); // lead id -> its helper panes in its workspace
  for (const p of S.panes.values()) { const l = p.meta.lead && S.panes.get(p.meta.lead); if (l && l.meta.tab === p.meta.tab) { if (!kids.has(l.meta.id)) kids.set(l.meta.id, []); kids.get(l.meta.id).push(p); } }
  for (const p of S.panes.values()) {
    const l = p.meta.lead && S.panes.get(p.meta.lead), helper = !!l && l.meta.tab === p.meta.tab, mine = kids.get(p.meta.id) || [], a = st.get(p.meta.id), m = p.meta.model;
    p.el.classList.toggle('sa-help', helper); p.el.classList.toggle('sa-lead', !!mine.length);
    for (const k of Object.keys(STATE)) p.el.classList.toggle('st-' + k, helper && !!a && a.state === k);
    let t = '', tip = '';
    if (helper) {
      t = a ? '↳ <span class="sa-long">sub-agent · </span>' + esc(STATE[a.state]) : '↳ sub-agent'; // a narrow one says only "↳ working" (subagents.css)
      tip = 'A sub-agent of “' + l.meta.name + '”. Runs on ' + (m || 'the default model of its CLI') + (a && a.task ? '.\n\nIts task: ' + a.task : '') + (a && a.result ? '\n\nResult: ' + a.result.split('\n').filter(s => s.trim() && !/^\s*#/.test(s)).slice(0, 4).join(' ') : '');
    } else if (mine.length) {
      const known = mine.filter(x => st.has(x.meta.id)), done = known.filter(x => st.get(x.meta.id).state === 'done').length;
      t = 'lead · ' + label(m) + ' · ' + (!known.length ? mine.length + ' sub-agent' + (mine.length === 1 ? '' : 's') : done === mine.length ? 'all ' + done + ' done' : done + '/' + mine.length + ' done'); // after a restart Chorus no longer knows how far they got
      tip = 'Plans and hands out work to its ' + mine.length + ' sub-agent' + (mine.length === 1 ? '' : 's') + ' below. Runs on ' + (m || 'the default model of its CLI');
    } else if (m) { t = label(m); tip = 'Runs on ' + m; }
    let c = p.saTag;
    if (!t) { if (c) { c.remove(); p.saTag = null; } }
    else {
      if (!c || !c.isConnected) { c = p.saTag = h('span', { class: 'sa-mtag' }); p.titleEl.after(c); }
      if (c.dataset.k !== t) { c.dataset.k = t; if (helper) c.innerHTML = t; else c.textContent = t; }
      c.className = 'sa-mtag' + (helper ? ' helper' : mine.length ? ' lead' : ''); c.title = tip;
    }
    // on the lead: stop its helpers (while they work) or close them (when they are finished)
    let b = p.saBtn;
    if (!mine.length) { if (b) { b.remove(); p.saBtn = null; } continue; }
    if (!b || !b.isConnected) { b = p.saBtn = h('button', { class: 'sa-hbtn', type: 'button' }); (p.saTag || p.titleEl).after(b); b.onmousedown = e => e.stopPropagation(); }
    const busy = mine.filter(x => x.meta.status === 'running' && !(st.get(x.meta.id) && st.get(x.meta.id).state === 'done')).length;
    const txt = busy ? 'Stop sub-agents' : 'Close sub-agents';
    if (b.textContent !== txt) b.textContent = txt;
    b.title = (busy ? busy + ' still working. ' : '') + 'Closes the ' + mine.length + ' sub-agent terminal' + (mine.length === 1 ? '' : 's') + ' of “' + p.meta.name + '”; their task and result files stay.';
    b.onclick = e => {
      e.stopPropagation();
      if (busy && S.settings && S.settings.confirmClose && !confirm('Stop the ' + busy + ' sub-agent' + (busy === 1 ? '' : 's') + ' of “' + p.meta.name + '” that are still working?')) return;
      for (const x of mine) send({ t: 'close', id: x.meta.id });
    };
  }
}
async function poll() {
  if (!online()) return;
  try { SA.runs = (await api('/api/subagents/runs')).runs; } catch { return; }
  if (!SA.set) loadSet();
}
let t0 = 0;
setInterval(() => {
  if (document.hidden || !online()) return;
  if (!t0) { t0 = 1; poll(); }
  else if (SA.runs.length && Date.now() > SA.next) { SA.next = Date.now() + 2500; poll(); }
  paint();
}, 1000);
const _onMsg = onMsg;
onMsg = function (m) {
  _onMsg(m);
  if (m.t === 'subagents') { SA.next = 0; poll().then(paint); }
  if (m.t === 'subagent-settings') { SA.set = m.settings; planLine(); }
  if (m.t === 'hello') { t0 = 0; }
  if (m.t === 'notice') toast(m.text, 'ok');
  if (m.t === 'replaced') { // a restarted lead has a new id: its helpers stay its helpers (the server does the same)
    let n = 0; for (const p of S.panes.values()) if (p.meta.lead === m.old) { p.meta.lead = m.meta.id; n++; }
    if (n) renderLayout();
  }
};
window.BFSub = { SA, label, poll, paint, arrange, helperFont };
})();
