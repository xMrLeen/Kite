'use strict';
/* The agents' own browser: a real Chrome (Edge as fallback) with its own profile in the Kite data folder, running out of sight
   (off screen, not in the taskbar: lib/hidewin.ps1). Kite shows its pages live next to the chat, and you click and type there.
   You sign in once (Gmail and so on), and it stays signed in; for Google's sign-in the window can be brought on screen, because Google
   turns embedded browsers away. Claude Code, Codex and Kite Chat reach the same Chrome through Playwright MCP over the DevTools port.
   Chrome is started by us, not by Playwright: Google also refuses sign-ins in a browser that Playwright launched itself.
   (KITE_BROWSER=app switches to the browser built into the desktop app instead, lib/appbrowser.js.) */
const fs = require('fs'), path = require('path'), os = require('os');
const { spawn, execFile } = require('child_process');

const PORT = Number(process.env.KITE_BROWSER_PORT) || 9333;
const NAME = 'kite-browser';
const ENDPOINT = 'http://127.0.0.1:' + PORT;
const MODE = process.env.KITE_BROWSER === 'app' ? 'app' : 'chrome';
const filesDir = dataDir => path.join(dataDir, 'agent-browser-files'); // Playwright MCP's output folder: screenshots land here, and it may upload what is here
const chatDir = dataDir => path.join(filesDir(dataDir), 'chat');      // what you add to a chat (pictures, documents)
const profileDir = dataDir => path.join(dataDir, 'agent-browser');
const HIDEWIN = path.join(__dirname, 'hidewin.ps1');
const IS_WIN = process.platform === 'win32';

function findBrowser() {
  const pf = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const list = IS_WIN
    ? [...pf.map(d => [path.join(d, 'Google/Chrome/Application/chrome.exe'), 'Chrome']), ...pf.map(d => [path.join(d, 'Microsoft/Edge/Application/msedge.exe'), 'Edge'])]
    : process.platform === 'darwin'
      ? [['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'Chrome'], ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', 'Edge']]
      : [['/usr/bin/google-chrome', 'Chrome'], ['/usr/bin/chromium', 'Chromium'], ['/usr/bin/chromium-browser', 'Chromium'], ['/usr/bin/microsoft-edge', 'Edge']];
  const hit = list.find(([p]) => fs.existsSync(p));
  return hit ? { exe: hit[0], name: hit[1] } : null;
}
async function alive() {
  try { const r = await fetch(ENDPOINT + '/json/version', { signal: AbortSignal.timeout(1500) }); const j = r.ok ? await r.json() : null; return j && (MODE === 'app' ? j.kite : !j.kite) ? j : null; } catch { return null; }
}
const NOT_OPEN = 'The browser is built into the Kite app. Open the Kite window (it may be in the tray), then try again.';
// the browser process, for hiding and showing its window (asked over DevTools, so it is right whoever started Chrome)
async function browserPid() {
  const v = await alive(); if (!v) return 0;
  return new Promise(res => {
    const ws = new (require('ws'))(v.webSocketDebuggerUrl); const done = x => { try { ws.close(); } catch {} res(x); };
    ws.on('open', () => ws.send(JSON.stringify({ id: 1, method: 'SystemInfo.getProcessInfo' })));
    ws.on('message', d => { try { const m = JSON.parse(d); if (m.id === 1) done(((m.result && m.result.processInfo) || []).find(p => p.type === 'browser')?.id || 0); } catch { done(0); } });
    ws.on('error', () => done(0)); setTimeout(() => done(0), 3000);
  });
}
function hidewin(mode, pid) {
  if (!IS_WIN) return Promise.resolve(0);
  return new Promise(res => execFile('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', HIDEWIN, mode, String(pid || 0)], { windowsHide: true, timeout: 20000 }, (e, so) => res(parseInt(so, 10) || 0)));
}
async function setShown(on) { const pid = await browserPid(); if (!pid) return false; await hidewin(on ? 'show' : 'hide', pid); return true; }

// starts Chrome if it is not running yet (out of sight); url opens in a new tab
async function ensure(dataDir, url) {
  if (MODE === 'app') {
    if (!(await alive())) throw new Error(NOT_OPEN);
  } else if (!(await alive())) await launch(dataDir);
  if (url) await fetch(ENDPOINT + '/json/new?' + encodeURI(url), { method: 'PUT' }).catch(() => {});
  return true;
}
let launching = null;
function launch(dataDir) {
  return launching || (launching = (async () => {
    const b = findBrowser(); if (!b) throw new Error('No Chrome or Edge found on this computer');
    fs.mkdirSync(profileDir(dataDir), { recursive: true });
    // the guard notes which window is in front before Chrome starts, hides Chrome's window the moment it appears and hands the focus back
    let guard = null;
    if (IS_WIN) {
      guard = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', HIDEWIN, 'guard'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
      await new Promise(res => { let o = ''; guard.stdout.on('data', d => { o += d; if (o.includes('ready')) res(); }); guard.on('exit', res); setTimeout(res, 8000); });
    }
    const p = spawn(b.exe, ['--user-data-dir=' + profileDir(dataDir), '--remote-debugging-port=' + PORT, '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-default-browser-check',
      '--window-position=-32000,-32000', '--window-size=1280,900',
      // keep drawing although nobody sees the window, so the live view in Kite stays current
      '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
      ...String(process.env.KITE_BROWSER_FLAGS || '').split(' ').filter(Boolean)], // KITE_BROWSER_FLAGS: e.g. --headless=new for tests
      { detached: true, stdio: 'ignore', windowsHide: false });
    p.unref();
    if (guard) { guard.stdin.write(p.pid + '\n'); guard.stdin.end(); }
    for (let i = 0; i < 60; i++) { await new Promise(r => setTimeout(r, 250)); if (await alive()) return true; }
    throw new Error('Chrome started but its control port ' + PORT + ' did not answer. Is another window with this profile still closing?');
  })().finally(() => { launching = null; }));
}
async function close() {
  if (MODE === 'app') { // closes every tab
    const list = await fetch(ENDPOINT + '/json/list').then(r => r.json()).catch(() => []);
    for (const t of list) await fetch(ENDPOINT + '/json/close/' + t.id).catch(() => {});
    return true;
  }
  const v = await alive(); if (!v || !v.webSocketDebuggerUrl) return false;
  await new Promise(res => { const ws = new (require('ws'))(v.webSocketDebuggerUrl); ws.on('open', () => ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }))); ws.on('close', res); ws.on('error', res); setTimeout(res, 3000); });
  return true;
}

module.exports = { PORT, NAME, ENDPOINT, MODE, filesDir, chatDir, profileDir, findBrowser, alive, ensure, close, setShown };

// ───────────── server side: status, open/close, and adding the browser to the agents' MCP settings ─────────────
module.exports.server = function ({ X, SUB, DATA_DIR }) {
  const LAUNCHER = path.join(__dirname, 'browser-mcp.js');
  const launch = [process.execPath, LAUNCHER, DATA_DIR];

  function targets() { // every Claude Code and Codex login set up under Settings → Accounts
    const acc = X.accountsView(), out = [];
    for (const t of ['claude', 'codex']) for (const a of (acc[t] ? acc[t].list : [])) out.push({ tool: t, id: a.id, label: a.label, dir: a.dir, def: a.id === 'default', user: a.user });
    return out;
  }
  const home = d => path.resolve(String(d).replace(/^~(?=$|[\\/])/, os.homedir()));
  function registered(t, name = NAME) {
    try {
      if (t.tool === 'claude') {
        const f = t.def ? path.join(os.homedir(), '.claude.json') : path.join(home(t.dir), '.claude.json');
        const j = JSON.parse(fs.readFileSync(f, 'utf8')); return !!(j.mcpServers && j.mcpServers[name]);
      }
      return new RegExp('^\\[mcp_servers\\.("?)' + name + '\\1\\]', 'm').test(fs.readFileSync(path.join(home(t.dir), 'config.toml'), 'utf8'));
    } catch { return false; }
  }
  // the CLIs write their own settings files (Claude Code keeps ~/.claude.json open while it runs, so we never edit it ourselves)
  function cli(t, args) {
    return new Promise((resolve, reject) => {
      let cmd, pre; try { [cmd, pre] = SUB.command(t.tool); } catch (e) { return reject(e); }
      const env = { ...process.env }; delete env.CLAUDECODE;
      if (!t.def) env[t.tool === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME'] = home(t.dir);
      execFile(cmd, [...pre, ...args], { env, windowsHide: true, timeout: 60_000 }, (e, so, se) => e ? reject(new Error(String(se || so || e.message).trim().split('\n').pop())) : resolve());
    });
  }
  // adds (or removes) an MCP server for every Claude Code and Codex login; the sub-agent tools use it too (lib/subagents.js)
  async function connect(on, name = NAME, cmd = launch) {
    const done = [];
    for (const t of targets()) {
      const has = registered(t, name);
      try {
        if (has) await cli(t, t.tool === 'claude' ? ['mcp', 'remove', '-s', 'user', name] : ['mcp', 'remove', name]); // re-adding keeps the path right after an update
        if (on) await cli(t, t.tool === 'claude' ? ['mcp', 'add', '-s', 'user', name, '--', ...cmd] : ['mcp', 'add', name, '--', ...cmd]);
        done.push({ tool: t.tool, label: t.label, ok: true });
      } catch (e) { done.push({ tool: t.tool, label: t.label, ok: false, error: e.message }); }
    }
    return done;
  }
  // until 3.0 these tools were registered as chorus-browser, chorus-agents and chorus-computer: every login that has one gets it under
  // the new name, and the old entry goes. KITE_MCP=0 leaves the agents' settings alone (tests).
  async function fromChorus() {
    if (process.env.KITE_MCP === '0') return;
    const CMD = { browser: launch, agents: [process.execPath, path.join(__dirname, 'agents-mcp.js'), DATA_DIR], computer: [process.execPath, path.join(__dirname, 'computer-mcp.js')] };
    for (const t of targets()) for (const k of Object.keys(CMD)) {
      const old = 'chorus-' + k, now = 'kite-' + k; if (!registered(t, old)) continue;
      const user = t.tool === 'claude' ? ['-s', 'user'] : [];
      try {
        if (!registered(t, now)) await cli(t, ['mcp', 'add', ...user, now, '--', ...CMD[k]]);
        await cli(t, ['mcp', 'remove', ...user, old]);
      } catch (e) { console.error('MCP ' + old + ' (' + t.label + '): ' + e.message); }
    }
  }
  // while Chrome runs out of sight, the keeper (lib/hidewin.ps1) hands the focus back whenever Chrome takes it (a new tab does) and
  // hides any window it opens later; it pauses while you have the window on screen
  let shown = false, keeper = null;
  async function watch() {
    if (MODE !== 'chrome' || !IS_WIN || keeper) return;
    if (shown) { if (!(await alive())) shown = false; return; } // closed while on screen: the next Chrome starts out of sight again
    const pid = await browserPid(); if (!pid || shown || keeper) return;
    keeper = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', HIDEWIN, 'keeper', String(pid)], { windowsHide: true, stdio: 'ignore' });
    keeper.on('exit', () => { keeper = null; }); keeper.on('error', () => { keeper = null; });
  }
  const unkeep = () => { if (keeper) { try { keeper.kill(); } catch {} keeper = null; } };
  if (MODE === 'chrome' && IS_WIN) setInterval(watch, 3000).unref();
  process.on('exit', unkeep);

  async function view() {
    const v = await alive(), b = findBrowser();
    return { mode: MODE, app: MODE === 'app' ? !!v : true, browser: MODE === 'app' ? 'Kite' : b ? b.name : null, running: !!v, shown, port: PORT, files: filesDir(DATA_DIR),
      agents: targets().map(t => ({ tool: t.tool, label: t.label, signedIn: !!t.user, connected: registered(t) })) };
  }

  // files for the chat: saved where the browser tools may upload them from (an e-mail attachment, a form), and shown in the chat
  const FILE_ID = /^[a-z0-9]{6,12}-[a-z0-9]{4,8}-[^\\/:*?"<>|\x00-\x1f]{1,120}$/i;
  const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv' };
  function filePath(id) {
    if (!FILE_ID.test(String(id)) || id.includes('..')) return null;
    const f = path.join(chatDir(DATA_DIR), id); return fs.existsSync(f) ? f : null;
  }
  function saveFile(body) {
    const data = Buffer.from(String(body.data || ''), 'base64');
    if (!data.length) throw new Error('The file is empty');
    if (data.length > 12 << 20) throw new Error('Files up to 12 MB');
    let name = String(body.name || 'file').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').replace(/^[.\s]+/, '').slice(-80) || 'file';
    if (!/\.[a-z0-9]{2,5}$/i.test(name)) { const ext = Object.keys(MIME).find(k => MIME[k] === body.type); if (ext) name += '.' + ext; }
    const id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8) + '-' + name;
    fs.mkdirSync(chatDir(DATA_DIR), { recursive: true });
    fs.writeFileSync(path.join(chatDir(DATA_DIR), id), data);
    return { id, name, type: String(body.type || MIME[name.split('.').pop().toLowerCase()] || 'application/octet-stream').slice(0, 100), size: data.length };
  }
  function sendFile(res, f) {
    const type = MIME[f.split('.').pop().toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'content-type': type, 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'", ...(type.startsWith('image/') || type === 'application/pdf' ? {} : { 'content-disposition': 'attachment' }) });
    fs.createReadStream(f).pipe(res);
  }
  async function api(req, res, p, m, body, json) {
    if (p === '/api/agent-browser' && m === 'GET') return json(res, 200, await view()), true;
    if (p.startsWith('/api/agent-browser/file/') && m === 'GET') {
      const f = filePath(decodeURIComponent(p.slice('/api/agent-browser/file/'.length)));
      return (f ? sendFile(res, f) : json(res, 404, { error: 'Not found' })), true;
    }
    try {
      if (p === '/api/agent-browser/file' && m === 'POST') return json(res, 200, saveFile(body)), true;
      if (p === '/api/agent-browser/open' && m === 'POST') { await ensure(DATA_DIR, /^https?:\/\//.test(body.url || '') ? body.url : ''); watch(); return json(res, 200, await view()), true; }
      if (p === '/api/agent-browser/window' && m === 'POST') { // Chrome's own window on screen (to sign in to Google) or out of sight again
        if (MODE !== 'chrome') return json(res, 400, { error: 'Only for the Chrome browser' }), true;
        if (body.show && !(await alive())) await ensure(DATA_DIR);
        shown = !!body.show; if (shown) unkeep();
        if (!(await setShown(shown))) shown = false;
        if (!shown) watch();
        return json(res, 200, await view()), true;
      }
      if (p === '/api/agent-browser/close' && m === 'POST') { await close(); return json(res, 200, await view()), true; }
      if (p === '/api/agent-browser/agents' && m === 'POST') { const r = await connect(body.on !== false); return json(res, 200, { ...(await view()), result: r }), true; }
    } catch (e) { return json(res, 500, { error: e.message }), true; }
    return false;
  }
  return { api, upgrade: liveView(DATA_DIR), filePath, registrar: { targets, registered, connect, fromChorus } };
};

// ───────────── live view: the page as pictures for Kite (/ws/browser), with mouse and keyboard going back ─────────────
// One DevTools connection for every viewer; it stays open only while somebody looks.
function liveView(DATA_DIR) {
  const WebSocket = require('ws');
  const vss = new WebSocket.WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
  const clients = new Set(), tabs = new Map(), pending = new Map();
  let cdp = null, connecting = null, msgId = 0, session = null, cur = null, size = { w: 1600, h: 1000 }, lastFrame = 0, lastPic = null, shownAt = 0;
  const send = (ws, o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
  const sendAll = (o, frame) => { const s = JSON.stringify(o); for (const c of clients) if (c.readyState === 1 && !(frame && c.bufferedAmount > 2e6)) c.send(s); };
  const isTab = t => t.type === 'page' && !/^(chrome:\/\/omnibox|devtools:|chrome-extension:)/.test(t.url);
  const tabList = () => [...tabs.values()].map(t => ({ id: t.targetId, title: t.title || t.url, url: t.url, on: t.targetId === cur }));
  const sendTabs = () => sendAll({ t: 'tabs', tabs: tabList() });

  function call(method, params = {}, sessionId) {
    if (!cdp) return Promise.reject(new Error('The browser is closed'));
    const id = ++msgId; cdp.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); setTimeout(() => pending.delete(id) && reject(new Error(method + ' timed out')), 10000); });
  }
  function connect() {
    if (cdp) return Promise.resolve(true);
    return connecting || (connecting = (async () => {
      const v = await alive();
      if (!v) return false;
      const ws = new WebSocket(v.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 256 << 20 });
      const ok = await new Promise(res => { ws.once('open', () => res(true)); ws.once('error', () => res(false)); });
      if (!ok) return false;
      cdp = ws;
      ws.on('message', d => { try { onMsg(JSON.parse(d)); } catch {} });
      ws.on('close', () => { cdp = null; session = null; cur = null; tabs.clear(); lastPic = null; for (const p of pending.values()) p.reject(new Error('The browser closed')); pending.clear(); sendAll({ t: 'state', running: false }); sendTabs(); });
      await call('Target.setDiscoverTargets', { discover: true });
      for (const t of (await call('Target.getTargets')).targetInfos) if (isTab(t)) tabs.set(t.targetId, t);
      sendAll({ t: 'state', running: true }); sendTabs();
      const first = [...tabs.keys()][0]; if (first) show(first).catch(() => {});
      return true;
    })().finally(() => { connecting = null; }));
  }
  function onMsg(m) {
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); return m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
    const P = m.params || {};
    if (m.method === 'Target.targetCreated' || m.method === 'Target.targetInfoChanged') {
      const t = P.targetInfo, known = tabs.has(t.targetId);
      if (!isTab(t)) { if (known) { tabs.delete(t.targetId); sendTabs(); } return; }
      tabs.set(t.targetId, t); sendTabs();
      if (!known && m.method === 'Target.targetCreated') show(t.targetId).catch(() => {}); // a new tab (an agent opened one, or you did): show it
      if (!cur) show(t.targetId).catch(() => {});
    }
    if (m.method === 'Target.targetDestroyed') {
      tabs.delete(P.targetId);
      if (cur === P.targetId) { cur = null; session = null; const next = [...tabs.keys()].pop(); if (next) show(next).catch(() => {}); }
      sendTabs();
    }
    if (m.method === 'Target.detachedFromTarget' && P.sessionId === session) session = null;
    if (m.method === 'Page.screencastFrame' && m.sessionId === session) {
      call('Page.screencastFrameAck', { sessionId: P.sessionId }, session).catch(() => {});
      lastFrame = Date.now(); lastPic = { t: 'frame', data: P.data, w: P.metadata.deviceWidth, h: P.metadata.deviceHeight };
      sendAll(lastPic, true);
    }
  }
  async function show(id) {
    if (!cdp || !tabs.has(id)) return;
    const old = session; cur = id; session = null; shownAt = Date.now(); sendTabs();
    if (old) { call('Page.stopScreencast', {}, old).catch(() => {}); call('Target.detachFromTarget', { sessionId: old }).catch(() => {}); }
    const r = await call('Target.attachToTarget', { targetId: id, flatten: true });
    if (cur !== id) return call('Target.detachFromTarget', { sessionId: r.sessionId }).catch(() => {});
    session = r.sessionId;
    await call('Page.enable', {}, session).catch(() => {});
    call('Target.activateTarget', { targetId: id }).catch(() => {}); // the real window shows the same tab
    cast();
  }
  const cast = () => session && call('Page.startScreencast', { format: 'jpeg', quality: 75, maxWidth: size.w, maxHeight: size.h, everyNthFrame: 1 }, session).catch(() => {});
  // the screencast only sends a picture when something changes; a page that does not draw at all (minimised window) gets a screenshot now and then
  setInterval(async () => {
    if (!clients.size) return;
    if (!cdp) return connect().catch(() => {});
    if (!session || Date.now() - lastFrame < 2500 || Date.now() - shownAt < 1500) return;
    const s = session;
    try {
      const [shot, lm] = await Promise.all([call('Page.captureScreenshot', { format: 'jpeg', quality: 70 }, s), call('Page.getLayoutMetrics', {}, s)]);
      if (s !== session) return;
      const vp = lm.cssVisualViewport || lm.layoutViewport; lastFrame = Date.now();
      lastPic = { t: 'frame', data: shot.data, w: vp.clientWidth, h: vp.clientHeight }; sendAll(lastPic, true);
    } catch {}
  }, 1000).unref();

  const KEYS = { a: 'selectAll', c: 'copy', x: 'cut', v: 'paste', z: 'undo', y: 'redo' };
  async function input(m) {
    if (m.t === 'open') { await ensure(DATA_DIR, /^https?:\/\//.test(m.url || '') ? m.url : ''); return connect(); }
    if (m.t === 'size') { size = { w: Math.max(320, Math.min(2560, m.w | 0)), h: Math.max(240, Math.min(1600, m.h | 0)) }; return cast(); }
    if (!cdp) return;
    const S = session;
    switch (m.t) {
      case 'mouse': if (!S) return; return call('Input.dispatchMouseEvent', { type: m.type, x: +m.x || 0, y: +m.y || 0, button: m.button || 'none', buttons: m.buttons | 0, clickCount: m.clickCount | 0, modifiers: m.mod | 0, deltaX: +m.dx || 0, deltaY: +m.dy || 0 }, S);
      case 'key': if (!S) return; {
        const cmd = (m.mod & 2 || m.mod & 4) && m.type !== 'keyUp' && KEYS[String(m.key).toLowerCase()];
        return call('Input.dispatchKeyEvent', { type: m.type, key: m.key, code: m.code, windowsVirtualKeyCode: m.kc | 0, nativeVirtualKeyCode: m.kc | 0, modifiers: m.mod | 0, autoRepeat: !!m.rep, ...(m.text ? { text: m.text, unmodifiedText: m.text } : {}), ...(cmd ? { commands: [cmd] } : {}) }, S);
      }
      case 'text': if (!S) return; return call('Input.insertText', { text: String(m.text || '').slice(0, 20000) }, S);
      case 'go': {
        let u = String(m.url || '').trim(); if (!u || !S) return;
        if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = /^[^\s/]+\.[^\s]{2,}/.test(u) || /^localhost/.test(u) ? 'https://' + u : 'https://www.google.com/search?q=' + encodeURIComponent(u);
        return call('Page.navigate', { url: u }, S);
      }
      case 'back': case 'forward': {
        if (!S) return; const h = await call('Page.getNavigationHistory', {}, S), e = h.entries[h.currentIndex + (m.t === 'back' ? -1 : 1)];
        return e && call('Page.navigateToHistoryEntry', { entryId: e.id }, S);
      }
      case 'reload': return S && call('Page.reload', {}, S);
      case 'tab': return show(m.id);
      case 'close': return call('Target.closeTarget', { targetId: m.id });
      case 'new': return call('Target.createTarget', { url: /^https?:\/\//.test(m.url || '') ? m.url : 'chrome://newtab/' });
      case 'quit': return call('Browser.close');
    }
  }
  vss.on('connection', ws => {
    clients.add(ws);
    ws.on('message', d => { let m; try { m = JSON.parse(d); } catch { return; } input(m).catch(e => send(ws, { t: 'error', error: e.message })); });
    ws.on('close', () => {
      clients.delete(ws);
      if (!clients.size && cdp) { const c = cdp; if (session) call('Page.stopScreencast', {}, session).catch(() => {}); setTimeout(() => { if (!clients.size && cdp === c) c.close(); }, 500); }
    });
    if (cdp) { send(ws, { t: 'state', running: true }); send(ws, { t: 'tabs', tabs: tabList() }); if (lastPic) send(ws, lastPic); }
    else { send(ws, { t: 'state', running: false }); connect().catch(() => {}); }
  });
  return (req, socket, head) => vss.handleUpgrade(req, socket, head, ws => vss.emit('connection', ws, req));
}
