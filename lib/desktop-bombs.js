// Bomb timers on the desktop (public/bomb.js → "On the desktop"): each a small see-through window in front of every program.
// The Chorus window keeps the timers (its localStorage) and sends their state here; clicks on a desktop bomb go back to it.
// Started by desktop/main.js; it lives with the server files, so it updates with them.
const { BrowserWindow, ipcMain, screen } = require('electron');
const path = require('path');
const W = 170, H = 184; // the bomb, its time, and room for the buttons that show on hover (the rest lets clicks through)

module.exports = function start({ getWin, URL, ROOT }) {
  const PRE = path.join(ROOT, 'lib', 'bomb-preload.js');
  const wins = new Map(); // bomb id -> BrowserWindow
  const main = () => { const w = getWin(); return w && !w.isDestroyed() ? w : null; };
  const fromMain = e => { const m = main(); return !!m && e.sender === m.webContents && !!e.senderFrame && e.senderFrame.url.startsWith(URL); };
  const idOf = e => { for (const [id, w] of wins) if (!w.isDestroyed() && e.sender === w.webContents) return id; return null; };
  function spot(b, i) { // where Chorus showed it, kept on a screen; else bottom right above the taskbar
    let x = Number(b.sx) - 10, y = Number(b.sy) - 6; // the page sits 10 / 6 px into the window (public/bomb-float.html)
    if (!Number.isFinite(x) || !Number.isFinite(y)) { const wa = screen.getPrimaryDisplay().workArea; x = wa.x + wa.width - W - 24; y = wa.y + wa.height - H - 16 - i * 120; }
    const d = screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }).workArea;
    return { x: Math.round(Math.max(d.x, Math.min(d.x + d.width - W, x))), y: Math.round(Math.max(d.y, Math.min(d.y + d.height - 110, y))) };
  }
  function open(b, i) {
    const p = spot(b, i);
    const w = new BrowserWindow({ x: p.x, y: p.y, width: W, height: H, frame: false, transparent: true, backgroundColor: '#00000000', resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
      skipTaskbar: true, alwaysOnTop: true, hasShadow: false, show: false, focusable: true, title: 'Chorus timer', webPreferences: { preload: PRE, contextIsolation: true, sandbox: true, backgroundThrottling: false } });
    // 'screen-saver': on Windows (Electron 33) the lower levels and the alwaysOnTop option alone do not keep it on top (tested 2026-11-04)
    const top = () => w.setAlwaysOnTop(true, 'screen-saver');
    top();
    w.setIgnoreMouseEvents(true, { forward: true }); // see-through; the page catches the mouse only over the bomb (chorus:bomb-mouse)
    w.setMenu(null);
    w.loadURL(URL + '/bomb-float.html');
    w.once('ready-to-show', () => { w.showInactive(); top(); }); // never takes the focus from what you are typing in
    w.on('closed', () => { if (wins.get(b.id) === w) wins.delete(b.id); });
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    wins.set(b.id, w);
    return w;
  }
  ipcMain.handle('chorus:bombs-hello', e => fromMain(e));
  ipcMain.on('chorus:bombs', (e, list) => {
    if (!fromMain(e) || !Array.isArray(list)) return;
    const keep = new Set();
    list.slice(0, 12).forEach((b, i) => {
      if (!b || typeof b.id !== 'string' || !b.id) return;
      keep.add(b.id);
      let w = wins.get(b.id); if (!w || w.isDestroyed()) w = open(b, i);
      const send = () => { if (!w.isDestroyed()) w.webContents.send('chorus:bomb-state', b); };
      if (w.webContents.isLoading()) w.webContents.once('did-finish-load', send); else send();
    });
    for (const [id, w] of wins) if (!keep.has(id)) { wins.delete(id); if (!w.isDestroyed()) w.close(); }
  });
  // from a desktop bomb
  ipcMain.on('chorus:bomb-mouse', (e, on) => { const w = wins.get(idOf(e)); if (w) w.setIgnoreMouseEvents(!on, { forward: true }); });
  ipcMain.on('chorus:bomb-move', (e, x, y) => { const w = wins.get(idOf(e)); if (w && Number.isFinite(x) && Number.isFinite(y)) w.setPosition(Math.round(x), Math.round(y)); });
  ipcMain.on('chorus:bomb-act', (e, a) => {
    const id = idOf(e), w = wins.get(id), m = main(); if (!id || !m) return;
    a = String(a);
    if (a === 'show') { m.show(); m.focus(); return; }
    if (!/^(pause|more|done|in|x|moved)$/.test(a)) return;
    const d = a === 'moved' && w ? (([x, y]) => ({ x: x + 10, y: y + 6 }))(w.getPosition()) : {};
    m.webContents.send('chorus:bomb-act', id, a, d);
  });
  return { close: () => { for (const w of wins.values()) if (!w.isDestroyed()) w.close(); wins.clear(); } };
};
