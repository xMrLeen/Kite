// Preload of the Chorus desktop window (desktop/main.js): the few things a web page cannot do on its own.
// Websites in <webview>s never get it (main.js removes the preload there).
const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('chorusDesktop', {
  pickFolder: (start, title) => ipcRenderer.invoke('chorus:pick-folder', { start: String(start || ''), title: String(title || '') }), // Windows' own folder dialog → path or null
  pathFor: file => { try { return webUtils.getPathForFile(file) || ''; } catch { return ''; } }, // a dropped file or folder → where it is on disk
  // bomb timers on the desktop (public/bomb.js, lib/desktop-bombs.js): true once the main process can show them
  bombsReady: () => ipcRenderer.invoke('chorus:bombs-hello').then(ok => !!ok, () => false),
  bombs: list => ipcRenderer.send('chorus:bombs', Array.isArray(list) ? list : []),
  onBombAct: cb => { ipcRenderer.on('chorus:bomb-act', (e, id, a, d) => cb(id, a, d || {})); },
  // lyrics over every program (public/lyrics.js, lib/desktop-lyrics.js): { on, prefs } → { on }; null with an older app
  lyrics: a => ipcRenderer.invoke('chorus:lyrics', a || {}).catch(() => null),
  onLyricsAct: cb => { ipcRenderer.on('chorus:lyrics-act', (e, a) => cb(String(a))); }, // 'app' (back into Chorus) or 'off', from the strip
  // the window in real full screen (desktop/main.js): {} asks, { toggle: true }, { on }, { atStart } change → { on, atStart }; null with an older app
  fullscreen: a => ipcRenderer.invoke('chorus:fullscreen', a || {}).catch(() => null),
  onFullscreen: cb => { ipcRenderer.on('chorus:fullscreen-changed', (e, v) => cb(v || {})); },
  // the window went to the tray or was minimised ({ hidden: true }) or is back: the page itself cannot tell, it is never throttled
  onWindow: cb => { ipcRenderer.on('chorus:window', (e, v) => cb(v || {})); },
  // "save memory in the background": {} asks, { sleep } changes → { sleep, asleep, after }; null with an older app
  background: a => ipcRenderer.invoke('chorus:background', a || {}).catch(() => null),
});
