'use strict';
/* The "chorus-agents" MCP server: node agents-mcp.js <Chorus data folder>. Claude Code and Codex in Chorus terminals get tools to start
   sub-agents (helpers in visible terminals of their own, under the agent's terminal in its workspace), watch them, wait for their results, talk to them and stop them.
   The work is done by the Chorus server (lib/subagents.js); this file only speaks MCP on stdin/stdout. Nothing else may be printed on stdout. */
const fs = require('fs'), path = require('path'), os = require('os');

const DATA = process.argv[2] || process.env.CHORUS_HOME || path.join(os.homedir(), '.chorus');
const read = f => { try { return fs.readFileSync(path.join(DATA, 'subagents', f), 'utf8').trim(); } catch { return ''; } };
// from the terminal's environment; Codex passes its MCP servers only a few variables, so the files are the fallback
const url = () => process.env.CHORUS_AGENT_URL || 'http://127.0.0.1:' + (read('.port') || '7777');
const token = () => process.env.CHORUS_AGENT_TOKEN || read('.token');

const TOOLS = [
  { name: 'start_subagents', call: 'start',
    description: 'Start helper agents (sub-agents) that work in parallel. Each one runs in its own visible terminal in your workspace, right under yours, so the user can watch and step in. ' +
      'Your workspace must hold only you: if another terminal is in it, nothing starts and you are told which one; then ask the user to move it to another workspace. ' +
      'Use it when work splits into independent parts, or when the user asks for sub-agents or helpers: prefer it to any built-in sub-agent or task tool, because the user wants to see them working in Chorus. Give every helper a clear, self-contained task, and split the work so two helpers never edit the same file. ' +
      'Context: write what the helpers need to know ONCE in `context` (goal, key files and what is in them, decisions, constraints, how to test), so none of them has to explore everything again. ' +
      'Or set fork=true (Claude Code only): every helper starts from a copy of your whole conversation and knows all you know; that costs your full context once per helper, so prefer `context` when a summary is enough. ' +
      'Every helper ends by writing a short result file. Collect results with wait_for_subagents; you get only their summaries, not their transcripts, so your own context stays small.',
    inputSchema: { type: 'object', required: ['tasks'], properties: {
      tasks: { type: 'array', minItems: 1, maxItems: 8, description: 'One entry per helper (at most 8).', items: { type: 'object', required: ['task'], properties: {
        name: { type: 'string', description: 'Short name shown on its terminal, e.g. "Tests" or "API docs".' },
        task: { type: 'string', description: 'What exactly this helper must do, and what "done" means.' } } } },
      context: { type: 'string', description: 'Shared knowledge for all helpers, written once: goal, relevant files and their role, decisions already made, constraints, how to check the work.' },
      fork: { type: 'boolean', description: 'Claude Code only: helpers start from a copy of your conversation instead of (or in addition to) `context`.' },
      tool: { type: 'string', enum: ['claude', 'codex'], description: 'Which agent the helpers are. Default: the same as you.' },
      model: { type: 'string', description: 'Model for the helpers (e.g. "opus", "sonnet"). Only used when the user has not fixed a helper model in Chorus; usually leave it out.' },
      effort: { type: 'string', enum: ['low', 'medium', 'high', 'xhigh', 'max'], description: 'Claude Code only: how long the helpers think (--effort). Leave it out for Claude Code\'s default.' },
      permission: { type: 'string', enum: ['edits', 'ask'], description: '"edits" (default): helpers may edit files without asking, other actions still ask the user. "ask": they ask for everything.' },
      cwd: { type: 'string', description: 'Folder to work in. Default: yours.' } } } },
  { name: 'subagent_status', call: 'status',
    description: 'See your helpers: state (working, quiet, done, exited), their result if done, and the last lines of their screen if not. Without `run`: all runs you started.',
    inputSchema: { type: 'object', properties: { run: { type: 'string', description: 'The run id from start_subagents.' } } } },
  { name: 'wait_for_subagents', call: 'wait',
    description: 'Wait until your helpers have finished (written their result) or stopped, then get their results. Waits at most timeout_seconds (up to 240); call it again if they are not finished.',
    inputSchema: { type: 'object', properties: { run: { type: 'string' }, timeout_seconds: { type: 'number', description: 'Default 120, at most 240.' } } } },
  { name: 'message_subagent', call: 'send',
    description: 'Type a message into one helper\'s terminal and press Enter: a follow-up task, an answer to its question, or a correction. Its result file is cleared, so wait_for_subagents waits for its next result.',
    inputSchema: { type: 'object', required: ['agent', 'text'], properties: { agent: { type: 'string', description: 'The helper\'s id or name.' }, text: { type: 'string' } } } },
  { name: 'stop_subagents', call: 'stop',
    description: 'Close your helpers\' terminals (all of them, or those of one run). Their task and result files are kept.',
    inputSchema: { type: 'object', properties: { run: { type: 'string' } } } },
  { name: 'call_user', call: 'call',
    description: 'Phone the user: Chorus rings their phone (a real incoming call in the Element app, or a Discord voice call, whichever they set up), says your message out loud, listens to their spoken answer and returns it to you as text. ' +
      'Use it only when the user asked you to call them (e.g. "call me when you are done" or "call me if you need me"), or when you are blocked on a decision only they can make and they asked to be called for that. Never for routine progress updates. ' +
      'Write `message` the way you would say it on the phone: one to three short sentences in the user\'s language, no code, no file paths, no lists; end with the question if you need an answer. ' +
      'The call blocks until it is over (up to about 4 minutes). If they do not pick up within 90 seconds (or decline) you get picked_up: false and they get your message as a text message: then carry on with what you can and do not call again right away. ' +
      'The answer is transcribed speech: read it generously, and ask in the terminal if it is unclear.',
    inputSchema: { type: 'object', required: ['message'], properties: {
      message: { type: 'string', description: 'What Chorus says to the user, e.g. "The tests pass and the release build is ready. Should I publish it now?"' },
      expect_answer: { type: 'boolean', description: 'Default true. false for news that needs no answer ("All three features are done.").' },
      via: { type: 'string', enum: ['discord', 'element'], description: 'Only when the user said how: "discord" for a Discord call, "element" for their phone (the Element app). Leave it out to ring the way they set up.' } } } },
];

// the Helper (lib/helper.js): the call carries on with its own conversation, so it returns while it rings and brings back no answer
function forHelper(t) {
  if (!/^helper-/.test(process.env.CHORUS_TERM || '')) return t;
  return { ...t, description: 'Phone the user now for a live voice call: Chorus rings them (a Discord voice call, or a real incoming call in the Element app on their phone) and says `message` when they pick up; from then on the call carries on in this conversation: what they say reaches you as messages and your answers are read aloud. ' +
    'Use it when the user asks to be called ("call me on Discord", "ruf mich an"), or asked to be called when the agents are done (then right after your report). Never call through a browser or a website. ' +
    'It returns at once while it rings (ringing: true): end your turn with one short line. If they miss the call, Chorus tells them in this chat and leaves a message on Discord or in Element.',
    inputSchema: { type: 'object', properties: {
      message: { type: 'string', description: 'What Chorus says when they pick up, the way you would say it on the phone: one or two short sentences in the user\'s language, no code or lists (the news they waited for, or a greeting). Leave it out for a plain greeting.' },
      via: t.inputSchema.properties.via } } };
}

// the user's settings (lib/subagents.js): how many helpers may work at once, and their model, so the lead plans with that
function limited(t) {
  let s = {}; try { s = JSON.parse(read('settings.json') || '{}'); } catch {}
  const max = Math.max(1, Math.min(12, parseInt(s.max, 10) || 5)), models = Object.entries(s.model || {}).filter(([, v]) => v).map(([k, v]) => k + ': ' + v).join(', ');
  const tasks = { ...t.inputSchema.properties.tasks, maxItems: max, description: 'One entry per helper. The user allows at most ' + max + ' helpers working at once (yours that are still working count).' };
  if (/^helper-/.test(process.env.CHORUS_TERM || '')) { // the Chorus Helper chat (lib/helper.js): a model the user names in the chat wins, else they pick on the card
    const def = (s.model && s.model.claude) || 'claude-sonnet-5-5';
    return { ...t, description: t.description + ' Limit set by the user: ' + max + ' agents at once. Default agent model: ' + def + '.',
      inputSchema: { ...t.inputSchema, properties: { ...t.inputSchema.properties, tasks,
        model: { type: 'string', description: 'The agents\' model. Set it ONLY when the user named one, in this message or earlier as a standing wish ("always Opus"): Opus 5.5 = claude-opus-5-5, Sonnet 5.5 = claude-sonnet-5-5, Haiku 5.5 = claude-haiku-5-5, Fable 5.2 = claude-fable-5-2. ' +
          'Leave it out otherwise: the user then picks the model and effort on the agents\' card (preset to ' + def + ') and they start when the user presses Start. All agents of one call share the model: for different models, one call per model.' },
        effort: { ...t.inputSchema.properties.effort, description: 'Set it ONLY when the user named an effort ("high effort", "max"): low, medium, high, xhigh (extra high) or max. Leave it out otherwise.' },
        replaces: { type: 'string', description: 'The run id of agents still waiting on their card (the result said pending) when the user answered in the chat instead (e.g. "use Opus, high"): those are dropped and these start.' } } } };
  }
  return { ...t, description: t.description + ' Limit set by the user: ' + max + ' helpers at once.' + (models ? ' Helper model set by the user: ' + models + ' (you plan and hand out; they do the work).' : ''),
    inputSchema: { ...t.inputSchema, properties: { ...t.inputSchema.properties, tasks } } };
}
async function call(tool, args) {
  const r = await fetch(url() + '/agent-api/' + tool.call, { method: 'POST', headers: { 'content-type': 'application/json', 'x-chorus-agent-token': token() },
    body: JSON.stringify({ ...args, term: process.env.CHORUS_TERM || '', pid: process.pid, session: process.env.CLAUDE_CODE_SESSION_ID || '' }), signal: AbortSignal.timeout(280000) });
  const j = await r.json().catch(() => ({ error: 'Chorus answered ' + r.status }));
  if (!r.ok || j.error) throw new Error(j.error || 'Chorus answered ' + r.status);
  return j;
}
const send = o => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
async function handle(m) {
  if (m.method === 'initialize') return send({ id: m.id, result: { protocolVersion: (m.params && m.params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'chorus-agents', version: '1.0.0' } } });
  if (m.method === 'ping') return send({ id: m.id, result: {} });
  if (m.method === 'tools/list') return send({ id: m.id, result: { tools: TOOLS.map(({ call, ...t }) => t.name === 'start_subagents' ? limited(t) : t.name === 'call_user' ? forHelper(t) : t) } });
  if (m.method === 'tools/call') {
    const t = TOOLS.find(x => x.name === (m.params && m.params.name));
    if (!t) return send({ id: m.id, error: { code: -32602, message: 'Unknown tool' } });
    try { const j = await call(t, (m.params && m.params.arguments) || {}); return send({ id: m.id, result: { content: [{ type: 'text', text: JSON.stringify(j, null, 1) }] } }); }
    catch (e) { return send({ id: m.id, result: { isError: true, content: [{ type: 'text', text: (e.name === 'TimeoutError' ? 'Chorus did not answer in time' : e.message) + (/fetch failed|ECONNREFUSED/.test(e.message) ? ' (is Chorus running?)' : '') }] } }); }
  }
  if (m.id !== undefined && m.method) send({ id: m.id, error: { code: -32601, message: 'Method not found' } });
}
let buf = '';
process.stdin.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) { let m; try { m = JSON.parse(l); } catch { continue; } handle(m); } } });
process.stdin.on('end', () => process.exit(0));
