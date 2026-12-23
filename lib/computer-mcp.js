'use strict';
/* The "chorus-computer" MCP server: node computer-mcp.js. Claude (Claude Code in a Chorus terminal, the Chorus Helper, any Claude Code
   on this PC) may control the PC: see the screen, move the real mouse pointer, click, drag, scroll, type, press keys, on every monitor.
   Never without you: the first call asks you with a window in Chorus' look ("Claude möchte deinen PC steuern", Nein / Ja, darf er,
   only a real click of yours counts). After that the control stays with that Claude session, across your next requests too (the
   Helper starts a new Claude process per message, so it lives in one host program for the whole PC), until you press Esc.
   Moving the mouse yourself does not end it; it only stops the one action that was running, so nothing is clicked by mistake.
   The work is done by lib/computer.cs: built once into <DATA_DIR>\computer\host-<hash>.exe (lib/computer.ps1 -Build), started
   detached, reached over a named pipe. stdout belongs to MCP. */
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');

const IS_WIN = process.platform === 'win32';
// whose yes it is: the Helper chat or the Chorus terminal (stays the same across turns), else this Claude session
const KEY = process.env.CHORUS_TERM ? 'term:' + process.env.CHORUS_TERM : 'proc:' + process.pid + ':' + crypto.randomBytes(6).toString('hex');
// Chorus Kite (lib/pilot.js) starts Claude with CHORUS_PILOT=fast|work: quick hands and small JPEG screenshots, the bigger tool set
const PILOT = /^(fast|work)$/.test(process.env.CHORUS_PILOT || '') ? process.env.CHORUS_PILOT : '', FAST = PILOT === 'fast';
const MAXW = FAST ? 1024 : 1280, MAXH = FAST ? 640 : 800; // screenshot size
const JPEG = FAST ? 60 : PILOT ? 78 : 0; // 0 = PNG
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ── the line to the host (lib/computer-host.js) ── */
const HOST = require('./computer-host')({ key: KEY }); // its 'stop' events need no answer: every call asks the host anyway
const DATA_DIR = HOST.DATA_DIR;
const cmd = (op, args = {}, ms) => HOST.cmd(op, PILOT ? { fast: FAST, ghost: true, ...args } : args, ms); // Kite: its own pointer (lib/computer.cs KiteCursor)

/* ── what Claude sees ── */
const who = () => PILOT ? 'Claude (Chorus Kite)' : 'Claude' + (process.env.CHORUS_TERM ? ' (Chorus' + (/^helper-/.test(process.env.CHORUS_TERM) ? ' Helper' : ', Ordner ' + path.basename(process.cwd())) + ')' : ' (Ordner ' + path.basename(process.cwd()) + ')');
function look() { try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'computer-look.json'), 'utf8')); } catch { return null; } }
const AGAIN = 'Do not ask again unless they want you to carry on.';
// the host's error → a message for Claude
function explain(msg) {
  const m = String(msg || '');
  let r = m.match(/^not granted:(\w+)/);
  if (r) return r[1] === 'esc' ? 'The user pressed Esc and took the control back. Stop and tell them. ' + AGAIN
    : r[1] === 'other' ? 'Another Claude session has the control now (the user gave it to that one). Stop and tell them. ' + AGAIN
    : r[1] === 'released' ? 'You gave the control back. Call request_control (it asks the user) only if they want you to work on the PC again.'
    : 'You do not have the control. Call request_control first (it asks the user, or returns at once if they already said yes to you).';
  if (/^stopped by the user/.test(m)) return 'The user pressed Esc and took the control back' + (m.includes(' after ') ? ' (' + m.slice(m.indexOf(' after ') + 1) + ')' : '') + '. Stop and tell them. ' + AGAIN;
  if (/^user-moved/.test(m)) return 'The user moved the mouse while you were doing this, so the action was stopped before it finished (nothing was clicked; a drag was let go where the pointer was). You still have the control: take a screenshot, and if they are still using the mouse, wait a moment before you go on.';
  if (/^user-clicked/.test(m)) return 'The user clicked while you were doing this, so the action was stopped before it finished' + (m.includes(' after ') ? ' (' + m.slice(m.indexOf(' after ') + 1) + ')' : '') + '. You still have the control: take a screenshot, see what changed, then go on.';
  if (/^user-keyed/.test(m)) return 'The user typed on the keyboard while you were typing, so you stopped' + (m.includes(' after ') ? ' (' + m.slice(m.indexOf(' after ') + 1) + ')' : '') + '. You still have the control: take a screenshot, check the text, then go on.';
  return m;
}

let view = null;   // the last screenshot: { mon, ox, oy, w, h, sw, sh }
let mons = [];     // [{ x, y, w, h, primary }], the main monitor first, then from left to right
const monName = i => String(i + 1);
function viewOf(i) { // a monitor's screenshot geometry, the way the host makes it
  const m = mons[i]; const k = Math.min(1, MAXW / m.w, MAXH / m.h);
  return { mon: i, ox: m.x, oy: m.y, w: m.w, h: m.h, sw: Math.max(1, Math.round(m.w * k)), sh: Math.max(1, Math.round(m.h * k)) };
}
function real(x, y, v = view) { // a point in a screenshot → desktop pixels
  if (!v) throw new Error('Take a screenshot first, then give x/y in its pixels.');
  const nx = Number(x), ny = Number(y);
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) throw new Error('x and y must be numbers');
  const px = Math.round(v.ox + nx * v.w / v.sw), py = Math.round(v.oy + ny * v.h / v.sh);
  return { x: Math.max(v.ox, Math.min(v.ox + v.w - 1, px)), y: Math.max(v.oy, Math.min(v.oy + v.h - 1, py)) };
}
function where(m, main) {
  if (m.x >= main.x + main.w) return 'right of 1'; if (m.x + m.w <= main.x) return 'left of 1';
  if (m.y + m.h <= main.y) return 'above 1'; return 'below 1';
}
function monText() {
  if (mons.length < 2) return '';
  return ' Monitors: ' + mons.map((m, i) => monName(i) + (m.primary ? ' (main' : ' (') + (m.primary ? ', ' : '') + m.w + 'x' + m.h + (m.primary ? '' : ', ' + where(m, mons[0])) + ')').join(', ') +
    '. screenshot with monitor: <number> shows another one (0 = all in one picture); drag with to_monitor moves something onto another monitor.';
}
// before a pointer action without a screenshot in this process (a new Helper turn): first whether the control is ours at all
async function ready() {
  if (view) return;
  const r = await cmd('info');
  if (!r.mine) throw new Error('not granted:' + (r.held ? 'other' : r.why || 'none'));
  throw new Error('Take a screenshot first (coordinates from an earlier one may be out of date), then give x/y in its pixels.');
}
async function shot(mon) {
  const want = mon === undefined || mon === null ? (view ? view.mon : -2) : Number(mon) === 0 ? -1 : Math.round(Number(mon)) - 1;
  if (!Number.isFinite(want)) throw new Error('monitor must be a number');
  const r = await cmd('screenshot', { monitor: want, maxw: MAXW, maxh: MAXH, ...(JPEG ? { jpeg: JPEG } : {}) });
  mons = Array.isArray(r.mons) ? r.mons : mons;
  view = { mon: r.mon, ox: r.ox, oy: r.oy, w: r.w, h: r.h, sw: r.sw, sh: r.sh };
  const inView = r.cx >= r.ox && r.cx < r.ox + r.w && r.cy >= r.oy && r.cy < r.oy + r.h;
  const ptr = inView ? 'Mouse pointer at ' + Math.round((r.cx - r.ox) * r.sw / r.w) + ',' + Math.round((r.cy - r.oy) * r.sh / r.h) + '.' : 'The mouse pointer is on another monitor.';
  const what = r.mon === -1 ? 'all monitors in one picture' : mons.length > 1 ? 'monitor ' + monName(r.mon) + (mons[r.mon] && mons[r.mon].primary ? ' (main)' : '') : 'the screen';
  return [{ type: 'image', data: r.png, mimeType: r.mime || 'image/png' },
    { type: 'text', text: `Screenshot of ${what}, ${r.sw}x${r.sh} (real ${r.w}x${r.h}). Give x/y in this screenshot's pixels. ${ptr}${monText()}` }];
}
async function after(a, text, mon) {
  if (a.screenshot === false) return [{ type: 'text', text }];
  await sleep(Math.max(0, Math.min(3000, Number(a.wait_ms) || (FAST ? 120 : PILOT ? 300 : 500))));
  return [{ type: 'text', text }, ...(await shot(mon))];
}

const XY = { x: { type: 'number', description: 'x in the last screenshot\'s pixels' }, y: { type: 'number', description: 'y in the last screenshot\'s pixels' } };
const SHOT = { screenshot: { type: 'boolean', description: 'Default true: a new screenshot comes back after the action. false to save tokens when you do several steps in a row.' },
  wait_ms: { type: 'number', description: 'How long to wait before that screenshot (default 500, at most 3000), e.g. longer after starting a program.' } };
const TOOLS = [
  { name: 'request_control', description: 'Ask the user to let you control their Windows PC (the real mouse pointer, the keyboard, every screen). A window pops up and they click "Ja, darf er" or "Nein"; this waits for the answer (up to 2 minutes). ' +
      'Call it first, and only when the user asked you to do something on their PC with mouse and keyboard (open a program or a file, click in an app, move a window, fill something in) or to take over. ' +
      'If they already said yes to you, it returns at once: the control stays with you across their next requests too, until THEY press Esc. So do not give it back when a task is done, and call it again at the start of each new request instead of asking them in chat. ' +
      'Work visibly, the way a person at the PC would: e.g. to open their newest PowerPoint, open File Explorer, go to the folder, double-click the file; to put a window on another monitor, drag its title bar there. You may find out facts first with other tools (which file is the newest, where it is), but do the steps on screen. ' +
      'If the user takes the control back (Esc), every tool says so: stop and tell them, do not ask again unless they want you to carry on. You get a first screenshot.',
    inputSchema: { type: 'object', required: ['reason'], properties: { reason: { type: 'string', description: 'What you want to do, in one short sentence in the user\'s language, shown in the question, e.g. "Die neueste PowerPoint öffnen".' } } },
    run: async a => {
      const r = await cmd('ask', { who: who(), why: String(a.reason || '').slice(0, 300), look: look(), timeout: 120 }, 150000);
      if (!r.granted) return [{ type: 'text', text: r.timeout ? 'The user did not answer within 2 minutes: no control. Do not ask again on your own.' : 'The user said no: you may not control the PC. Do not ask again unless they ask you to.' }];
      return [{ type: 'text', text: (r.already ? 'You still have the control (the user said yes earlier; it stays until they press Esc).' : 'The user let you take over. The control stays with you until they press Esc, also for their next requests; do not call release_control when a task is done.') +
        ' Work in small, visible steps like a person would and check each with a screenshot. Avoid anything they did not ask for (no purchases, no deleting, no sending messages unless asked).' }, ...(await shot())];
    } },
  { name: 'screenshot', description: 'See the screen as it is now (the bar at the top is not in it). monitor: which one (1 = the main one; 0 = all monitors in one picture); without it, the same one as last time. Needs the control (request_control).',
    inputSchema: { type: 'object', properties: { monitor: { type: 'number', description: '1 = main monitor, 2, 3 … the others (left to right), 0 = all in one picture' } } },
    run: async a => shot(a.monitor) },
  { name: 'click', description: 'Move the mouse pointer to x/y (in the last screenshot\'s pixels) like a hand would and click there. clicks: 2 = double click (open a file or program). Needs the control.',
    inputSchema: { type: 'object', required: ['x', 'y'], properties: { ...XY, button: { type: 'string', enum: ['left', 'right', 'middle'] }, clicks: { type: 'number', description: '1 (default), 2 = double click, 3 = triple click' }, ...SHOT } },
    run: async a => { await ready(); const p = real(a.x, a.y); await cmd('click', { ...p, button: a.button || 'left', count: a.clicks || 1 }); return after(a, (Number(a.clicks) === 2 ? 'Double-clicked' : 'Clicked') + ' at ' + a.x + ',' + a.y + '.'); } },
  { name: 'move_mouse', description: 'Move the mouse pointer to x/y without clicking (e.g. to show a tooltip or open a menu on hover). Needs the control.',
    inputSchema: { type: 'object', required: ['x', 'y'], properties: { ...XY, ...SHOT } },
    run: async a => { await ready(); await cmd('move', real(a.x, a.y)); return after(a, 'Pointer at ' + a.x + ',' + a.y + '.'); } },
  { name: 'drag', description: 'Press the left button at from_x/from_y, move to to_x/to_y and let go (move a window by its title bar, drag a file, select text). ' +
      'to_monitor: drop on another monitor; then to_x/to_y are in the pixels a screenshot of that monitor would have (its size is in the monitor list), and the screenshot afterwards shows that monitor. Needs the control.',
    inputSchema: { type: 'object', required: ['from_x', 'from_y', 'to_x', 'to_y'], properties: { from_x: { type: 'number' }, from_y: { type: 'number' }, to_x: { type: 'number' }, to_y: { type: 'number' },
      to_monitor: { type: 'number', description: 'Optional: 1 = main monitor, 2, 3 …' }, ...SHOT } },
    run: async a => {
      await ready();
      const f = real(a.from_x, a.from_y);
      let tv = view;
      if (a.to_monitor !== undefined && a.to_monitor !== null) {
        const i = Math.round(Number(a.to_monitor)) - 1;
        if (!mons[i]) throw new Error('There is no monitor ' + a.to_monitor + (mons.length ? ' (there are ' + mons.length + ')' : '') + '.');
        tv = viewOf(i);
      }
      const t = real(a.to_x, a.to_y, tv);
      await cmd('drag', { x: f.x, y: f.y, x2: t.x, y2: t.y });
      return after(a, 'Dragged' + (tv !== view ? ' onto monitor ' + monName(tv.mon) : '') + '.', tv !== view ? tv.mon + 1 : undefined);
    } },
  { name: 'scroll', description: 'Scroll with the mouse wheel over x/y (or where the pointer is). amount: notches, negative = down (or left), positive = up (or right). Needs the control.',
    inputSchema: { type: 'object', required: ['amount'], properties: { ...XY, amount: { type: 'number', description: 'e.g. -5 scrolls down five notches' }, horizontal: { type: 'boolean' }, ...SHOT } },
    run: async a => { const p = a.x !== undefined && a.y !== undefined ? (await ready(), real(a.x, a.y)) : {}; await cmd('scroll', { ...p, amount: Math.max(-30, Math.min(30, Math.round(Number(a.amount) || -3))), dir: a.horizontal ? 'h' : 'v' }); return after(a, 'Scrolled.'); } },
  { name: 'type_text', description: 'Type text where the keyboard focus is (click into the field first), key by key. Any characters (umlauts, emoji); "\\n" presses Enter. Needs the control.',
    inputSchema: { type: 'object', required: ['text'], properties: { text: { type: 'string' }, ...SHOT } },
    run: async a => { const t = String(a.text || '').slice(0, 5000); await cmd('type', { text: t }, 30000 + t.length * 90); return after(a, 'Typed ' + t.length + ' characters.'); } },
  { name: 'press_keys', description: 'Press a key or a shortcut, keys joined with "+": "enter", "ctrl+c", "ctrl+shift+t", "alt+tab", "win+e" (File Explorer), "win+r", "win", "f5", "pagedown", "volumeup". Your own "esc" does not end the control. Needs the control.',
    inputSchema: { type: 'object', required: ['keys'], properties: { keys: { type: 'string' }, repeat: { type: 'number', description: 'How often (default 1, at most 20), e.g. "down" 5 times' }, ...SHOT } },
    run: async a => { await cmd('key', { keys: String(a.keys || ''), repeat: a.repeat || 1 }); return after(a, 'Pressed ' + a.keys + '.'); } },
  { name: 'wait', description: 'Wait a moment (e.g. for a program to open), then get a screenshot. Needs the control.',
    inputSchema: { type: 'object', properties: { seconds: { type: 'number', description: 'Default 1, at most 10' } } },
    run: async a => { await cmd('wait', { ms: Math.round(Math.max(0, Math.min(10, Number(a.seconds) || 1)) * 1000) }, 20000); return shot(); } },
  { name: 'release_control', description: 'Give the control back to the user. Only when they ask for it ("gib die Kontrolle zurück", "hör auf"): normally it stays with you until they press Esc, also after a task is done.',
    inputSchema: { type: 'object', properties: {} },
    run: async () => { await cmd('release').catch(() => {}); return [{ type: 'text', text: 'The user has the control again.' }]; } },
  // Kite only: fewer round trips (several steps in one call) and keys held down (games)
  ...(PILOT ? [
    { name: 'hold_keys', description: 'Hold keys down together for a time, then let go: games (hold "w" 800 ms to walk, "shift+d" to sprint right, "space" for a long jump), or any long press. Keys joined with "+". Needs the control.',
      inputSchema: { type: 'object', required: ['keys', 'ms'], properties: { keys: { type: 'string' }, ms: { type: 'number', description: 'How long, 10 to 10000 ms' }, ...SHOT } },
      run: async a => { const ms = Math.max(10, Math.min(10000, Math.round(Number(a.ms) || 300))); await cmd('hold', { keys: String(a.keys || ''), ms }, ms + 20000); return after(a, 'Held ' + a.keys + ' for ' + ms + ' ms.'); } },
    { name: 'actions', description: 'Do several steps in a row in ONE call, as fast as possible, then get one screenshot: the quickest way to work and to play. ' +
        'Each step is { do, ... }: "click" x y (button, clicks), "move" x y, "drag" x y to_x to_y, "type" text, "keys" keys (repeat), "hold" keys ms, "scroll" amount (x y), "wait" ms. ' +
        'Coordinates are in the last screenshot\'s pixels, so only chain steps whose targets you can already see (or keyboard steps). It stops at the first step that fails and says which. Needs the control.',
      inputSchema: { type: 'object', required: ['steps'], properties: { steps: { type: 'array', maxItems: 40, items: { type: 'object', required: ['do'], properties: {
        do: { type: 'string', enum: ['click', 'move', 'drag', 'type', 'keys', 'hold', 'scroll', 'wait'] }, x: { type: 'number' }, y: { type: 'number' }, to_x: { type: 'number' }, to_y: { type: 'number' },
        button: { type: 'string', enum: ['left', 'right', 'middle'] }, clicks: { type: 'number' }, text: { type: 'string' }, keys: { type: 'string' }, repeat: { type: 'number' }, ms: { type: 'number' }, amount: { type: 'number' } } } }, ...SHOT } },
      run: async a => {
        let list = a.steps; if (typeof list === 'string') try { list = JSON.parse(list); } catch {} // models sometimes send the list as text
        const steps = Array.isArray(list) ? list.slice(0, 40).map(st => st && st.ms === undefined && st.wait_ms !== undefined ? { ...st, ms: st.wait_ms } : st) : [];
        if (!steps.length) throw new Error('No steps given.');
        if (steps.some(st => /^(click|move|drag)$/.test(st && st.do) || (st && st.do === 'scroll' && st.x !== undefined))) await ready();
        let n = 0;
        for (const st of steps) {
          try {
            const d = st.do;
            if (d === 'click') await cmd('click', { ...real(st.x, st.y), button: st.button || 'left', count: Math.max(1, Math.min(3, Number(st.clicks) || 1)) });
            else if (d === 'move') await cmd('move', real(st.x, st.y));
            else if (d === 'drag') { const f = real(st.x, st.y), t = real(st.to_x, st.to_y); await cmd('drag', { x: f.x, y: f.y, x2: t.x, y2: t.y }); }
            else if (d === 'type') { const t = String(st.text || '').slice(0, 5000); await cmd('type', { text: t }, 30000 + t.length * 90); }
            else if (d === 'keys') await cmd('key', { keys: String(st.keys || ''), repeat: Math.max(1, Math.min(50, Number(st.repeat) || 1)) });
            else if (d === 'hold') { const ms = Math.max(10, Math.min(10000, Math.round(Number(st.ms) || 300))); await cmd('hold', { keys: String(st.keys || ''), ms }, ms + 20000); }
            else if (d === 'scroll') await cmd('scroll', { ...(st.x !== undefined && st.y !== undefined ? real(st.x, st.y) : {}), amount: Math.max(-30, Math.min(30, Math.round(Number(st.amount) || -3))), dir: 'v' });
            else if (d === 'wait') await cmd('wait', { ms: Math.max(0, Math.min(10000, Math.round(Number(st.ms) || 200))) }, 20000);
            else throw new Error('unknown step "' + d + '"');
            n++;
          } catch (e) { throw new Error('Step ' + (n + 1) + ' (' + (st && st.do) + ') failed after ' + n + ' done: ' + explain(e.message)); }
        }
        return after(a, 'Did all ' + n + ' steps.');
      } },
  ] : []),
];

const send = o => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
async function handle(m) {
  if (m.method === 'initialize') return send({ id: m.id, result: { protocolVersion: (m.params && m.params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'chorus-computer', version: '2.0.0' } } });
  if (m.method === 'ping') return send({ id: m.id, result: {} });
  if (m.method === 'tools/list') return send({ id: m.id, result: { tools: TOOLS.map(({ run, ...t }) => t) } });
  if (m.method === 'tools/call') {
    const t = TOOLS.find(x => x.name === (m.params && m.params.name));
    if (!t) return send({ id: m.id, error: { code: -32602, message: 'Unknown tool' } });
    if (!IS_WIN) return send({ id: m.id, result: { isError: true, content: [{ type: 'text', text: 'PC control works only on Windows.' }] } });
    try { return send({ id: m.id, result: { content: await t.run((m.params && m.params.arguments) || {}) } }); }
    catch (e) { return send({ id: m.id, result: { isError: true, content: [{ type: 'text', text: explain(e.message) }] } }); }
  }
  if (m.id !== undefined && m.method) send({ id: m.id, error: { code: -32601, message: 'Method not found' } });
}
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) { let m; try { m = JSON.parse(l); } catch { continue; } handle(m); } } });
process.stdin.on('end', () => process.exit(0)); // the host keeps running (and keeps your yes) until you press Esc
