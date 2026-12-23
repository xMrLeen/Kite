// Chorus Lyrics on the desktop (public/lyrics.js → "In front of every program"): a free object in front of every program, like the
// bomb timers (lib/desktop-bombs.js). The mouse goes through it except while it is on the words' box: then you drag it anywhere and
// pull its corner to scale it. The page in it (public/lyrics-float.html) finds what plays and the words on its own, so it keeps
// going while the Chorus window sleeps in the tray. Where it was left is kept in <userData>/desktop-lyrics.json, its size (font px)
// in the shared prefs (localStorage.chorusLyrics.fs). Started by desktop/main.js; it lives with the server files, so it updates with them.
const { BrowserWindow, ipcMain, screen, app } = require('electron');
const path = require('path');
const fs = require('fs');
// the window: the box (room for two lines at the font size), room above it for the button row and around it for the corner;
// all of it but the box lets clicks through. Same numbers as public/lyrics-core.js (fsOf) and lyrics-float.html.
const M = 12, TOP = 44, BOT = 12, FS_MIN = 14, FS_MAX = 72, SIZES = { s: 18, m: 26, l: 36 };
const fsOf = p => { const v = +(p && p.fs); return Number.isFinite(v) && v > 0 ? Math.max(FS_MIN, Math.min(FS_MAX, Math.round(v))) : SIZES[p && p.size] || SIZES.m; };
const sizeFor = (fs, wa) => ({ width: Math.round(Math.max(240, Math.min(fs * 22, wa.width - 2 * M - 8))) + 2 * M, height: TOP + Math.ceil(fs * 3.3) + BOT });
const keepOn = (b, d) => ({ x: Math.round(Math.max(d.x, Math.min(d.x + d.width - b.width, b.x))), y: Math.round(Math.max(d.y, Math.min(d.y + d.height - b.height, b.y))), width: b.width, height: b.height });
const sideOf = (b, d) => { const c = (b.x + b.width / 2 - d.x) / d.width; return c < 0.38 ? 'left' : c > 0.62 ? 'right' : 'center'; };

module.exports = function start({ getWin, URL, ROOT }) {
  const PRE = path.join(ROOT, 'lib', 'lyrics-preload.js');
  const FILE = path.join(app.getPath('userData'), 'desktop-lyrics.json');
  let w = null, look = { fs: SIZES.m, plate: true }, pos = null, demoDue = false;
  try { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); if (Number.isFinite(j.x) && Number.isFinite(j.y)) pos = { x: j.x, y: j.y }; } catch {}
  const main = () => { const m = getWin(); return m && !m.isDestroyed() ? m : null; };
  const fromMain = e => { const m = main(); return !!m && e.sender === m.webContents && !!e.senderFrame && e.senderFrame.url.startsWith(URL); };
  const mine = e => !!w && !w.isDestroyed() && e.sender === w.webContents;
  const live = () => !!w && !w.isDestroyed();
  function spot() { // where it was left, kept on a screen; else bottom right above the taskbar
    const d = pos ? screen.getDisplayNearestPoint({ x: Math.round(pos.x), y: Math.round(pos.y) }).workArea : screen.getPrimaryDisplay().workArea;
    const s = sizeFor(look.fs, d);
    return keepOn({ x: pos ? pos.x : d.x + d.width - s.width - 12, y: pos ? pos.y : d.y + d.height - s.height - 4, ...s }, d);
  }
  // a new size: the side it sits on stays put (its right edge on the right of the screen, its middle in the middle), the top too
  function resize(side) {
    if (!live()) return;
    const b = w.getBounds(), d = screen.getDisplayMatching(b).workArea, s = sizeFor(look.fs, d);
    if (s.width === b.width && s.height === b.height) return;
    side = side || sideOf(b, d);
    const x = side === 'right' ? b.x + b.width - s.width : side === 'center' ? Math.round(b.x + (b.width - s.width) / 2) : b.x;
    w.setBounds(keepOn({ x, y: b.y, ...s }, d));
  }
  const keep = () => { if (!live()) return; const [x, y] = w.getPosition(); pos = { x, y }; try { fs.writeFileSync(FILE, JSON.stringify(pos)); } catch {} };
  // its look to the page; { demo: true } shows a sample line there (Settings → "Show it"), also when it is still loading
  const send = extra => {
    if (!live()) return;
    if (w.webContents.isLoading()) { if (extra && extra.demo) demoDue = true; return; }
    w.webContents.send('chorus:lyrics-prefs', { ...look, ...(extra || {}) });
  };
  function open() {
    if (live()) return;
    const p = spot();
    const me = new BrowserWindow({ ...p, frame: false, transparent: true, backgroundColor: '#00000000', resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
      skipTaskbar: true, alwaysOnTop: true, hasShadow: false, show: false, focusable: false, title: 'Chorus Lyrics', webPreferences: { preload: PRE, contextIsolation: true, sandbox: true, backgroundThrottling: false } });
    w = me;
    // 'screen-saver': on Windows (Electron 33) the lower levels and the alwaysOnTop option alone do not keep it on top (lib/desktop-bombs.js)
    const top = () => { try { if (!me.isDestroyed()) me.setAlwaysOnTop(true, 'screen-saver'); } catch {} };
    top();
    me.setIgnoreMouseEvents(true, { forward: true }); // see-through; the page catches the mouse over its buttons (chorus:lyrics-mouse)
    me.setMenu(null);
    me.loadURL(URL + '/lyrics-float.html').catch(() => {});
    me.once('ready-to-show', () => { if (!me.isDestroyed()) { me.showInactive(); top(); } }); // never takes the focus from what you type in
    me.webContents.on('did-finish-load', () => { const d = demoDue; demoDue = false; send(d ? { demo: true } : null); });
    me.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    me.webContents.on('will-navigate', e => e.preventDefault());
    me.on('closed', () => { if (w === me) w = null; });
  }
  function close() { if (live()) w.close(); w = null; }
  // from the Chorus window: { on, prefs: { fs, plate } (or the older { size }), demo } → { on }
  ipcMain.handle('chorus:lyrics', (e, a = {}) => {
    if (!fromMain(e)) return null;
    if (a.prefs && typeof a.prefs === 'object') { look = { fs: fsOf(a.prefs), plate: a.prefs.plate !== false }; resize(); }
    if (a.on === true) { open(); send(); } else if (a.on === false) close();
    if (a.demo === true) send({ demo: true });
    return { on: live() };
  });
  // from the object on the desktop
  ipcMain.on('chorus:lyrics-mouse', (e, on) => { if (mine(e)) w.setIgnoreMouseEvents(!on, { forward: true }); });
  ipcMain.on('chorus:lyrics-move', (e, x, y) => { if (mine(e) && Number.isFinite(x) && Number.isFinite(y)) w.setPosition(Math.round(x), Math.round(y)); });
  // its corner pulled: the new font size, and the side that stays put (the page knows it from the text alignment)
  ipcMain.on('chorus:lyrics-scale', (e, size, side) => {
    if (!mine(e) || !Number.isFinite(+size)) return;
    look.fs = fsOf({ fs: +size }); resize(['left', 'center', 'right'].includes(side) ? side : null);
  });
  ipcMain.on('chorus:lyrics-act', (e, a) => {
    if (!mine(e)) return;
    a = String(a);
    if (a === 'moved') return keep();
    const m = main();
    if (a === 'show') { if (m) { m.show(); m.focus(); } return; }
    if (a === 'app' || a === 'off') { if (m) m.webContents.send('chorus:lyrics-act', a); close(); }
  });
  return { close };
};
