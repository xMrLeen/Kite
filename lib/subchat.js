'use strict';
/* Chat on a Claude or ChatGPT subscription: no API key, the signed-in Claude Code / Codex CLI answers in headless mode.
   It always runs on the cheapest setting: Claude Haiku with low effort, and the fastest ChatGPT model Codex offers with its lowest reasoning level.
   The CLIs have no chat history, so earlier turns go into the prompt as a transcript. */
const fs = require('fs'), path = require('path'), os = require('os');
const { spawn, execFile } = require('child_process');
const who = require('./who');

const TOOL = { 'claude-sub': 'claude', 'chatgpt-sub': 'codex' };
const LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const CHEAP = /instant|nano|mini|luna|lite|flash|haiku/i, CHEAP_TEXT = /fast|affordable|efficient|easier/i;
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

module.exports = function subchat({ X, DATA_DIR, IS_WIN }) {
  const WORK = path.join(DATA_DIR, 'subchat'); // empty folder, so no CLAUDE.md or project files leak into a chat

  function account(id) {
    const a = X.accountsView()[TOOL[id]]; if (!a) return null;
    return a.list.find(x => x.id === a.active) || a.list[0];
  }
  function user(id) { const acc = account(id); return acc && acc.user && acc.user.subscription ? acc.user : null; }
  const configured = id => !!user(id);
  function codexHome() { const acc = account('chatgpt-sub'); return acc && acc.dir !== '~/.codex' ? acc.dir : process.env.CODEX_HOME || path.join(os.homedir(), '.codex'); }

  // the models Codex lists for this ChatGPT plan, cheapest first: fast/small ones, then the newest (lowest priority number)
  function codexModels() {
    const j = readJson(path.join(codexHome(), 'models_cache.json'));
    const list = ((j && j.models) || []).filter(m => m && m.slug && m.visibility !== 'hide');
    const cheap = m => CHEAP.test(m.slug + ' ' + (m.display_name || '')) || CHEAP_TEXT.test(m.description || '') ? 0 : 1;
    return list.sort((a, b) => cheap(a) - cheap(b) || (a.priority ?? 99) - (b.priority ?? 99));
  }
  function models(id) {
    if (id === 'claude-sub') return ['claude-haiku-5-5', 'sonnet', 'opus']; // the full name: older CLIs still map the alias "haiku" to Haiku 4.5
    const m = codexModels().map(x => x.slug);
    return m.length ? m : ['gpt-6-luna'];
  }
  const defaultModel = id => models(id)[0];
  function effort(id, model) {
    if (id === 'claude-sub') return 'low';
    const m = codexModels().find(x => x.slug === model);
    const lv = ((m && m.supported_reasoning_levels) || []).map(x => x.effort || x).filter(x => LEVELS.includes(x));
    return lv.sort((a, b) => LEVELS.indexOf(a) - LEVELS.indexOf(b))[0] || 'low';
  }
  // an effort the user picked (Helper → Chat), if this CLI and model take it; otherwise the cheapest as always
  const CLAUDE_EFFORT = ['low', 'medium', 'high', 'xhigh', 'max'];
  function okEffort(id, model, want) {
    if (!want) return effort(id, model);
    if (id === 'claude-sub') return CLAUDE_EFFORT.includes(want) ? want : effort(id, model);
    const m = codexModels().find(x => x.slug === model), lv = ((m && m.supported_reasoning_levels) || []).map(x => x.effort || x);
    return lv.includes(want) ? want : effort(id, model);
  }
  function view(id) {
    const u = user(id), tool = TOOL[id];
    return { sub: true, configured: !!u, signedIn: u ? { email: u.email, plan: u.planName } : null, login: tool === 'claude' ? 'claude' : 'codex login',
      loginHint: tool === 'claude' ? 'Type /login inside Claude Code' : 'Choose “Sign in with ChatGPT”', models: models(id), effort: effort(id, defaultModel(id)) };
  }

  // the CLI itself, not its .cmd shim: Node cannot start .cmd files without a shell, and a shell would mangle the arguments.
  // The copy bundled with Chorus (next to the node.exe this server runs on) comes first, it is usually newer than one installed by hand.
  function command(tool) {
    if (!IS_WIN) return [tool, []];
    const pk = Object.keys(process.env).find(k => k.toUpperCase() === 'PATH');
    const dirs = [path.dirname(process.execPath), ...String(process.env[pk] || '').split(path.delimiter).filter(Boolean)];
    const tries = tool === 'claude'
      ? [['claude.exe'], ['node_modules/@anthropic-ai/claude-code/bin/claude.exe'], ['node_modules/@anthropic-ai/claude-code/cli.js', 1]]
      : [['codex.exe'], ['node_modules/@openai/codex/bin/codex.js', 1]];
    for (const d of dirs)
      for (const [f, js] of tries) { const p = path.join(d, f); if (fs.existsSync(p)) return js ? [process.execPath, [p]] : [p, []]; }
    throw new Error((tool === 'claude' ? 'Claude Code' : 'Codex CLI') + ' was not found on this computer');
  }
  function env() {
    const e = { ...process.env };
    for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT']) delete e[k]; // a key would win over the subscription login
    X.termEnv(e); // the account chosen under Settings → Accounts
    return e;
  }
  // files the user added: the text says where they are, so the browser tools can upload them (an e-mail attachment, a form)
  const withFiles = m => m.content + (m.files && m.files.length ? '\n\n[Files the user attached, saved on this computer:\n' + m.files.map(f => '- ' + f.name + (f.type ? ' (' + f.type + ')' : '') + ': ' + f.path).join('\n') + ']' : '');
  function prompt(messages, system) {
    const prior = messages.slice(0, -1), last = messages[messages.length - 1];
    let s = system ? 'Instructions: ' + system + '\n\n' : '';
    if (prior.length) s += 'Conversation so far:\n\n' + prior.map(m => (m.role === 'user' ? 'User: ' : 'Assistant: ') + withFiles(m)).join('\n\n') + '\n\n---\n\nReply to the latest message:\n\n';
    return s + (last ? withFiles(last) : '');
  }
  // the pictures of the latest message, so the model sees them too
  const IMG = /^image\/(png|jpeg|gif|webp)$/;
  const images = messages => { const last = messages[messages.length - 1]; return ((last && last.files) || []).filter(f => IMG.test(f.type) && fs.statSync(f.path).size <= 5 << 20).slice(0, 6); };
  // with the browser on, the chat gets only the agent browser's tools (lib/browser-mcp.js); no shell, no files
  const LAUNCHER = path.join(__dirname, 'browser-mcp.js');
  const BROWSER_PROMPT = `You have a web browser. The chorus-browser tools control a browser built into the Chorus app; it belongs to you, and the user watches it live next to this chat and can take over. Accounts signed in there (for example a Gmail account) are yours to use.
Use it for anything that needs the web or an account: e-mail (read, answer, write, with attachments), looking things up and comparing sources, reading or summarising a page, filling in forms, checking prices, opening links the user gives you, taking screenshots of pages. Answer plain questions without it.
Read a page with browser_snapshot and act on the refs it gives you. Prefer clear URLs (https://mail.google.com for Gmail). Several tabs are fine (browser_tabs).
Screenshots: browser_take_screenshot saves a picture of the page (fullPage for the whole page) and tells you its file path. Use it when the user asks for a screenshot or when a picture says more than text.
Files: the user can attach pictures and documents to a message; their file paths are listed with the message. To attach a file (theirs or a screenshot you took) to an e-mail or a form, click the page's attach or upload button so a file chooser opens, then call browser_file_upload with the full path.
E-mail: when the user asks you to write or send an e-mail and the recipient and the content are clear, write it in Gmail and send it. If the recipient's address or what to say is missing, ask first instead of guessing. Never send anything the user did not ask for, and only attach the files they meant.
If a site needs a login that is not there, tell the user to sign in in the browser panel next to the chat.
When you are done, say in one or two sentences what you did.`;
  const TOML = s => "'" + String(s).replace(/'/g, '') + "'"; // TOML literal string: Windows paths keep their backslashes
  function args(id, model, system, browser, pics = [], want = '') {
    const ef = okEffort(id, model, want);
    if (id === 'claude-sub') return ['-p', '--input-format', 'stream-json', '--model', model, '--effort', ef, '--tools', '', '--strict-mcp-config', '--no-session-persistence',
      ...(browser ? ['--mcp-config', JSON.stringify({ mcpServers: { 'chorus-browser': { command: process.execPath, args: [LAUNCHER, DATA_DIR] } } }), '--allowedTools', 'mcp__chorus-browser'] : []),
      '--system-prompt', 'You are Claude, chatting with the user in the Chorus app. Answer in Markdown.\n\n' + (browser ? BROWSER_PROMPT : 'You have no tools here.') + (system ? '\n\n' + system : ''),
      '--output-format', 'stream-json', '--verbose', '--include-partial-messages'];
    return ['exec', '--json', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--sandbox', 'read-only', '-m', model, '-c', 'model_reasoning_effort="' + ef + '"',
      ...(browser ? ['-c', 'mcp_servers.chorus-browser.command=' + TOML(process.execPath), '-c', 'mcp_servers.chorus-browser.args=[' + TOML(LAUNCHER) + ',' + TOML(DATA_DIR) + ']', '-c', 'approval_policy="never"'] : []),
      ...(pics.length ? ['--image=' + pics.map(f => f.path).join(',')] : []), '-'];
  }
  function nice(msg) {
    const s = String(msg || '');
    if (/codex_workspace_access_denied/.test(s)) return 'This ChatGPT workspace has no Codex access. Ask its admin, or sign in with another ChatGPT account under Settings → Accounts.';
    if (/run \/login|not logged in|invalid api key|401/i.test(s)) return 'The subscription login has expired. Open Providers and press “Sign in”.';
    const m = s.match(/"message":"([^"]+)"/); return (m ? m[1] : s).slice(0, 400);
  }
  function kill(p) {
    if (p.exitCode != null) return;
    if (IS_WIN) execFile('taskkill', ['/pid', String(p.pid), '/T', '/F'], () => {}); else p.kill('SIGTERM');
  }

  // runs one turn; onDelta gets the text as it arrives, onTool each browser step ({ name, input }), the promise gives { model, usage }
  function run(id, model, messages, system, onDelta, signal, { browser = false, onTool = () => {}, effort: want = '' } = {}) {
    return new Promise((resolve, reject) => {
      fs.mkdirSync(WORK, { recursive: true });
      let p, pics = [];
      try { pics = images(messages); } catch {}
      try { const [cmd, pre] = command(TOOL[id]); p = spawn(cmd, [...pre, ...args(id, model, system, browser, pics, want)], { cwd: WORK, env: env(), windowsHide: true }); }
      catch (e) { return reject(e); }
      const out = { model, usage: {} }; let buf = '', err = '', fail = '', seen = {}, wrote = false, sep = false;
      const mins = browser ? 10 : 5, timer = setTimeout(() => { fail = 'No answer after ' + mins + ' minutes'; kill(p); }, mins * 60_000);
      if (signal) signal.addEventListener('abort', () => kill(p), { once: true });
      const step = (name, input) => { onTool({ name: String(name || '').replace(/^mcp__chorus-browser__/, ''), input: input || {} }); if (wrote) sep = true; };
      const line = l => {
        let j; try { j = JSON.parse(l); } catch { return; }
        if (id === 'claude-sub') {
          const ev = j.type === 'stream_event' && j.event;
          if (ev && ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') { onDelta((sep ? '\n\n' : '') + ev.delta.text); sep = false; wrote = true; }
          if (ev && ev.type === 'message_start' && ev.message) { out.model = ev.message.model || model; if (wrote) sep = true; }
          if (j.type === 'assistant' && j.message) for (const c of j.message.content || []) if (c.type === 'tool_use') step(c.name, c.input);
          if (j.type === 'result' && j.usage) { const u = j.usage; out.usage = { input: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), output: u.output_tokens }; }
          if (j.type === 'result' && (j.is_error || (j.subtype && j.subtype !== 'success'))) fail = j.result || j.subtype;
        } else {
          if (j.type === 'item.started' && j.item && j.item.type === 'mcp_tool_call') step(j.item.tool, j.item.arguments);
          const it = j.item;
          if (it && it.type === 'agent_message' && typeof it.text === 'string') { // started/updated/completed each carry the whole text so far
            const prev = seen[it.id] || ''; if (it.text.startsWith(prev) && it.text.length > prev.length) onDelta((prev ? '' : Object.keys(seen).length ? '\n\n' : '') + it.text.slice(prev.length));
            seen[it.id] = it.text;
          }
          if (j.type === 'turn.completed' && j.usage) out.usage = { input: j.usage.input_tokens, output: j.usage.output_tokens };
          if (j.type === 'turn.failed') fail = (j.error && j.error.message) || 'Codex failed';
          if (j.type === 'error' && !/^Reconnecting/.test(j.message || '')) fail = j.message;
        }
      };
      p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { line(buf.slice(0, i).trim()); buf = buf.slice(i + 1); } });
      p.stderr.on('data', d => { err = (err + d).slice(-2000); });
      p.on('error', e => { clearTimeout(timer); reject(e); });
      p.on('close', code => {
        clearTimeout(timer); if (buf.trim()) line(buf.trim());
        if (signal && signal.aborted) return reject(Object.assign(new Error('stopped'), { aborted: true }));
        if (fail || code) return reject(new Error(nice(fail || err.trim().split('\n').pop() || 'exit code ' + code)));
        resolve(out);
      });
      p.stdin.on('error', () => {});
      if (id !== 'claude-sub') return p.stdin.end(prompt(messages, system));
      // Claude Code reads the turn as one stream-json message: the text, then the pictures
      const content = [{ type: 'text', text: prompt(messages, '') }];
      for (const f of pics) try { content.push({ type: 'image', source: { type: 'base64', media_type: f.type, data: fs.readFileSync(f.path).toString('base64') } }); } catch {}
      p.stdin.end(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
    });
  }

  // the /api/chat answer for a subscription provider, same stream format as the API providers
  async function chat(res, id, model, messages, system, browser, want) {
    const ctrl = new AbortController(); res.on('close', () => ctrl.abort());
    model = model || defaultModel(id);
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    const send = o => res.write('data: ' + JSON.stringify(o) + '\n\n');
    const t0 = Date.now(), inChars = messages.reduce((a, x) => a + x.content.length, 0) + system.length; let outChars = 0;
    try {
      const r = await run(id, model, messages, system, d => { outChars += d.length; send({ delta: d }); }, ctrl.signal, { browser: !!browser, onTool: t => send({ tool: t }), effort: want });
      const inT = r.usage.input ?? Math.ceil(inChars / 4), outT = r.usage.output ?? Math.ceil(outChars / 4), est = r.usage.input == null || r.usage.output == null;
      X.recordChat({ provider: id, model: r.model, ok: true, ms: Date.now() - t0, input: inT, output: outT, estimated: est });
      send({ done: true, ms: Date.now() - t0, usage: { input: inT, output: outT, estimated: est }, cost: 0, model: r.model });
    } catch (e) {
      X.recordChat({ provider: id, model, ok: false, error: e.aborted ? 'stopped' : e.message, ms: Date.now() - t0, input: Math.ceil(inChars / 4), output: Math.ceil(outChars / 4), estimated: true });
      if (!e.aborted) send({ error: e.message });
    }
    res.end();
  }
  // Providers → Test: one real, tiny question
  async function test(id) {
    if (!configured(id)) throw new Error('Not signed in. Press “Sign in” first.');
    await run(id, defaultModel(id), [{ role: 'user', content: 'Reply with just: OK' }], '', () => {});
    return models(id);
  }

  return { configured, view, defaultModel, chat, test, command };
};
