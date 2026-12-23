'use strict';
/* Past agent conversations: find them, open them again, see how full a session's context is.
   Claude Code keeps every session as <config dir>/projects/<cwd with non-letters as ->/<id>.jsonl, Codex as
   <CODEX_HOME>/sessions/YYYY/MM/DD/rollout-*.jsonl. Both are read here, also sessions started outside Chorus,
   for every account set up in Chorus. Nothing is copied or sent anywhere; the index lives in memory. */
const fs = require('fs'), path = require('path'), os = require('os');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const home = d => String(d || '').replace(/^~(?=$|[\\/])/, os.homedir());
const slug = cwd => String(cwd || '').replace(/[^A-Za-z0-9]/g, '-');

// the words of a message: text blocks only (no tool output, no system reminders, no slash-command plumbing)
function words(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map(b => b && (b.type === 'text' || b.type === 'input_text' || b.type === 'output_text') ? b.text || '' : '').join('\n');
}
const plumbing = s => /^\s*(<(command-|local-command|system-reminder|user-prompt-submit-hook|bash-|ide_)|Caveat: The messages below|\[Request interrupted)/.test(s);

module.exports = function sessions({ X, terms }) {
  const CACHE = new Map(); // file -> { mtime, size, entry }
  let listing = { at: 0, files: [] };

  function claudeDirs() {
    const out = [], acc = (X.accountsView().claude || { list: [] }).list;
    for (const a of acc) { const d = home(a.dir); if (!out.some(x => x.dir === d)) out.push({ dir: d, account: a.id, label: a.label }); }
    const def = path.join(os.homedir(), '.claude'); if (!out.some(x => x.dir === def)) out.push({ dir: def, account: 'default', label: 'Default' });
    return out;
  }
  function codexDirs() {
    const out = [], acc = (X.accountsView().codex || { list: [] }).list;
    for (const a of acc) { const d = home(a.dir); if (!out.some(x => x.dir === d)) out.push({ dir: d, account: a.id, label: a.label }); }
    return out;
  }
  // every transcript, newest first (looked up again at most every 20 s)
  function files() {
    if (Date.now() - listing.at < 20000) return listing.files;
    const list = [];
    for (const c of claudeDirs()) {
      const root = path.join(c.dir, 'projects'); let projects = [];
      try { projects = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()); } catch { continue; }
      for (const p of projects) {
        let fsx = []; try { fsx = fs.readdirSync(path.join(root, p.name)); } catch { continue; }
        for (const f of fsx) if (f.endsWith('.jsonl') && UUID.test(f.slice(0, -6))) { const file = path.join(root, p.name, f); try { const st = fs.statSync(file); list.push({ tool: 'claude', file, id: f.slice(0, -6), account: c.account, accountLabel: c.label, mtime: st.mtimeMs, size: st.size }); } catch {} }
      }
    }
    for (const c of codexDirs()) {
      const walk = (d, depth) => { let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of es) { const f = path.join(d, e.name); if (e.isDirectory() && depth < 3) walk(f, depth + 1); else if (/^rollout-.*\.jsonl$/.test(e.name)) { try { const st = fs.statSync(f); list.push({ tool: 'codex', file: f, id: '', account: c.account, accountLabel: c.label, mtime: st.mtimeMs, size: st.size }); } catch {} } } };
      walk(path.join(c.dir, 'sessions'), 0);
    }
    list.sort((a, b) => b.mtime - a.mtime);
    listing = { at: Date.now(), files: list.slice(0, 600) };
    return listing.files;
  }
  function readText(file, size) { // big transcripts: the start and the end are enough to find and name them
    if (size <= 24 << 20) return fs.readFileSync(file, 'utf8');
    const fd = fs.openSync(file, 'r'), n = 8 << 20, a = Buffer.alloc(n), b = Buffer.alloc(n);
    try { fs.readSync(fd, a, 0, n, 0); fs.readSync(fd, b, 0, n, size - n); } finally { fs.closeSync(fd); }
    return a.toString('utf8') + '\n' + b.toString('utf8');
  }
  function entry(f) {
    const c = CACHE.get(f.file);
    if (c && c.mtime === f.mtime && c.size === f.size) return c.entry;
    let raw = ''; try { raw = readText(f.file, f.size); } catch { return null; }
    const e = { tool: f.tool, id: f.id, file: f.file, account: f.account, accountLabel: f.accountLabel, cwd: '', title: '', started: 0, updated: f.mtime, msgs: 0, text: '', model: '' };
    const parts = [];
    for (const line of raw.split('\n')) {
      if (!line || line[0] !== '{') continue;
      let j; try { j = JSON.parse(line); } catch { continue; }
      if (f.tool === 'claude') {
        if (j.isSidechain) continue;
        if (j.cwd && !e.cwd) e.cwd = j.cwd;
        const ts = j.timestamp ? Date.parse(j.timestamp) : 0; if (ts && !e.started) e.started = ts;
        if (j.type === 'summary' && j.summary && !e.summary) e.summary = String(j.summary);
        if ((j.type === 'user' || j.type === 'assistant') && j.message) {
          const w = words(j.message.content); if (!w.trim() || plumbing(w) || j.isMeta) continue;
          e.msgs++; if (j.type === 'user' && !e.title) e.title = w.trim().replace(/\s+/g, ' ').slice(0, 140);
          if (j.type === 'assistant' && j.message.model && j.message.model !== '<synthetic>') e.model = j.message.model;
          parts.push((j.type === 'user' ? '› ' : '') + w);
        }
      } else {
        const p = j.payload || {};
        if (j.type === 'session_meta' || p.type === 'session_meta') { e.id = e.id || p.id || (p.meta && p.meta.id) || ''; e.cwd = e.cwd || p.cwd || ''; e.started = e.started || Date.parse(p.timestamp || j.timestamp || '') || 0; }
        if ((j.type === 'response_item' && p.type === 'message') || j.type === 'message') {
          const msg = j.type === 'message' ? j : p, w = words(msg.content); if (!w.trim() || /^<(environment_context|user_instructions)/.test(w.trim())) continue;
          if (msg.role === 'user' || msg.role === 'assistant') { e.msgs++; if (msg.role === 'user' && !e.title) e.title = w.trim().replace(/\s+/g, ' ').slice(0, 140); parts.push((msg.role === 'user' ? '› ' : '') + w); }
        }
        if (!e.id) { const m = f.file.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i); if (m) e.id = m[1]; }
      }
    }
    e.text = parts.join('\n\n').slice(-400000); e.lower = e.text.toLowerCase();
    if (!e.title) e.title = e.summary || '(no prompt)';
    CACHE.set(f.file, { mtime: f.mtime, size: f.size, entry: e });
    return e;
  }
  const view = (e, extra) => ({ tool: e.tool, id: e.id, account: e.account, accountLabel: e.accountLabel, cwd: e.cwd, project: e.cwd ? path.basename(e.cwd) : '', title: e.title, started: e.started, updated: e.updated, msgs: e.msgs, model: e.model, ...extra });

  async function search(q, { limit = 30, tool = '' } = {}) {
    const terms_ = String(q || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8), out = [];
    let n = 0;
    for (const f of files()) {
      if (tool && f.tool !== tool) continue;
      if (++n % 25 === 0) await new Promise(r => setImmediate(r)); // a big index never blocks the terminals
      const e = entry(f); if (!e || !e.msgs || !e.id) continue;
      if (!terms_.length) { out.push(view(e, {})); if (out.length >= limit) break; continue; }
      const hay = e.lower + '\n' + e.cwd.toLowerCase();
      if (!terms_.every(t => hay.includes(t))) continue;
      const at = e.lower.indexOf(terms_[0]), from = Math.max(0, at - 70);
      const snip = at < 0 ? '' : (from ? '…' : '') + e.text.slice(from, at + 130).replace(/\s+/g, ' ') + '…';
      const hits = terms_.reduce((s, t) => s + (e.lower.split(t).length - 1), 0);
      out.push(view(e, { snippet: snip, hits }));
      if (out.length >= limit * 3) break;
    }
    const score = x => Math.log(1 + x.hits) + 2 * Math.exp(-(Date.now() - x.updated) / (14 * 864e5)); // how often it matches, plus how recent it is
    if (terms_.length) out.sort((a, b) => score(b) - score(a) || b.updated - a.updated);
    return out.slice(0, limit);
  }

  // the Claude Code session a terminal is running: its folder's transcript written to since the terminal started
  function forTerm(t) {
    if (!t || t.preset !== 'claude') return null;
    const accId = (t.accounts && t.accounts.claude) || 'default', dirs = claudeDirs(), d = (dirs.find(x => x.account === accId) || dirs[0] || {}).dir;
    if (!d) return null;
    const dir = path.join(d, 'projects', slug(t.cwd));
    let list = []; try { list = fs.readdirSync(dir).filter(f => f.endsWith('.jsonl')).map(f => { const p = path.join(dir, f); const st = fs.statSync(p); return { file: p, id: f.slice(0, -6), mtime: st.mtimeMs, size: st.size }; }); } catch { return null; }
    list.sort((a, b) => b.mtime - a.mtime);
    const after = list.filter(x => x.mtime >= t.created - 5000);
    const pick = after[0] || null; if (!pick) return null;
    const siblings = [...terms().values()].filter(x => x !== t && x.preset === 'claude' && x.cwd === t.cwd && x.status === 'running').length;
    return { ...pick, guess: siblings > 0 };
  }
  function context(t) {
    const s = forTerm(t);
    if (!s) return null;
    let raw = ''; try { raw = readText(s.file, s.size); } catch { return null; }
    let last = null, model = '', msgs = 0, compacts = 0; const sum = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };
    for (const line of raw.split('\n')) {
      if (!line || line[0] !== '{') continue; let j; try { j = JSON.parse(line); } catch { continue; }
      if (j.isSidechain) continue;
      if (j.type === 'summary' || j.isCompactSummary) compacts++;
      if (j.type === 'user' && j.message && typeof j.message.content === 'string') msgs++;
      if (j.type === 'assistant' && j.message && j.message.usage && j.message.model !== '<synthetic>') {
        const u = j.message.usage; last = u; model = j.message.model || model;
        sum.input += u.input_tokens || 0; sum.cacheWrite += u.cache_creation_input_tokens || 0; sum.cacheRead += u.cache_read_input_tokens || 0; sum.output += u.output_tokens || 0;
      }
    }
    if (!last) return { id: s.id, guess: s.guess, model, used: 0, window: 200000, msgs, compacts, cost: null, sum };
    const used = (last.input_tokens || 0) + (last.cache_creation_input_tokens || 0) + (last.cache_read_input_tokens || 0) + (last.output_tokens || 0);
    const window = /\[1m\]|-1m\b|1m-context/i.test(t.cmd + ' ' + model) || used > 200000 ? 1000000 : 200000;
    const pr = X.price('anthropic', model);
    const cost = pr ? (sum.input * pr[0] + sum.cacheWrite * pr[0] * 1.25 + sum.cacheRead * pr[0] * 0.1 + sum.output * pr[1]) / 1e6 : null;
    return { id: s.id, guess: s.guess, model, used, window, msgs, compacts, cost, sum };
  }
  // the transcript of a terminal's session as plain turns (for "Save as skill")
  function turns(t, max = 40) {
    const s = forTerm(t); if (!s) return [];
    let raw = ''; try { raw = readText(s.file, s.size); } catch { return []; }
    const out = [];
    for (const line of raw.split('\n')) { if (!line || line[0] !== '{') continue; let j; try { j = JSON.parse(line); } catch { continue; } if (j.isSidechain || j.isMeta || !j.message) continue; if (j.type !== 'user' && j.type !== 'assistant') continue; const w = words(j.message.content); if (!w.trim() || plumbing(w)) continue; out.push({ role: j.type, text: w.slice(0, 4000) }); }
    return out.slice(-max);
  }

  async function api(req, res, p, m, body, json, { makeTerm }) {
    if (p === '/api/sessions' && m === 'GET') {
      const u = new URL(req.url, 'http://x');
      return json(res, 200, { sessions: await search(u.searchParams.get('q') || '', { limit: Math.min(60, Number(u.searchParams.get('limit')) || 30), tool: u.searchParams.get('tool') || '' }) }), true;
    }
    if (p === '/api/sessions/resume' && m === 'POST') {
      const tool = body.tool === 'codex' ? 'codex' : 'claude', id = String(body.id || '');
      if (!UUID.test(id)) return json(res, 400, { error: 'Unknown session' }), true;
      const e = (await search('', { limit: 600, tool })).find(x => x.id === id);
      if (!e) return json(res, 404, { error: 'Session not found' }), true;
      const cwd = e.cwd && fs.existsSync(e.cwd) ? e.cwd : undefined;
      try {
        const t = makeTerm({ preset: tool, own: true, cmd: tool === 'claude' ? 'claude --permission-mode auto --resume ' + id : 'codex resume ' + id, cwd, name: (e.title || 'Resumed').slice(0, 40), accounts: { [tool]: e.account }, tab: body.tab });
        return json(res, 200, { id: t.id, cwd: t.cwd }), true;
      } catch (err) { return json(res, 400, { error: err.message }), true; }
    }
    if (p === '/api/sessions/context' && m === 'GET') {
      const t = terms().get(new URL(req.url, 'http://x').searchParams.get('term') || '');
      if (!t) return json(res, 404, { error: 'No such terminal' }), true;
      const c = context(t);
      return json(res, 200, { context: c, preset: t.preset }), true;
    }
    return false;
  }
  return { api, search, context, turns, forTerm };
};
