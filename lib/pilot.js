'use strict';
/* PC control by voice: talk to Kite, and Claude works your PC live. It sees the screen, moves the real pointer, types, and talks back (or only writes
   in a card at the top of the screen). Two modes: Fast (games, quick jobs: Haiku, low effort, quick hands, small JPEG screenshots,
   several steps per call) and Work (careful: Sonnet, every step checked).

     you speak ─► the call (lib/call.js: VAD, Parakeet) ─► say() ─► one Claude Code process that stays open (stream-json in and out),
                  with only the kite-computer tools (lib/computer-mcp.js, KITE_PILOT=fast|work)
     its words ─► taps (lib/call.js speaks them, sentence by sentence, or only shows them) and the Kite card (lib/computer.cs)

   Speed: the process is started once (Kite on) and kept, so a command costs one model turn, not a new process; what you say while
   it works cuts the running turn off (control_request interrupt) and goes first. The yes: when Kite starts, the window from
   lib/computer.cs asks you once (only a real click counts); it ends with Esc, Kite off (Ctrl+Alt+Space) or hanging up.
   Keys (lib/computer.cs, left Alt only, never AltGr): Ctrl+Alt+Space on/off, Ctrl+Alt+M Fast/Work, Ctrl+Alt+V Voice/Text.
   Settings: <DATA_DIR>/pilot/settings.json. Pages: {t:'pilot'} over the websocket; /api/pilot. */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { spawn, execFile } = require('child_process');

const MODELS = [['claude-haiku-5-5', 'Haiku 5.5'], ['claude-sonnet-5-5', 'Sonnet 5.5'], ['claude-opus-5-5', 'Opus 5.5']];
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:\-[\]/]{0,119}$/;
const DEF = { mode: 'fast', voice: true, hotkeys: true, fastModel: 'claude-haiku-5-5', workModel: 'claude-sonnet-5-5' };
const KEY = 'pilot'; // KITE_TERM of its Claude: the host's yes belongs to 'term:pilot'
const IDLE_KILL = 15 * 60000; // Kite off this long: its Claude process goes (the next start is a new conversation)

// what it is doing, for the card and the call page
const STEP = {
  request_control: () => 'Getting control', screenshot: () => 'Looking', click: i => (Number(i.clicks) === 2 ? 'Double-clicking' : i.button === 'right' ? 'Right-clicking' : 'Clicking'),
  move_mouse: () => 'Pointing', drag: () => 'Dragging', scroll: () => 'Scrolling', type_text: i => 'Typing “' + cut(i.text, 28) + '”', press_keys: i => 'Pressing ' + cut(i.keys, 24),
  wait: () => 'Waiting', hold_keys: i => 'Holding ' + cut(i.keys, 16), actions: i => (Array.isArray(i.steps) ? i.steps.length + ' steps' : 'Steps'), release_control: () => 'Letting go',
};
function cut(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
// what is said by voice that only switches Kite (no model turn)
const SWITCH = [
  [/^(?:(?:switch|change|go|turn)(?: (?:on|to|in(?:to)?))?|use|wechsel\w*(?: (?:in|zu|auf) (?:den )?)?|schalt\w*(?: (?:in|auf) (?:den )?)?)? ?(?:the )?(?:fast|speed|game|gaming|quick|schnell\w*|spiel|game)[- ]?(?:mode|modus)?(?: (?:on|an|ein|please|bitte))?[.!]*$/i, { mode: 'fast' }],
  [/^(?:(?:switch|change|go|turn)(?: (?:on|to|in(?:to)?))?|use|wechsel\w*(?: (?:in|zu|auf) (?:den )?)?|schalt\w*(?: (?:in|auf) (?:den )?)?)? ?(?:the )?(?:work|normal|careful|arbeits?|genau\w*|normal\w*)[- ]?(?:mode|modus)?(?: (?:on|an|ein|please|bitte))?[.!]*$/i, { mode: 'work' }],
  [/^(?:(?:text|write|captions?) only|only (?:text|write|captions?)|nur (?:noch )?(?:text|schreiben|schriftlich)|(?:be quiet|stop talking|don'?t talk|sei (?:still|leise)|nicht (?:mehr )?(?:reden|sprechen))(?: please| bitte)?|(?:voice|stimme|ton) (?:off|aus))[.!]*$/i, { voice: false }],
  [/^(?:(?:talk|speak) (?:to me|again|back)|(?:voice|stimme|ton) (?:on|an)|sprich (?:wieder )?(?:mit mir)?|rede (?:wieder )?(?:mit mir)?)(?: please| bitte)?[.!]*$/i, { voice: true }],
];

// "kontrolliere meinen PC", "PC control", "take over my PC, open Spotify": it starts (lib/helper.js say()), no model turn.
// Returns { first: what to do right away, lang } or null. Only when the message starts with it. "Kite" alone is just the app's name
// ("Kite, how are the agents?" is for the Helper); "start Kite" and "Kite mode" still count, from when this was called Kite.
const PILOT_RE = new RegExp('^(?:(?:bitte|please|ok(?:ay)?|hey(?: kite)?|kite)[,\\s]+)*(?:' + [
  '(?:kontrollier\\w*|steuer\\w*|übernimm|uebernimm|bedien\\w*|übernehm\\w*)(?:\\s+(?:jetzt|bitte|mal))*\\s+(?:mein\\w*|den|die|meine)\\s+(?:pc|computer|rechner|laptop|bildschirm|maus)',
  '(?:übernimm|uebernimm)(?:\\s+(?:jetzt|bitte|mal|du))*',
  '(?:take\\s+(?:over|control)|control|drive|use)(?:\\s+(?:of\\s+)?my\\s+(?:pc|computer|laptop|screen|mouse))',
  'take\\s+over',
  '(?:start\\w*|öffne|oeffne|open|launch|turn\\s+on|mach|switch\\s+on)\\s+(?:kite|(?:the\\s+|die\\s+)?pc[ -]?(?:control|steuerung))(?:\\s+(?:an|on|ein|mode|modus|bitte|please))*',
  '(?:kite\\s+(?:an|on|ein|starten|start|mode|modus)|pc[ -]?(?:control|steuerung))(?:\\s+(?:an|on|ein|starten|start|mode|modus|bitte|please))*',
].join('|') + ')\\s*[.!]?\\s*(?:(?:,|;|:|\\s-\\s|\\bund\\b|\\band\\b|\\bthen\\b|\\bdann\\b)\\s*(?:(?:dann|then|bitte|please)\\s+)?(.*))?$', 'i');
function wantsPilot(text) {
  const t = String(text || '').trim().replace(/[.!?]+$/, '');
  if (!t || t.length > 600) return null;
  const m = t.match(PILOT_RE); if (!m) return null;
  const de = /[äöüß]|\b(mein\w*|kontroll\w*|steuer\w*|übernimm|starte|öffne|mach|und|dann|bitte)\b/i.test(t);
  return { first: String(m[1] || '').trim(), lang: de ? 'de' : 'en' };
}

module.exports = function pilot({ DATA_DIR, IS_WIN, X, SUB, broadcast = () => {}, call = () => null, log = () => {} }) {
  const DIR = path.join(DATA_DIR, 'pilot'), SET_FILE = path.join(DIR, 'settings.json'), WORK = path.join(DIR, 'work');
  fs.mkdirSync(WORK, { recursive: true });
  let S = { ...DEF }; try { S = { ...DEF, ...JSON.parse(fs.readFileSync(SET_FILE, 'utf8')) }; } catch {}
  const saveSet = () => { try { fs.writeFileSync(SET_FILE, JSON.stringify(S, null, 1)); } catch {} };
  const okModel = m => MODEL_RE.test(String(m || '')) ? String(m) : '';
  const rid = () => crypto.randomBytes(3).toString('hex');
  const chat = { id: 'pilot', title: 'Kite' }; // what lib/call.js holds as its conversation

  /* ── live state ── */
  const P = { on: false, state: 'off', heard: '', said: '', step: '', granted: false, error: '', since: 0 };
  let link = null; // the call that carries Kite: { end(reason), hush() }
  const view = () => ({ on: P.on, state: P.state, heard: P.heard, said: P.said, step: P.step, granted: P.granted, error: P.error, since: P.since,
    settings: { ...S }, models: MODELS, keys: IS_WIN && S.hotkeys ? { toggle: 'Ctrl+Alt+Space', mode: 'Ctrl+Alt+M', voice: 'Ctrl+Alt+V' } : null });
  let bT = null; const tellPages = () => { clearTimeout(bT); bT = setTimeout(() => broadcast({ t: 'pilot', ...view() }), 60); };

  /* ── the card and the keys (lib/computer.cs over lib/computer-host.js) ── */
  const look = () => { try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'computer-look.json'), 'utf8')); } catch { return null; } };
  let host = null, hostRetry = null;
  function hostLink() {
    if (!IS_WIN) return null;
    if (host) return host;
    host = require('./computer-host')({ key: 'term:' + KEY, onEvent, onClose: () => { host = null; clearTimeout(hostRetry); if (S.hotkeys || P.on) hostRetry = setTimeout(keys, 5000); } });
    return host;
  }
  function keys() { // the host listens for Kite's keys as long as Kite runs (it also keeps the host alive)
    if (!IS_WIN) return;
    const h = hostLink(); if (!h) return;
    h.cmd('pilot', { hotkeys: !!S.hotkeys, look: look(), ...(P.on ? card(true) : {}) }, 150000).catch(e => log('pilot keys: ' + e.message));
  }
  const card = show => ({ show, state: P.state, mode: S.mode, voice: !!S.voice, heard: P.heard, said: P.said, step: P.step });
  let cT = null, cLast = 0;
  function paint(now) { // the card, at most ~12 times a second while words stream in
    tellPages();
    if (!IS_WIN) return;
    clearTimeout(cT);
    const go = () => { cLast = Date.now(); const h = hostLink(); if (h) h.cmd('pilot', card(P.on)).catch(() => {}); };
    const wait = now ? 0 : Math.max(0, 80 - (Date.now() - cLast));
    if (!wait) go(); else cT = setTimeout(go, wait);
  }
  function onEvent(m) {
    if (m.ev === 'hotkey') {
      if (m.k === 'pilot') return P.on ? off('you') : start().catch(e => flash(e.message));
      if (m.k === 'mode') return set({ mode: S.mode === 'fast' ? 'work' : 'fast' });
      if (m.k === 'voice') return set({ voice: !S.voice });
    }
    if (m.ev === 'stop' && P.on && m.why === 'esc') { interrupt(); off('esc'); } // Esc: everything stops
  }
  function flash(text) { // a message on the card when Kite cannot start
    P.error = String(text || ''); tellPages();
    if (!IS_WIN) return;
    const h = hostLink(); if (!h) return;
    h.cmd('pilot', { show: true, state: 'listening', mode: S.mode, voice: !!S.voice, heard: '', said: P.error, step: '' }).catch(() => {});
    setTimeout(() => { if (!P.on && host) host.cmd('pilot', { show: false }).catch(() => {}); }, 5000);
  }

  /* ── its Claude: one process for the whole time Kite is on ── */
  let brain = null; // { p, mode, buf }
  let session = { id: crypto.randomUUID(), started: false };
  const turns = []; // turns written and not answered yet, oldest first: { id, text, steps, t0 }
  const taps = new Set();
  const emit = ev => { for (const f of taps) try { f(chat, ev); } catch {} };
  let idleT = null;
  function env() {
    const e = { ...process.env };
    for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ID']) delete e[k]; // the plan's login, not a key
    try { X.termEnv(e); } catch {} // the Claude account chosen under Settings → Accounts
    return e;
  }
  function system() {
    const voice = S.voice;
    return `You are Kite: you work the user's Windows PC for them, live, while they talk to you. You see the screen through screenshots and use the real mouse pointer and keyboard with the kite-computer tools. You have no other tools.

How you talk
- The user's words come from speech recognition. It mishears, names above all: go by what makes sense on screen, ask only when you really cannot tell.
- ${voice ? 'Everything you write is read aloud at once, sentence by sentence, and shown in a speech bubble next to your own pointer on screen.' : 'Everything you write appears in a speech bubble next to your own pointer on screen (it is not spoken).'} Your pointer is a white arrow with a "Kite" tag; the user's own mouse pointer stays theirs. Write the way you would speak: very short plain sentences in the user's language. No Markdown, no lists, no emojis, no code.
- Say a few words first ("Opening Spotify."), then act. When you are done, one short sentence, or nothing when the result is plain to see. Never describe a screenshot at length.
- A new message from the user may cut you off in the middle: then do what the new message says.

How you work
- Start with request_control (the user said yes when Kite started, so it returns at once with a screenshot). If it says no or that the user pressed Esc, stop and say so.
- Be quick. Keyboard first: "win" then type a program's name and "enter" opens it; ctrl+l is a browser's address bar; alt+tab, win+up, win+d. Chain what you can already see in one \`actions\` call. Use screenshot: false on steps whose result you do not need to see.
- Coordinates come from the latest screenshot only. Look again after anything that changes the screen a lot.
- Ask first, and wait for a yes, before anything that cannot be undone or that speaks for the user: sending a message or an e-mail, buying, paying, deleting, posting, signing in or typing passwords.
- When an action reports that the user moved the mouse, clicked or typed, they are doing something themselves: wait a moment, look again, go on only when they are done.
- The control stays with you until the user ends Kite or presses Esc; never call release_control unless they ask you to.
${S.mode === 'fast' ? `
Fast mode is on: speed beats polish. Act on your first good guess, use as few words as possible, short waits (wait_ms 60 to 150).
Games: look, act, look again, in a tight loop. Move with hold_keys ("w" 500 ms, "shift+w" to run), tap with press_keys and repeat, combos and timed sequences with actions (hold, keys, wait). Aim with move_mouse or click on what you see. Keep going without asking until the goal is reached or the user stops you.` : `
Work mode is on: careful and thorough. Check each important step with a screenshot, make sure the right field, file or window is in front before you type or click, and say briefly what you did when you are finished.`}`;
  }
  function spawnBrain() {
    if (brain) return brain;
    const mode = S.mode, model = (mode === 'fast' ? okModel(S.fastModel) : okModel(S.workModel)) || (mode === 'fast' ? DEF.fastModel : DEF.workModel);
    const mcp = { mcpServers: { 'kite-computer': { command: process.execPath, args: [path.join(__dirname, 'computer-mcp.js')], env: { KITE_TERM: KEY, KITE_PILOT: mode } } } };
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--model', model, '--effort', mode === 'fast' ? 'low' : 'medium', ...(session.started ? ['--resume', session.id] : ['--session-id', session.id]),
      '--tools', '', '--allowedTools', 'mcp__kite-computer', '--mcp-config', JSON.stringify(mcp), '--strict-mcp-config', '--system-prompt', system()];
    let p;
    try { const [cmd, pre] = SUB.command('claude'); p = spawn(cmd, [...pre, ...args], { cwd: WORK, env: env(), windowsHide: true }); }
    catch (e) { P.error = e.message; paint(true); return null; }
    const b = brain = { p, mode, buf: '', err: '', init: false };
    p.stdout.on('data', d => { b.buf += d; let i; while ((i = b.buf.indexOf('\n')) >= 0) { const l = b.buf.slice(0, i).trim(); b.buf = b.buf.slice(i + 1); if (l) line(b, l); } });
    p.stderr.on('data', d => { b.err = (b.err + d).slice(-1500); });
    p.stdin.on('error', () => {});
    const gone = code => {
      if (brain === b) brain = null;
      if (b.init) session.started = true;
      const why = b.err.trim().split('\n').pop() || (code ? 'exit code ' + code : '');
      if (/No conversation found|session.*not found/i.test(why)) session = { id: crypto.randomUUID(), started: false }; // lost: a new one next time
      else if (!b.init && /already in use|already exists/i.test(why)) session.started = true;
      while (turns.length) { const t = turns.shift(); if (!b.killed) emit({ type: 'end', msg: { id: t.id, role: 'assistant', text: t.text, ...(why && !b.killed ? { error: nice(why) } : {}) } }); }
      if (!b.killed && P.on) { P.state = 'listening'; P.step = ''; paint(true); }
    };
    p.on('close', gone); p.on('error', e => { b.err += '\n' + e.message; });
    return b;
  }
  function nice(s) {
    s = String(s || '');
    if (/run \/login|not logged in|invalid api key|401|authentication/i.test(s)) return 'Claude is not signed in on this computer. Sign in with your Claude plan under Settings → Providers.';
    if (/not found on this computer/.test(s)) return 'Claude Code was not found on this computer.';
    if (/usage limit|rate limit|429/i.test(s)) return 'Your Claude plan has hit its usage limit for now.';
    const m = s.match(/"message":"([^"]+)"/); return (m ? m[1] : s).slice(0, 300);
  }
  function killBrain() {
    const b = brain; brain = null; if (!b) return;
    b.killed = true;
    if (b.p.exitCode == null) { if (IS_WIN) execFile('taskkill', ['/pid', String(b.p.pid), '/T', '/F'], () => {}); else b.p.kill('SIGTERM'); }
    while (turns.length) { const t = turns.shift(); emit({ type: 'end', msg: { id: t.id, role: 'assistant', text: t.text } }); }
  }
  function line(b, s) {
    let j; try { j = JSON.parse(s); } catch { return; }
    if (j.type === 'system' && j.subtype === 'init') { b.init = true; session.started = true; return; }
    const t = turns[0];
    const ev = j.type === 'stream_event' && j.event;
    if (ev && ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta' && t) {
      const d = (t.sep ? ' ' : '') + ev.delta.text; t.sep = false; t.text += d;
      emit({ type: 'delta', id: t.id, d });
      if (!t.stale) { P.said = t.text.replace(/\s+/g, ' ').trim().slice(-400); P.step = ''; if (P.state !== 'speaking') P.state = 'thinking'; paint(); }
      return;
    }
    if (ev && ev.type === 'message_start' && t && t.text) t.sep = true;
    if (j.type === 'assistant' && j.message && t) for (const c of j.message.content || []) if (c.type === 'tool_use') {
      const n = String(c.name || '').replace(/^mcp__kite-computer__/, ''), label = (STEP[n] || (() => n.replace(/_/g, ' ')))(c.input || {});
      const st = { name: n, label }; t.steps.push(st); emit({ type: 'step', id: t.id, step: st });
      if (!t.stale) { P.step = label; P.state = 'acting'; paint(true); }
      if (t.text) t.sep = true;
    }
    if (j.type === 'user' && j.message && t && !t.stale) for (const c of j.message.content || []) if (c.type === 'tool_result') {
      const txt = typeof c.content === 'string' ? c.content : (c.content || []).map(x => x.text || '').join(' ');
      if (/pressed Esc/.test(txt)) { P.granted = false; }
      else if (/control stays with you|still have the control|let you take over/.test(txt)) P.granted = true;
      P.step = ''; P.state = 'thinking'; paint();
    }
    if (j.type === 'result') {
      const done = turns.shift(); if (!done) return;
      const err = (j.is_error || (j.subtype && j.subtype !== 'success')) && !done.stale ? nice(j.result || j.subtype) : '';
      emit({ type: 'end', msg: { id: done.id, role: 'assistant', text: done.text, ms: Date.now() - done.t0, ...(err ? { error: err } : {}) } });
      if (!done.stale && !turns.length) { P.step = ''; if (P.state !== 'speaking') P.state = 'listening'; paint(true); }
    }
  }
  function interrupt() { // the running turn stops; what it was saying is no longer shown
    if (!brain || !turns.length) return false;
    for (const t of turns) t.stale = true;
    try { brain.p.stdin.write(JSON.stringify({ type: 'control_request', request_id: 'i' + rid(), request: { subtype: 'interrupt' } }) + '\n'); } catch {}
    return true;
  }

  /* ── what you say ── */
  function say(c, body = {}) {
    const text = String((body && body.text) || '').trim().slice(0, 4000);
    if (!text) throw new Error('Say something first');
    if (!P.on) throw new Error('PC control is off');
    P.heard = text; P.error = '';
    const sw = SWITCH.find(([re]) => re.test(text.replace(/^(?:ok(?:ay)?|hey|bitte|please)[, ]+/i, '')));
    if (sw) { set(sw[1]); return reply(sw[1].mode ? (sw[1].mode === 'fast' ? 'Fast mode.' : 'Work mode.') : sw[1].voice ? 'I am talking again.' : 'Text only from now on.'); }
    if (/^(?:stop|halt|stopp|warte|wait|cancel|abbrechen|hör auf|hoer auf)[.!]*$/i.test(text)) { interrupt(); P.said = ''; P.state = 'listening'; P.step = ''; paint(true); return reply(/^(?:stop|halt|wait|cancel)/i.test(text) ? 'Stopped.' : 'Gestoppt.'); }
    const b = spawnBrain(); if (!b) throw new Error(P.error || 'Claude could not start');
    interrupt(); // what you say now goes first
    const t = { id: rid(), text: '', steps: [], t0: Date.now() };
    turns.push(t);
    emit({ type: 'msg', msg: { id: t.id, role: 'assistant', mode: 'work', text: '', at: t.t0, steps: [] } });
    P.said = ''; P.step = ''; P.state = 'thinking'; paint(true);
    b.p.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } }) + '\n');
    return { id: t.id };
  }
  function reply(text) { // an answer from Kite itself, no model
    const id = rid();
    emit({ type: 'msg', msg: { id, role: 'assistant', mode: 'work', text: '', at: Date.now(), steps: [] } });
    emit({ type: 'delta', id, d: text });
    emit({ type: 'end', msg: { id, role: 'assistant', text, ms: 0 } });
    P.said = text; paint(true);
    return { id };
  }

  /* ── on and off ── */
  function set(b = {}) {
    let respawn = false;
    if (b.mode === 'fast' || b.mode === 'work') { if (S.mode !== b.mode) respawn = true; S.mode = b.mode; }
    if (typeof b.voice === 'boolean') { if (S.voice !== b.voice) respawn = true; S.voice = b.voice; if (!b.voice && link && link.hush) link.hush(); }
    if (okModel(b.fastModel)) { if (S.fastModel !== b.fastModel && S.mode === 'fast') respawn = true; S.fastModel = b.fastModel; }
    if (okModel(b.workModel)) { if (S.workModel !== b.workModel && S.mode === 'work') respawn = true; S.workModel = b.workModel; }
    if (typeof b.hotkeys === 'boolean' && S.hotkeys !== b.hotkeys) { S.hotkeys = b.hotkeys; keys(); }
    saveSet();
    if (respawn && brain) { // a new system prompt and model: the same conversation goes on in a new process
      const busy = turns.some(t => !t.stale);
      killBrain(); if (P.on) spawnBrain();
      if (busy) { P.state = 'listening'; P.step = ''; }
    }
    paint(true);
    return view();
  }
  // Kite on: from the page or the hotkey. It needs a call for the microphone and the voice: the page that can listen starts one.
  let startT = null, first = ''; // first: what to do as soon as you said yes ("kontrolliere meinen PC und öffne Spotify")
  async function start(o = {}) {
    const want = String((o && o.first) || '').trim().slice(0, 4000);
    if (P.on) { if (want) { try { say(chat, { text: want }); } catch {} } return view(); }
    first = want;
    const C = call(); if (!C) throw new Error('Calls are not ready yet');
    C.pilotStart(); // the page opens the microphone and sends {t:'call', pilot:true}; lib/call.js then calls attach()
    // the card shows at once that it starts, and why not when the page could not (voice models missing, microphone blocked)
    const h = hostLink(); if (h) h.cmd('pilot', { show: true, state: 'connecting', mode: S.mode, voice: !!S.voice, heard: '', said: '', step: '' }).catch(() => {});
    clearTimeout(startT); startT = setTimeout(() => { if (!P.on) flash('PC control did not start. Open Kite: it shows why (the voice models under Settings → Calls, or the microphone).'); }, 15000);
    return view();
  }
  // the call is up: Kite is on
  function attach(l) {
    link = l; clearTimeout(idleT); clearTimeout(startT);
    Object.assign(P, { on: true, state: 'listening', heard: '', said: '', step: '', error: '', since: Date.now() });
    paint(true); keys();
    spawnBrain(); // warm: it starts while you speak
    // the yes, once, right away: then the first command does not wait for it
    const h = hostLink();
    if (h) h.cmd('ask', { who: 'Claude (Kite)', why: S.mode === 'fast' ? 'Kite: work your PC by voice, fast mode' : 'Kite: work your PC by voice', look: look(), timeout: 120 }, 150000).then(r => {
      if (!P.on || link !== l) return;
      P.granted = !!r.granted;
      if (r.granted && first) { const t = first; first = ''; try { say(chat, { text: t }); } catch {} }
      if (!r.granted) { P.said = r.timeout ? 'No answer, so PC control stays off.' : 'Okay, PC control stays off.'; paint(true); setTimeout(() => { if (link === l) l.end('you'); }, 1800); }
      else paint(true);
    }, e => { P.error = e.message; paint(true); });
  }
  function detach(l) { // the call ended (hung up, Esc, Kite off, the page went away)
    if (l && link !== l) return;
    link = null; interrupt(); first = '';
    const was = P.on; P.on = false; P.state = 'off'; P.step = '';
    if (was && host) host.cmd('release').catch(() => {}); // Kite off = Claude lets go of the PC (the next start asks again)
    paint(true);
    clearTimeout(idleT); idleT = setTimeout(() => { if (!P.on) { killBrain(); session = { id: crypto.randomUUID(), started: false }; } }, IDLE_KILL);
  }
  function off(reason) { if (link) link.end(reason === 'esc' ? 'you' : reason || 'you'); else detach(null); }

  // the call tells what is going on: you are heard, it speaks
  function fromCall(m) {
    if (!P.on) return;
    if (m.t === 'state' && m.state) { if (m.state === 'speaking' || m.state === 'listening' || m.state === 'thinking') { if (!(P.state === 'acting' && m.state === 'thinking')) P.state = m.state === 'listening' && turns.some(t => !t.stale) ? 'thinking' : m.state; paint(); } }
    else if (m.t === 'heard' && m.text) { P.heard = m.text; if (m.part) { P.said = ''; } paint(); }
  }

  if (IS_WIN && S.hotkeys) setTimeout(keys, 4000).unref(); // the keys work as soon as Kite runs

  async function api(req, res, p, m, b, json) {
    if (p === '/api/pilot' && m === 'GET') return json(res, 200, view()), true;
    if (p === '/api/pilot' && m === 'PUT') return json(res, 200, set(b || {})), true;
    if (p === '/api/pilot/start' && m === 'POST') { try { return json(res, 200, await start()), true; } catch (e) { return json(res, 400, { error: e.message }), true; } }
    if (p === '/api/pilot/stop' && m === 'POST') { off('you'); return json(res, 200, view()), true; }
    if (p === '/api/pilot/say' && m === 'POST') { try { return json(res, 200, say(chat, b || {})), true; } catch (e) { return json(res, 400, { error: e.message }), true; } }
    return false;
  }
  function shutdown() { killBrain(); if (host) { host.cmd('pilot', { show: false, hotkeys: false }).catch(() => {}); } }

  // the same shape lib/call.js uses for the Helper: say / voice / tap / busy
  return { api, chat, say, voice() {}, tap(fn) { taps.add(fn); return () => taps.delete(fn); }, busy: () => turns.some(t => !t.stale),
    attach, detach, fromCall, start, off, set, view, voiceOn: () => !!S.voice, interrupt, shutdown, _test: { SWITCH } };
};
module.exports.wantsPilot = wantsPilot;
