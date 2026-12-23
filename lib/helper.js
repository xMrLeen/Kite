'use strict';
/* Chorus Helper: the one chat you talk to, in two modes you switch at the top of the page.
   - Work: you say what you want in plain words ("launch two web agents that compare X, and one that builds Y"); the Helper rewrites that
     into proper task prompts, starts the agents (real Claude Code terminals in a workspace of their own, lib/subagents.js), and when they
     are done Chorus wakes it with their results, so it reports back and lets you pick what is next. The Helper itself is a headless
     Claude Code on the user's Claude plan (claude -p, one process per turn, the conversation kept with --session-id/--resume). It only
     reads (files, the web, what you attach) and manages agents; it changes nothing itself. It reaches the sub-agent tools
     (lib/agents-mcp.js) as a lead that is not a terminal: subagents.js knows it through addLead().
   - Chat: a normal chatbot on any provider that is connected (Claude or ChatGPT plan, API keys), answered by the same chat() as the
     Chat view (server.js), with pictures and files. Both modes share one conversation: Chat sees what the agents did, and Work hears
     what was said in Chat since its last turn.
   Model, effort and the files come with each message. Conversations: <DATA_DIR>/helper/chats/<id>.json, shown to every signed-in device;
   live events go out over the websocket as {t:'helper'}. The client is public/helper.js. */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { wantsCall } = require('./callme'); // "call me over Discord": Chorus rings at once, no model turn (lib/call.js callMe)
const { wantsKite } = require('./pilot'); // "kontrolliere meinen PC", "Kite": Kite starts at once, no model turn (lib/pilot.js)

const MODELS = [['claude-opus-5-5', 'Opus 5.5'], ['claude-sonnet-5-5', 'Sonnet 5.5'], ['claude-haiku-5-5', 'Haiku 5.5']];
const AGENT_MODELS = [...MODELS, ['claude-fable-5-2', 'Fable 5.2']]; // what the agents it starts may run on (picked on their card, or named in the chat)
const AGENT_DEFAULT = 'claude-sonnet-5-5'; // when the user names none and Sub-agents sets none
const modelName = id => (AGENT_MODELS.find(m => m[0] === id) || [id, id])[1];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']; // Claude Code's --effort
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:\-[\]/]{0,119}$/;
const TOOLS = ['Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch'];
const AGENT_TOOLS = ['start_subagents', 'subagent_status', 'message_subagent', 'stop_subagents', 'call_user'].map(t => 'mcp__chorus-agents__' + t).concat('mcp__chorus-computer'); // chorus-computer: PC control, the user says yes first (lib/computer-mcp.js)
const SETTLED = ['done', 'closed', 'exited'];
const TURN_MAX = 30 * 60_000; // one turn; the Helper does not wait for its agents, so turns are short
const MAX_CHATS = 200;
const IMG = /^image\/(png|jpeg|gif|webp)$/;

module.exports = function ({ DATA_DIR, IS_WIN, X, SUB, SUBA, broadcast, defaultCwd, chat: chatApi, filePath, callMe, kite }) {
  const DIR = path.join(DATA_DIR, 'helper'), CHATS = path.join(DIR, 'chats');
  const WORK = path.join(DIR, 'work'); // the Helper's own folder: its sessions live under it, the user's folder comes in with --add-dir
  const FILES = path.join(DATA_DIR, 'agent-browser-files', 'chat'); // what the user attaches (lib/agentbrowser.js saves it there)
  for (const d of [CHATS, WORK, FILES]) fs.mkdirSync(d, { recursive: true });
  const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const SET_FILE = path.join(DIR, 'settings.json');
  let SET = { model: 'claude-sonnet-5-5', ...readJson(SET_FILE, {}) };
  const rid = () => crypto.randomBytes(3).toString('hex');
  const okModel = m => MODEL_RE.test(String(m || '')) ? String(m) : '';
  const okEffort = e => EFFORTS.includes(e) ? e : '';
  const okDir = d => { try { return !!d && fs.statSync(String(d)).isDirectory(); } catch { return false; } };
  const modeOf = m => m.mode === 'chat' ? 'chat' : 'work'; // messages from before the modes were all Work

  // ── conversations ──
  const chats = new Map(); // id -> chat
  const live = new Map();  // id -> { proc, sink, queue, busy, cur }
  const L = c => live.get(c.id) || (live.set(c.id, { proc: null, sink: null, queue: [], busy: false, cur: null }), live.get(c.id));
  const timers = new Map();
  function save(c, now) {
    c.updated = Date.now(); clearTimeout(timers.get(c.id));
    const w = () => { timers.delete(c.id); try { fs.writeFileSync(path.join(CHATS, c.id + '.json'), JSON.stringify(c)); } catch {} };
    if (now) w(); else timers.set(c.id, setTimeout(w, 400));
  }
  const taps = new Set(); // a call (lib/call.js) listens along, to speak the answers
  const emit = (c, ev) => { broadcast({ t: 'helper', chat: c.id, ...ev }); for (const f of taps) try { f(c, ev); } catch {} };
  // on a call the answers are read aloud: both modes get told so, for as long as the call lasts (not saved)
  const VOICE = `

You are on a live voice call with the user right now. A speech engine reads every word of your answer aloud, and what the user says reaches you through speech recognition.
- Talk like on the phone: one to three short sentences in plain spoken language, in the language the user speaks. Longer only when they ask for details.
- No Markdown, no lists, no code, no links, no emojis, no choices block. Say paths, numbers and names so they can be spoken ("the file index dot html in the website folder").
- Speech recognition mishears words, names above all: go by what makes sense in context, and ask briefly when you are unsure.
- When you start agents, say in one sentence who does what. When agents have finished, say in two or three sentences what came out and offer the details.
- When a choice is open, name the options in a sentence and ask which one.`;
  const onCall = c => !!(live.get(c.id) || {}).voice;
  const summary = c => ({ id: c.id, title: c.title, updated: c.updated, created: c.created, mode: c.mode || 'work', busy: !!(live.get(c.id) || {}).busy,
    working: Object.values(c.runs || {}).reduce((n, r) => n + r.agents.filter(a => !SETTLED.includes(a.state) && a.state !== 'pending').length, 0) });
  const list = () => [...chats.values()].sort((a, b) => b.updated - a.updated).map(summary);
  const listChanged = () => broadcast({ t: 'helper', list: list() });
  function create(b = {}) {
    let id; do id = rid(); while (chats.has(id));
    const c = { id, title: '', created: Date.now(), updated: Date.now(), mode: b.mode === 'chat' ? 'chat' : 'work', cwd: okDir(b.cwd) ? String(b.cwd) : defaultCwd(), model: okModel(b.model) || SET.model,
      session: crypto.randomUUID(), started: false, tab: null, messages: [], runs: {} };
    chats.set(id, c); lead(c); save(c, true);
    // the oldest go when there are too many
    const old = [...chats.values()].sort((a, b) => b.updated - a.updated).slice(MAX_CHATS);
    for (const o of old) remove(o);
    listChanged();
    return c;
  }
  function remove(c) {
    const l = live.get(c.id); if (l) { l.queue = []; if (l.proc) kill(l.proc); if (l.sink) l.sink.close(); }
    live.delete(c.id); chats.delete(c.id); SUBA.dropLead(leadId(c));
    try { fs.unlinkSync(path.join(CHATS, c.id + '.json')); } catch {}
  }

  // ── the Helper as a lead for lib/subagents.js: its agents open in a workspace of their own ──
  const leadId = c => 'helper-' + c.id;
  function room(c) {
    if (c.tab && X.validTab(c.tab) === c.tab) return c.tab;
    const t = c.title || 'agents', name = t.length <= 28 ? t : (t.slice(0, 28).replace(/\s+\S*$/, '') || t.slice(0, 28)) + '…'; // whole words
    c.tab = X.addTab('Helper · ' + name, broadcast); save(c);
    return c.tab;
  }
  function lead(c) {
    SUBA.addLead({ id: leadId(c), name: 'Chorus Helper (chat ' + c.id + ')', virtual: true, preset: 'claude', lead: '',
      get cwd() { return okDir(c.cwd) ? c.cwd : defaultCwd(); }, get accounts() { return X.termEnv({}); }, room: () => room(c),
      agentModel: AGENT_DEFAULT, ask: () => !onCall(c) }); // no model named: the user picks it on the card (not on a call: no card to click there)
  }
  // the saved conversations (after the definitions above: each one is registered as a lead)
  for (const f of fs.readdirSync(CHATS).filter(f => /^[0-9a-f]{6}\.json$/.test(f))) {
    const c = readJson(path.join(CHATS, f), null); if (!c || !c.id) continue;
    c.runs = c.runs || {}; c.messages = c.messages || [];
    for (const m of c.messages) { // a turn that was running when Chorus stopped
      if (m.queued) delete m.queued;
      if (m.role === 'assistant' && m.ms == null && !m.error) { m.error = 'Interrupted: Chorus was closed while the Helper was working.'; m.ms = 0; }
    }
    chats.set(c.id, c); lead(c);
  }

  // ── helpers for both modes ──
  const base = s => String(s || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop();
  const cut = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  function kill(p) {
    if (p.exitCode != null) return;
    if (IS_WIN) execFile('taskkill', ['/pid', String(p.pid), '/T', '/F'], () => {}); else p.kill('SIGTERM');
  }
  // files the user attached: only ones saved in the chat folder (by /api/agent-browser/file)
  function okFiles(files) {
    return (Array.isArray(files) ? files : []).slice(0, 10).map(f => f && filePath(String(f.id || '')) ? { id: String(f.id), name: String(f.name || '').slice(0, 120) || 'file', type: String(f.type || '').slice(0, 100), size: +f.size || 0 } : null).filter(Boolean);
  }
  const filesText = files => files && files.length ? '\n\n[Files the user attached, saved on this computer:\n' + files.map(f => '- ' + f.name + (f.type ? ' (' + f.type + ')' : '') + ': ' + filePath(f.id)).join('\n') + ']' : '';
  // what Chorus said when agents finished, without the instructions meant for the Work Helper
  const eventText = m => String(m.text || '').split('\n\n---\nReport to the user now')[0];
  const BROWSER_STEP = { browser_navigate: i => 'Opened ' + cut(i.url, 80), browser_snapshot: () => 'Read the page', browser_click: i => 'Clicked ' + cut(i.element, 60), browser_type: i => 'Typed “' + cut(i.text, 50) + '”',
    browser_take_screenshot: () => 'Took a screenshot', browser_tabs: i => 'Tabs: ' + (i.action || ''), browser_file_upload: () => 'Attached a file', browser_fill_form: () => 'Filled in a form', browser_press_key: i => 'Pressed ' + (i.key || '') };
  function stepLabel(name, i = {}) {
    const n = String(name || '').replace(/^mcp__chorus-agents__/, '').replace(/^mcp__chorus-browser__/, '');
    if (BROWSER_STEP[n]) return BROWSER_STEP[n](i);
    switch (n) {
      case 'Read': return 'Read ' + base(i.file_path);
      case 'Glob': return 'Looked for files ' + cut(i.pattern, 60);
      case 'Grep': return 'Searched files for “' + cut(i.pattern, 50) + '”';
      case 'WebSearch': return 'Searched the web for “' + cut(i.query, 70) + '”';
      case 'WebFetch': { let h = ''; try { h = new URL(i.url).host; } catch {} return 'Read ' + (h || 'a web page'); }
      case 'start_subagents': { const t = Array.isArray(i.tasks) ? i.tasks : []; return 'Started ' + t.length + ' agent' + (t.length === 1 ? '' : 's') + (t.length ? ': ' + t.map(x => cut(x.name || 'Helper', 30)).join(', ') : ''); }
      case 'subagent_status': return 'Checked on the agents';
      case 'message_subagent': return 'Wrote to ' + cut(i.agent, 40) + ': “' + cut(i.text, 60) + '”';
      case 'stop_subagents': return 'Closed agents';
      case 'call_user': return 'Calling you' + (i.via === 'discord' ? ' on Discord' : i.via === 'element' ? ' on your phone' : '');
    }
    return n.replace(/^browser_/, '').replace(/_/g, ' ');
  }
  const CHOICES = `When the user should decide something (pick a version, approve the next step, choose between approaches, or answer a clarifying question with obvious answers), give your recommendation and end the message with a choices block. Each line is one option the user can click; clicking sends that line as their answer:
\`\`\`choices
Keep version A (dark, one page)
Keep version B (light, with pricing)
Merge: B's layout with A's colours
\`\`\`
  At most one such block per message, 2 to 5 options, each under 80 characters.`;
  const CALLS = `- Calls: you can phone the user with call_user: a Discord voice call, or a real incoming call in the Element app on their phone. Use it when they ask to be called ("call me on Discord", "ruf mich an", "call me when the agents are done": then right after your report). \`message\` is what Chorus says when they pick up, one or two spoken sentences (the news they waited for, or a short greeting); \`via\` "discord" when they said Discord, "element" when they said phone or Element, else leave it out. It returns while it rings: end your turn with one short line. Once they pick up, the call carries on in this conversation (what they say reaches you as messages, your answers are read aloud). Never try to call through the browser, a website or the Discord app.`;

  // ── Work: one turn is a headless Claude Code process ──
  const AGENTS_MCP = path.join(__dirname, 'agents-mcp.js');
  function env() {
    const e = { ...process.env };
    for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ID']) delete e[k]; // the plan's login, not a key
    X.termEnv(e); // the Claude account chosen under Settings → Accounts (or with the account button in the Helper)
    return e;
  }
  function system(c) {
    const ws = c.tab && X.validTab(c.tab) === c.tab ? (X.tabsView().find(t => t.id === c.tab) || {}).name : '';
    return `You are the Chorus Helper: the one chat the user talks to in Chorus, a desktop app where AI agents (Claude Code) work in terminals. You are the manager. The user says what they want in plain words, often loosely ("launch web agents and build this and that"); you turn it into excellent task prompts, start agents, and report back what they did.

How you work
- Small things (a question, a quick lookup, reading a file or a picture the user attached) you answer yourself: you have read-only file tools (Read, Glob, Grep) and WebSearch/WebFetch. You cannot edit files, run commands or use a browser yourself. Anything that changes files, builds, runs, tests or needs the user's browser goes to agents.
- Real work: start agents with start_subagents. Each one is Claude Code in its own visible terminal in the Chorus workspace ${ws ? '"' + ws + '"' : 'that Chorus opens for this chat'}, where the user can watch and step in.
- The agents' model and effort: when the user names them ("an Opus 5.5 agent", "Sonnet with high effort", "max effort"), pass \`model\` (Opus 5.5 = claude-opus-5-5, Sonnet 5.5 = claude-sonnet-5-5, Haiku 5.5 = claude-haiku-5-5, Fable 5.2 = claude-fable-5-2) and \`effort\` (low, medium, high, xhigh = extra high, max); a standing wish ("always Opus") counts for later starts too. When they named no model, leave both out: Chorus then shows the agents on a card where the user picks model and effort (preset to ${modelName(SUBA.settings().model.claude || AGENT_DEFAULT)}) and presses Start; the tool result says "pending". Then end your turn saying who will do what and that they can pick the model on the card. If they answer in the chat instead ("Opus, high"), call start_subagents again with the same tasks, that model and effort, and \`replaces\` set to the waiting run's id. Different models for different agents: one start_subagents call per model.
- Rewrite the user's words into strong, self-contained prompts: the goal, concrete deliverables, where to work (folder, files), constraints, what "done" means and how to check it. Write what all agents need to know once, in \`context\`. Split the work so no two agents edit the same files. Short names ("Landing page", "Price research"). When the user attached files the agents need, give them the full paths.
- Web agents: agents have the chorus-browser tools, a real Chrome in which the user is signed in (e-mail and so on). For web work (research, comparing offers, e-mail, forms) say so in the task, and tell them to open a tab of their own first (browser_tabs with action "new") and to stay in it, because other agents share that browser.
- Options: when the user wants alternatives, or a choice is really open (two designs, two approaches), let parallel agents build the alternatives, each in its own folder or file, so the user can compare and pick.
- If a request is too vague to write a good task, ask one short question; otherwise pick sensible defaults and say which.
- After start_subagents do NOT wait and do not poll: end your turn with a short note of who does what. Chorus wakes you with a message that starts with "[Chorus]" as soon as a group of agents has finished. Then read their results, check what matters if it is cheap (read a changed file), and report.
- When the user asks how it is going: subagent_status. Follow-ups or corrections for an agent: message_subagent (it keeps its context). Close agents (stop_subagents) only when the user wants that.
${CALLS}
- PC control: when the user wants you to do something on their PC yourself with mouse and keyboard ("übernimm", "mach das für mich am PC", open a program, click in an app), use the chorus-computer tools: request_control first (a window asks them, they must click "Ja, darf er"; once they did, it returns at once, also in later messages), then screenshot, click, drag, type_text, press_keys and so on in small steps. Do it visibly the way a person would (open File Explorer, go to the folder, double-click the file; drag a window's title bar onto another monitor with drag + to_monitor); you may look things up first (e.g. which file is the newest). The control stays with you across their next messages until they press Esc: do not call release_control when a task is done, only if they ask. If they press Esc, stop and say so. Never ask for control for work agents or files can do.
- Working folder: ${okDir(c.cwd) ? c.cwd : defaultCwd()}. Agents work there unless you pass another existing folder as \`cwd\`. For a new project, tell an agent to create a subfolder (you cannot create folders yourself).
- The user can also chat in this conversation in Chat mode, with another model and without agents; you are told what was said there.

Reporting
- Short and concrete: what each agent did, where the result is (files, paths, links), what is still open. No transcripts, no filler.
- ${CHOICES}
- Write Markdown. Answer in the language the user writes in.`;
  }
  function args(c, item) {
    const mcp = { mcpServers: { 'chorus-agents': { command: process.execPath, args: [AGENTS_MCP, DATA_DIR], env: SUBA.env(leadId(c)) },
      'chorus-computer': { command: process.execPath, args: [path.join(__dirname, 'computer-mcp.js')], env: { CHORUS_TERM: leadId(c) } } } };
    return ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--model', c.model || SET.model, ...(okEffort(item.effort) ? ['--effort', item.effort] : []), ...(c.started ? ['--resume', c.session] : ['--session-id', c.session]),
      '--tools', TOOLS.join(','), '--allowedTools', [...TOOLS, ...AGENT_TOOLS].join(','), '--disallowedTools', 'mcp__chorus-agents__wait_for_subagents',
      '--mcp-config', JSON.stringify(mcp), '--strict-mcp-config', '--add-dir', ...(okDir(c.cwd) ? [c.cwd] : []), FILES,
      '--append-system-prompt', system(c) + (onCall(c) ? VOICE : '')];
  }
  const who = m => m.role === 'event' ? '[Chorus] ' : m.role === 'user' ? 'User: ' : modeOf(m) === 'chat' ? 'Assistant (' + (m.model || 'chat') + ', Chat mode): ' : 'You: ';
  // a Work turn's prompt: the user's text (or Chorus's message when agents finished), what happened in Chat mode meanwhile, the pictures
  function content(c, item) {
    let text = (item.text || '(no text, see the attached files)') + filesText(item.files);
    const before = c.messages.slice(0, Math.max(0, c.messages.findIndex(m => m.id === item.id)));
    if (!c.started && before.some(m => (m.text || '').trim())) { // a new or lost session (another account): carry the conversation over as text
      const prior = before.filter(m => m.id !== L(c).cur && (m.text || '').trim()).slice(-30);
      text = 'Our conversation so far (you did not see it in this session):\n\n' + prior.map(m => who(m) + cut(m.role === 'event' ? eventText(m) : m.text, 3000) + filesText(m.files)).join('\n\n') + '\n\n---\n\n' + text;
    } else { // what was said in Chat mode since your last turn
      const said = []; for (let i = before.length - 1; i >= 0 && modeOf(before[i]) === 'chat' && before[i].role !== 'event'; i--) if ((before[i].text || '').trim()) said.unshift(before[i]);
      if (said.length) text = 'Meanwhile, in Chat mode of this conversation:\n\n' + said.slice(-20).map(m => who(m) + cut(m.text, 3000) + filesText(m.files)).join('\n\n') + '\n\n---\n\n' + text;
    }
    const blocks = [{ type: 'text', text }];
    for (const f of (item.files || []).filter(f => IMG.test(f.type)).slice(0, 6)) {
      try { const p = filePath(f.id); if (fs.statSync(p).size <= 5 << 20) blocks.push({ type: 'image', source: { type: 'base64', media_type: f.type, data: fs.readFileSync(p).toString('base64') } }); } catch {}
    }
    return blocks;
  }
  function workTurn(c, item, msg) {
    const l = L(c);
    let p; const t0 = Date.now();
    try { const [cmd, pre] = SUB.command('claude'); p = spawn(cmd, [...pre, ...args(c, item)], { cwd: WORK, env: env(), windowsHide: true }); }
    catch (e) { return finish(c, msg, e.message); }
    l.proc = p;
    let buf = '', err = '', fail = '', wrote = false, sep = false, init = false, tick = 0;
    const uses = new Map(), asked = new Map(), stepOf = new Map(); // tool_use id -> name; start_subagents id -> what the Helper asked for (its prompts); -> its step
    const timer = setTimeout(() => { fail = 'The Helper took longer than 30 minutes and was stopped.'; kill(p); }, TURN_MAX);
    const delta = d => { msg.text += d; emit(c, { type: 'delta', id: msg.id, d }); if (Date.now() - tick > 3000) { tick = Date.now(); save(c); } };
    const line = s => {
      let j; try { j = JSON.parse(s); } catch { return; }
      if (j.type === 'system' && j.subtype === 'init') init = true;
      const ev = j.type === 'stream_event' && j.event;
      if (ev && ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') { delta((sep ? '\n\n' : '') + ev.delta.text); sep = false; wrote = true; }
      if (ev && ev.type === 'message_start' && wrote) sep = true;
      if (j.type === 'assistant' && j.message) for (const b of j.message.content || []) if (b.type === 'tool_use') {
        uses.set(b.id, b.name); if (/start_subagents$/.test(b.name)) asked.set(b.id, b.input || {});
        const st = { name: String(b.name).replace(/^mcp__chorus-agents__/, ''), label: stepLabel(b.name, b.input || {}) };
        msg.steps.push(st); stepOf.set(b.id, st); emit(c, { type: 'step', id: msg.id, step: st }); if (wrote) sep = true;
      }
      if (j.type === 'user' && j.message) for (const b of j.message.content || []) if (b.type === 'tool_result' && /start_subagents$/.test(uses.get(b.tool_use_id) || '')) {
        const txt = typeof b.content === 'string' ? b.content : (b.content || []).map(x => x.text || '').join('');
        let r = null; try { r = JSON.parse(txt); } catch {}
        if (r && r.run && !msg.runs.includes(r.run)) {
          const q = asked.get(b.tool_use_id) || {}; // the whole prompts, for the page (the run itself keeps only a short form)
          (c.prompts = c.prompts || {})[r.run] = { context: String(q.context || '').slice(0, 12000), tasks: (Array.isArray(q.tasks) ? q.tasks : []).filter(t => t && String(t.task || '').trim()).map(t => String(t.task).slice(0, 8000)) };
          const st = r.pending && stepOf.get(b.tool_use_id); if (st) st.label = st.label.replace(/^Started/, 'Set up') + ' · waiting for your pick of model and effort';
          msg.runs.push(r.run); poll(c); emit(c, { type: 'runs', id: msg.id, msgRuns: msg.runs, runs: c.runs });
        }
        else if (b.is_error) { const st = { name: 'error', label: 'Could not start: ' + cut(txt, 300) }; msg.steps.push(st); emit(c, { type: 'step', id: msg.id, step: st }); }
      }
      if (j.type === 'result') { if (j.is_error || (j.subtype && j.subtype !== 'success')) fail = j.result || j.subtype; if (j.usage) msg.tokens = j.usage.output_tokens; }
    };
    p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { line(buf.slice(0, i).trim()); buf = buf.slice(i + 1); } });
    p.stderr.on('data', d => { err = (err + d).slice(-2000); });
    p.on('error', e => { clearTimeout(timer); fail = fail || e.message; });
    p.on('close', code => {
      clearTimeout(timer); if (buf.trim()) line(buf.trim());
      l.proc = null; msg.ms = Date.now() - t0;
      if (init || c.started) c.started = true;
      const why = l.stopped ? '' : fail || (code ? err.trim().split('\n').pop() || 'exit code ' + code : '');
      l.stopped = false;
      const lost = why && c.started && /No conversation found|session.*not found/i.test(why), taken = why && !c.started && /already in use|already exists/i.test(why);
      if ((lost || taken) && !item.retried) { // the session is gone (start a new one, the text is carried over) or exists already (resume it)
        if (lost) c.session = crypto.randomUUID(); c.started = !!taken; c.messages = c.messages.filter(m => m !== msg);
        emit(c, { type: 'drop', id: msg.id }); l.busy = false; l.queue.unshift({ ...item, retried: true }); return next(c);
      }
      finish(c, msg, why ? nice(why) : '');
    });
    p.stdin.on('error', () => {});
    p.stdin.end(JSON.stringify({ type: 'user', message: { role: 'user', content: content(c, item) } }) + '\n');
  }
  function nice(s) {
    s = String(s || '');
    if (/run \/login|not logged in|invalid api key|401|authentication/i.test(s)) return 'Claude is not signed in on this computer. Open Settings → Providers and sign in with your Claude plan.';
    if (/not found on this computer/.test(s)) return 'Claude Code was not found on this computer. Install it (npm i -g @anthropic-ai/claude-code) or reinstall Chorus.';
    if (/usage limit|rate limit|429/i.test(s)) return 'Your Claude plan has hit its usage limit for now. ' + s.slice(0, 200);
    const m = s.match(/"message":"([^"]+)"/); return (m ? m[1] : s).slice(0, 500);
  }

  // ── Chat: the same chat() as the Chat view, read through a stand-in for the HTTP response ──
  function sink(onEvent, done) {
    const closers = []; let status = 200, buf = '', ended = false;
    const parse = () => { let i; while ((i = buf.indexOf('\n\n')) >= 0) { const ch = buf.slice(0, i); buf = buf.slice(i + 2); if (ch.startsWith('data:')) { try { onEvent(JSON.parse(ch.slice(5))); } catch {} } } };
    return {
      headersSent: false,
      writeHead(code) { status = code; this.headersSent = true; return this; },
      setHeader() {},
      write(s) { buf += s; parse(); return true; },
      end(s) {
        if (ended) return; ended = true;
        if (s && status !== 200) { let e = ''; try { e = JSON.parse(s).error; } catch { e = String(s); } onEvent({ error: e || 'Error ' + status }); }
        else if (s) { buf += s; parse(); }
        done();
      },
      on(ev, fn) { if (ev === 'close') closers.push(fn); return this; },
      close() { for (const f of closers.splice(0)) try { f(); } catch {} },
    };
  }
  const CHAT_SYSTEM = `You are the Chorus Helper in Chat mode: a normal chat assistant inside Chorus. Answer directly, in Markdown, in the language the user writes in.
The same conversation has a Work mode (the switch at the top of the page): there the Helper writes prompts for AI agents, starts them in Chorus and reports their results; earlier messages may show that. If the user asks for something that needs agents (building or changing files, running programs, long multi-step work), do what you can here and suggest switching to Work.
Chorus can phone the user (a Discord voice call, or the Element app on their phone): when they want a call, it rings as soon as they write just "call me" or "call me on Discord". For a call with something to tell them, Work mode can call with a message. Never try to call through the browser, a website or the Discord app.
${CHOICES}`;
  function chatTurn(c, item, msg) {
    const l = L(c), t0 = Date.now();
    const upto = c.messages.findIndex(m => m.id === item.id);
    const hist = c.messages.slice(0, upto + 1).filter(m => !m.error && ((m.text || '').trim() || (m.files && m.files.length))).slice(-40);
    const messages = [];
    for (const m of hist) { // the agents' updates count as something the user tells; neighbours of the same role are joined
      const role = m.role === 'assistant' ? 'assistant' : 'user';
      const content = m.role === 'event' ? '[Update from Chorus: ' + (m.label || '') + ']\n\n' + eventText(m)
        : modeOf(m) === 'work' ? (m.role === 'user' ? '[In Work mode] ' : '[In Work mode, the Chorus Helper (who runs the agents) answered:]\n') + (m.text || '') : m.text || '';
      const last = messages[messages.length - 1];
      if (last && last.role === role) { last.content += '\n\n' + content; if (m.files) last.files = [...(last.files || []), ...m.files]; }
      else messages.push({ role, content, ...(m.files && m.files.length ? { files: m.files } : {}) });
    }
    while (messages.length && messages[0].role !== 'user') messages.shift();
    const body = { provider: item.provider, model: item.model, messages, system: CHAT_SYSTEM + (onCall(c) ? VOICE : ''), browser: /-sub$/.test(item.provider || ''), effort: item.effort || '' };
    let error = '';
    const res = sink(j => {
      if (j.delta) { msg.text += j.delta; emit(c, { type: 'delta', id: msg.id, d: j.delta }); }
      if (j.tool) { const st = { name: String(j.tool.name || ''), label: stepLabel(j.tool.name, j.tool.input || {}) }; msg.steps.push(st); emit(c, { type: 'step', id: msg.id, step: st }); }
      if (j.error) error = String(j.error);
      if (j.done) { if (j.model) msg.model = j.model; if (j.usage) msg.tokens = j.usage.output; }
    }, () => { l.sink = null; msg.ms = Date.now() - t0; const stopped = l.stopped; l.stopped = false; finish(c, msg, stopped ? '' : error); });
    l.sink = res;
    Promise.resolve().then(() => chatApi(body, res)).catch(e => { error = e.message; res.end(); });
  }

  // ── turns, one after the other ──
  function turn(c, item) {
    const l = L(c), mode = item.mode === 'chat' ? 'chat' : 'work';
    if (mode === 'work' && okModel(item.model)) c.model = okModel(item.model);
    const msg = { id: rid(), role: 'assistant', mode, text: '', at: Date.now(), steps: [], runs: [],
      ...(mode === 'chat' ? { provider: item.provider, model: item.model || '' } : { model: c.model || SET.model }), ...(item.effort ? { effort: item.effort } : {}) };
    c.messages.push(msg); l.busy = true; l.cur = msg.id;
    emit(c, { type: 'msg', msg }); emit(c, { type: 'busy', busy: true }); listChanged();
    if (mode === 'chat') chatTurn(c, item, msg); else workTurn(c, item, msg);
  }
  function finish(c, msg, error) {
    const l = L(c);
    if (error) msg.error = error;
    l.busy = false; l.cur = null; l.proc = null;
    if (!msg.text && !msg.steps.length && !msg.error) { c.messages = c.messages.filter(m => m !== msg); emit(c, { type: 'drop', id: msg.id }); }
    else emit(c, { type: 'end', msg });
    save(c); emit(c, { type: 'busy', busy: false }); listChanged();
    next(c);
  }
  function next(c) {
    const l = L(c);
    if (l.busy || !l.queue.length || !chats.has(c.id)) return;
    const item = l.queue.shift();
    const m = c.messages.find(x => x.id === item.id); if (m && m.queued) { delete m.queued; emit(c, { type: 'unqueue', id: m.id }); }
    turn(c, item);
  }
  // a line from Chorus itself, with no model behind it ("Calling you on Discord…", "You did not pick up…"): shown and kept, wakes no one
  function notice(c, text) {
    const msg = { id: rid(), role: 'assistant', mode: 'work', text: String(text || '').trim(), at: Date.now(), steps: [], runs: [], model: 'Chorus', ms: 0 };
    c.messages.push(msg); save(c); emit(c, { type: 'msg', msg }); listChanged();
    return msg;
  }
  function say(c, b) {
    const text = String(b.text || '').trim().slice(0, 20000), files = okFiles(b.files);
    if (!text && !files.length) throw new Error('Write something first');
    const mode = b.mode === 'chat' ? 'chat' : 'work';
    // "call me (over Discord)" on its own: Chorus rings right away (lib/callme.js). On a call already, it goes to the model like anything else
    const ask = !files.length && callMe && !onCall(c) && wantsCall(text);
    const go = !ask && !files.length && kite && wantsKite(text);
    if (go) { // Kite: Claude works the PC while you talk (a Helper call turns into the Kite call); what came after it is its first job
      const msg = { id: rid(), role: 'user', mode, text, at: Date.now() };
      if (!c.title) c.title = cut(text.split(String.fromCharCode(10))[0], 60);
      c.messages.push(msg); save(c); emit(c, { type: 'msg', msg }); listChanged();
      const de = go.lang === 'de';
      Promise.resolve().then(() => kite({ first: go.first })).then(
        () => notice(c, de ? 'Kite startet. Klick im Fenster auf „Ja, darf er“, dann sag einfach, was ich tun soll' + (go.first ? ': ich fange mit „' + cut(go.first, 80) + '“ an.' : '.') + ' Esc beendet alles.'
          : 'Kite is starting. Click “Ja, darf er” in the window, then just say what to do' + (go.first ? ': I start with “' + cut(go.first, 80) + '”.' : '.') + ' Esc ends it.'),
        e => notice(c, (de ? 'Kite konnte nicht starten: ' : 'Kite could not start: ') + e.message));
      return msg;
    }
    if (mode === 'chat' && !b.provider && !ask) throw new Error('Pick a model first');
    const msg = { id: rid(), role: 'user', mode, text, at: Date.now(), ...(files.length ? { files } : {}) };
    if (!c.title) { c.title = cut((text || files.map(f => f.name).join(', ')).split('\n')[0], 60); }
    if (c.mode !== mode) { c.mode = mode; emit(c, { type: 'meta', cwd: c.cwd, model: c.model, title: c.title, mode }); }
    if (ask) { // it rings now; once you pick up, the call carries on with this conversation (lib/call.js callMe)
      c.messages.push(msg); save(c); emit(c, { type: 'msg', msg }); listChanged();
      let line; try { line = callMe({ chat: c.id, via: ask.via, lang: ask.lang }).reply; } catch (e) { line = e.message; }
      notice(c, line);
      return msg;
    }
    const l = L(c); if (l.busy || l.queue.length) msg.queued = true;
    c.messages.push(msg); save(c); emit(c, { type: 'msg', msg }); listChanged();
    l.queue.push({ id: msg.id, text, files, mode, provider: String(b.provider || '').slice(0, 40), model: mode === 'work' ? okModel(b.model) : String(b.model || '').slice(0, 200), effort: String(b.effort || '').slice(0, 20) });
    next(c);
    return msg;
  }
  function stop(c) {
    const l = L(c);
    for (const it of l.queue) { const m = c.messages.find(x => x.id === it.id); if (m) delete m.queued; }
    l.queue = [];
    if (l.proc) { l.stopped = true; kill(l.proc); }
    if (l.sink) { l.stopped = true; l.sink.close(); }
    save(c); emit(c, { type: 'stopped' });
  }

  // ── watching the agents: their state goes to the page; a group that has finished wakes the Helper ──
  function poll(c) {
    const now = SUBA.leadRuns(leadId(c)); let changed = false;
    for (const r of now) {
      const old = c.runs[r.run], pr = (c.prompts || {})[r.run];
      const snap = { id: r.run, tab: r.tab, tabName: r.tabName, model: r.model || '', effort: r.effort || '', ...(r.pending ? { pending: true } : {}), created: r.created, reported: old ? old.reported : false, context: pr ? pr.context : '',
        agents: r.agents.map((a, i) => ({ id: a.id, name: a.name, task: (pr && pr.tasks[i]) || a.task, state: a.state, result: a.result, ...(a.state === 'quiet' ? { quietSince: (old && (old.agents.find(x => x.id === a.id) || {}).quietSince) || Date.now() } : {}) })) };
      if (JSON.stringify(old) !== JSON.stringify(snap)) { c.runs[r.run] = snap; changed = true; }
    }
    // runs Chorus no longer knows (it restarted): what was not done is closed
    for (const r of Object.values(c.runs)) if (!now.some(x => x.run === r.id) && r.agents.some(a => !SETTLED.includes(a.state))) {
      for (const a of r.agents) if (!SETTLED.includes(a.state)) a.state = 'closed';
      r.reported = true; changed = true;
    }
    for (const r of Object.values(c.runs)) if (!r.reported && r.agents.length && r.agents.every(a => SETTLED.includes(a.state))) {
      r.reported = true; changed = true;
      if (r.agents.some(a => a.result)) report(c, r);
    }
    if (changed) { save(c); emit(c, { type: 'runs', runs: c.runs }); listChanged(); }
  }
  function report(c, r) {
    const done = r.agents.filter(a => a.result).length;
    const text = '[Chorus] ' + (r.agents.length === 1 ? 'Your agent has' : 'Your ' + r.agents.length + ' agents have') + ' finished (run ' + r.id + ', workspace "' + r.tabName + '"). Their result files:\n\n' +
      r.agents.map(a => '## ' + a.name + ' (' + (a.result ? 'done' : a.state === 'closed' ? 'closed by the user, no result' : 'its terminal ended, no result') + ')\n\n' + (a.result || '')).join('\n\n') +
      '\n\n---\nReport to the user now: what each one did and where the result is, checked where that is cheap. If something needs their decision, recommend and end with a choices block.';
    const msg = { id: rid(), role: 'event', text, at: Date.now(), label: (done === r.agents.length ? (r.agents.length === 1 ? 'Agent finished' : 'All ' + r.agents.length + ' agents finished') : done + ' of ' + r.agents.length + ' agents finished') + ' · the Helper is reading the results', run: r.id };
    const l = L(c); if (l.busy || l.queue.length) msg.queued = true;
    c.messages.push(msg); emit(c, { type: 'msg', msg });
    l.queue.push({ id: msg.id, text, mode: 'work', model: c.model, effort: c.effort || '' }); next(c); // the agents report to the Work Helper
  }
  setInterval(() => { for (const c of chats.values()) if (Object.values(c.runs || {}).some(r => !r.reported) || (live.get(c.id) || {}).busy) poll(c); }, 3000).unref();

  // ── the page's calls ──
  const view = c => ({ ...c, busy: !!(live.get(c.id) || {}).busy, workspace: c.tab && X.validTab(c.tab) === c.tab ? (X.tabsView().find(t => t.id === c.tab) || {}).name : null });
  async function api(req, res, p, m, b, json) {
    if (p === '/api/helper' && m === 'GET') return json(res, 200, { settings: SET, models: MODELS, efforts: EFFORTS, agentModels: AGENT_MODELS, agentModel: SUBA.settings().model.claude || AGENT_DEFAULT, chats: list(), defaultCwd: defaultCwd() }), true;
    if (p === '/api/helper/settings' && m === 'PUT') {
      if (okModel(b.model)) SET.model = okModel(b.model);
      try { fs.writeFileSync(SET_FILE, JSON.stringify(SET, null, 1)); } catch {}
      return json(res, 200, SET), true;
    }
    if (p === '/api/helper/chats' && m === 'POST') return json(res, 200, view(create(b))), true;
    const mm = p.match(/^\/api\/helper\/chats\/([0-9a-f]{6})(?:\/(send|stop|close-agents|start-agents))?$/); if (!mm) return false;
    const c = chats.get(mm[1]); if (!c) return json(res, 404, { error: 'This conversation no longer exists' }), true;
    const act = mm[2] || '';
    try {
      if (!act && m === 'GET') { poll(c); return json(res, 200, view(c)), true; }
      if (!act && m === 'PUT') {
        if (typeof b.cwd === 'string') { if (!okDir(b.cwd)) throw new Error('That folder does not exist on this computer'); c.cwd = b.cwd; }
        if (okModel(b.model)) c.model = okModel(b.model);
        if (typeof b.effort === 'string') c.effort = okEffort(b.effort);
        if (b.mode === 'chat' || b.mode === 'work') c.mode = b.mode;
        if (typeof b.title === 'string' && b.title.trim()) c.title = cut(b.title, 60);
        save(c); listChanged(); emit(c, { type: 'meta', cwd: c.cwd, model: c.model, title: c.title, mode: c.mode });
        return json(res, 200, view(c)), true;
      }
      if (!act && m === 'DELETE') { remove(c); listChanged(); return json(res, 200, { ok: true }), true; }
      if (act === 'send' && m === 'POST') { if (b.mode !== 'chat') c.effort = okEffort(b.effort); return json(res, 200, say(c, b)), true; } // the effort the agents' reports run on too
      if (act === 'stop' && m === 'POST') { stop(c); return json(res, 200, { ok: true }), true; }
      if (act === 'close-agents' && m === 'POST') { const n = SUBA.stopRun(String(b.run || '')); poll(c); return json(res, 200, { closed: n }), true; }
      if (act === 'start-agents' && m === 'POST') { // Start on a card: the agents were waiting for the user's pick of model and effort
        const run = String(b.run || ''); if (!c.runs[run]) throw new Error('These agents are not in this conversation');
        SUBA.launchRun(leadId(c), run, { model: okModel(b.model), effort: okEffort(String(b.effort || '')) }); poll(c);
        return json(res, 200, { ok: true, run: c.runs[run] }), true;
      }
    } catch (e) { return json(res, 400, { error: e.message }), true; }
    return false;
  }
  // for calls (lib/call.js): the same conversations, spoken
  return { api, create, say, stop, notice, get: id => chats.get(id), list, models: MODELS,
    voice(c, on) { L(c).voice = !!on; }, busy: c => !!(live.get(c.id) || {}).busy,
    tap(fn) { taps.add(fn); return () => taps.delete(fn); } };
};
