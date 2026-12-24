// Kite desktop app (Electron). Runs the server with your system Node.js so native terminals work.
const { app, BrowserWindow, Tray, Menu, nativeImage, shell, session, ipcMain, dialog } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const http = require('http');

const PORT = Number(process.env.PORT || 7777);
const URL = 'http://localhost:' + PORT;
const ROOT = app.isPackaged ? path.join(process.resourcesPath, 'kite') : path.join(__dirname, '..');
const LEGACY = require(path.join(ROOT, 'lib', 'legacy.js')); // CHORUS_* variables and the data folder from before the rename
app.setName('Kite');
// until 3.0 the app was called Chorus: the window's own data (theme, layout, sign-ins, full screen or not) moves over once. While an
// old Chorus still runs its folder cannot be moved: then it is used where it is, and the move is tried again at the next start.
(() => {
  if (app.commandLine.hasSwitch('user-data-dir')) return;
  const fs = require('fs'), now = path.join(app.getPath('appData'), 'Kite'), old = path.join(app.getPath('appData'), 'Chorus');
  if (fs.existsSync(path.join(now, 'Local State')) || !fs.existsSync(path.join(old, 'Local State'))) return;
  try { try { fs.rmdirSync(now); } catch {} fs.renameSync(old, now); } catch { app.setPath('userData', old); }
})();
// Node.js ships with the installer (desktop/vendor/tools, see tools/fetch-node.js). Agent CLIs can be put there too.
// It goes at the end of PATH: a CLI the user installed on their own still wins.
const TOOLS = app.isPackaged ? path.join(process.resourcesPath, 'tools') : path.join(__dirname, 'vendor', 'tools');
const HAS_TOOLS = require('fs').existsSync(path.join(TOOLS, process.platform === 'win32' ? 'node.exe' : 'bin/node'));
const WEB_PARTITION = 'persist:kite-web'; // the dashboard's built-in browser (public/dashweb.js): its own cookies, kept between starts
// the agents' browser next to the chat (lib/appbrowser.js, public/browser.js); it lives with the server files, so it updates with them
const AGENT = (() => { try { return require(path.join(ROOT, 'lib', 'appbrowser.js')); } catch (e) { console.error('Agent browser:', e.message); return null; } })();
if (AGENT) AGENT.early(app);
// window.kiteDesktop in the page: Windows' own folder dialog, paths of dropped folders (it lives with the server files too)
const PRELOAD = require('fs').existsSync(path.join(ROOT, 'lib', 'desktop-preload.js')) ? path.join(ROOT, 'lib', 'desktop-preload.js') : undefined;
ipcMain.handle('kite:pick-folder', async (e, { start, title } = {}) => {
  if (!e.senderFrame || !e.senderFrame.url.startsWith(URL)) return null; // only Kite itself
  const owner = BrowserWindow.fromWebContents(e.sender) || win;
  const r = await dialog.showOpenDialog(owner, { title: title || 'Choose a folder', defaultPath: start && require('fs').existsSync(start) ? start : undefined, properties: ['openDirectory', 'createDirectory', 'dontAddToRecent'] });
  return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
});
// bomb timers on the desktop, in front of every program (public/bomb.js); it lives with the server files too
const BOMBS = (() => { try { return require(path.join(ROOT, 'lib', 'desktop-bombs.js')); } catch (e) { console.error('Desktop bombs:', e.message); return null; } })();
// lyrics of what plays, in front of every program (public/lyrics.js); it lives with the server files too
const LYRICS = (() => { try { return require(path.join(ROOT, 'lib', 'desktop-lyrics.js')); } catch (e) { console.error('Desktop lyrics:', e.message); return null; } })();
// the window as glass over your wallpaper (public/sky.css); it lives with the server files too
const GLASS = (() => { try { return require(path.join(ROOT, 'lib', 'desktop-glass.js')); } catch (e) { console.error('Wallpaper glass:', e.message); return null; } })();
let win = null, tray = null, server = null, quitting = false;

const alive = () => new Promise(res => { const r = http.get(URL + '/api/state', x => { x.resume(); res(x.statusCode === 200); }); r.on('error', () => res(false)); r.setTimeout(800, () => { r.destroy(); res(false); }); });
async function ensureServer() {
  if (await alive()) return;
  const env = { ...process.env, PORT: String(PORT), HOST: process.env.HOST || '0.0.0.0' };
  const pathKey = Object.keys(env).find(k => k.toUpperCase() === 'PATH') || 'PATH';
  if (HAS_TOOLS) env[pathKey] = (env[pathKey] ? env[pathKey] + path.delimiter : '') + TOOLS;
  if (HAS_TOOLS && env.APPDATA) env[pathKey] += path.delimiter + path.join(env.APPDATA, 'npm'); // where the bundled npm puts agents (tools/fetch-node.js)
  const node = process.env.KITE_NODE || (HAS_TOOLS ? path.join(TOOLS, process.platform === 'win32' ? 'node.exe' : 'bin/node') : 'node');
  server = spawn(node, [path.join(ROOT, 'server.js')], { cwd: ROOT, env, windowsHide: true, stdio: 'ignore' });
  server.on('error', e => { require('electron').dialog.showErrorBox('Kite', 'Could not start the server (' + node + ').\n\n' + e.message); app.quit(); });
  for (let i = 0; i < 60; i++) { if (await alive()) return; await new Promise(r => setTimeout(r, 250)); }
}
// No passwords (lib/auth.js): on its own PC the app signs itself in with the local key from the data folder, which only this
// Windows user can read. The server accepts it only straight over loopback, never through a proxy. The session lands in the window's cookies.
async function localSignIn() {
  const fs = require('fs'), os = require('os');
  const dataDir = LEGACY.dataDir();
  let key = ''; try { key = fs.readFileSync(path.join(dataDir, 'local-signin.key'), 'utf8').trim(); } catch { return; }
  const call = (method, p, headers, body) => new Promise((res, rej) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, method, path: p, headers }, x => { let s = ''; x.on('data', d => s += d); x.on('end', () => { try { res({ status: x.statusCode, json: JSON.parse(s) }); } catch { res({ status: x.statusCode, json: {} }); } }); });
    r.on('error', rej); r.setTimeout(5000, () => r.destroy(new Error('timeout'))); r.end(body);
  });
  const have = (await session.defaultSession.cookies.get({ url: URL, name: 'bf_session' }))[0];
  if (have && (await call('GET', '/api/state', { cookie: 'bf_session=' + have.value })).json.authed) return; // still signed in
  const body = '{}';
  const r = await call('POST', '/auth/local', { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-kite-local-key': key }, body);
  if (r.status !== 200 || !r.json.token) throw new Error(r.json.error || 'HTTP ' + r.status);
  await session.defaultSession.cookies.set({ url: URL, name: 'bf_session', value: r.json.token, httpOnly: true, sameSite: 'strict', expirationDate: Math.floor(Date.now() / 1000) + (r.json.maxAge || 2592000) });
}
// Kite starts in real full screen (no title bar, no taskbar). F11 switches between full screen and a window; the tray menu and the
// command palette do too, and "Start in full screen" can be switched off there. The choice is kept in <userData>/desktop-prefs.json.
const prefs = { fullscreen: true, sleep: false };
const prefsFile = () => path.join(app.getPath('userData'), 'desktop-prefs.json');
function loadPrefs() { try { const j = JSON.parse(require('fs').readFileSync(prefsFile(), 'utf8')); for (const k of ['fullscreen', 'sleep']) if (typeof j[k] === 'boolean') prefs[k] = j[k]; } catch {} }
function savePrefs() { try { require('fs').writeFileSync(prefsFile(), JSON.stringify(prefs)); } catch {} }
let firstShow = true; // started hidden (with Windows): the full screen comes when the window is first opened
const has = () => !!win && !win.isDestroyed(); // the window can be gone (a page closed itself): opening Kite makes a new one
function reveal() {
  clearTimeout(sleepT); sleepT = null;
  if (!has()) { // asleep (see below), or the window is gone: a new one, where the old one was
    const o = asleep ? { url: woke(asleepUrl), full: asleepFull } : {};
    asleep = false; firstShow = false; createWindow(false, o); return;
  }
  if (firstShow) { firstShow = false; if (prefs.fullscreen && !win.isVisible()) try { win.setFullScreen(true); } catch {} }
  win.show(); win.focus();
}
// ── memory in the background ──
// In the tray the page is told that nobody looks (public/desktop.js makes document.hidden true), so what only draws or polls stops.
// "Save memory in the background" (tray menu, Settings; off unless you switch it on) goes further: five minutes after the window went
// to the tray, the window is closed for real (unloading the page alone gave nothing back: measured). That frees what the page and
// its drawing held; the terminals and agents run on in the server and are back as they were when you open Kite again (a new
// window on the same page, with the short start). While it sleeps, what lives in the page pauses: "Hey Kite", desktop notifications, desktop timers.
const SLEEP_AFTER = Number(process.env.KITE_SLEEP_AFTER_MS) || 5 * 60000;
let asleep = false, asleepUrl = '', asleepFull = false, sleepT = null;
// the page a sleeping Kite comes back to; ?woke tells public/boot.js that this is no new start (the short start, not the long one)
const woke = u => { if (!u || !u.startsWith(URL)) return URL; const i = u.indexOf('#'), base = i < 0 ? u : u.slice(0, i), hash = i < 0 ? '' : u.slice(i); return base + (/[?&]woke\b/.test(base) ? '' : (base.includes('?') ? '&' : '?') + 'woke=1') + hash; };
const tellPage = hidden => { try { if (has() && !asleep) win.webContents.send('kite:window', { hidden }); } catch {} };
const wake = () => { clearTimeout(sleepT); sleepT = null; }; // you are back before it fell asleep
function sleepSoon(ms = SLEEP_AFTER) {
  clearTimeout(sleepT); sleepT = null;
  if (!prefs.sleep || asleep || !has() || win.isVisible()) return;
  sleepT = setTimeout(async () => {
    if (!prefs.sleep || asleep || !has() || win.isVisible()) return;
    let busy = false; // a call or a dictation is running in the page: not now
    try { busy = await win.webContents.executeJavaScript('!!(window.kiteBusy && window.kiteBusy())', true); } catch {}
    if (busy) return sleepSoon(60000);
    if (!has() || win.isVisible()) return;
    try { asleepUrl = win.webContents.getURL(); asleepFull = win.isFullScreen(); const w = win; asleep = true; win = null; w.destroy(); if (tray) tray.setContextMenu(trayMenu()); } catch { asleep = false; }
  }, ms);
}
const bgView = () => ({ sleep: prefs.sleep, asleep, after: SLEEP_AFTER });
ipcMain.handle('kite:background', (e, a = {}) => {
  if (!has() || !e.senderFrame || !e.senderFrame.url.startsWith(URL)) return null; // only Kite itself
  if (typeof a.sleep === 'boolean') { prefs.sleep = a.sleep; savePrefs(); if (tray) tray.setContextMenu(trayMenu()); if (!a.sleep) clearTimeout(sleepT); }
  return bgView();
});
const fullView = () => ({ on: has() && win.isFullScreen(), atStart: prefs.fullscreen });
ipcMain.handle('kite:fullscreen', (e, a = {}) => {
  if (!has() || !e.senderFrame || !e.senderFrame.url.startsWith(URL)) return null; // only Kite itself
  try {
    if (a.toggle) win.setFullScreen(!win.isFullScreen()); else if (typeof a.on === 'boolean') win.setFullScreen(a.on);
    if (typeof a.atStart === 'boolean') { prefs.fullscreen = a.atStart; savePrefs(); if (tray) tray.setContextMenu(trayMenu()); }
  } catch {}
  return fullView();
});
function createWindow(hidden, o = {}) { // o: { url, full } when a sleeping Kite wakes up
  // the boot screen's colour (public/index.html) as the background: no flash before the first frame.
  // not throttled: the agents' pages live in this window, also while it sits in the tray
  win = new BrowserWindow({ width: 1440, height: 900, minWidth: 760, minHeight: 520, show: !hidden, fullscreen: !hidden && (typeof o.full === 'boolean' ? o.full : prefs.fullscreen), backgroundColor: '#0A1120', title: 'Kite',
    icon: path.join(ROOT, 'public', process.platform === 'win32' ? 'icon.ico' : 'icon.png'), autoHideMenuBar: true, titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default', ...(GLASS ? GLASS.options() : {}),
    webPreferences: { contextIsolation: true, webviewTag: true, backgroundThrottling: false, preload: PRELOAD } });
  if (!hidden) firstShow = false;
  if (GLASS) try { GLASS.attach(win, URL); } catch (e) { console.error('Wallpaper glass:', e.message); }
  win.webContents.on('before-input-event', (e, input) => { // F11, as in every browser
    if (input.type === 'keyDown' && input.key === 'F11' && !input.alt && !input.control && !input.meta && !input.shift) { e.preventDefault(); try { win.setFullScreen(!win.isFullScreen()); } catch {} }
  });
  const told = on => { try { win.webContents.send('kite:fullscreen-changed', { on, atStart: prefs.fullscreen }); } catch {} if (tray) tray.setContextMenu(trayMenu()); };
  win.on('enter-full-screen', () => told(true)); win.on('leave-full-screen', () => told(false));
  win.loadURL(o.url || URL);
  win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith(URL)) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: '#0C0C0E' } }; shell.openExternal(url); return { action: 'deny' }; });
  win.on('close', e => { if (!quitting) { e.preventDefault(); win.hide(); } }); // sessions keep running in the tray
  win.on('hide', () => { tellPage(true); sleepSoon(); });
  win.on('show', () => { wake(); tellPage(false); });
  win.on('minimize', () => tellPage(true)); win.on('restore', () => tellPage(false));
  if (hidden) win.webContents.once('did-finish-load', () => { tellPage(true); sleepSoon(); }); // started into the tray
}
// The dashboard's browser is a <webview>: any website, so it gets no Node, no preload and a session of its own.
function setupWebBrowser() {
  const ses = session.fromPartition(WEB_PARTITION);
  ses.setUserAgent(ses.getUserAgent().replace(/ Electron\/\S+/, '').replace(/(Gecko\)) \S+ (Chrome\/)/, '$1 $2')); // plain Chrome: some sign-in pages turn an "embedded browser" away
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(['fullscreen', 'clipboard-sanitized-write'].includes(perm)));
  app.on('web-contents-created', (e, wc) => {
    wc.on('will-attach-webview', (ev, prefs, params) => {
      const agent = AGENT && params.partition === AGENT.PARTITION;
      if (params.partition !== WEB_PARTITION && !agent) return ev.preventDefault();
      delete prefs.preload; prefs.nodeIntegration = false; prefs.contextIsolation = true; prefs.sandbox = true;
      if (agent) prefs.backgroundThrottling = false; // agents keep working while you look elsewhere
    });
    // a link that wants a new window opens in the same view (the agents' browser opens a tab instead, see lib/appbrowser.js)
    wc.on('did-attach-webview', (ev, guest) => { if (AGENT && guest.session === session.fromPartition(AGENT.PARTITION)) return; guest.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) guest.loadURL(url).catch(() => {}); return { action: 'deny' }; }); });
  });
}
const trayMenu = () => Menu.buildFromTemplate([
  { label: 'Open Kite', click: () => reveal() },
  { label: 'Usage dashboard', click: () => { asleepUrl = URL + '/#usage'; const was = asleep; reveal(); if (!was && has()) win.loadURL(URL + '/#usage'); } },
  { type: 'separator' },
  { label: 'Full screen (F11)', type: 'checkbox', checked: has() && win.isFullScreen(), click: i => { reveal(); try { win.setFullScreen(i.checked); } catch {} } },
  { label: 'Start in full screen', type: 'checkbox', checked: prefs.fullscreen, click: i => { prefs.fullscreen = i.checked; savePrefs(); } },
  { label: 'Save memory in the background', type: 'checkbox', checked: prefs.sleep, click: i => { prefs.sleep = i.checked; savePrefs(); if (i.checked) sleepSoon(); else clearTimeout(sleepT); } },
  { label: 'Start with Windows', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin, click: i => app.setLoginItemSettings({ openAtLogin: i.checked, args: ['--hidden'] }) },
  { type: 'separator' },
  { label: 'Quit (stops all terminals)', click: () => { quitting = true; app.quit(); } },
]);
function createTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(ROOT, 'public', 'icon.png')).resize({ width: 16, height: 16 }));
  tray.setToolTip('Kite – terminals keep running'); tray.setContextMenu(trayMenu());
  tray.on('click', () => { has() && win.isVisible() ? win.focus() : reveal(); });
}
if (process.platform === 'win32') app.setAppUserModelId('app.kite.desktop'); // own taskbar group + notifications signed "Kite"
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => reveal());
  app.whenReady().then(async () => {
    session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(['media', 'clipboard-read', 'clipboard-sanitized-write', 'notifications', 'pointerLock'].includes(perm))); // pointerLock: mouse look in the office's first-person view
    setupWebBrowser();
    if (AGENT) try { AGENT.start({ app, getWin: () => win }); } catch (e) { console.error('Agent browser:', e.message); }
    await ensureServer();
    await localSignIn().catch(e => console.error('Local sign-in:', e.message));
    if (BOMBS) try { BOMBS({ getWin: () => win, URL, ROOT }); } catch (e) { console.error('Desktop bombs:', e.message); }
    if (LYRICS) try { LYRICS({ getWin: () => win, URL, ROOT }); } catch (e) { console.error('Desktop lyrics:', e.message); }
    if (GLASS) try { GLASS.start(); } catch (e) { console.error('Wallpaper glass:', e.message); }
    loadPrefs();
    createWindow(process.argv.includes('--hidden')); createTray(); // --hidden: started with Windows, straight into the tray (never shown first: no flash)
  });
  // Quitting also closes the agents' browser: that Chrome runs out of sight in a process of its own (so it survives a restart of the
  // server), and until now it stayed behind after Kite was quit, with its window keeper: about 300 MB that nothing used any more.
  let leaving = false;
  app.on('before-quit', e => {
    quitting = true;
    if (leaving) return;
    leaving = true; e.preventDefault();
    let done = false;
    const go = () => { if (done) return; done = true; if (server) server.kill(); app.quit(); };
    try { const B = require(path.join(ROOT, 'lib', 'agentbrowser.js')); (B.MODE === 'chrome' ? B.close() : Promise.resolve()).then(go, go); } catch { go(); }
    setTimeout(go, 2500); // never hold the quit up
  });
  app.on('window-all-closed', e => e.preventDefault && e.preventDefault());
}
