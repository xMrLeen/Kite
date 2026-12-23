'use strict';
/* Chorus extras: accounts, usage, workspace tabs + persistence, chats, API Studio. */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const codegen = require('./codegen');
const who = require('./who');

const rid = (n = 4) => crypto.randomBytes(n).toString('hex');
const stepOf = s => { const input = s && s.input && typeof s.input === 'object' ? s.input : {}; return { name: String((s && s.name) || '').slice(0, 80), input: JSON.stringify(input).length <= 4000 ? input : {} }; };
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => { const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(v), { mode: 0o600 }); fs.renameSync(tmp, f); };

module.exports = function extras(ctx) {
  const { config, save, DATA_DIR, PROVIDERS, providerKey, IS_WIN } = ctx;
  const ACC_DIR = path.join(DATA_DIR, 'accounts');
  const USAGE_FILE = path.join(DATA_DIR, 'usage.json');
  const WS_FILE = path.join(DATA_DIR, 'workspace.json');
  const CHATS_FILE = path.join(DATA_DIR, 'chats.json');

  config.settings.restoreSessions = config.settings.restoreSessions !== false;
  delete config.settings.voiceLang; delete config.settings.voiceEngine; // voice runs on this computer now (lib/voice.js) and finds the language itself

  // ───────────── accounts (multiple CLI logins) ─────────────
  const ACCOUNT_TOOLS = {
    claude: { name: 'Claude Code', env: 'CLAUDE_CONFIG_DIR', presets: ['claude'], login: 'claude', loginHint: 'Type /login inside Claude Code', color: '#D97757', home: '~/.claude' },
    codex: { name: 'Codex CLI', env: 'CODEX_HOME', presets: ['codex'], login: 'codex login', loginHint: 'Choose “Sign in with ChatGPT”', color: '#10A37F', home: '~/.codex' },
  };
  config.accounts = config.accounts || {};
  for (const t of Object.keys(ACCOUNT_TOOLS)) {
    const a = config.accounts[t] = config.accounts[t] || { active: 'default', list: [] };
    if (!a.list.some(x => x.id === 'default')) a.list.unshift({ id: 'default', label: 'Default', dir: null });
    if (!a.list.some(x => x.id === a.active)) a.active = 'default';
  }
  function accountsView() {
    const out = {};
    for (const [t, def] of Object.entries(ACCOUNT_TOOLS)) {
      const a = config.accounts[t];
      out[t] = { tool: t, name: def.name, color: def.color, env: def.env, login: def.login, loginHint: def.loginHint, active: a.active,
        list: a.list.map(x => { const user = who[t](x.dir || def.home); return { id: x.id, label: x.label, dir: x.dir || def.home, signedIn: !!user || accountSignedIn(t, x), user }; }) };
    }
    return out;
  }
  function accountDir(t, acc) { return acc.dir || path.join(os.homedir(), t === 'claude' ? '.claude' : '.codex'); }
  function accountSignedIn(t, acc) {
    const d = accountDir(t, acc);
    const probes = t === 'claude' ? ['.credentials.json', '.claude.json'] : ['auth.json'];
    if (t === 'claude' && !acc.dir && fs.existsSync(path.join(os.homedir(), '.claude.json'))) return true;
    return probes.some(p => fs.existsSync(path.join(d, p)));
  }
  function termEnv(env, overrides = {}) {
    const used = {};
    for (const [t, def] of Object.entries(ACCOUNT_TOOLS)) {
      const a = config.accounts[t];
      const id = overrides && a.list.some(x => x.id === overrides[t]) ? overrides[t] : a.active;
      const acc = a.list.find(x => x.id === id);
      if (acc && acc.dir) { fs.mkdirSync(acc.dir, { recursive: true }); env[def.env] = acc.dir; }
      used[t] = acc ? acc.id : 'default';
    }
    return used;
  }
  function accountLabel(t, id) { const a = config.accounts[t]; const x = a && a.list.find(y => y.id === id); return x ? x.label : 'Default'; }

  // ───────────── usage ─────────────
  const PRICES = [ // USD per 1M tokens [input, output], approximate list prices
    ['gpt-4.1-nano', .1, .4], ['gpt-4.1-mini', .4, 1.6], ['gpt-4.1', 2, 8], ['gpt-4o-mini', .15, .6], ['gpt-4o', 2.5, 10], ['gpt-5-mini', .25, 2], ['gpt-5', 1.25, 10], ['o3-mini', 1.1, 4.4], ['o4-mini', 1.1, 4.4], ['o3', 2, 8],
    ['claude-opus', 15, 75], ['claude-sonnet', 3, 15], // the longest prefix wins: the current generations below
    ['claude-opus-5-5', 4, 20], ['claude-opus-5', 5, 25], ['claude-opus-4-8', 5, 25], ['claude-opus-4-7', 5, 25], ['claude-opus-4-6', 5, 25], ['claude-opus-4-5', 5, 25],
    ['claude-sonnet-5', 2, 10], ['claude-haiku-5-5', .1, .5], ['claude-fable-5-2', 8, 40], ['claude-fable-5', 10, 50], ['claude-3-7-sonnet', 3, 15], ['claude-3-5-sonnet', 3, 15], ['claude-3-5-haiku', .8, 4], ['claude-haiku', 1, 5],
    ['gemini-2.5-pro', 1.25, 10], ['gemini-2.5-flash-lite', .1, .4], ['gemini-2.5-flash', .3, 2.5], ['gemini-2.0-flash', .1, .4],
    ['grok-4', 3, 15], ['grok-3-mini', .3, .5], ['grok-3', 3, 15], ['mistral-large', 2, 6], ['mistral-small', .1, .3], ['codestral', .3, .9],
    ['deepseek-chat', .27, 1.1], ['deepseek-reasoner', .55, 2.19], ['llama-3.3-70b', .59, .79], ['llama-3.1-8b', .05, .08],
  ];
  function price(provider, model) {
    if (provider === 'ollama' || (PROVIDERS[provider] && PROVIDERS[provider].kind === 'cli')) return [0, 0]; // a subscription is a flat price
    const m = String(model || '').toLowerCase().replace(/^[a-z-]+\//, '');
    let best = null;
    for (const p of PRICES) if (m.startsWith(p[0]) && (!best || p[0].length > best[0].length)) best = p;
    return best ? [best[1], best[2]] : null;
  }
  let usage = readJson(USAGE_FILE, { events: [] });
  if (!Array.isArray(usage.events)) usage = { events: [] };
  let usageDirty = false;
  function record(ev) {
    usage.events.push({ ts: Date.now(), ...ev });
    if (usage.events.length > 50000) usage.events.splice(0, usage.events.length - 50000);
    usageDirty = true;
  }
  function recordChat({ provider, model, input, output, ms, estimated, ok, error }) {
    const pr = price(provider, model);
    const cost = pr ? ((input || 0) * pr[0] + (output || 0) * pr[1]) / 1e6 : null;
    record({ type: 'chat', provider, model, input: input || 0, output: output || 0, ms: ms || 0, estimated: !!estimated, ok: ok !== false, error: error ? String(error).slice(0, 160) : undefined, cost });
  }
  const flushUsage = () => { if (usageDirty) { usageDirty = false; try { writeJson(USAGE_FILE, usage); } catch {} } };
  setInterval(flushUsage, 5000).unref();
  function usageReport(days) {
    days = Math.min(365, Math.max(1, days || 30));
    const since = Date.now() - days * 864e5;
    const ev = usage.events.filter(e => e.ts >= since);
    const chats = ev.filter(e => e.type === 'chat');
    const dayKey = t => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
    const byDay = new Map();
    for (let i = days - 1; i >= 0; i--) byDay.set(dayKey(Date.now() - i * 864e5), { date: dayKey(Date.now() - i * 864e5), requests: 0, tokens: 0, cost: 0, terms: 0 });
    const group = (keyFn) => { const m = new Map(); for (const e of chats) { const k = keyFn(e); const g = m.get(k) || { key: k, provider: e.provider, requests: 0, input: 0, output: 0, cost: 0, ms: 0, errors: 0, estimated: 0 }; g.requests++; g.input += e.input; g.output += e.output; g.cost += e.cost || 0; g.ms += e.ms; if (!e.ok) g.errors++; if (e.estimated) g.estimated++; m.set(k, g); } return [...m.values()].sort((a, b) => (b.input + b.output) - (a.input + a.output)).map(g => ({ ...g, avgMs: g.requests ? Math.round(g.ms / g.requests) : 0, name: PROVIDERS[g.provider] ? PROVIDERS[g.provider].name : g.provider })); };
    for (const e of ev) {
      const d = byDay.get(dayKey(e.ts)); if (!d) continue;
      if (e.type === 'chat') { d.requests++; d.tokens += e.input + e.output; d.cost += e.cost || 0; }
      if (e.type === 'term') d.terms++;
    }
    const terms = ev.filter(e => e.type === 'term'), ends = ev.filter(e => e.type === 'termEnd');
    const tp = new Map();
    for (const e of terms) { const g = tp.get(e.preset) || { preset: e.preset, name: e.name || e.preset, launched: 0, ms: 0 }; g.launched++; tp.set(e.preset, g); }
    for (const e of ends) { const g = tp.get(e.preset); if (g) g.ms += e.ms || 0; }
    const sum = (k) => chats.reduce((a, e) => a + (e[k] || 0), 0);
    return {
      days, since,
      totals: { requests: chats.length, input: sum('input'), output: sum('output'), cost: sum('cost'), errors: chats.filter(e => !e.ok).length, avgMs: chats.length ? Math.round(sum('ms') / chats.length) : 0, estimated: chats.filter(e => e.estimated).length, terminals: terms.length, termHours: ends.reduce((a, e) => a + (e.ms || 0), 0) / 36e5 },
      daily: [...byDay.values()], byProvider: group(e => e.provider), byModel: group(e => e.provider + '·' + e.model).slice(0, 12).map(g => ({ ...g, model: g.key.split('·').slice(1).join('·') })),
      terminals: [...tp.values()].sort((a, b) => b.launched - a.launched),
      recent: chats.slice(-15).reverse().map(e => ({ ts: e.ts, provider: e.provider, name: PROVIDERS[e.provider] ? PROVIDERS[e.provider].name : e.provider, model: e.model, input: e.input, output: e.output, cost: e.cost, ms: e.ms, ok: e.ok, estimated: e.estimated })),
    };
  }

  // ───────────── workspace tabs + persistence ─────────────
  const saved = readJson(WS_FILE, null);
  const workspace = { tabs: saved && Array.isArray(saved.tabs) && saved.tabs.length ? saved.tabs : [{ id: 'main', name: 'Workspace 1', layout: 'auto' }] };
  const restoreList = saved && Array.isArray(saved.terms) ? saved.terms : [];
  const tabsView = () => workspace.tabs.map(t => ({ id: t.id, name: t.name, layout: t.layout || 'auto', ...(t.parent ? { parent: t.parent } : {}) }));
  const validTab = id => workspace.tabs.some(t => t.id === id) ? id : workspace.tabs[0].id;
  // a sub-workspace: an agent's helpers (lib/subagents.js), shown under the workspace the agent runs in; one per name and parent
  function subTab(parentId, name, broadcast) {
    const parent = workspace.tabs.find(t => t.id === parentId) || workspace.tabs[0];
    let t = workspace.tabs.find(x => x.parent === parent.id && x.name === name);
    if (t) return t.id;
    if (workspace.tabs.length >= 20) throw new Error('Workspace limit reached (20). Close a workspace first.');
    t = { id: rid(), name: String(name).slice(0, 40), layout: 'auto', parent: parent.id };
    let at = workspace.tabs.indexOf(parent) + 1; while (workspace.tabs[at] && workspace.tabs[at].parent === parent.id) at++; // after its siblings
    workspace.tabs.splice(at, 0, t); broadcast({ t: 'tabs', tabs: tabsView() });
    return t.id;
  }
  // a new workspace opened by the server (a terminal that may not join a sub-agent team's workspace, server.js); returns its id
  function addTab(name, broadcast) {
    if (workspace.tabs.length >= 20) throw new Error('Workspace limit reached (20). Close a workspace first.');
    const n = { id: rid(), name: String(name || 'Workspace ' + (workspace.tabs.length + 1)).slice(0, 40), layout: 'auto' };
    workspace.tabs.push(n); broadcast({ t: 'tabs', tabs: tabsView() });
    return n.id;
  }
  function snapshot(terms) {
    const list = [...terms.values()].map(t => ({ id: t.id, name: t.name, preset: t.preset, cmd: t.cmd, cwd: t.cwd, tab: t.tab, accounts: t.accounts, cols: t.cols, rows: t.rows, status: t.status, buf: t.buf.slice(-64 * 1024), ...(t.lead ? { lead: t.lead } : {}) }));
    try { writeJson(WS_FILE, { savedAt: Date.now(), tabs: workspace.tabs, terms: list }); } catch {}
  }
  function resumeCommand(t) {
    if (t.preset === 'claude') return 'claude --continue' + (/\s--permission-mode\s+plan(?=\s|$)/.test(String(t.cmd || '')) ? ' --permission-mode plan' : ' --permission-mode auto') + ((String(t.cmd || '').match(/\s--model\s+[A-Za-z0-9._:\-[\]/]+/) || [''])[0]) + ((String(t.cmd || '').match(/\s--effort\s+(?:low|medium|high|xhigh|max)(?=\s|$)/) || [''])[0]); // keeps the model and effort it was started with
    if (t.preset === 'codex') return 'codex resume --last';
    if (['gemini', 'aider', 'opencode'].includes(t.preset)) return t.cmd;
    return '';
  }
  function tabMessage(m, terms, broadcast, closeTerm) {
    const tab = workspace.tabs.find(t => t.id === m.tab);
    switch (m.t) {
      case 'tab-new': {
        if (workspace.tabs.length >= 20) return { t: 'error', error: 'Tab limit reached (20)' };
        const n = { id: rid(), name: String(m.name || 'Workspace ' + (workspace.tabs.length + 1)).slice(0, 40), layout: 'auto' };
        workspace.tabs.push(n); broadcast({ t: 'tabs', tabs: tabsView(), created: n.id, req: m.req || null }); return null;
      }
      case 'tab-rename': if (tab) { tab.name = String(m.name || tab.name).slice(0, 40); broadcast({ t: 'tabs', tabs: tabsView() }); } return null;
      case 'tab-layout': if (tab && ['auto', '1', '2', '3', '4', '6'].includes(m.layout)) { tab.layout = m.layout; broadcast({ t: 'tabs', tabs: tabsView() }); } return null;
      case 'tab-close': {
        if (!tab || workspace.tabs.length <= 1) return { t: 'error', error: 'Keep at least one tab' };
        for (const t of [...terms.values()]) if (t.tab === tab.id) closeTerm(t);
        for (const s of workspace.tabs) if (s.parent === tab.id) delete s.parent; // its sub-workspaces stay, on their own
        workspace.tabs = workspace.tabs.filter(t => t !== tab); broadcast({ t: 'tabs', tabs: tabsView() }); return null;
      }
      case 'tab-move': {
        const from = workspace.tabs.indexOf(tab), to = Math.max(0, Math.min(workspace.tabs.length - 1, m.index | 0));
        if (from >= 0) { workspace.tabs.splice(to, 0, workspace.tabs.splice(from, 1)[0]); broadcast({ t: 'tabs', tabs: tabsView() }); } return null;
      }
      case 'move': { const t = terms.get(m.id); if (t && workspace.tabs.some(x => x.id === m.tab)) { t.tab = m.tab; broadcast({ t: 'moved', id: t.id, tab: t.tab }); } return null; }
    }
    return null;
  }

  // ───────────── chats (server-side history, synced to every device) ─────────────
  let chats = readJson(CHATS_FILE, { list: [] });
  if (!Array.isArray(chats.list)) chats = { list: [] };
  const saveChats = () => { try { writeJson(CHATS_FILE, chats); } catch {} };

  // ───────────── HTTP routes ─────────────
  async function api(req, res, p, m, body, s, json, hooks) {
    if (p === '/api/accounts' && m === 'GET') return json(res, 200, { accounts: accountsView() }), true;
    let mm = p.match(/^\/api\/accounts\/(claude|codex)(?:\/([a-f0-9]+|default))?(?:\/(activate))?$/);
    if (mm) {
      const tool = mm[1], a = config.accounts[tool];
      if (!mm[2] && m === 'POST') {
        const label = String(body.label || '').trim().slice(0, 40);
        if (!label) return json(res, 400, { error: 'Give the account a name, e.g. “Work”' }), true;
        if (a.list.length >= 10) return json(res, 400, { error: 'Up to 10 accounts per tool' }), true;
        const id = rid(3); const dir = path.join(ACC_DIR, tool, id); fs.mkdirSync(dir, { recursive: true });
        a.list.push({ id, label, dir }); if (body.activate) a.active = id; save();
        hooks.broadcast({ t: 'accounts', accounts: accountsView() });
        return json(res, 200, { id, accounts: accountsView() }), true;
      }
      const acc = mm[2] && a.list.find(x => x.id === mm[2]);
      if (mm[2] && !acc) return json(res, 404, { error: 'Account not found' }), true;
      if (acc && mm[3] === 'activate' && m === 'POST') {
        a.active = acc.id; save();
        let restarted = 0;
        if (body.restart) restarted = hooks.restartWhere(t => ACCOUNT_TOOLS[tool].presets.includes(t.preset) && t.status === 'running');
        hooks.broadcast({ t: 'accounts', accounts: accountsView(), switched: { tool, label: acc.label, restarted } });
        return json(res, 200, { accounts: accountsView(), restarted }), true;
      }
      if (acc && !mm[3] && m === 'PUT') { acc.label = String(body.label || acc.label).trim().slice(0, 40) || acc.label; save(); hooks.broadcast({ t: 'accounts', accounts: accountsView() }); return json(res, 200, { accounts: accountsView() }), true; }
      if (acc && !mm[3] && m === 'DELETE') {
        if (acc.id === 'default') return json(res, 400, { error: 'The default account cannot be removed' }), true;
        a.list = a.list.filter(x => x !== acc); if (a.active === acc.id) a.active = 'default'; save();
        if (body.wipe && acc.dir && acc.dir.startsWith(ACC_DIR)) fs.rmSync(acc.dir, { recursive: true, force: true });
        hooks.broadcast({ t: 'accounts', accounts: accountsView() });
        return json(res, 200, { accounts: accountsView() }), true;
      }
    }

    if (p === '/api/usage' && m === 'GET') return json(res, 200, usageReport(parseInt(new URL(req.url, 'http://x').searchParams.get('days'), 10))), true;
    if (p === '/api/usage' && m === 'DELETE') { usage = { events: [] }; usageDirty = true; flushUsage(); return json(res, 200, { ok: true }), true; }

    if (p === '/api/chats' && m === 'GET') return json(res, 200, { chats: chats.list.map(c => ({ id: c.id, title: c.title, updated: c.updated, count: c.messages.length, provider: c.provider })) }), true;
    mm = p.match(/^\/api\/chats\/([a-z0-9]{4,24})$/);
    if (mm && m === 'GET') { const c = chats.list.find(x => x.id === mm[1]); return c ? (json(res, 200, { chat: c }), true) : (json(res, 404, { error: 'Chat not found' }), true); }
    if (mm && m === 'PUT') {
      const msgs = (Array.isArray(body.messages) ? body.messages : []).slice(-300).map(x => ({ role: x.role === 'user' ? 'user' : 'assistant', content: String(x.content || '').slice(0, 200000), provider: x.provider, model: x.model, ms: x.ms, error: x.error, usage: x.usage,
        steps: Array.isArray(x.steps) ? x.steps.slice(0, 200).map(stepOf) : undefined, // what the chat did in its browser (public/browser.js)
        files: Array.isArray(x.files) ? x.files.slice(0, 10).filter(f => f && typeof f.id === 'string').map(f => ({ id: f.id.slice(0, 220), name: String(f.name || '').slice(0, 120), type: String(f.type || '').slice(0, 100), size: +f.size || 0 })) : undefined })); // pictures and documents added to a message (public/chatfiles.js)
      let c = chats.list.find(x => x.id === mm[1]);
      if (!c) { c = { id: mm[1], created: Date.now() }; chats.list.unshift(c); }
      Object.assign(c, { messages: msgs, updated: Date.now(), provider: body.provider, model: body.model, system: String(body.system || '').slice(0, 20000), title: c.customTitle ? c.title : String(body.title || (msgs.find(x => x.role === 'user') || {}).content || 'New chat').replace(/\s+/g, ' ').slice(0, 70) });
      chats.list.sort((a, b) => b.updated - a.updated); chats.list = chats.list.slice(0, 200); saveChats();
      hooks.broadcast({ t: 'chat-sync', id: c.id, updated: c.updated, from: s.id });
      return json(res, 200, { ok: true, updated: c.updated }), true;
    }
    if (mm && m === 'PATCH') {
      const c = chats.list.find(x => x.id === mm[1]); if (!c) return json(res, 404, { error: 'Chat not found' }), true;
      const t = String(body.title || '').replace(/\s+/g, ' ').trim().slice(0, 70); if (!t) return json(res, 400, { error: 'Name is required' }), true;
      c.title = t; c.customTitle = true; saveChats(); hooks.broadcast({ t: 'chat-renamed', id: c.id, title: t });
      return json(res, 200, { ok: true, title: t }), true;
    }
    if (mm && m === 'DELETE') { chats.list = chats.list.filter(x => x.id !== mm[1]); saveChats(); return json(res, 200, { ok: true }), true; }

    if (p === '/api/codegen/detect' && m === 'POST') return json(res, 200, codegen.detect(body.key)), true;
    if (p === '/api/codegen' && m === 'POST') {
      if (body.useSaved && PROVIDERS[body.provider]) body.key = providerKey(body.provider);
      return json(res, 200, codegen.generate(body)), true;
    }
    if (p === '/api/codegen/test' && m === 'POST') {
      const det = body.provider && codegen.KINDS[body.provider] ? body.provider : codegen.detect(body.key).provider;
      const K = codegen.KINDS[det];
      const base = String(body.baseUrl || K.base).replace(/\/+$/, '');
      if (!/^https?:\/\//.test(base)) return json(res, 400, { error: 'Endpoint must start with http:// or https://' }), true;
      const t0 = Date.now();
      try {
        const r = await fetch(K.kind === 'gemini' ? base + '/models?pageSize=200' : base + '/models', { headers: codegen.headersFor(det, String(body.key || '').trim()), signal: AbortSignal.timeout(15000) });
        if (!r.ok) throw await ctx.upstreamError(r);
        const j = await r.json();
        const models = K.kind === 'gemini' ? (j.models || []).map(x => x.name.replace(/^models\//, '')) : (j.data || j.models || []).map(x => x.id || x.name);
        return json(res, 200, { ok: true, provider: det, ms: Date.now() - t0, models: models.filter(Boolean).sort().slice(0, 300) }), true;
      } catch (e) { return json(res, 200, { ok: false, provider: det, error: e.message }), true; }
    }
    if (p === '/api/codegen/save' && m === 'POST') {
      const dir = path.resolve(String(body.dir || '').trim() || path.join(config.settings.defaultCwd || os.homedir(), 'chorus-api-demo'));
      const files = (Array.isArray(body.files) ? body.files : []).filter(f => f && /^[\w.-]{1,60}$/.test(f.name) && typeof f.content === 'string').slice(0, 10);
      if (!files.length) return json(res, 400, { error: 'Nothing to save' }), true;
      fs.mkdirSync(dir, { recursive: true });
      for (const f of files) fs.writeFileSync(path.join(dir, f.name), f.content, { mode: f.name === '.env' ? 0o600 : 0o644 });
      return json(res, 200, { dir, files: files.map(f => f.name) }), true;
    }
    return false;
  }

  return {
    termEnv, accountLabel, ACCOUNT_TOOLS, recordChat, record, flushUsage, usageReport, price,
    tabsView, validTab, subTab, addTab, tabMessage, snapshot, restoreList, resumeCommand, api, accountsView,
  };
};
