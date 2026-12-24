// Preload of Kite Lyrics on the desktop (lib/desktop-lyrics.js, public/lyrics-float.js): its look comes in; its clicks, moves and size go out.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('kiteLyricsWin', {
  onPrefs: cb => { ipcRenderer.on('kite:lyrics-prefs', (e, p) => cb(p || {})); }, // { fs, plate, demo? }
  act: a => ipcRenderer.send('kite:lyrics-act', String(a)),                        // moved, app (back into Kite), off, show
  mouse: on => ipcRenderer.send('kite:lyrics-mouse', !!on),                        // catch the mouse over the box, let it through elsewhere
  move: (x, y) => ipcRenderer.send('kite:lyrics-move', Number(x), Number(y)),
  scale: (fs, side) => ipcRenderer.send('kite:lyrics-scale', Number(fs), String(side || '')), // its corner pulled: font px, the side that stays put
});
