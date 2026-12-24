'use strict';
/*
 * Kite — your local AI command center.
 * Multi-provider AI chat, multi-terminal agent workspace (Claude Code, Codex, Gemini CLI …)
 * and secure remote control from your phone.
 */
const LEGACY = require('./lib/legacy'); // first: it fills in KITE_* from the variables of before the rename
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { WebSocketServer } = require('ws');

const VERSION = '3.0.0';
// data folder: ~/.kite, or the folder from before the renames (~/.chorus, ~/.bridgeforge) if that is the one that exists
const DATA_DIR = LEGACY.dataDir();
require('./lib/auth').loadEnvFile(DATA_DIR); // <data dir>/kite.env: sign-in and hosting settings (SETUP-AUTH.md, DEPLOY.md); the real environment wins
const PORT = Number(process.env.KITE_PORT || process.env.PORT) || 7777;
const HOST = process.env.KITE_HOST || process.env.HOST || '0.0.0.0';
const ROOT = __dirname;
const PUB = path.join(ROOT, 'public');
const SCROLLBACK = 256 * 1024;

// ───────────── storage & crypto ─────────────
fs.mkdirSync(DATA_DIR, { recursive: true });
const CFG_FILE = path.join(DATA_DIR, 'config.json');
const KEY_FILE = path.join(DATA_DIR, 'master.key');
let masterKey;
if (fs.existsSync(KEY_FILE)) masterKey = Buffer.from(fs.readFileSync(KEY_FILE, 'utf8').trim(), 'hex');
else { masterKey = crypto.randomBytes(32); fs.writeFileSync(KEY_FILE, masterKey.toString('hex'), { mode: 0o600 }); }

function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', masterKey, iv);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), data].map(b => b.toString('base64')).join('.');
}
function decrypt(blob) {
  try {
    const [iv, tag, data] = String(blob).split('.').map(x => Buffer.from(x, 'base64'));
    const d = crypto.createDecipheriv('aes-256-gcm', masterKey, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString('utf8');
  } catch { return ''; }
}
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');

const DEFAULT_CONFIG = { auth: null, sessions: {}, providers: {}, settings: { injectKeys: true, defaultCwd: os.homedir(), shell: '' } };
let config = structuredClone(DEFAULT_CONFIG);
try {
  if (fs.existsSync(CFG_FILE)) {
    const loaded = JSON.parse(fs.readFileSync(CFG_FILE, 'utf8'));
    config = { ...config, ...loaded, settings: { ...config.settings, ...(loaded.settings || {}) } };
  }
} catch (e) { // keep the unreadable file: the next save would otherwise overwrite it, and with it every saved key and session
  const keep = CFG_FILE + '.broken-' + Date.now();
  try { fs.copyFileSync(CFG_FILE, keep); } catch {}
  console.error('Could not read config, starting fresh (the old file is kept as ' + path.basename(keep) + '):', e.message);
}
// written to a temp file first and then renamed over the old one, so a crash or power cut mid-write never leaves a half file
function save() {
  const data = JSON.stringify(config, null, 2), tmp = CFG_FILE + '.tmp';
  try { fs.writeFileSync(tmp, data, { mode: 0o600 }); fs.renameSync(tmp, CFG_FILE); }
  catch { try { fs.unlinkSync(tmp); } catch {} fs.writeFileSync(CFG_FILE, data, { mode: 0o600 }); } // rename refused (a virus scanner holding the file): write in place as before
}
let saveTimer = null;
function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(save, 2000); }

// ───────────── auth ─────────────
// No passwords: sign-in with GitHub or Google for the accounts in KITE_ALLOWED_USERS, the local key for this computer,
// QR pairing from a signed-in device (lib/auth.js, SETUP-AUTH.md). A password from an older version is dropped.
const AUTH = require('./lib/auth')({ PORT, DATA_DIR, createSession: (req, kind, extra) => createSession(req, kind, extra) });
const SESSION_TTL = AUTH.SESSION_TTL;
if (config.auth) { delete config.auth; save(); }
function parseCookies(str = '') {
  const out = {};
  for (const part of str.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) { const v = part.slice(i + 1).trim(); try { out[part.slice(0, i).trim()] = decodeURIComponent(v); } catch { out[part.slice(0, i).trim()] = v; } } // a broken %-code must not throw (the upgrade handler has no catch of its own)
  }
  return out;
}
function clientIp(req) { return AUTH.clientIp(req); } // behind a trusted proxy (KITE_TRUST_PROXY) the address it reports
function deviceName(ua = '') {
  const osName = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Device';
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return br + ' on ' + osName;
}
function createSession(req, kind, extra = {}) {
  const token = crypto.randomBytes(32).toString('hex');
  config.sessions[sha256(token)] = {
    id: crypto.randomBytes(6).toString('hex'), kind, device: deviceName(req.headers['user-agent']),
    ip: clientIp(req), created: Date.now(), lastSeen: Date.now(), ...(extra.account ? { account: String(extra.account).slice(0, 120) } : {}),
  };
  save();
  return token;
}
function sessionFrom(req) {
  const token = parseCookies(req.headers.cookie).bf_session;
  if (!token) return null;
  const key = sha256(token);
  const s = config.sessions[key];
  if (!s) return null;
  if (Date.now() - s.lastSeen > SESSION_TTL) { delete config.sessions[key]; saveSoon(); return null; }
  if (Date.now() - s.lastSeen > 60_000) { s.lastSeen = Date.now(); s.ip = clientIp(req); saveSoon(); }
  return { key, ...s };
}
const sessionCookie = (req, token) => AUTH.sessionCookie(req, token); // HttpOnly, SameSite=Strict, Secure over https
const pairTokens = new Map();
function newPairToken() { // one-time sign-in link, 5 minutes (QR code in Remote, tools/signin-link.js)
  const token = crypto.randomBytes(24).toString('base64url');
  const expires = Date.now() + 5 * 60_000;
  for (const [k, exp] of pairTokens) if (exp < Date.now()) pairTokens.delete(k);
  pairTokens.set(sha256(token), expires);
  return { token, expires };
}

// ───────────── AI providers ─────────────
const PROVIDERS = {
  // a Claude or ChatGPT plan instead of a key: the signed-in Claude Code / Codex CLI answers, always on the cheapest model (lib/subchat.js)
  'claude-sub': { name: 'Claude subscription', tagline: 'Your Claude plan · Haiku, low effort', kind: 'cli', noKey: true, color: '#D97757', keyUrl: '', models: [] },
  'chatgpt-sub': { name: 'ChatGPT subscription', tagline: 'Your ChatGPT plan · fastest model', kind: 'cli', noKey: true, color: '#10A37F', keyUrl: '', models: [] },
  openai: { name: 'OpenAI', tagline: 'GPT models · ChatGPT platform', kind: 'openai', base: 'https://api.openai.com/v1', env: 'OPENAI_API_KEY', color: '#10A37F', keyUrl: 'https://platform.openai.com/api-keys', models: ['gpt-4.1', 'gpt-4.1-mini', 'gpt-4o', 'gpt-4o-mini', 'o3-mini'] },
  anthropic: { name: 'Anthropic', tagline: 'Claude models', kind: 'anthropic', base: 'https://api.anthropic.com/v1', env: 'ANTHROPIC_API_KEY', color: '#D97757', keyUrl: 'https://console.anthropic.com/settings/keys', models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'] },
  google: { name: 'Google Gemini', tagline: 'Gemini models', kind: 'gemini', base: 'https://generativelanguage.googleapis.com/v1beta', env: 'GEMINI_API_KEY', color: '#7F9DC0', keyUrl: 'https://aistudio.google.com/app/apikey', models: ['gemini-2.5-pro', 'gemini-2.5-flash'] },
  xai: { name: 'xAI', tagline: 'Grok models', kind: 'openai', base: 'https://api.x.ai/v1', env: 'XAI_API_KEY', color: '#A0A0A8', keyUrl: 'https://console.x.ai', models: ['grok-4', 'grok-3-mini'] },
  mistral: { name: 'Mistral', tagline: 'Mistral & Codestral', kind: 'openai', base: 'https://api.mistral.ai/v1', env: 'MISTRAL_API_KEY', color: '#FA7B3C', keyUrl: 'https://console.mistral.ai/api-keys', models: ['mistral-large-latest', 'codestral-latest'] },
  deepseek: { name: 'DeepSeek', tagline: 'DeepSeek chat & reasoner', kind: 'openai', base: 'https://api.deepseek.com/v1', env: 'DEEPSEEK_API_KEY', color: '#5B7CFA', keyUrl: 'https://platform.deepseek.com/api_keys', models: ['deepseek-chat', 'deepseek-reasoner'] },
  groq: { name: 'Groq', tagline: 'Ultra-fast open models', kind: 'openai', base: 'https://api.groq.com/openai/v1', env: 'GROQ_API_KEY', color: '#F55036', keyUrl: 'https://console.groq.com/keys', models: ['llama-3.3-70b-versatile'] },
  openrouter: { name: 'OpenRouter', tagline: '300+ models, one key', kind: 'openai', base: 'https://openrouter.ai/api/v1', env: 'OPENROUTER_API_KEY', color: '#C99A9E', keyUrl: 'https://openrouter.ai/keys', models: ['openrouter/auto'] },
  ollama: { name: 'Ollama', tagline: 'Local models, no key', kind: 'openai', base: 'http://127.0.0.1:11434/v1', noKey: true, color: '#E5E5E5', keyUrl: 'https://ollama.com', models: ['llama3.1', 'qwen2.5-coder'] },
  // a local OmniRoute gateway, if you run one; the key is an OmniRoute key from its dashboard, not a provider key
  omniroute: { name: 'OmniRoute', tagline: 'Local AI gateway · many providers, one key', kind: 'openai', base: 'http://127.0.0.1:20128/v1', color: '#C9A15A', keyUrl: 'http://127.0.0.1:20128/dashboard/api-manager', models: ['auto'] },
  custom: { name: 'Custom endpoint', tagline: 'Any OpenAI-compatible API', kind: 'openai', base: '', color: '#72BC8F', keyUrl: '', models: [] },
};

function providerKey(id) { const c = config.providers[id]; return c && c.key ? decrypt(c.key) : ''; }
function keyring(id) {
  const c = config.providers[id]; if (!c) return [];
  if (!Array.isArray(c.keyring)) { c.keyring = c.key ? [{ id: 'main', label: 'Main', key: c.key }] : []; c.active = c.key ? 'main' : null; }
  return c.keyring;
}
function providerBase(id) { const c = config.providers[id] || {}; return (c.baseUrl || PROVIDERS[id].base || '').replace(/\/+$/, ''); }
function providerConfigured(id) {
  const def = PROVIDERS[id], c = config.providers[id];
  if (def.kind === 'cli') return SUB.configured(id);
  if (!c) return false;
  if (def.noKey || id === 'custom') return !!providerBase(id) && (c.enabled !== false);
  return !!c.key;
}
function providerView(id) {
  const def = PROVIDERS[id], c = config.providers[id] || {};
  const key = providerKey(id);
  if (def.kind === 'cli') { const v = SUB.view(id); return { id, name: def.name, tagline: def.tagline, color: def.color, keyUrl: '', noKey: true, env: null, keyHint: '', baseUrl: '', defaultBase: '', model: c.model || v.models[0], lastTest: c.lastTest || null, accounts: [], ...v }; }
  return {
    id, name: def.name, tagline: def.tagline, color: def.color, keyUrl: def.keyUrl, noKey: !!def.noKey, env: def.env || null,
    configured: providerConfigured(id), keyHint: key ? key.slice(0, 4) + '…' + key.slice(-4) : '',
    baseUrl: c.baseUrl || '', defaultBase: def.base, model: c.model || def.models[0] || '',
    models: [...new Set([...(c.models || []), ...def.models])], lastTest: c.lastTest || null,
    accounts: keyring(id).map(k => { const v = decrypt(k.key); return { id: k.id, label: k.label, hint: v ? v.slice(0, 4) + '…' + v.slice(-4) : '', active: k.id === c.active }; }),
  };
}
function authHeaders(id) {
  const def = PROVIDERS[id], key = providerKey(id);
  if (def.kind === 'anthropic') return { 'x-api-key': key, 'anthropic-version': '2023-06-01' };
  if (def.kind === 'gemini') return { 'x-goog-api-key': key };
  const h = key ? { authorization: 'Bearer ' + key } : {};
  if (id === 'openrouter') { h['HTTP-Referer'] = 'http://localhost'; h['X-Title'] = 'Kite'; }
  return h;
}
async function upstreamError(r) {
  let txt = await r.text().catch(() => '');
  try { const j = JSON.parse(txt); txt = (j.error && j.error.message) || j.error || j.message || txt; } catch {}
  return new Error(r.status + ' ' + (typeof txt === 'string' ? txt : JSON.stringify(txt)).slice(0, 300));
}
async function fetchModels(id) {
  const def = PROVIDERS[id], base = providerBase(id);
  if (def.kind === 'cli') return SUB.test(id);
  if (!base) throw new Error('No endpoint URL configured');
  if (!def.noKey && id !== 'custom' && !providerKey(id)) throw new Error('No API key saved');
  const url = def.kind === 'gemini' ? base + '/models?pageSize=200' : base + '/models';
  const r = await fetch(url, { headers: authHeaders(id), signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw await upstreamError(r);
  const j = await r.json();
  let models = [];
  if (def.kind === 'gemini') models = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => m.name.replace(/^models\//, ''));
  else models = (j.data || j.models || []).map(m => m.id || m.name).filter(Boolean);
  return models.sort();
}

async function* sseLines(body) {
  const reader = body.getReader();
  const td = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += td.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { yield buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1); }
  }
  if (buf) yield buf;
}

async function chat(req, res, body) {
  const id = body.provider;
  const def = PROVIDERS[id];
  if (!def) return json(res, 400, { error: 'Unknown provider' });
  if (!providerConfigured(id)) return json(res, 400, { error: def.name + ' is not connected yet' });
  const model = String(body.model || providerView(id).model || '');
  const messages = (Array.isArray(body.messages) ? body.messages : [])
    .filter(m => m && typeof m.content === 'string' && ['user', 'assistant'].includes(m.role))
    .map(m => {
      // files added to a message (pictures, documents): saved by /api/agent-browser/file, here with their place on disk
      const files = (Array.isArray(m.files) ? m.files : []).slice(0, 10).map(f => f && BROWSER.filePath(f.id) ? { name: String(f.name || '').slice(0, 120), type: String(f.type || ''), path: BROWSER.filePath(f.id) } : null).filter(Boolean);
      return { role: m.role, content: m.content, ...(files.length ? { files } : {}) };
    });
  const system = typeof body.system === 'string' ? body.system.trim() : '';
  // "call me (over Discord)" in the Chat view: Kite rings at once instead of a model answering; the call talks in a "Call · …" Helper
  // conversation (lib/callme.js, lib/call.js callMe). Only for the page itself: the Helper (req null) catches it in lib/helper.js say()
  const lastMsg = messages[messages.length - 1], ask = req && lastMsg && lastMsg.role === 'user' && !lastMsg.files && require('./lib/callme').wantsCall(lastMsg.content);
  if (ask) {
    let text; try { text = CALL().callMe({ via: ask.via, lang: ask.lang }).reply + (ask.lang === 'de' ? ' Das Gespräch steht danach im Helper.' : ' The conversation will be in the Helper.'); } catch (e) { text = e.message; }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write('data: ' + JSON.stringify({ delta: text }) + '\n\n');
    res.write('data: ' + JSON.stringify({ done: true, ms: 0, usage: { input: 0, output: 0, estimated: false }, cost: 0, model }) + '\n\n');
    return res.end();
  }
  if (def.kind === 'cli') return SUB.chat(res, id, String(body.model || ''), messages, system, body.browser === true, typeof body.effort === 'string' ? body.effort : ''); // effort: picked in the Helper
  for (const m of messages) if (m.files) { m.content += '\n\n(Attached: ' + m.files.map(f => f.name).join(', ') + ' — this provider cannot see attachments.)'; delete m.files; }
  const base = providerBase(id);
  const ctrl = new AbortController();
  res.on('close', () => ctrl.abort());

  let url, payload;
  if (def.kind === 'anthropic') {
    url = base + '/messages';
    payload = { model, max_tokens: 8192, stream: true, messages, ...(system ? { system } : {}) };
  } else if (def.kind === 'gemini') {
    url = base + '/models/' + encodeURIComponent(model) + ':streamGenerateContent?alt=sse';
    payload = { contents: messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })), ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}) };
  } else {
    url = base + '/chat/completions';
    payload = { model, stream: true, messages: system ? [{ role: 'system', content: system }, ...messages] : messages };
    if (['openai', 'groq', 'deepseek', 'openrouter', 'xai'].includes(id)) payload.stream_options = { include_usage: true };
  }

  const t0 = Date.now();
  const inChars = messages.reduce((a, x) => a + x.content.length, 0) + system.length;
  const track = (ok, out, usage, error) => X.recordChat({ provider: id, model, ok, error, ms: Date.now() - t0,
    input: usage && usage.input != null ? usage.input : Math.ceil(inChars / 4),
    output: usage && usage.output != null ? usage.output : Math.ceil(out / 4),
    estimated: !(usage && usage.input != null && usage.output != null) });
  let upstream;
  try {
    upstream = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...authHeaders(id) }, body: JSON.stringify(payload), signal: ctrl.signal });
  } catch (e) { track(false, 0, null, e.message); return json(res, 502, { error: 'Could not reach ' + def.name + ': ' + e.message }); }
  if (!upstream.ok) { const e = await upstreamError(upstream); track(false, 0, { input: 0, output: 0 }, e.message); return json(res, 502, { error: def.name + ': ' + e.message }); }

  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
  const send = obj => res.write('data: ' + JSON.stringify(obj) + '\n\n');
  let usage = null, outChars = 0;
  try {
    for await (const line of sseLines(upstream.body)) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      let j; try { j = JSON.parse(data); } catch { continue; }
      let delta = '';
      if (def.kind === 'anthropic') {
        if (j.type === 'content_block_delta' && j.delta && j.delta.text) delta = j.delta.text;
        if (j.type === 'message_start' && j.message && j.message.usage) usage = { ...(usage || {}), input: (j.message.usage.input_tokens || 0) + (j.message.usage.cache_read_input_tokens || 0) };
        if (j.type === 'message_delta' && j.usage) usage = { ...(usage || {}), output: j.usage.output_tokens };
        if (j.type === 'error') throw new Error((j.error && j.error.message) || 'Anthropic stream error');
      } else if (def.kind === 'gemini') {
        delta = ((j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || []).map(p => p.text || '').join('');
        if (j.usageMetadata) usage = { input: j.usageMetadata.promptTokenCount, output: j.usageMetadata.candidatesTokenCount };
      } else {
        delta = (j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content) || '';
        if (j.usage) usage = { input: j.usage.prompt_tokens, output: j.usage.completion_tokens };
        if (j.error) throw new Error(j.error.message || 'Stream error');
      }
      if (delta) { outChars += delta.length; send({ delta }); }
    }
    track(true, outChars, usage);
    const pr = X.price(id, model);
    const u = usage || {}; const inT = u.input ?? Math.ceil(inChars / 4), outT = u.output ?? Math.ceil(outChars / 4);
    send({ done: true, ms: Date.now() - t0, usage: { input: inT, output: outT, estimated: !(usage && usage.input != null && usage.output != null) }, cost: pr ? (inT * pr[0] + outT * pr[1]) / 1e6 : null, model });
  } catch (e) {
    track(false, outChars, usage, ctrl.signal.aborted ? 'stopped' : e.message);
    if (!ctrl.signal.aborted) send({ error: e.message });
  }
  res.end();
}

// ───────────── terminals ─────────────
let ptyLib = null;
for (const name of ['node-pty', '@lydell/node-pty']) { try { ptyLib = require(name); break; } catch {} }
const IS_WIN = process.platform === 'win32';
const HAS_PY = !IS_WIN && (() => { try { require('child_process').execFileSync('python3', ['-c', 'import pty'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const PTY_MODE = ptyLib ? 'native' : HAS_PY ? 'python-pty' : 'pipe';
const X = require('./lib/extras')({ config, save, DATA_DIR, PROVIDERS, providerKey, IS_WIN, upstreamError });
const SUB = require('./lib/subchat')({ X, DATA_DIR, IS_WIN });
const BROWSER = require('./lib/agentbrowser').server({ X, SUB, DATA_DIR });
const CODEFS = require('./lib/codefs')({ dataDir: DATA_DIR, defaultCwd: () => config.settings.defaultCwd }); // the code view (public/code.js)
const SUBA = require('./lib/subagents')({ DATA_DIR, PORT, IS_WIN, X, terms: () => terms, makeTerm: o => makeTerm(o), closeTerm: t => closeTerm(t), broadcast: m => broadcast(m), registrar: BROWSER.registrar,
  callUser: o => CALL().agentCall(o) }); // call_user: an agent phones you in Element or on Discord (lib/call.js)
// the Kite Helper: the chat that rewrites what you want into tasks, starts agents and reports back (lib/helper.js, public/helper.js)
const HELPER = require('./lib/helper')({ DATA_DIR, IS_WIN, X, SUB, SUBA, broadcast: m => broadcast(m), defaultCwd: () => fs.existsSync(config.settings.defaultCwd || '') ? config.settings.defaultCwd : os.homedir(),
  chat: (body, res) => chat(null, res, body), filePath: id => BROWSER.filePath(id), callMe: o => CALL().callMe(o), kite: o => PILOT().start(o) }); // Chat mode answers through the same chat() as the Chat view; "call me" rings (lib/call.js)

// logo: the tool's own icon (public/logos: from powershell.exe, claude.exe, the Codex app, the Gemini mark, and the OpenCode and Aider
// repositories on GitHub); a custom command shows its letter
const PRESETS = [
  { id: 'shell', name: 'Shell', cmd: '', desc: 'Your default system shell', color: '#3A3A3E', glyph: '›_', ...(IS_WIN ? { logo: '/logos/shell.svg' } : {}) },
  { id: 'claude', name: 'Claude Code', cmd: 'claude --permission-mode auto', desc: 'Anthropic’s agentic coding CLI', install: 'npm i -g @anthropic-ai/claude-code', color: '#D97757', glyph: 'C', logo: '/logos/claude.svg' },
  { id: 'codex', name: 'Codex CLI', cmd: 'codex', desc: 'OpenAI agent · sign in with ChatGPT', install: 'npm i -g @openai/codex', color: '#10A37F', glyph: 'O', logo: '/logos/codex.svg' },
  { id: 'gemini', name: 'Gemini CLI', cmd: 'gemini', desc: 'Google’s terminal agent', install: 'npm i -g @google/gemini-cli', color: '#7F9DC0', glyph: 'G', logo: '/logos/gemini.svg' },
  { id: 'aider', name: 'Aider', cmd: 'aider', desc: 'AI pair programming in git', install: 'python -m pip install aider-install && aider-install', color: '#72BC8F', glyph: 'A', logo: '/logos/aider.svg' },
  { id: 'opencode', name: 'OpenCode', cmd: 'opencode', desc: 'Open-source coding agent', install: 'npm i -g opencode-ai', color: '#EAC26B', glyph: 'oc', logo: '/logos/opencode.svg' },
  { id: 'custom', name: 'Custom command', cmd: null, desc: 'Run anything you like', color: '#3A3A3E', glyph: '$' },
];

let _tsk; const TSK = () => _tsk || (_tsk = require('./lib/tasks')({ DATA_DIR, broadcast }));
let _ins; const INS = () => _ins || (_ins = require('./lib/insights')({ accountsView: X.accountsView, usageReport: X.usageReport, terms }));
let _dc; const DC = () => _dc || (_dc = require('./lib/discord')({ config, terms, VERSION, save, encrypt, decrypt, usageToday: () => INS().today(), presetName: id => (allPresets().find(p => p.id === id) || { name: 'Shell' }).name }));
let _vc; const VC = () => _vc || (_vc = require('./lib/voice')({ DATA_DIR, ROOT, broadcast, record: X.record }));
let _md; const MEDIA = () => _md || (_md = require('./lib/media')({ IS_WIN })); // Spotify in the sidebar (public/media.js)
let _na; const NA = () => _na || (_na = require('./lib/neuralagent')()); // ported from NeuralAgent: agent CLI catalog, guard rules (NOTICE)
const TDROP = require('./lib/termdrop')({ terms: () => terms }); // files dropped on a terminal: a temp folder per terminal, gone when it closes (public/termdrop.js)
// calls and "Hey Kite" (lib/call.js, public/call.js): the Helper, spoken; also over Discord with a bot of your own
let _call; const CALL = () => _call || (_call = require('./lib/call')({ DATA_DIR, ROOT, config, save, encrypt, decrypt, VC, HELPER, PILOT: () => PILOT(), broadcast, log: m => console.error(m),
  providers: () => Object.keys(PROVIDERS).filter(id => providerConfigured(id)).map(id => ({ id, name: PROVIDERS[id].name, model: providerView(id).model || '' })) }));
// PC control by voice (lib/pilot.js, public/pilot.js): talk, and Claude works the PC live (fast or work mode, spoken or as text on a card)
let _pilot; const PILOT = () => _pilot || (_pilot = require('./lib/pilot')({ DATA_DIR, IS_WIN, X, SUB, broadcast: m => broadcast(m), call: () => CALL(), log: m => console.error(m) }));
// the phone remote's server half (lib/remote.js, public/remote.js): message ids + acks, activity for "Catch me up", restart, prompt rewrite
const REMOTE = require('./lib/remote')({ ROOT, VERSION, terms: () => terms, broadcast: m => broadcast(m), shutdown: () => shutdown(), chat: (body, res) => chat(null, res, body),
  providers: () => Object.keys(PROVIDERS).filter(id => providerConfigured(id)).map(id => ({ id, name: PROVIDERS[id].name, model: providerView(id).model || '' })) });
// sessions, teammates, skills, memory, routines (lib/sessions.js, lib/team.js)
const SESS = require('./lib/sessions')({ DATA_DIR, X, terms: () => terms });
const TEAM = require('./lib/team')({ DATA_DIR, X, SESS, terms: () => terms, makeTerm: o => makeTerm(o), broadcast: m => broadcast(m), ask: (s, p, o) => REMOTE.ask(s, p, o), defaultCwd: () => fs.existsSync(config.settings.defaultCwd || '') ? config.settings.defaultCwd : os.homedir() });
const allPresets = () => PRESETS;
function defaultShell() {
  if (config.settings.shell) return config.settings.shell;
  if (IS_WIN) return 'powershell.exe';
  return process.env.SHELL || (fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh');
}

const terms = new Map();
// the model Claude Code or Codex runs on (--model), chosen in New terminal; sub-agents get theirs in lib/subagents.js. It goes into a shell command, so only plain names.
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:\-[\]/]{0,79}$/;
const modelFlag = (preset, model) => (preset === 'claude' || preset === 'codex') && MODEL_RE.test(String(model || '')) ? ' --model ' + model : '';
class Term {
  constructor({ preset = 'shell', cmd, cwd, cols = 100, rows = 30, name, injectKeys, tab, accounts, env: extraEnv, restore, own, model, lead }) {
    const p = allPresets().find(x => x.id === preset) || PRESETS[0];
    this.id = crypto.randomBytes(4).toString('hex');
    this.preset = p.id;
    this.name = String(name || (p.id === 'custom' ? (cmd || 'Custom') : p.name)).slice(0, 60);
    this.cmd = (p.id === 'custom' || p.ask || restore || own) ? String(cmd || '').slice(0, 2000) : p.cmd + modelFlag(p.id, model); // own: opened by the server with its own command (sub-agents)
    this.model = (p.id === 'claude' || p.id === 'codex') ? ((this.cmd.match(/\s--model\s+(\S+)/) || [])[1] || '') : '';
    this.tab = X.validTab(tab);
    this.lead = lead && terms.has(lead) ? String(lead) : ''; // a sub-agent: the terminal of the agent that started it (lib/subagents.js); they share its workspace
    this.cwd = cwd && fs.existsSync(cwd) ? cwd : (fs.existsSync(config.settings.defaultCwd) ? config.settings.defaultCwd : os.homedir());
    this.cols = clampInt(cols, 20, 500, 100); this.rows = clampInt(rows, 5, 200, 30);
    this.created = Date.now(); this.status = 'running'; this.exitCode = null; this.buf = restore && restore.buf ? restore.buf : '';
    this.off = this.buf.length; // every character this terminal ever produced: a reconnecting phone continues from its last one (lib/remote.js)

    const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', KITE: '1', KITE_HOME: DATA_DIR, ...SUBA.env(this.id) }; // which terminal an agent's tools run in (lib/subagents.js)
    if (injectKeys ?? config.settings.injectKeys) {
      for (const [id, def] of Object.entries(PROVIDERS)) { const k = def.env && providerKey(id); if (k) env[def.env] = k; }
      if (env.GEMINI_API_KEY) env.GOOGLE_API_KEY = env.GOOGLE_API_KEY || env.GEMINI_API_KEY;
    }
    if (extraEnv && typeof extraEnv === 'object') for (const [k, v] of Object.entries(extraEnv).slice(0, 8)) if (/^[A-Z_][A-Z0-9_]{0,60}$/.test(k) && typeof v === 'string') env[k] = v;
    this.accounts = X.termEnv(env, accounts);
    X.record({ type: 'term', preset: this.preset, name: p.name });
    const shell = defaultShell();
    if (ptyLib) {
      this.mode = 'native';
      this.proc = ptyLib.spawn(shell, [], { name: 'xterm-256color', cols: this.cols, rows: this.rows, cwd: this.cwd, env });
      this.proc.onData(d => this.out(d));
      this.proc.onExit(({ exitCode }) => this.exited(exitCode));
    } else {
      this.mode = HAS_PY ? 'python-pty' : 'pipe';
      const args = HAS_PY ? [path.join(ROOT, 'pty-bridge.py'), shell, '-i'] : [];
      this.proc = spawn(HAS_PY ? 'python3' : shell, args, { cwd: this.cwd, env: { ...env, BF_COLS: String(this.cols), BF_ROWS: String(this.rows) }, windowsHide: true });
      this.proc.stdout.on('data', d => this.out(d.toString('utf8')));
      this.proc.stderr.on('data', d => this.out(d.toString('utf8')));
      this.proc.on('exit', code => this.exited(code));
      this.proc.on('error', e => { this.out('\r\n\x1b[31m' + e.message + '\x1b[0m\r\n'); this.exited(-1); });
      if (!HAS_PY) this.out('\x1b[33m[Kite] Basic pipe mode — run `npm install` to enable full terminals (node-pty).\x1b[0m\r\n');
    }
    const runCmd = restore ? restore.run : this.cmd;
    if (restore) this.out('\r\n\x1b[2m── session restored ' + new Date().toLocaleString() + (restore.run ? ' · resuming: ' + restore.run : (this.cmd ? ' · previous command: ' + this.cmd : '')) + ' ──\x1b[0m\r\n');
    if (runCmd) setTimeout(() => this.write(runCmd + (IS_WIN ? '\r' : '\n')), 450);
  }
  out(d) {
    this.buf += d; this.lastOut = Date.now(); this.off += d.length;
    if (this.buf.length > SCROLLBACK) this.buf = this.buf.slice(-SCROLLBACK);
    REMOTE.activity(this.id, d.length);
    broadcast({ t: 'out', id: this.id, d, o: this.off });
  }
  write(d) {
    if (this.status !== 'running') return;
    if (this.mode === 'pipe' && d === '\r') d = IS_WIN ? '\r\n' : '\n';
    if (this.mode === 'native') this.proc.write(d); else this.proc.stdin.write(d);
  }
  resize(cols, rows) {
    this.cols = clampInt(cols, 20, 500, this.cols); this.rows = clampInt(rows, 5, 200, this.rows);
    if (this.status !== 'running') return;
    try {
      if (this.mode === 'native') this.proc.resize(this.cols, this.rows);
      else if (this.mode === 'python-pty') this.proc.stdin.write('\x1b]BFRESIZE;' + this.cols + ';' + this.rows + '\x07');
    } catch {}
  }
  exited(code) {
    if (this.status === 'exited') return;
    this.status = 'exited'; this.exitCode = code;
    X.record({ type: 'termEnd', preset: this.preset, ms: Date.now() - this.created });
    REMOTE.exited(this.id, code);
    broadcast({ t: 'exit', id: this.id, code });
  }
  kill() {
    try { this.mode === 'native' ? this.proc.kill() : this.proc.kill('SIGHUP'); } catch {}
    setTimeout(() => { try { if (this.status === 'running') this.proc.kill('SIGKILL'); } catch {} }, 1500);
  }
  meta() { return { id: this.id, name: this.name, preset: this.preset, tab: this.tab, accounts: Object.fromEntries(Object.entries(this.accounts || {}).map(([k, v]) => [k, X.accountLabel(k, v)])), cwd: this.cwd, status: this.status, exitCode: this.exitCode, created: this.created, mode: this.mode, cols: this.cols, rows: this.rows, model: this.model || undefined, lead: this.lead || undefined, off: this.off }; }
}
function clampInt(v, min, max, dflt) { v = parseInt(v, 10); return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : dflt; }

// ───────────── websocket hub ─────────────
const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
function broadcast(msg) {
  const s = JSON.stringify(msg);
  for (const c of wss.clients) if (c.readyState === 1) c.send(s);
}
function clientsInfo() {
  const list = [];
  for (const c of wss.clients) if (c.readyState === 1 && c.bfSession) list.push(c.bfSession.id);
  return list;
}
wss.on('connection', (ws, req, session) => {
  ws.bfSession = session;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  // a reconnect says how far it got per terminal (?since={id:offset}): it gets only what it missed, if that is still in the buffer
  let since = {}; try { since = JSON.parse(new URL(req.url, 'http://x').searchParams.get('since') || '{}') || {}; } catch {}
  const delta = [...terms.values()].filter(t => typeof since[t.id] === 'number' && since[t.id] <= t.off && since[t.id] >= t.off - t.buf.length).map(t => t.id);
  ws.send(JSON.stringify({ t: 'hello', terms: [...terms.values()].map(t => t.meta()), tabs: X.tabsView(), accounts: X.accountsView(), ptyMode: PTY_MODE, delta }));
  for (const t of terms.values()) {
    if (delta.includes(t.id)) { const n = t.off - since[t.id]; if (n > 0) ws.send(JSON.stringify({ t: 'replay', id: t.id, d: t.buf.slice(t.buf.length - n), o: t.off, delta: true })); }
    else if (t.buf) ws.send(JSON.stringify({ t: 'replay', id: t.id, d: t.buf, o: t.off }));
  }
  broadcast({ t: 'presence', online: clientsInfo() });
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!config.sessions[session.key]) return ws.close(4001, 'Session revoked');
    const t = m.id && terms.get(m.id);
    if (typeof m.t === 'string' && (m.t.startsWith('tab-') || m.t === 'move')) {
      const why = m.t === 'move' && t ? SUBA.moveCheck(t, m.tab) : ''; // a lead and its sub-agents keep a workspace to themselves
      if (why) return ws.send(JSON.stringify({ t: 'error', error: why }));
      const from = t && t.tab, r = X.tabMessage(m, terms, broadcast, closeTerm);
      if (m.t === 'move' && t && t.tab !== from) SUBA.moveTeam(t, from); // its sub-agents go along
      if (r) ws.send(JSON.stringify(r));
      return;
    }
    switch (m.t) {
      case 'create': {
        if (terms.size >= 24) return ws.send(JSON.stringify({ t: 'error', error: 'Terminal limit reached (24)' }));
        const team = SUBA.teamOf(X.validTab(m.tab));
        if (team) { // that workspace belongs to an agent and its sub-agents: the new terminal gets a workspace of its own (one for all of a "Count: 3" launch)
          const re = ws.bfReroute;
          try { m.tab = re && re.from === team.tab && Date.now() - re.at < 15000 && X.validTab(re.to) === re.to && !SUBA.teamOf(re.to) ? re.to : X.addTab('', broadcast); }
          catch (e) { return ws.send(JSON.stringify({ t: 'error', error: e.message })); }
          if (!re || re.to !== m.tab) ws.send(JSON.stringify({ t: 'notice', text: '“' + team.name + '” works there with its sub-agents, so the new terminal opened in a new workspace.' }));
          ws.bfReroute = { from: team.tab, to: m.tab, at: Date.now() };
        }
        const term = new Term({ ...m, restore: undefined, lead: undefined }); // only lib/subagents.js makes sub-agents
        terms.set(term.id, term);
        broadcast({ t: 'created', meta: term.meta(), req: m.req || null });
        break;
      }
      case 'input': if (m.mid) REMOTE.input(t, m, ws); else if (t && typeof m.d === 'string') t.write(m.d); break; // with an id: written once, acked (lib/remote.js)
      case 'resize': if (t) t.resize(m.cols, m.rows); break;
      case 'rename': if (t) { t.name = String(m.name || t.name).slice(0, 60); broadcast({ t: 'renamed', id: t.id, name: t.name }); } break;
      case 'kill': if (t) t.kill(); break;
      case 'close': if (t) closeTerm(t); break;
      case 'restart': if (t) restartTerm(t, m.req, m.accounts); break;
      case 'ping': ws.send(JSON.stringify({ t: 'pong', at: m.at })); break;
    }
  });
  ws.on('close', () => broadcast({ t: 'presence', online: clientsInfo() }));
});
function closeTerm(t) { if (t.status === 'running') t.kill(); terms.delete(t.id); TDROP.remove(t.id); broadcast({ t: 'closed', id: t.id }); }
// a terminal opened by the server itself (sub-agents, lib/subagents.js)
function makeTerm(opts) {
  if (terms.size >= 24) throw new Error('Terminal limit reached (24)');
  const term = new Term({ ...opts, restore: undefined });
  terms.set(term.id, term);
  broadcast({ t: 'created', meta: term.meta(), req: null });
  return term;
}
function restartTerm(t, req, accounts) {
  const n = new Term({ preset: t.preset, cmd: t.cmd, cwd: t.cwd, cols: t.cols, rows: t.rows, name: t.name, tab: t.tab, accounts, model: t.model, lead: t.lead });
  n.name = t.name;
  for (const x of terms.values()) if (x.lead === t.id) x.lead = n.id; // a restarted lead keeps its sub-agents
  SUBA.relead(t.id, n.id);
  TDROP.moved(t.id, n.id); // dropped files stay with the restarted agent
  if (t.status === 'running') t.kill();
  const order = [...terms.entries()]; terms.clear();
  for (const [k, v] of order) { if (k === t.id) terms.set(n.id, n); else terms.set(k, v); }
  broadcast({ t: 'replaced', old: t.id, meta: n.meta(), req: req || null });
  return n;
}
setInterval(() => { for (const c of wss.clients) { if (!c.isAlive) { c.terminate(); continue; } c.isAlive = false; c.ping(); } }, 30000).unref();

// ───────────── http ─────────────
function json(res, code, obj, headers = {}) {
  if (res.headersSent) return;
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 16 << 20) { reject(new Error('Payload too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new Error('Invalid JSON')); } });
    req.on('error', reject);
  });
}
function lanUrls() {
  const urls = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) urls.push({ iface: name, url: 'http://' + a.address + ':' + PORT });
  }
  return urls;
}

async function api(req, res, u) {
  const p = u.pathname, m = req.method;
  if (m !== 'GET' && !(req.headers['content-type'] || '').includes('application/json')) return json(res, 415, { error: 'JSON body required' });
  if (!AUTH.csrfOk(req)) return json(res, 403, { error: 'Cross-site request refused' }); // CSRF: only Kite's own pages may change things
  const ip = clientIp(req);
  if (!AUTH.limit('api', ip, 1200, 60_000)) return json(res, 429, { error: 'Too many requests' }, { 'retry-after': '60' });

  if (p === '/api/state' && m === 'GET') {
    const s = sessionFrom(req);
    return json(res, 200, { authed: !!s, auth: AUTH.view(), version: VERSION, build: webBuild(), ptyMode: PTY_MODE, platform: process.platform, hostname: os.hostname(), device: s ? s.device : null, account: s ? s.account || null : null });
  }

  const s = sessionFrom(req);
  if (!s) {
    if (!AUTH.limit('unauth', ip, 120, 600_000)) return json(res, 429, { error: 'Too many requests' }, { 'retry-after': '600' });
    return json(res, 401, { error: 'Not signed in' });
  }
  const body = m === 'GET' ? {} : await readBody(req); // read only for signed-in callers

  if (p === '/api/logout' && m === 'POST') {
    delete config.sessions[s.key]; save();
    for (const c of wss.clients) if (c.bfSession && c.bfSession.key === s.key) c.close(4001, 'Signed out');
    return json(res, 200, { ok: true }, { 'set-cookie': AUTH.clearSessionCookie(req) });
  }
  if (p === '/api/media' || p === '/api/media/art') return MEDIA().api(req, res, u, body, json);
  if (p === '/api/providers' && m === 'GET') return json(res, 200, { providers: Object.keys(PROVIDERS).map(providerView) });
  let mm = p.match(/^\/api\/providers\/([a-z0-9_-]+)(?:\/(test|models|switch|forget))?$/);
  if (mm) {
    const id = mm[1], action = mm[2];
    if (!PROVIDERS[id]) return json(res, 404, { error: 'Unknown provider' });
    if (!action && m === 'PUT') {
      const cur = config.providers[id] || {};
      config.providers[id] = cur; keyring(id);
      if (typeof body.apiKey === 'string' && body.apiKey.trim()) {
        const enc = encrypt(body.apiKey.trim());
        const label = String(body.label || '').trim().slice(0, 40);
        let entry = body.newAccount ? null : cur.keyring.find(k => k.id === cur.active);
        if (!entry) { entry = { id: crypto.randomBytes(3).toString('hex'), label: label || (cur.keyring.length ? 'Account ' + (cur.keyring.length + 1) : 'Main') }; cur.keyring.push(entry); }
        else if (label) entry.label = label;
        entry.key = enc; cur.key = enc; cur.active = entry.id; cur.lastTest = null;
      }
      if (typeof body.baseUrl === 'string') {
        const b = body.baseUrl.trim();
        if (b && !/^https?:\/\//i.test(b)) return json(res, 400, { error: 'Endpoint must start with http:// or https://' });
        cur.baseUrl = b;
      }
      if (typeof body.model === 'string') cur.model = body.model.trim();
      cur.enabled = true;
      config.providers[id] = cur; save();
      return json(res, 200, { provider: providerView(id) });
    }
    if (!action && m === 'DELETE') { delete config.providers[id]; save(); return json(res, 200, { provider: providerView(id) }); }
    if (action === 'switch' && m === 'POST') {
      const kr = keyring(id), k = kr.find(x => x.id === body.account);
      if (!k) return json(res, 404, { error: 'Account not found' });
      config.providers[id].key = k.key; config.providers[id].active = k.id; config.providers[id].lastTest = null; save();
      broadcast({ t: 'providers' });
      return json(res, 200, { provider: providerView(id) });
    }
    if (action === 'forget' && m === 'POST') {
      const c = config.providers[id]; if (!c) return json(res, 404, { error: 'Not connected' });
      const kr = keyring(id);
      c.keyring = kr.filter(x => x.id !== body.account);
      if (c.active === body.account) { const n = c.keyring[0]; c.key = n ? n.key : undefined; c.active = n ? n.id : null; }
      if (!c.keyring.length && !PROVIDERS[id].noKey && id !== 'custom') delete config.providers[id];
      save(); return json(res, 200, { provider: providerView(id) });
    }
    if (action === 'models' && m === 'GET') {
      try {
        const models = await fetchModels(id);
        if (config.providers[id]) { config.providers[id].models = models.slice(0, 400); save(); }
        return json(res, 200, { models });
      } catch (e) { return json(res, 502, { error: e.message }); }
    }
    if (action === 'test' && m === 'POST') {
      const t0 = Date.now();
      let result;
      try { const models = await fetchModels(id); result = { ok: true, ms: Date.now() - t0, count: models.length, at: Date.now() }; if (config.providers[id]) config.providers[id].models = models.slice(0, 400); }
      catch (e) { result = { ok: false, error: e.message, at: Date.now() }; }
      if (config.providers[id]) { config.providers[id].lastTest = result; save(); }
      return json(res, 200, result);
    }
  }
  if (p === '/api/chat' && m === 'POST') return chat(req, res, body);
  if (p === '/api/presets' && m === 'GET') return json(res, 200, { presets: allPresets(), ptyMode: PTY_MODE, shell: defaultShell() });
  if (p === '/api/remote' && m === 'GET') {
    const { token, expires } = newPairToken();
    const lan = (AUTH.PUBLIC_URL ? [{ iface: 'public', url: AUTH.publicOrigin }] : []).concat(lanUrls()); // the public address first (KITE_PUBLIC_URL)
    return json(res, 200, { token, expires, port: PORT, listening: HOST, remoteEnabled: !!AUTH.PUBLIC_URL || (HOST !== '127.0.0.1' && HOST !== 'localhost'), urls: lan.map(l => ({ ...l, pair: l.url + '/pair?t=' + token })) });
  }
  if (p === '/api/devices' && m === 'GET') {
    const online = new Set(clientsInfo());
    return json(res, 200, { devices: Object.entries(config.sessions).map(([k, v]) => ({ ...v, current: k === s.key, online: online.has(v.id) })).sort((a, b) => b.lastSeen - a.lastSeen) });
  }
  mm = p.match(/^\/api\/devices\/([a-f0-9]+)$/);
  if (mm && m === 'DELETE') {
    const entry = Object.entries(config.sessions).find(([, v]) => v.id === mm[1]);
    if (!entry) return json(res, 404, { error: 'Device not found' });
    delete config.sessions[entry[0]]; save();
    for (const c of wss.clients) if (c.bfSession && c.bfSession.key === entry[0]) c.close(4001, 'Session revoked');
    return json(res, 200, { ok: true });
  }
  if (p === '/api/discord' && m === 'GET') return json(res, 200, DC().status());
  if (p === '/api/discord/preview' && m === 'POST') return json(res, 200, DC().preview(body && body.card)); // the card for these options, sent or not
  if (p === '/api/discord/voice' && m === 'POST') { // mute control: Discord asks in its own window, so this can take a while
    const sec = typeof body.secret === 'string' ? body.secret.trim() : '';
    if (sec && !/^[\w-]{16,80}$/.test(sec)) return json(res, 400, { error: 'That does not look like a Client Secret' });
    try { await DC().connectVoice(sec); return json(res, 200, DC().voiceView()); } catch (e) { return json(res, 400, { error: e.message }); }
  }
  if (p === '/api/discord/voice' && m === 'DELETE') { DC().forgetVoice(); return json(res, 200, DC().voiceView()); }
  if (p === '/api/discord/mute' && m === 'POST') { try { return json(res, 200, await DC().mute(body)); } catch (e) { return json(res, 400, { error: e.message }); } }
  if (p === '/api/settings' && m === 'GET') return json(res, 200, { settings: config.settings, ptyMode: PTY_MODE, shell: defaultShell(), dataDir: DATA_DIR });
  if (p === '/api/settings' && m === 'PUT') {
    if (typeof body.injectKeys === 'boolean') config.settings.injectKeys = body.injectKeys;
    if (typeof body.defaultCwd === 'string') {
      if (body.defaultCwd && !fs.existsSync(body.defaultCwd)) return json(res, 400, { error: 'That folder does not exist on this computer' });
      config.settings.defaultCwd = body.defaultCwd || os.homedir();
    }
    if (typeof body.shell === 'string') config.settings.shell = body.shell.trim();
    if (typeof body.restoreSessions === 'boolean') config.settings.restoreSessions = body.restoreSessions;
    if (typeof body.confirmClose === 'boolean') config.settings.confirmClose = body.confirmClose;
    if (typeof body.voiceAutoSend === 'boolean') config.settings.voiceAutoSend = body.voiceAutoSend;
    if (typeof body.notifyDone === 'boolean') config.settings.notifyDone = body.notifyDone;
    if (typeof body.discordPresence === 'boolean') config.settings.discordPresence = body.discordPresence;
    if (typeof body.discordShowAgents === 'boolean') config.settings.discordShowAgents = body.discordShowAgents;
    if (typeof body.discordClientId === 'string' && /^\d{0,22}$/.test(body.discordClientId.trim())) config.settings.discordClientId = body.discordClientId.trim();
    if (body.discordCard && typeof body.discordCard === 'object') config.settings.discordCard = DC().cleanCard(body.discordCard);
    if ('discordPresence' in body || 'discordClientId' in body || 'discordShowAgents' in body) DC().reconfigure(); else if (body.discordCard) DC().poke();
    if (typeof body.voiceHotkey === 'string' && /^[A-Za-z0-9+ ]{1,30}$/.test(body.voiceHotkey)) config.settings.voiceHotkey = body.voiceHotkey;
    save();
    return json(res, 200, { settings: config.settings, shell: defaultShell() });
  }
  if (p === '/api/signout-others' && m === 'POST') { // what "change password" used to do: every other device is signed out
    for (const k of Object.keys(config.sessions)) if (k !== s.key) delete config.sessions[k];
    save();
    for (const c of wss.clients) if (!c.bfSession || c.bfSession.key !== s.key) c.close(4001, 'Signed out');
    return json(res, 200, { ok: true });
  }
  const hooks = {
    broadcast,
    presetsChanged: () => broadcast({ t: 'presets', presets: allPresets() }),
    restartWhere: fn => { let n = 0; for (const t of [...terms.values()]) if (fn(t)) { restartTerm(t); n++; } return n; },
  };
  if (/^\/api\/(tasks|snippets)(\/|$)/.test(p) && TSK().api(req, res, p, m, body, json) !== false) return;
  if (/^\/api\/(voice|transcribe)(\/|$)/.test(p) && await VC().api(req, res, p, m, body, json) !== false) return;
  if (p === '/api/insights' && m === 'GET') { const plan = new URL(req.url, 'http://x').searchParams.get('plan') || 'pro'; return json(res, 200, await INS().report(plan)); }
  if (p.startsWith('/api/agent-browser') && await BROWSER.api(req, res, p, m, body, json)) return;
  if (p.startsWith('/api/fs/') && await CODEFS.api(req, res, p, m, body, json) !== false) return;
  if (p.startsWith('/api/subagents') && await SUBA.api(req, res, p, m, body, json)) return;
  if (p.startsWith('/api/helper') && await HELPER.api(req, res, p, m, body, json)) return;
  if (p.startsWith('/api/pilot') && await PILOT().api(req, res, p, m, body, json)) return;
  if (p.startsWith('/api/call') && await CALL().api(req, res, p, m, body, json)) return;
  if ((p.startsWith('/api/remote/') || p.startsWith('/api/dictate/')) && await REMOTE.api(req, res, p, m, body, json)) return;
  if (p.startsWith('/api/sessions') && await SESS.api(req, res, p, m, body, json, { makeTerm: o => makeTerm(o) })) return;
  if (p.startsWith('/api/team') && await TEAM.api(req, res, p, m, body, json)) return;
  if (p === '/api/term-drop' && await TDROP.api(req, res, p, m, body, json)) return;
  if (p.startsWith('/api/neuralagent/') && await NA().api(req, res, p, m, body, json)) return; // agent CLI catalog + guard rules from NeuralAgent (lib/neuralagent, NOTICE)
  if (await X.api(req, res, p, m, body, s, json, hooks)) return;
  return json(res, 404, { error: 'Not found' });
}

function pair(req, res, u) {
  if (!AUTH.limit('auth', clientIp(req), 40, 600_000)) { res.writeHead(429, { 'content-type': 'text/plain', 'retry-after': '600' }); return res.end('Too many attempts'); }
  const t = u.searchParams.get('t') || '';
  const k = sha256(t);
  const exp = pairTokens.get(k);
  if (!exp || exp < Date.now()) {
    res.writeHead(410, { 'content-type': 'text/html; charset=utf-8' });
    return res.end('<meta name=viewport content="width=device-width"><body style="font:16px system-ui;background:#0B0C10;color:#fff;display:grid;place-items:center;height:90vh;text-align:center"><div><h2>Pairing link expired</h2><p style="opacity:.65">Generate a new QR code in Kite → Remote.</p></div>');
  }
  pairTokens.delete(k);
  res.writeHead(302, { location: '/', 'cache-control': 'no-store', 'set-cookie': sessionCookie(req, createSession(req, 'paired')) });
  res.end();
}

const MIME = { '.ico': 'image/x-icon', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const VENDOR = {
  'xterm.js': ['@xterm/xterm/lib/xterm.js'], 'xterm.css': ['@xterm/xterm/css/xterm.css'],
  'addon-fit.js': ['@xterm/addon-fit/lib/addon-fit.js'], 'addon-web-links.js': ['@xterm/addon-web-links/lib/addon-web-links.js'],
  'qrcode.js': ['qrcode-generator/qrcode.js'],
};
// which version of the web app is on disk: the newest page file. Files are copied in while the server runs, so it is looked up again (at most every 3 s).
let _build = { at: 0, v: '' };
function webBuild() {
  if (Date.now() - _build.at < 3000) return _build.v;
  let t = 0;
  try { for (const f of fs.readdirSync(PUB)) if (/\.(js|css|html)$/.test(f)) t = Math.max(t, fs.statSync(path.join(PUB, f)).mtimeMs); } catch {}
  _build = { at: Date.now(), v: VERSION + '-' + Math.floor(t / 1000).toString(36) };
  return _build.v;
}
// Page files: an ETag from size + mtime, so a reload (no-cache = ask again every time) gets a 304 instead of the whole file again,
// and text gzipped (the page is ~1.4 MB of scripts and styles, ~0.3 MB zipped; it matters for the phone over a tunnel or Wi-Fi).
// The zipped copy is kept per file until the file changes.
const zlib = require('zlib');
const _gz = new Map();
function serveFile(res, file, cache, req) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Not found'); }
    const type = MIME[path.extname(file)] || 'application/octet-stream';
    const etag = 'W/"' + st.size.toString(36) + '-' + Math.floor(st.mtimeMs).toString(36) + '"';
    const head = { 'content-type': type, 'cache-control': cache, etag, vary: 'accept-encoding' };
    if (req && req.headers['if-none-match'] === etag) { res.writeHead(304, head); return res.end(); }
    fs.readFile(file, (err2, data) => {
      if (err2) { res.writeHead(404); return res.end('Not found'); }
      const zip = req && /\bgzip\b/.test(req.headers['accept-encoding'] || '') && data.length > 1024 && /^(text\/|application\/(json|manifest\+json)|image\/svg)/.test(type);
      if (!zip) { res.writeHead(200, head); return res.end(data); }
      const hit = _gz.get(file);
      if (hit && hit.etag === etag) { res.writeHead(200, { ...head, 'content-encoding': 'gzip' }); return res.end(hit.gz); }
      zlib.gzip(data, { level: 6 }, (err3, gz) => {
        if (err3) { res.writeHead(200, head); return res.end(data); }
        if (_gz.size > 400) _gz.clear(); // Monaco has a few hundred files; never more than that in memory
        _gz.set(file, { etag, gz });
        res.writeHead(200, { ...head, 'content-encoding': 'gzip' }); res.end(gz);
      });
    });
  });
}
// A request that cannot be read (a broken %-code, a URL that is none) gets a 400. Without this the exception left the request
// handler and stopped the whole server, with every terminal in it: one request from anyone on the network, no sign-in needed.
function handle(req, res) {
  try { return route(req, res); }
  catch (e) { try { if (!res.headersSent) res.writeHead(e instanceof URIError || e.code === 'ERR_INVALID_URL' ? 400 : 500, { 'content-type': 'text/plain' }); res.end(); } catch {} }
}
function route(req, res) {
  const u = new URL(req.url, 'http://local');
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('x-frame-options', 'DENY');
  AUTH.securityHeaders(req, res); // HSTS over https
  if (AUTH.cors(req, res)) return; // preflights; closed unless KITE_CORS_ORIGINS names the origin
  if (u.pathname.startsWith('/auth/')) return AUTH.handle(req, res, u, { pairLink: () => (AUTH.publicOrigin || 'http://localhost:' + PORT) + '/pair?t=' + newPairToken().token })
    .catch(e => { console.error('auth:', e.message); if (!res.headersSent) { res.writeHead(500); res.end(); } });
  if (u.pathname.startsWith('/api/')) return api(req, res, u).catch(e => json(res, 500, { error: e.message }));
  if (u.pathname.startsWith('/agent-api/') && AUTH.proxied(req)) return json(res, 404, { error: 'Not found' }); // the agents' API never through a proxy or tunnel
  if (u.pathname.startsWith('/agent-api/')) return SUBA.agentApi(req, res, u.pathname, json).catch(e => json(res, 500, { error: e.message })); // agents' own calls (lib/agents-mcp.js), with their token
  if (u.pathname === '/pair') return pair(req, res, u);
  if (u.pathname.startsWith('/vendor/monaco/vs/')) { // the editor of the code view (VS Code's), loaded only when that view opens
    const base = path.join(ROOT, 'node_modules', 'monaco-editor', 'min', 'vs'); // the package does not export its package.json, so no require.resolve
    const file = path.normalize(path.join(base, decodeURIComponent(u.pathname.slice(18))));
    if (!file.startsWith(base + path.sep)) { res.writeHead(403); return res.end(); }
    return serveFile(res, file, 'public, max-age=604800', req);
  }
  if (u.pathname.startsWith('/vendor/')) {
    const rel = VENDOR[u.pathname.slice(8)];
    if (rel) for (const r of rel) { try { return serveFile(res, require.resolve(r, { paths: [ROOT] }), 'public, max-age=86400', req); } catch {} }
    res.writeHead(404); return res.end('vendor asset not installed');
  }
  let rel = decodeURIComponent(u.pathname);
  if (rel === '/' || rel === '/boot') rel = '/index.html'; // /boot: an old link to the start animation (removed), now just the app
  const file = path.normalize(path.join(PUB, rel));
  if (!file.startsWith(PUB + path.sep) || rel.includes('\0')) { res.writeHead(403); return res.end(); } // with the separator: "/../public-old/x" is not inside public
  serveFile(res, file, 'no-cache', req);
}

const server = http.createServer(handle);
server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => {}); // a client that hangs up mid-handshake must not be an unhandled error
  let u; try { u = new URL(req.url, 'http://local'); } catch { socket.write('HTTP/1.1 400 Bad Request\r\n\r\n'); return socket.destroy(); }
  const origin = req.headers.origin;
  const s = sessionFrom(req);
  let originOk = true;
  originOk = AUTH.originAllowed(req, origin); // the same host, or KITE_PUBLIC_URL behind a proxy
  if (u.pathname === '/ws/browser' && s && originOk) return BROWSER.upgrade(req, socket, head); // live view of the agent browser
  if (u.pathname === '/ws/call' && s && originOk) return CALL().upgrade(req, socket, head); // the microphone of a call and of "Hey Kite"
  if (u.pathname !== '/ws' || !s || !originOk) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); return socket.destroy(); }
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req, s));
});

// ───────────── sessions stay open: snapshot + restore ─────────────
let restored = false;
function restoreSessions() {
  if (restored) return; restored = true;
  if (!config.settings.restoreSessions) return;
  const ids = new Map(), leads = []; // the terminals get new ids: sub-agents find their lead again through these
  for (const r of X.restoreList.slice(0, 24)) {
    try {
      const t = new Term({ preset: r.preset, cmd: r.cmd, cwd: r.cwd, cols: r.cols, rows: r.rows, name: r.name, tab: r.tab, accounts: r.accounts, restore: { buf: r.buf || '', run: X.resumeCommand(r) } });
      t.name = String(r.name || t.name).slice(0, 60);
      terms.set(t.id, t);
      if (r.id) ids.set(r.id, t.id); if (r.lead) leads.push([t, r.lead]);
    } catch (e) { console.error('Restore failed:', e.message); }
  }
  for (const [t, old] of leads) { const l = ids.get(old); if (l && terms.has(l) && terms.get(l).tab === t.tab) t.lead = l; }
  if (X.restoreList.length) console.log('  Restored ' + terms.size + ' terminal session(s).');
}
const snapTimer = setInterval(() => X.snapshot(terms), 10000); snapTimer.unref();
function shutdown() { try { _pilot && _pilot.shutdown(); } catch {} try { _dc && _dc.stop(); } catch {} try { _call && _call.stop(); } catch {} try { _vc && _vc.stop(); } catch {} X.snapshot(terms); X.flushUsage(); for (const t of terms.values()) t.kill(); save(); }
function listen(port = PORT, host = HOST, cb) {
  restoreSessions();
  // started by a restart from the phone (lib/remote.js): the old server is still letting go of the port
  if (process.env.KITE_WAIT_PORT) { let tries = 0; server.on('error', e => { if (e.code === 'EADDRINUSE' && ++tries < 80) return setTimeout(() => server.listen(port, host), 250); console.error(e.message); process.exit(1); }); }
  REMOTE.adopt(() => { shutdown(); process.exit(0); });
  return server.listen(port, host, cb);
}
server.on('listening', () => { try { DC().start(); } catch (e) { console.error('discord init:', e.message); } try { CALL(); } catch (e) { console.error('call init:', e.message); } if (require.main === module && IS_WIN) try { PILOT(); } catch (e) { console.error('pilot init:', e.message); } }); // Kite's keys work as soon as Kite runs

if (require.main === module) {
  listen(PORT, HOST, () => {
    console.log('\n  \x1b[1mKite ' + VERSION + '\x1b[0m  ·  terminals: ' + PTY_MODE + '\n');
    console.log('  Local:   \x1b[36mhttp://localhost:' + PORT + '\x1b[0m');
    if (HOST !== '127.0.0.1') for (const l of lanUrls()) console.log('  Network: \x1b[36m' + l.url + '\x1b[0m  (' + l.iface + ')');
    console.log('  Data:    ' + DATA_DIR + '\n');
    AUTH.describe(); console.log('');
    setTimeout(() => { BROWSER.registrar.fromChorus().catch(e => console.error('MCP names:', e.message)); }, 6000).unref(); // the agents' tools under their new names, once
    // The speech model is fetched if it is not here yet, but loaded only when someone speaks (1.6 s, then it stays a few minutes,
    // lib/voice.js): held all day it cost up to 1 GB of memory. KITE_VOICE_PRELOAD=1 loads it at the start as before.
    if (process.env.KITE_VOICE_PRELOAD === '1') VC().warm(); else if (process.env.KITE_VOICE_PRELOAD !== '0') VC().prepare();
  });
  const stop = () => { shutdown(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop); if (!IS_WIN) process.on('SIGHUP', stop);
}
module.exports = { server, listen, shutdown, restoreSessions, terms, PROVIDERS, PRESETS };
