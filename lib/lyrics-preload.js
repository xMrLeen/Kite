// Preload of Chorus Lyrics on the desktop (lib/desktop-lyrics.js, public/lyrics-float.js): its look comes in; its clicks, moves and size go out.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('chorusLyricsWin', {
  onPrefs: cb => { ipcRenderer.on('chorus:lyrics-prefs', (e, p) => cb(p || {})); }, // { fs, plate, demo? }
  act: a => ipcRenderer.send('chorus:lyrics-act', String(a)),                        // moved, app (back into Chorus), off, show
  mouse: on => ipcRenderer.send('chorus:lyrics-mouse', !!on),                        // catch the mouse over the box, let it through elsewhere
  move: (x, y) => ipcRenderer.send('chorus:lyrics-move', Number(x), Number(y)),
  scale: (fs, side) => ipcRenderer.send('chorus:lyrics-scale', Number(fs), String(side || '')), // its corner pulled: font px, the side that stays put
});
