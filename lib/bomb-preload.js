// Preload of a bomb on the desktop (lib/desktop-bombs.js, public/bomb-float.js): its state comes in, its clicks and moves go out.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('chorusBomb', {
  onState: cb => { ipcRenderer.on('chorus:bomb-state', (e, b) => cb(b)); },
  act: a => ipcRenderer.send('chorus:bomb-act', String(a)),                // pause, more, done, in, x, moved, show
  mouse: on => ipcRenderer.send('chorus:bomb-mouse', !!on),               // catch the mouse over the bomb, let it through elsewhere
  move: (x, y) => ipcRenderer.send('chorus:bomb-move', Number(x), Number(y)),
});
