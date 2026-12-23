'use strict';
/* Known agent CLIs: how to find, install, start and resume them. Ported from LePro10/NeuralAgent
   crates/na-daemon/src/catalog.rs (AGPL-3.0-only; rewritten in JavaScript and changed in December 2026, see NOTICE). Install commands come from each vendor's own docs (as NeuralAgent
   checked them on 2026-10-29); Chorus only shows them, it never runs them by itself.

   detect() finds every CLI on PATH (Chorus' bundled resources\tools included) and asks it for its version, in parallel,
   a few seconds at most. startArgs()/resumeArgs() build the command line for a first prompt or a resumed session. */
const { execFile } = require('child_process');
const path = require('path');

const IS_WIN = process.platform === 'win32';
const NODE = 'Needs Node.js 20 or newer.';

// prompt: how a first prompt reaches the CLI while its interactive UI stays open:
//   'positional' → cli "prompt" · ['flag', '-i'] → cli -i "prompt" · 'type' → no such option, typed in once the UI is up
// resume: the arguments that resume a session; {} is the CLI's own session id
const AGENTS = [
  { id: 'claude', name: 'Claude Code', vendor: 'Anthropic', command: 'claude', docs: 'https://code.claude.com/docs', unix: 'curl -fsSL https://claude.ai/install.sh | bash', win: 'irm https://claude.ai/install.ps1 | iex', prompt: 'positional', resume: ['--resume', '{}'] },
  { id: 'codex', name: 'Codex', vendor: 'OpenAI', command: 'codex', docs: 'https://github.com/openai/codex', unix: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh', win: 'irm https://chatgpt.com/codex/install.ps1 | iex', prompt: 'positional', resume: ['resume', '{}'] },
  { id: 'gemini', name: 'Gemini CLI', vendor: 'Google', command: 'gemini', docs: 'https://github.com/google-gemini/gemini-cli', unix: 'npm install -g @google/gemini-cli', win: 'npm install -g @google/gemini-cli', note: NODE, prompt: ['flag', '-i'], resume: ['--resume', '{}'] },
  { id: 'antigravity', name: 'Antigravity CLI', vendor: 'Google', command: 'agy', docs: 'https://antigravity.google', unix: 'curl -fsSL https://antigravity.google/cli/install.sh | bash', win: 'irm https://antigravity.google/cli/install.ps1 | iex', prompt: ['flag', '-i'], resume: ['--conversation', '{}'] },
  { id: 'cursor', name: 'Cursor Agent', vendor: 'Cursor', command: 'agent', docs: 'https://cursor.com/docs/cli/overview', unix: 'curl https://cursor.com/install -fsS | bash', win: "irm 'https://cursor.com/install?win32=true' | iex", prompt: 'positional', resume: ['--resume', '{}'] },
  { id: 'copilot', name: 'Copilot CLI', vendor: 'GitHub', command: 'copilot', docs: 'https://docs.github.com/en/copilot/how-tos/copilot-cli', unix: 'curl -fsSL https://gh.io/copilot-install | bash', win: 'winget install GitHub.Copilot', prompt: ['flag', '-i'], resume: ['--resume', '{}'] },
  { id: 'opencode', name: 'OpenCode', vendor: 'SST', command: 'opencode', docs: 'https://opencode.ai/docs/', unix: 'curl -fsSL https://opencode.ai/install | bash', win: 'npm install -g opencode-ai', prompt: ['flag', '--prompt'], resume: ['-s', '{}'] },
  { id: 'grok', name: 'Grok Build', vendor: 'xAI', command: 'grok', docs: 'https://docs.x.ai/build/cli/reference', unix: 'curl -fsSL https://x.ai/cli/install.sh | bash', win: 'irm https://x.ai/cli/install.ps1 | iex', prompt: 'type', resume: ['--resume', '{}'] },
  { id: 'amp', name: 'Amp', vendor: 'Amp', command: 'amp', docs: 'https://ampcode.com', unix: 'curl -fsSL https://ampcode.com/install.sh | bash', win: 'npm install -g @ampcode/cli', prompt: 'type', resume: [] },
  { id: 'droid', name: 'Droid', vendor: 'Factory', command: 'droid', docs: 'https://docs.factory.com/cli/getting-started/quickstart', unix: 'curl -fsSL https://app.factory.ai/cli | sh', win: 'irm https://app.factory.ai/cli/windows | iex', prompt: 'positional', resume: ['--resume', '{}'] },
  { id: 'kimi', name: 'Kimi Code', vendor: 'Moonshot AI', command: 'kimi', docs: 'https://github.com/MoonshotAI/kimi-cli', unix: 'curl -fsSL https://code.kimi.com/kimi-code/install.sh | bash', win: 'irm https://code.kimi.com/kimi-code/install.ps1 | iex', prompt: 'type', resume: ['--session', '{}'] },
  { id: 'qwen', name: 'Qwen Code', vendor: 'Alibaba', command: 'qwen', docs: 'https://github.com/QwenLM/qwen-code', unix: 'npm install -g @qwen-code/qwen-code@latest', win: 'npm install -g @qwen-code/qwen-code@latest', note: 'Needs Node.js 22 or newer.', prompt: 'type', resume: [] },
  { id: 'aider', name: 'Aider', vendor: 'Aider', command: 'aider', docs: 'https://aider.chat/docs/install.html', unix: 'curl -LsSf https://aider.chat/install.sh | sh', win: 'irm https://aider.chat/install.ps1 | iex', note: 'Bring your own model API key.', prompt: 'type', resume: [] },
];

const agent = id => AGENTS.find(a => a.id === id) || null;
const install = (a, win = IS_WIN) => (win ? a.win : a.unix);

/** first version-looking token ("2.1.3 (Claude Code)" → "2.1.3", "opencode v2.0.25" → "2.0.25"), else the first line */
function parseVersion(out) {
  const s = String(out || '');
  const tok = s.split(/[\s,()]+/).map(t => t.replace(/^v+/, '')).find(t => /^\d/.test(t) && t.includes('.'));
  if (tok) return tok.slice(0, 32);
  const first = (s.split(/\r?\n/)[0] || '').trim().slice(0, 32);
  return first || null;
}

// a prompt as one literal argument for the terminal's shell, typed on one line. Windows: PowerShell (Chorus' default shell)
// single quotes, no $ expansion; double quotes become single ones, as lib/subagents.js does (PowerShell 5.1 mangles " passed
// to native programs). Elsewhere: POSIX single quotes.
const quote = (s, win = IS_WIN) => {
  const one = String(s).replace(/\s*[\r\n]+\s*/g, ' ');
  return win ? "'" + one.replace(/"/g, "'").replace(/'/g, "''") + "'" : "'" + one.replace(/'/g, "'\\''") + "'";
};
const SESSION_ID = /^[\w.:-]{1,128}$/;

/** the command line that starts a CLI with a first prompt; { line, typeIn } where typeIn is the prompt to type once the UI is up */
function startArgs(id, prompt, win = IS_WIN) {
  const a = agent(id); if (!a) return null;
  if (!prompt) return { line: a.command, typeIn: '' };
  if (a.prompt === 'positional') return { line: a.command + ' ' + quote(prompt, win), typeIn: '' };
  if (Array.isArray(a.prompt)) return { line: a.command + ' ' + a.prompt[1] + ' ' + quote(prompt, win), typeIn: '' };
  return { line: a.command, typeIn: prompt };
}

/** the command line that resumes a session, or null when the CLI cannot resume one */
function resumeArgs(id, session) {
  const a = agent(id); if (!a || !a.resume.length || !SESSION_ID.test(String(session || ''))) return null;
  return [a.command, ...a.resume.map(x => x === '{}' ? String(session) : x)].join(' ');
}

function run(file, args, opts) {
  return new Promise(resolve => {
    execFile(file, args, { timeout: 6000, windowsHide: true, maxBuffer: 256 * 1024, ...opts }, (err, stdout) => resolve(err && !stdout ? null : String(stdout || '')));
  });
}

/** where a command lives on PATH, or null */
async function which(cmd) {
  const out = IS_WIN ? await run('where.exe', [cmd], { timeout: 4000 }) : await run('/bin/sh', ['-c', 'command -v ' + cmd], { timeout: 4000 });
  if (!out) return null;
  const all = out.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  // Windows: prefer what cmd.exe would run (.exe/.cmd/.bat) over the extensionless npm shim next to it
  return (IS_WIN && all.find(p => /\.(exe|cmd|bat)$/i.test(p))) || all[0] || null;
}

async function version(file) {
  // .cmd/.bat shims need a shell on Windows; the path comes from where.exe and the argument is constant
  const shim = IS_WIN && /\.(cmd|bat)$/i.test(file);
  const out = shim ? await run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', '"' + file + '" --version'], { windowsVerbatimArguments: true }) : await run(file, ['--version']);
  return out == null ? null : parseVersion(out);
}

/** every known CLI: { id, name, vendor, command, installed, path, version, install, installNote, docs, canResume } */
async function detect() {
  return Promise.all(AGENTS.map(async a => {
    const p = await which(a.command);
    const v = p ? await version(p) : null;
    return { id: a.id, name: a.name, vendor: a.vendor, command: a.command, installed: !!p, path: p ? path.normalize(p) : null, version: v,
      install: install(a), installNote: a.note || null, docs: a.docs, canResume: a.resume.length > 0 };
  }));
}

module.exports = { AGENTS, agent, install, parseVersion, startArgs, resumeArgs, which, detect, quote };
