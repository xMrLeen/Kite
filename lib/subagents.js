'use strict';
/* Sub-agents: an agent in a Chorus terminal (Claude Code or Codex) starts helpers that work in parallel, each in a real terminal of its own,
   in the agent's own workspace, under its terminal (smaller, in their own colour; public/subagents.js), so you see what every helper does
   and can step in. A lead and its helpers keep that workspace to themselves: helpers start only when nothing else is in it, other
   terminals cannot be moved in while they are there (a new one opens in a new workspace, server.js), and moving the lead takes them along.
   The tools are an MCP server, lib/agents-mcp.js ("chorus-agents"), which calls /agent-api/* here with a token.
   Context: the lead writes the shared context once (each helper gets it with its task, so nobody re-reads everything), or with fork
   (Claude Code) every helper starts from a copy of the lead's conversation. Each helper ends by writing a short result file, and the lead
   reads only those summaries, not the helpers' whole transcripts, so its own context stays small. Files: <DATA_DIR>/subagents/<run>/. */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { execFile } = require('child_process');

const NAME = 'chorus-agents';
const MAX = 12, WAIT_MAX = 240; // helpers at most (the user picks up to this many); seconds one wait may take (a request stays open that long)
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:\-[\]/]{0,79}$/; // goes into a shell command: plain names only
const okModel = m => MODEL_RE.test(String(m || '')) ? String(m) : '';
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']; // Claude Code's --effort
const okEffort = e => EFFORTS.includes(e) ? e : '';

module.exports = function ({ DATA_DIR, PORT, IS_WIN, X, terms, makeTerm, closeTerm, broadcast, registrar, callUser }) {
  const DIR = path.join(DATA_DIR, 'subagents');
  fs.mkdirSync(DIR, { recursive: true });
  // the user's choices (New terminal → Sub-agents): how many helpers a lead may have working at once, which model the helpers run on,
  // and which model a Claude Code / Codex opened in Chorus runs on (the lead: it plans and hands out, so it can be a cheaper one).
  // agents-mcp.js reads this file too, to tell the lead its limit.
  const SET_FILE = path.join(DIR, 'settings.json');
  const tidy = j => ({ max: Math.max(1, Math.min(MAX, parseInt(j && j.max, 10) || 5)),
    model: { claude: okModel(j && j.model && j.model.claude), codex: okModel(j && j.model && j.model.codex) },
    lead: { claude: okModel(j && j.lead && j.lead.claude), codex: okModel(j && j.lead && j.lead.codex) } });
  let SET = tidy((() => { try { return JSON.parse(fs.readFileSync(SET_FILE, 'utf8')); } catch { return {}; } })());
  // the token lets agents in Chorus terminals call /agent-api; it is in their environment, and in a file for CLIs that pass their
  // MCP servers only a few variables (Codex)
  const COMPUTER = require('./computer')({ DATA_DIR, registrar }); // Claude may control the PC, after asking you (lib/computer-mcp.js)
  const TOKEN = crypto.randomBytes(24).toString('hex');
  try { fs.writeFileSync(path.join(DIR, '.token'), TOKEN, { mode: 0o600 }); fs.writeFileSync(path.join(DIR, '.port'), String(PORT)); } catch {}
  const LAUNCH = [process.execPath, path.join(__dirname, 'agents-mcp.js'), DATA_DIR];
  const runs = new Map(); // id -> { id, lead, leadName, tab, tabName, tool, cwd, fork, created, agents: [{ id, name, task, file, result }] }
  const rid = () => crypto.randomBytes(3).toString('hex');
  const env = termId => ({ CHORUS_TERM: termId, CHORUS_AGENT_URL: 'http://127.0.0.1:' + PORT, CHORUS_AGENT_TOKEN: TOKEN });

  // ── who is calling: the terminal from the environment, else the one whose shell is an ancestor of the tool's process ──
  function processTree() {
    return new Promise(res => {
      const done = (e, so) => { const m = new Map(); for (const l of String(so || '').split(/\r?\n/)) { const [a, b] = l.trim().split(/\s+/).map(Number); if (a) m.set(a, b); } res(m); };
      if (IS_WIN) execFile('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }'], { windowsHide: true, timeout: 15000, maxBuffer: 8 << 20 }, done);
      else execFile('ps', ['-A', '-o', 'pid=,ppid='], { timeout: 10000 }, done);
    });
  }
  // leads that are not terminals: the Chorus Helper chat (lib/helper.js) - { id, name, virtual: true, cwd, accounts, preset, room() }
  const virtual = new Map();
  async function caller(b) {
    const T = terms();
    if (b.term && virtual.has(b.term)) return virtual.get(b.term);
    if (b.term && T.get(b.term)) return T.get(b.term);
    if (b.pid) {
      const up = await processTree(), shells = new Map([...T.values()].filter(t => t.proc && t.proc.pid).map(t => [t.proc.pid, t]));
      for (let p = +b.pid, i = 0; p && i < 40; i++, p = up.get(p)) if (shells.has(p)) return shells.get(p);
    }
    throw new Error('Sub-agents work only for agents running in a Chorus terminal.');
  }

  // ── starting ──
  const clean = s => String(s || '').replace(/[\r\n\t]+/g, ' ').trim();
  const slug = s => clean(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'helper';
  function brief(run, i, all, context) {
    const a = run.agents[i];
    return `# Your task\n\nYou are **${a.name}**, a sub-agent started by the lead agent "${run.leadName}" in Chorus. You work in ${run.cwd}.\n\n${a.task}\n\n` +
      `## Shared context from the lead\n\n${context ? context : run.fork ? '(You started from a copy of the lead\'s conversation, so you already know what it knows.)' : '(none given — look only at what your task needs)'}\n\n` +
      `## The other helpers, working at the same time\n\n${all.filter((x, j) => j !== i).map(x => '- ' + x.name + ': ' + clean(x.task).slice(0, 160)).join('\n') || '- none'}\n\n` +
      `## How to work\n\n- Do only your own task. Do not change files another helper is working on unless your task says so.\n` +
      `- Use the shared context instead of exploring everything again; read only what your task needs.\n` +
      `- When you are done (or stuck), write your result to this file:\n  ${a.result}\n  5 to 15 lines: what you did, which files you changed, and anything left open or for the lead to decide. Write it even if you could not finish.\n` +
      `- After writing the result file, say "Done" and wait. The lead may send you follow-up instructions.\n`;
  }
  function command(tool, mode, session, prompt, model, effort) {
    const q = '"' + prompt.replace(/"/g, "'") + '"', m = model ? ' --model ' + model : '', e = okEffort(effort) ? ' --effort ' + effort : '';
    if (tool === 'codex') return 'codex' + (mode === 'edits' ? ' --full-auto' : '') + m + ' ' + q;
    return 'claude --permission-mode auto' + m + e + (session ? ' --resume ' + session + ' --fork-session' : '') + ' ' + q;
  }
  // helpers of this lead that are still at it (a helper that wrote its result is finished, even if its terminal is open)
  const busyOf = lead => mine(lead).reduce((n, r) => n + r.agents.filter(a => { const t = a.id && terms().get(a.id); return t && t.status === 'running' && !result(a); }).length, 0);
  function start(lead, b) {
    const boss = lead.lead && terms().get(lead.lead);
    if (boss && boss.tab === lead.tab) throw new Error('You are a sub-agent of "' + boss.name + '" yourself: only it can start helpers. Do your task yourself; if it needs more hands, say so in your result file.');
    let tasks = (Array.isArray(b.tasks) ? b.tasks : []).filter(t => t && clean(t.task)).slice(0, MAX);
    if (!tasks.length) throw new Error('Give at least one task: tasks: [{ name, task }]');
    const room = SET.max - busyOf(lead);
    if (room <= 0) throw new Error('The user allows at most ' + SET.max + ' helpers working at once, and ' + (SET.max - room) + ' of yours are still working. Wait for them (wait_for_subagents), give them follow-up work (message_subagent), or stop some (stop_subagents).');
    const skipped = tasks.slice(room).map(t => clean(t.name) || clean(t.task).slice(0, 60)); tasks = tasks.slice(0, room);
    const free = 24 - terms().size;
    if (tasks.length > free) throw new Error('Only ' + free + ' more terminals fit in Chorus (24 at most). Start fewer helpers or close terminals.');
    // the lead and its helpers share one workspace, with nothing else in it (the Helper's agents get a workspace of the Helper's own when they start)
    const tabName = lead.virtual ? '' : tabNameOf(lead.tab);
    const others = lead.virtual ? [] : [...terms().values()].filter(t => t.tab === lead.tab && t !== lead && t.lead !== lead.id);
    if (others.length) throw new Error('Sub-agents need a workspace of their own: you and your helpers share one workspace, with no other terminal in it. Your workspace "' + tabName + '" also has: ' + others.map(t => '"' + t.name + '"').join(', ') +
      '. Ask the user to move ' + (others.length === 1 ? 'that terminal' : 'those terminals') + ' to another workspace (drag ' + (others.length === 1 ? 'it' : 'them') + ' onto another workspace tab) or close ' + (others.length === 1 ? 'it' : 'them') + ', then call start_subagents again. Nothing was started.');
    const tool = ['claude', 'codex'].includes(b.tool) ? b.tool : lead.preset === 'codex' ? 'codex' : 'claude';
    // the model: for an agent in a terminal the user's Sub-agents choice wins, without one the lead may pick. The Helper names a model only
    // when the user asked for it in the chat, so there that one wins; without it the user picks model and effort on the agents' card first
    const named = okModel(b.model), effort = tool === 'claude' ? okEffort(b.effort) : '';
    const model = lead.virtual ? named || SET.model[tool] || (tool === 'claude' && lead.agentModel) || '' : SET.model[tool] || named;
    const ask = !!(lead.virtual && !named && lead.ask && lead.ask());
    const fork = !!b.fork && tool === 'claude' && /^[0-9a-f-]{36}$/i.test(String(b.session || ''));
    const cwd = !fork && b.cwd && fs.existsSync(String(b.cwd)) ? String(b.cwd) : lead.cwd; // a fork has to run where the conversation lives
    const mode = b.permission === 'ask' ? 'ask' : 'edits';
    const id = rid(), dir = path.join(DIR, id); fs.mkdirSync(dir, { recursive: true });
    const run = { id, lead: lead.id, leadName: lead.name, tab: lead.virtual ? null : lead.tab, tabName, tool, model, effort, cwd, fork, session: fork ? String(b.session) : '', mode,
      created: Date.now(), agents: [], ...(ask ? { pending: true } : {}) };
    const all = tasks.map((t, i) => ({ name: clean(t.name).slice(0, 40) || 'Helper ' + (i + 1), task: String(t.task).slice(0, 8000) }));
    all.forEach((t, i) => { const f = path.join(dir, (i + 1) + '-' + slug(t.name)); run.agents.push({ id: null, name: t.name, task: t.task, file: f + '.task.md', result: f + '.result.md' }); });
    const context = String(b.context || '').slice(0, 40000);
    const old = b.replaces && runs.get(String(b.replaces)); // the user answered in the chat instead of on the card: the waiting ones go
    if (old && old.pending && old.lead === lead.id) drop(old);
    runs.set(id, run);
    run.agents.forEach((a, i) => fs.writeFileSync(a.file, brief(run, i, all, context)));
    const extra = skipped.length ? { not_started: skipped, note: 'The user allows at most ' + SET.max + ' helpers working at once, so these were NOT started: ' + skipped.join(', ') + '. Hand them to a helper when it is done (message_subagent), start them later, or do them yourself.' } : {};
    if (ask) return { run: id, pending: true, tool, model_preset: model || '(default)', agents: run.agents.map(a => ({ name: a.name, result_file: a.result })), ...extra,
      next: 'Nothing runs yet. Chorus shows the user these agents with a picker for the model (preset to ' + (model || 'the default') + ') and the effort, and starts them when they press Start. ' +
        'End your turn now: say in a sentence or two who will do what, and that they can pick the model and effort on the card. If the user names a model in the chat instead, call start_subagents again with the same tasks, that model, and replaces: "' + id + '".' };
    launch(lead, run);
    return { run: id, workspace: run.tabName, tool, model: model || '(default)', effort: effort || '(default)', fork, permission: mode, cwd, limit: SET.max, agents: run.agents.map(a => ({ id: a.id, name: a.name, result_file: a.result })), ...extra };
  }
  // open the agents' terminals: right away, or once the user has picked the model on the Helper's card
  function launch(lead, run) {
    if (!run.tab) run.tab = lead.virtual ? lead.room() : lead.tab;
    run.tabName = tabNameOf(run.tab);
    for (const a of run.agents) {
      const prompt = 'You are a Chorus sub-agent. Your task is in the file ' + a.file + ' - read it first, then do it.';
      const term = makeTerm({ preset: run.tool, cmd: command(run.tool, run.mode, run.session || null, prompt, run.model, run.effort), own: true, cwd: run.cwd, name: a.name, tab: run.tab, lead: lead.id, accounts: lead.accounts });
      a.id = term.id;
    }
    delete run.pending;
    broadcast({ t: 'subagents', lead: lead.name, leadId: lead.id, run: run.id, tab: run.tab, tabName: run.tabName, count: run.agents.length });
  }
  const drop = r => { delete r.pending; r.dropped = true; }; // waiting agents that will not start (their card says closed)
  // the user pressed Start on the Helper's card, with the model and effort they picked there
  function launchRun(leadId, id, pick = {}) {
    const r = runs.get(String(id || '')), lead = virtual.get(leadId);
    if (!r || r.lead !== leadId || !lead) throw new Error('These agents are gone (Chorus was restarted). Ask the Helper to start them again.');
    if (!r.pending) throw new Error(r.dropped ? 'These agents were discarded.' : 'These agents are already running.');
    if (okModel(pick.model)) r.model = okModel(pick.model);
    if (typeof pick.effort === 'string') r.effort = r.tool === 'claude' ? okEffort(pick.effort) : '';
    const busy = busyOf(lead), free = 24 - terms().size;
    if (busy + r.agents.length > SET.max) throw new Error('At most ' + SET.max + ' agents may work at once (New terminal → Sub-agents) and ' + busy + ' are still working. Wait for them or close some, then press Start again.');
    if (r.agents.length > free) throw new Error('Only ' + free + ' more terminals fit in Chorus (24 at most). Close some first.');
    launch(lead, r);
    return uiView(r);
  }

  // ── one workspace per lead and its helpers ──
  const tabNameOf = id => (X.tabsView().find(t => t.id === id) || {}).name || 'this workspace';
  // the lead whose helpers are in this workspace (a helper whose lead was closed is an ordinary terminal again)
  function teamOf(tab) {
    for (const t of terms().values()) if (t.lead && t.tab === tab) { const l = terms().get(t.lead); if (l && l.tab === tab) return l; }
    return null;
  }
  const helpersOf = lead => [...terms().values()].filter(t => t.lead === lead.id && t.tab === lead.tab);
  // why a terminal may not go to that workspace ('' = it may)
  function moveCheck(t, tab) {
    if (!tab || t.tab === tab) return '';
    const l = t.lead && terms().get(t.lead);
    if (l && l.tab === t.tab) return 'A sub-agent stays with its lead. Move “' + l.name + '” to take the whole team along.';
    const team = teamOf(tab);
    if (team) return '“' + tabNameOf(tab) + '” belongs to “' + team.name + '” and its sub-agents: only that one agent works there.';
    if (helpersOf(t).length) { const there = [...terms().values()].filter(x => x.tab === tab); if (there.length) return '“' + t.name + '” takes its sub-agents along, so it needs an empty workspace (“' + tabNameOf(tab) + '” has ' + there.length + ' terminal' + (there.length === 1 ? '' : 's') + ').'; }
    return '';
  }
  // after the lead moved: its helpers follow
  function moveTeam(lead, from) {
    for (const t of terms().values()) if (t.lead === lead.id && t.tab === from) { t.tab = lead.tab; broadcast({ t: 'moved', id: t.id, tab: t.tab }); }
    for (const r of runs.values()) if (r.lead === lead.id) { r.tab = lead.tab; r.tabName = tabNameOf(lead.tab); }
  }
  // a restarted lead has a new terminal id
  function relead(old, now) { for (const r of runs.values()) if (r.lead === old) r.lead = now; }

  // ── watching ──
  // what a terminal shows at the end, as plain text (good enough to see where a helper stands)
  function screen(buf, n) {
    const s = String(buf || '').slice(-6000).replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?<>=]*[ -/]*[@-~]/g, '').replace(/\x1b[()][0-9A-Za-z]|\x1b[=>78DEHM]/g, '');
    return s.split('\n').map(l => l.split('\r').filter(Boolean).pop() || '').map(l => l.replace(/[\x00-\x08\x0b-\x1f]/g, '').trimEnd()).filter(l => l.trim()).slice(-n);
  }
  function result(a) { try { const r = fs.readFileSync(a.result, 'utf8').trim(); return r || null; } catch { return null; } }
  function state(a, run) {
    if (run && run.pending) return { id: null, name: a.name, state: 'waiting for the user to pick the model and press Start', result: null };
    const t = a.id && terms().get(a.id), r = result(a);
    const st = r ? 'done' : !t ? 'closed' : t.status === 'exited' ? 'exited' : Date.now() - (t.lastOut || 0) < 5000 ? 'working' : 'quiet (maybe waiting for input or for you)';
    return { id: a.id, name: a.name, state: st, result: r ? r.slice(0, 4000) : null, ...(r || !t ? {} : { screen: screen(t.buf, 12) }) };
  }
  const runView = r => ({ run: r.id, workspace: r.tabName, tool: r.tool, model: r.model || '(default)', effort: r.effort || '(default)', ...(r.pending ? { pending: true } : {}), fork: r.fork, started: new Date(r.created).toISOString(), agents: r.agents.map(a => state(a, r)) });
  // for the strip under the lead's terminal (public/subagents.js) and the Helper's cards: no screens, the page has those itself
  const uiView = r => ({ run: r.id, lead: r.lead, leadName: r.leadName, tab: r.tab, tabName: r.tabName, tool: r.tool, model: r.model, effort: r.effort || '', pending: !!r.pending, created: r.created,
    agents: r.agents.map(a => { const t = a.id && terms().get(a.id), res = result(a); return { id: a.id, name: a.name, task: clean(a.task).slice(0, 400), result: res ? res.slice(0, 1200) : null,
      state: r.pending ? 'pending' : res ? 'done' : !t ? 'closed' : t.status === 'exited' ? 'exited' : Date.now() - (t.lastOut || 0) < 6000 ? 'working' : 'quiet' }; }) });
  function mine(lead, runId) {
    if (runId) { const r = runs.get(runId); if (!r) throw new Error('No such run: ' + runId); return [r]; }
    return [...runs.values()].filter(r => r.lead === lead.id || r.leadName === lead.name);
  }
  async function wait(lead, b) {
    const list = mine(lead, b.run), until = Date.now() + Math.min(WAIT_MAX, Math.max(5, +b.timeout_seconds || 120)) * 1000;
    const settled = () => list.every(r => r.agents.every(a => ['done', 'closed', 'exited'].includes(state(a, r).state.split(' ')[0])));
    while (!settled() && Date.now() < until) await new Promise(r => setTimeout(r, 2000));
    return { finished: settled(), runs: list.map(runView), ...(settled() ? {} : { note: 'Not all helpers are finished yet. Call wait_for_subagents again, or look at their screens.' }) };
  }
  function agentOf(lead, id) {
    for (const r of mine(lead)) { const a = r.agents.find(x => x.id === id || x.name === id); if (a) return a; }
    throw new Error('No helper "' + id + '" among yours');
  }

  // ── the agents' API ──
  function body(req) {
    return new Promise((resolve, reject) => { let s = ''; req.on('data', d => { s += d; if (s.length > 1 << 20) { reject(new Error('Too large')); req.destroy(); } }); req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch { reject(new Error('Invalid JSON')); } }); });
  }
  const local = req => /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress || '');
  async function agentApi(req, res, p, json) {
    if (!local(req) || req.headers['x-chorus-agent-token'] !== TOKEN || req.method !== 'POST') return json(res, 403, { error: 'Only for agents in Chorus terminals' });
    const b = await body(req), lead = await caller(b);
    switch (p) {
      case '/agent-api/start': return json(res, 200, start(lead, b));
      case '/agent-api/status': return json(res, 200, { runs: mine(lead, b.run).map(runView) });
      case '/agent-api/wait': return json(res, 200, await wait(lead, b));
      case '/agent-api/send': {
        const a = agentOf(lead, String(b.agent || '')), t = terms().get(a.id);
        if (!a.id && mine(lead).some(r => r.pending && r.agents.includes(a))) throw new Error(a.name + ' has not started yet: the user still has to pick the model and press Start on its card.');
        if (!t || t.status !== 'running') throw new Error(a.name + ' is no longer running');
        try { fs.unlinkSync(a.result); } catch {} // a new round: the next result counts
        t.write(String(b.text || '').slice(0, 20000)); setTimeout(() => t.write('\r'), 200);
        return json(res, 200, { sent: true, agent: a.name });
      }
      case '/agent-api/call': { // call_user: Chorus rings the user (Element or Discord) and brings back what they answer (lib/call.js agentCall)
        if (!callUser) throw new Error('Calls are not available in this copy of Chorus.');
        return json(res, 200, await callUser({ from: lead.name, message: String(b.message || ''), answer: b.expect_answer !== false, via: ['discord', 'element'].includes(b.via) ? b.via : '',
          chat: lead.virtual ? String(lead.id).replace(/^helper-/, '') : '' })); // the Helper: a call in its own conversation (lib/helper.js)
      }
      case '/agent-api/stop': {
        const list = mine(lead, b.run); let n = 0;
        for (const r of list) { if (r.pending) drop(r); for (const a of r.agents) { const t = a.id && terms().get(a.id); if (t) { closeTerm(t); n++; } } }
        return json(res, 200, { closed: n, results_kept_in: list.map(r => path.join(DIR, r.id)) });
      }
    }
    return json(res, 404, { error: 'Unknown call' });
  }

  // ── the UI: give Claude Code and Codex the tools ──
  async function api(req, res, p, m, b, json) {
    if (p === '/api/subagents' && m === 'GET') return json(res, 200, { agents: registrar.targets().map(t => ({ tool: t.tool, label: t.label, connected: registrar.registered(t, NAME) })), runs: [...runs.values()].map(runView) }), true;
    if (p === '/api/subagents/settings' && m === 'GET') return json(res, 200, SET), true;
    if (p === '/api/subagents/settings' && m === 'PUT') {
      SET = tidy({ ...SET, ...b, model: { ...SET.model, ...(b.model || {}) }, lead: { ...SET.lead, ...(b.lead || {}) } });
      try { fs.writeFileSync(SET_FILE, JSON.stringify(SET, null, 1)); } catch (e) { return json(res, 500, { error: e.message }), true; }
      broadcast({ t: 'subagent-settings', settings: SET });
      return json(res, 200, SET), true;
    }
    if (p === '/api/subagents/runs' && m === 'GET') return json(res, 200, { runs: [...runs.values()].map(uiView) }), true;
    if (p === '/api/subagents/stop' && m === 'POST') { // the user's "Stop" on the strip
      const r = runs.get(String(b.run)); if (!r) return json(res, 404, { error: 'No such run' }), true;
      let n = 0; for (const a of r.agents) { const t = a.id && terms().get(a.id); if (t) { closeTerm(t); n++; } }
      return json(res, 200, { closed: n }), true;
    }
    if (p === '/api/subagents/dismiss' && m === 'POST') { runs.delete(String(b.run)); return json(res, 200, { ok: true }), true; }
    if (p === '/api/subagents/computer' && m === 'GET') return json(res, 200, COMPUTER.view()), true;
    if (p === '/api/subagents/computer' && m === 'POST') return json(res, 200, await COMPUTER.set(b.on !== false)), true;
    if (p === '/api/subagents/computer/look' && m === 'POST') return json(res, 200, COMPUTER.look(b)), true; // the app's colours for the PC-control question (public/theme.js)
    if (p === '/api/subagents/connect' && m === 'POST') {
      const r = await registrar.connect(b.on !== false, NAME, LAUNCH);
      return json(res, 200, { result: r, agents: registrar.targets().map(t => ({ tool: t.tool, label: t.label, connected: registrar.registered(t, NAME) })) }), true;
    }
    return false;
  }
  // for lib/helper.js: register a lead that is not a terminal, its runs as the page sees them, and closing one run's agents
  const addLead = l => virtual.set(l.id, l), dropLead = id => virtual.delete(id);
  const leadRuns = id => [...runs.values()].filter(r => r.lead === id).map(uiView);
  function stopRun(id) { const r = runs.get(id); let n = 0; if (r && r.pending) drop(r); if (r) for (const a of r.agents) { const t = a.id && terms().get(a.id); if (t) { closeTerm(t); n++; } } return n; }
  return { env, agentApi, api, NAME, teamOf, moveCheck, moveTeam, relead, addLead, dropLead, leadRuns, stopRun, launchRun, settings: () => SET };
};
