// The Kite window as glass over your wallpaper (Windows). The window is see-through, and lib/wallglass.cs keeps a window right behind it
// that shows only the desktop's wallpaper at that spot, also a live one (Wallpaper Engine). The page (public/theme.js, public/sky.css)
// takes its painted sky away as soon as the wallpaper is really there, so without it (switched off, another system, the program could
// not be built) Kite looks as before. Settings → General → Appearance switches it; the choice is kept in <userData>/desktop-glass.json.
// Used by desktop/main.js; it lives with the server files, so it updates with them.
const { app, ipcMain, nativeTheme } = require('electron');
const { spawn, execFile } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');

const WIN = process.platform === 'win32' && Number(os.release().split('.')[2]) >= 17763;
const BAR = 32; // the height of Windows' own buttons, drawn over the page (public/sky.css leaves this strip free)
const SRC = path.join(__dirname, 'wallglass.cs');

// what desktop/main.js adds to its window: see-through, and Windows' buttons without the grey title bar
const options = () => WIN ? { transparent: true, backgroundColor: '#00000000', titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: nativeTheme.shouldUseDarkColors ? '#F1F5FC' : '#10203A', height: BAR } } : {};

let win = null, proc = null, state = { on: false, tone: null }, wanted = true, tries = 0, url = '';
const prefsFile = () => path.join(app.getPath('userData'), 'desktop-glass.json');
const view = () => WIN ? { wanted, on: wanted && state.on, tone: state.tone } : null;
const live = () => !!win && !win.isDestroyed();
const tell = () => { try { if (live()) win.webContents.send('kite:glass-changed', view()); } catch {} };

// the program is built once per version, with what Windows brings along (as lib/computer.ps1 does)
let building = null;
function build() {
  const dir = path.join(app.getPath('userData'), 'glass'), exe = path.join(dir, 'wallglass-' + crypto.createHash('sha256').update(fs.readFileSync(SRC)).digest('hex').slice(0, 10) + '.exe');
  if (fs.existsSync(exe)) return Promise.resolve(exe);
  return building || (building = new Promise((ok, bad) => {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = exe + '.' + process.pid + '.exe', q = s => "'" + s.replace(/'/g, "''") + "'";
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; Add-Type -Path ${q(SRC)} -ReferencedAssemblies System.Windows.Forms,System.Drawing -OutputAssembly ${q(tmp)} -OutputType WindowsApplication`],
      { windowsHide: true, timeout: 60000 }, e => {
        try { if (!e) fs.renameSync(tmp, exe); } catch {}
        if (!fs.existsSync(exe)) return bad(e || new Error('not built'));
        try { for (const f of fs.readdirSync(dir)) if (path.join(dir, f) !== exe) try { fs.unlinkSync(path.join(dir, f)); } catch {} } catch {} // older versions
        ok(exe);
      });
  }).finally(() => { building = null; }));
}
function stop() { const p = proc; proc = null; if (p) try { p.kill(); } catch {} if (state.on) { state.on = false; tell(); } }
async function run() {
  if (!WIN || !wanted || !live() || proc) return;
  let exe; try { exe = await build(); } catch (e) { return console.error('Wallpaper glass:', e.message); }
  if (!wanted || !live() || proc) return;
  const p = proc = spawn(exe, [String(win.getNativeWindowHandle().readBigUInt64LE(0)), String(process.pid)], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  p.stdin.on('error', () => {}); let buf = '';
  p.stdout.on('data', d => {
    buf += d; let i, news = false;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (p !== proc) continue;
      if (l === 'on' || l === 'off') { state.on = l === 'on'; news = true; if (state.on) tries = 0; }
      const m = /^tone (\d+) (\d+) (\d+) (\d+)$/.exec(l); if (m) { state.tone = { r: +m[1], g: +m[2], b: +m[3], lum: +m[4] / 100 }; news = true; }
    }
    if (news) tell();
  });
  p.on('error', () => {});
  p.on('exit', () => { if (p !== proc) return; proc = null; state.on = false; tell(); if (live() && wanted && ++tries < 4) setTimeout(run, 1500 * tries); });
}
function attach(w, base) { // every new Kite window (one that slept in the background comes back as a new one)
  if (!WIN) return;
  stop(); win = w; url = base; tries = 0;
  w.once('closed', () => { if (win === w) { stop(); win = null; } });
  w.webContents.on('did-finish-load', tell);
  if (w.isVisible()) run(); else w.once('show', run);
}
function start() {
  if (!WIN) return;
  try { const j = JSON.parse(fs.readFileSync(prefsFile(), 'utf8')); if (typeof j.on === 'boolean') wanted = j.on; } catch {}
  // from the page: {} asks, { on } switches, { light } gives Windows' buttons the page's text colour
  ipcMain.handle('kite:glass', (e, a = {}) => {
    if (!live() || e.sender !== win.webContents || !e.senderFrame || !e.senderFrame.url.startsWith(url)) return null; // only Kite itself
    if (typeof a.on === 'boolean' && a.on !== wanted) { wanted = a.on; try { fs.writeFileSync(prefsFile(), JSON.stringify({ on: wanted })); } catch {} tries = 0; if (wanted) run(); else stop(); tell(); }
    if (typeof a.light === 'boolean') try { win.setTitleBarOverlay({ color: '#00000000', symbolColor: a.light ? '#10203A' : '#F1F5FC', height: BAR }); } catch {}
    return view();
  });
  app.on('will-quit', stop);
}
module.exports = { options, attach, start, stop };
