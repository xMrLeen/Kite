'use strict';
/* The agents' browser, built into the Chorus app. Runs in the Electron main process (desktop/main.js loads it).
   The pages are <webview>s in the Chorus window (public/browser.js puts them next to the chat), with a session of their own,
   so whoever signs in there (a Gmail just for the agents) stays signed in and never mixes with Chorus or your own browser.
   Claude Code, Codex and Chorus Chat drive them through Playwright MCP (lib/browser-mcp.js), which wants a Chrome DevTools endpoint:
   we serve one on 127.0.0.1:9333 that is a filter in front of Electron's own DevTools port. It only ever shows these pages, never the
   Chorus window itself, and turns "open a tab" / "close a tab" into tabs in the Chorus window. */
const http = require('http'), fs = require('fs'), path = require('path');

const PARTITION = 'persist:chorus-agent';
const PORT = Number(process.env.CHORUS_BROWSER_PORT) || 9333;
const PATH = '/devtools/browser/chorus';
const ALLOW_BROWSER = new Set(['Browser.getVersion', 'Browser.setDownloadBehavior', 'Browser.cancelDownload', 'Browser.grantPermissions', 'Browser.resetPermissions', 'Browser.getHistograms', 'Browser.getHistogram']);
const NEEDS_CONTEXT = new Set(['Browser.setDownloadBehavior', 'Browser.cancelDownload', 'Browser.grantPermissions', 'Browser.resetPermissions', 'Storage.getCookies', 'Storage.setCookies', 'Storage.clearCookies']);
const sleep = ms => new Promise(r => setTimeout(r, ms));

// before app ready: Electron's own DevTools port, on a free port of the system's choosing (written to <userData>/DevToolsActivePort)
// Off unless CHORUS_BROWSER=app: by default the agents use a real Chrome kept out of sight (lib/agentbrowser.js), because Google
// turns sign-ins away in an embedded browser.
const ON = process.env.CHORUS_BROWSER === 'app';
function early(app) {
  if (ON && !app.commandLine.hasSwitch('remote-debugging-port')) app.commandLine.appendSwitch('remote-debugging-port', '0');
}

function start({ app, getWin }) {
  if (!ON) return null;
  const { session, webContents } = require('electron');
  const WebSocket = require('ws');
  const ses = session.fromPartition(PARTITION);
  ses.setUserAgent(ses.getUserAgent().replace(/ Electron\/\S+/, '').replace(/ Chorus\/\S+/, '')); // a plain Chrome to the sites: some sign-in pages turn an "embedded browser" away
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(['fullscreen', 'clipboard-sanitized-write', 'clipboard-read'].includes(perm)));

  const gone = new Set(), clients = new Set(); // tabs closed in the window (their page lingers until garbage collection); open connections
  const isAgent = wc => !!wc && !wc.isDestroyed() && !gone.has(wc.id) && wc.getType() === 'webview' && wc.session === ses;
  const ours = id => { try { return isAgent(webContents.fromDevToolsTargetId(id)); } catch { return false; } };
  const asPage = t => ({ ...t, type: 'page' }); // Playwright only drives "page" targets; to it, a tab here is a normal Chrome tab

  // new windows from a page (target=_blank, window.open) become tabs of their own
  const hook = wc => wc.on('did-attach-webview', (ev, guest) => {
    if (!isAgent(guest)) return;
    guest.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) ui('open', url).catch(() => {}); return { action: 'deny' }; });
  });
  webContents.getAllWebContents().forEach(hook); app.on('web-contents-created', (e, wc) => hook(wc));

  // the tabs live in the window (public/browser.js, window.ChorusAgentTabs)
  async function ui(fn, arg) {
    const w = getWin();
    if (!w || w.isDestroyed()) throw new Error('The Chorus window is closed');
    const r = await w.webContents.executeJavaScript('window.ChorusAgentTabs ? ChorusAgentTabs.' + fn + '(' + JSON.stringify(arg === undefined ? null : arg) + ') : "no-ui"', true);
    if (r === 'no-ui') throw new Error('This Chorus window does not have the built-in browser yet. Reload it (Ctrl+R).');
    return r;
  }

  // ── Electron's real DevTools endpoint ──
  let upstream = null;
  async function upstreamUrl() {
    if (upstream) return upstream;
    const file = path.join(app.getPath('userData'), 'DevToolsActivePort');
    for (let i = 0; i < 40 && !upstream; i++) {
      try { const [port, p] = fs.readFileSync(file, 'utf8').split(/\r?\n/); if (+port && p) upstream = 'ws://127.0.0.1:' + port + p; } catch {}
      if (!upstream) await sleep(250);
    }
    if (!upstream) throw new Error('Electron has no DevTools port (DevToolsActivePort missing)');
    return upstream;
  }
  function link(onMsg) { // one connection to it, with our own calls
    return upstreamUrl().then(u => new Promise((resolve, reject) => {
      const ws = new WebSocket(u, { perMessageDeflate: false, maxPayload: 256 << 20 });
      const calls = new Map(); let n = 0;
      ws.call = (method, params = {}, sessionId) => new Promise((res, rej) => {
        const id = 2e9 + ++n; calls.set(id, { res, rej });
        ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
        setTimeout(() => calls.delete(id) && rej(new Error(method + ' timed out')), 15000);
      });
      ws.on('message', d => {
        let m; try { m = JSON.parse(d); } catch { return; }
        if (m.id > 2e9) { const c = calls.get(m.id); if (c) { calls.delete(m.id); m.error ? c.rej(new Error(m.error.message)) : c.res(m.result); } return; }
        onMsg(m, d);
      });
      ws.once('open', () => resolve(ws)); ws.once('error', reject);
      ws.on('close', () => { for (const c of calls.values()) c.rej(new Error('closed')); calls.clear(); });
    }));
  }

  // ── which tabs exist: one connection that watches the targets ──
  const reg = new Map(); // targetId -> { info, wcId }
  let regWs = null;
  function note(t) {
    if (!ours(t.targetId)) return reg.delete(t.targetId);
    const wc = webContents.fromDevToolsTargetId(t.targetId);
    reg.set(t.targetId, { info: asPage(t), wcId: wc.id });
  }
  async function watch() {
    try {
      regWs = await link(m => {
        const P = m.params || {};
        if (m.method === 'Target.targetCreated' || m.method === 'Target.targetInfoChanged') note(P.targetInfo);
        if (m.method === 'Target.targetDestroyed') reg.delete(P.targetId);
      });
      regWs.on('close', () => { regWs = null; reg.clear(); setTimeout(watch, 2000); });
      await regWs.call('Target.setDiscoverTargets', { discover: true });
      for (const t of (await regWs.call('Target.getTargets')).targetInfos) note(t);
    } catch (e) { setTimeout(watch, 3000); }
  }
  async function targetOf(wcId) {
    for (let i = 0; i < 200; i++) {
      for (const [id, r] of reg) if (r.wcId === wcId && ours(id)) return id;
      if (i % 20 === 19 && regWs) for (const t of (await regWs.call('Target.getTargets').catch(() => ({ targetInfos: [] }))).targetInfos) note(t);
      await sleep(25);
    }
    throw new Error('The new tab did not come up');
  }
  async function newTab(url) {
    const wcId = await ui('open', /^(https?:|about:blank|data:)/i.test(url || '') ? url : 'about:blank');
    return targetOf(wcId);
  }
  async function contextCall(method, P) {
    if (method === 'Storage.getCookies') return { cookies: (await ses.cookies.get({})).map(c => ({ name: c.name, value: c.value, domain: c.domain, path: c.path, expires: c.expirationDate || -1, size: c.name.length + c.value.length, httpOnly: !!c.httpOnly, secure: !!c.secure, session: !!c.session, sameSite: { lax: 'Lax', strict: 'Strict', no_restriction: 'None' }[c.sameSite] })) };
    if (method === 'Storage.setCookies') {
      for (const c of P.cookies || []) await ses.cookies.set({ url: c.url || ((c.secure ? 'https://' : 'http://') + String(c.domain || '').replace(/^\./, '') + (c.path || '/')), name: c.name, value: c.value, domain: c.domain, path: c.path, secure: c.secure, httpOnly: c.httpOnly, expirationDate: c.expires > 0 ? c.expires : undefined, sameSite: { Lax: 'lax', Strict: 'strict', None: 'no_restriction' }[c.sameSite] });
      return {};
    }
    if (method === 'Storage.clearCookies') { await ses.clearStorageData({ storages: ['cookies'] }); return {}; }
    return {}; // downloads and permissions: Electron's own handling stays
  }
  async function capture(targetId, P) {
    const wc = webContents.fromDevToolsTargetId(targetId); if (!isAgent(wc)) throw new Error('the tab is gone');
    let rect;
    if (P.clip) { // CDP gives the clip in page coordinates, capturePage wants it in the visible part
      const [sx, sy] = await wc.executeJavaScript('[scrollX, scrollY]', true).catch(() => [0, 0]);
      rect = { x: Math.max(0, Math.round(P.clip.x - sx)), y: Math.max(0, Math.round(P.clip.y - sy)), width: Math.max(1, Math.round(P.clip.width)), height: Math.max(1, Math.round(P.clip.height)) };
    }
    let img = await wc.capturePage(rect, { stayHidden: true });
    if (P.clip && P.clip.scale && P.clip.scale !== 1) { const s = img.getSize(); img = img.resize({ width: Math.round(s.width * P.clip.scale), height: Math.round(s.height * P.clip.scale) }); }
    return (P.format === 'jpeg' || P.format === 'webp' ? img.toJPEG(P.quality || 80) : img.toPNG()).toString('base64');
  }
  // taking the <webview> out of the window does not end its page right away (Chromium reports it gone a minute or so later, after
  // garbage collection), so a closed tab is reported closed here at once, and its page is emptied
  function bury(wcId) {
    const wc = webContents.fromId(wcId);
    if (gone.has(wcId) || !isAgent(wc)) return;
    for (const c of clients) c.kill(wc);
    gone.add(wcId); wc.once('destroyed', () => gone.delete(wcId));
    for (const [id, r] of reg) if (r.wcId === wcId) reg.delete(id);
    try { wc.setAudioMuted(true); wc.loadURL('about:blank').catch(() => {}); } catch {}
  }
  async function closeTab(wcId) { await ui('close', wcId).catch(() => {}); bury(wcId); }
  // tabs you closed yourself, and all of them when the window reloads: whatever the window no longer shows (twice in a row, so a tab
  // that is just being made is not caught)
  let missing = new Set();
  setInterval(async () => {
    const live = webContents.getAllWebContents().filter(isAgent); if (!live.length) return (missing = new Set());
    let ids; try { ids = await ui('ids'); } catch { return; }
    if (!Array.isArray(ids)) return;
    const now = new Set(live.filter(w => !ids.includes(w.id)).map(w => w.id));
    for (const id of now) if (missing.has(id)) bury(id);
    missing = now;
  }, 1500).unref();
  const wcOf = id => { const wc = webContents.fromDevToolsTargetId(id); return isAgent(wc) ? wc.id : null; };
  const list = () => [...reg.entries()].filter(([id]) => ours(id)).map(([id, r]) => ({ id, type: 'page', title: r.info.title, url: r.info.url, description: '' }));

  // ── one client (a Playwright MCP, or the live view for Chorus in a normal browser) ──
  function client(cws) {
    const mine = new Set(), drop = new Set(), seen = new Set(), known = new Set(), queued = [];
    let auto = false, up = null, closed = false;
    const toClient = o => { if (cws.readyState === 1) cws.send(typeof o === 'string' ? o : JSON.stringify(o)); };
    const reply = (m, result) => toClient({ id: m.id, result, ...(m.sessionId ? { sessionId: m.sessionId } : {}) });
    const fail = (m, message) => toClient({ id: m.id, error: { code: -32000, message }, ...(m.sessionId ? { sessionId: m.sessionId } : {}) });
    const post = new Map(), answered = new Set(), sess = new Map(); // request id -> rewrite of the answer; answered here already; page session -> targetId

    // a page that is not on screen (Chorus in the tray, the panel closed) draws nothing, so Chrome's screenshot never comes back:
    // after a moment, Electron paints it for us instead
    function shot(m) {
      const t = setTimeout(async () => {
        if (!post.delete(m.id)) return; answered.add(m.id);
        try { reply(m, { data: await capture(sess.get(m.sessionId), m.params || {}) }); } catch (e) { fail(m, 'Screenshot failed: ' + e.message); }
      }, 2500);
      post.set(m.id, r => (clearTimeout(t), r));
      up.send(JSON.stringify(m));
    }
    function fromUp(m, raw) {
      const P = m.params || {};
      if (m.id !== undefined) {
        if (answered.delete(m.id)) return;
        const f = post.get(m.id); if (f) { post.delete(m.id); const r = f(m.result); if (m.result) m.result = r; return toClient(m); }
        return toClient(raw.toString());
      }
      if (m.sessionId) { if (drop.has(m.sessionId)) return; // a page of Chorus itself, being let go
        return toClient(raw.toString()); }
      switch (m.method) {
        case 'Target.attachedToTarget':
          if (ours(P.targetInfo.targetId)) { mine.add(P.sessionId); sess.set(P.sessionId, P.targetInfo.targetId); seen.add(P.targetInfo.targetId); return toClient({ ...m, params: { ...P, targetInfo: asPage(P.targetInfo) } }); }
          drop.add(P.sessionId); // never hand out the Chorus window (or the dashboard's pages)
          if (P.waitingForDebugger) up.call('Runtime.runIfWaitingForDebugger', {}, P.sessionId).catch(() => {});
          return up.call('Target.detachFromTarget', { sessionId: P.sessionId }).catch(() => {});
        case 'Target.detachedFromTarget':
          if (drop.delete(P.sessionId)) return;
          mine.delete(P.sessionId); sess.delete(P.sessionId); return toClient(m);
        case 'Target.targetCreated': case 'Target.targetInfoChanged':
          if (!ours(P.targetInfo.targetId)) return;
          known.add(P.targetInfo.targetId); return toClient({ ...m, params: { targetInfo: asPage(P.targetInfo) } });
        case 'Target.targetDestroyed': case 'Target.targetCrashed':
          if (known.delete(P.targetId) || seen.delete(P.targetId)) toClient(m); return;
        default: return toClient(raw.toString());
      }
    }
    async function fromClient(m) {
      if (m.sessionId) {
        if (drop.has(m.sessionId)) return fail(m, 'No such session');
        if (m.method === 'Page.captureScreenshot' && sess.has(m.sessionId)) return shot(m);
        return up.send(JSON.stringify(m));
      }
      const P = m.params || {}, d = m.method.split('.')[0];
      // these act on a "browser context"; Electron does not show its sessions as such, and without one they would hit the Chorus window's own:
      // answered here, on the agents' session
      if (NEEDS_CONTEXT.has(m.method)) return reply(m, await contextCall(m.method, P));
      switch (m.method) {
        case 'Target.createTarget': {
          const id = await newTab(P.url);
          if (auto) for (let i = 0; i < 200 && !seen.has(id); i++) await sleep(25); // Playwright expects the page to be attached before the answer
          return reply(m, { targetId: id });
        }
        case 'Target.closeTarget': { const wc = wcOf(P.targetId); if (wc == null) return fail(m, 'No such tab'); await closeTab(wc); return reply(m, { success: true }); }
        case 'Target.activateTarget': { const wc = wcOf(P.targetId); if (wc == null) return fail(m, 'No such tab'); await ui('select', wc).catch(() => {}); return reply(m, {}); }
        case 'Target.attachToTarget': case 'Target.getTargetInfo':
          if (m.method === 'Target.getTargetInfo' && !P.targetId) break;
          if (!ours(P.targetId)) return fail(m, 'No such tab'); break;
        case 'Target.detachFromTarget': if (drop.has(P.sessionId)) return reply(m, {}); break;
        case 'Target.getTargets': post.set(m.id, r => r && ({ targetInfos: r.targetInfos.filter(t => ours(t.targetId)).map(asPage) })); break;
        case 'Target.setAutoAttach': auto = !!P.autoAttach; break;
        case 'Target.setDiscoverTargets': case 'Target.getBrowserContexts': break;
        case 'Browser.close': return reply(m, {}); // not the app
        case 'Browser.getWindowForTarget': return reply(m, { windowId: 1, bounds: { left: 0, top: 0, width: 1280, height: 800, windowState: 'normal' } });
        case 'Browser.setWindowBounds': return reply(m, {});
        default:
          if (d === 'Target') return fail(m, m.method + ' is not available in the Chorus browser');
          if (d === 'Browser' && !ALLOW_BROWSER.has(m.method)) return fail(m, m.method + ' is not available in the Chorus browser');
      }
      up.send(JSON.stringify(m));
    }
    cws.on('message', d => {
      let m; try { m = JSON.parse(d); } catch { return; }
      if (!up) return queued.push(m);
      fromClient(m).catch(e => fail(m, e.message));
    });
    const self = { kill(wc) { // the tab was closed: tell this client now
      const of = id => { const w = webContents.fromDevToolsTargetId(id); return w === wc; };
      for (const [sid, tid] of [...sess]) if (of(tid)) {
        sess.delete(sid); mine.delete(sid); drop.add(sid);
        toClient({ method: 'Target.detachedFromTarget', params: { sessionId: sid, targetId: tid } });
        if (up) up.call('Target.detachFromTarget', { sessionId: sid }).catch(() => {});
      }
      for (const tid of new Set([...known, ...seen])) if (of(tid)) { known.delete(tid); seen.delete(tid); toClient({ method: 'Target.targetDestroyed', params: { targetId: tid } }); }
    } };
    clients.add(self);
    cws.on('close', () => { closed = true; clients.delete(self); if (up) up.close(); });
    link(fromUp).then(ws => {
      if (closed) return ws.close();
      up = ws; ws.on('close', () => cws.close());
      for (const m of queued.splice(0)) fromClient(m).catch(e => fail(m, e.message));
    }, e => { cws.close(1011, String(e.message).slice(0, 100)); });
  }

  // ── the endpoint ──
  const vss = new WebSocket.WebSocketServer({ noServer: true, maxPayload: 256 << 20, perMessageDeflate: false });
  vss.on('connection', client);
  const localHost = h => /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(h || '');
  const srv = http.createServer(async (req, res) => {
    const out = (code, o) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(o)); };
    if (!localHost(req.headers.host) || req.headers.origin) return out(403, { error: 'Only for programs on this computer' }); // no web page may drive it
    const u = new URL(req.url, 'http://x'), p = u.pathname.replace(/\/$/, '');
    try {
      if (p === '/json/version') {
        const w = getWin(), ua = ses.getUserAgent();
        return out(200, { Browser: 'Chrome/' + process.versions.chrome, 'Protocol-Version': '1.3', 'User-Agent': ua, 'V8-Version': process.versions.v8, 'WebKit-Version': '537.36', webSocketDebuggerUrl: 'ws://' + req.headers.host + PATH, chorus: { window: !!(w && !w.isDestroyed()) } });
      }
      if (p === '/json' || p === '/json/list') return out(200, list());
      if (p === '/json/new') { if (req.method !== 'PUT') return out(405, { error: 'Use PUT' }); const q = decodeURIComponent(u.search.slice(1)); const id = await newTab(q); return out(200, list().find(t => t.id === id) || { id }); }
      const m = p.match(/^\/json\/(close|activate)\/(.+)$/);
      if (m) { const wc = wcOf(m[2]); if (wc == null) return out(404, { error: 'No such tab' }); await (m[1] === 'close' ? closeTab(wc) : ui('select', wc)); return out(200, { ok: true }); }
      out(404, { error: 'Not found' });
    } catch (e) { out(500, { error: e.message }); }
  });
  srv.on('upgrade', (req, socket, head) => {
    if (!localHost(req.headers.host) || req.headers.origin || !req.url.startsWith(PATH)) return socket.destroy();
    vss.handleUpgrade(req, socket, head, ws => vss.emit('connection', ws, req));
  });
  // 9333 may still be held by the Chrome window of the older agent browser: try again until it is free
  const listen = () => srv.listen(PORT, '127.0.0.1');
  srv.on('error', e => { if (e.code === 'EADDRINUSE') setTimeout(listen, 5000); });
  listen();
  watch();
  return { PARTITION, PORT, isAgent };
}

module.exports = { PARTITION, PORT, ON, early, start };
