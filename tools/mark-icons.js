'use strict';
/* Makes every icon from the Chorus logo (the C with its prompt ">|", public/brand/chorus-c.svg):
   favicons, app icons, .ico files, maskable and monochrome. Flat: one dark plate, a white C, the orange prompt; no gradient.
   Run with Electron (it draws on a canvas): desktop\node_modules\electron\dist\electron.exe tools/mark-icons.js
   The pictures with the wordmark (og-image, launch screens) are not made here. */
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), BRAND = path.join(ROOT, 'public', 'brand');
app.setPath('userData', path.join(require('os').tmpdir(), 'chorus-mark-icons'));

// the logo in a 1254 px space; the same paths as brand/c.svg, c-gt.svg, c-bar.svg
const LOGO = {
  c: 'M538 120H910Q930 120 930 140V258Q930 278 910 278H535A130 132 0 0 0 405 410V530A130 130 0 0 0 535 660H910Q930 660 930 680V788Q930 808 910 808H538A270 270 0 0 1 268 538V390A270 270 0 0 1 538 120Z',
  gt: 'M498 368Q498 357 508 362L647 451Q661 465 647 479L508 575Q498 581 498 570V525L584 469L498 413Z',
  bar: 'M733 354Q733 352 735 352H776Q778 352 778 354V585Q778 587 776 587H735Q733 587 733 585Z',
  cx: 599, cy: 464, size: 688, // centre and the larger side of the C
};
const PLATE = '#0F0F15', WHITE = '#F7F7F5', ORANGE = '#FA8006', INK = '#16181C';

// draws one icon in the page and returns PNG bytes as base64
function drawFn() {
  return function (o) {
    const c = document.createElement('canvas'); c.width = c.height = o.size; const x = c.getContext('2d');
    const s = o.size;
    if (o.plate) { x.fillStyle = o.plate; x.beginPath(); x.roundRect(0, 0, s, s, o.round ? s * o.round : 0); x.fill(); }
    const k = s * o.scale / o.logo.size;
    x.save(); x.translate(s / 2, s / 2); x.scale(k, k); x.translate(-o.logo.cx, -o.logo.cy);
    x.fillStyle = o.mono || o.c; x.fill(new Path2D(o.logo.c));
    x.fillStyle = o.mono || o.p; x.fill(new Path2D(o.logo.gt)); x.fill(new Path2D(o.logo.bar));
    x.restore();
    return c.toDataURL('image/png').split(',')[1];
  };
}
// .ico: a header, one entry per size, then the PNGs as they are
function ico(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let off = head.length;
  pngs.forEach(([size, buf], i) => { const e = 6 + 16 * i; head[e] = size >= 256 ? 0 : size; head[e + 1] = size >= 256 ? 0 : size; head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6); head.writeUInt32LE(buf.length, e + 8); head.writeUInt32LE(off, e + 12); off += buf.length; });
  return Buffer.concat([head, ...pngs.map(p => p[1])]);
}

process.on('unhandledRejection', e => { console.error(e); app.exit(1); }); // never hang on a failed draw
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await w.loadURL('about:blank');
  const draw = async o => Buffer.from(await w.webContents.executeJavaScript('(' + drawFn().toString() + ')(' + JSON.stringify({ logo: LOGO, c: WHITE, p: ORANGE, ...o }) + ')'), 'base64');
  const out = (name, buf) => { fs.writeFileSync(name, buf); console.log('wrote', path.relative(ROOT, name), buf.length); };
  // small sizes get a bigger logo, so the prompt still reads at 16 px
  const tile = size => draw({ size, plate: PLATE, round: .225, scale: size <= 24 ? .74 : size <= 48 ? .68 : .6 });

  // app icons on the dark plate
  const appPng = {};
  for (const s of [16, 24, 32, 48, 64, 128, 180, 192, 256, 512, 1024]) { appPng[s] = await tile(s); if (s !== 180) out(path.join(BRAND, `app-${s}.png`), appPng[s]); }
  out(path.join(BRAND, 'apple-touch-icon.png'), await draw({ size: 180, plate: PLATE, scale: .56 })); // iOS rounds it itself
  const appIco = ico([16, 24, 32, 48, 64, 128, 256].map(s => [s, appPng[s]]));
  out(path.join(BRAND, 'app.ico'), appIco);
  out(path.join(ROOT, 'public', 'icon.ico'), appIco);       // window and taskbar (desktop/main.js)
  out(path.join(ROOT, 'public', 'icon.png'), appPng[512]);  // tray and other platforms
  // favicons: the logo on its plate, so the white C reads on light and dark tabs alike
  const fav = {};
  for (const s of [16, 32, 48]) { fav[s] = await tile(s); out(path.join(BRAND, `favicon-${s}.png`), fav[s]); }
  out(path.join(BRAND, 'favicon.ico'), ico([16, 32, 48].map(s => [s, fav[s]])));
  // Android: maskable (full bleed, the logo inside the safe circle) and monochrome (white on nothing)
  for (const s of [192, 512]) out(path.join(BRAND, `maskable-${s}.png`), await draw({ size: s, plate: PLATE, scale: .5 }));
  out(path.join(BRAND, 'monochrome-512.png'), await draw({ size: 512, scale: .74, mono: '#FFFFFF' }));
  out(path.join(BRAND, 'badge-96.png'), await draw({ size: 96, scale: .8, mono: '#FFFFFF' }));
  // the vector app icon: the logo at 60 % on the rounded plate
  const k = 64 * .6 / LOGO.size;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14.4" fill="${PLATE}"/>`
    + `<g transform="translate(32 32) scale(${k.toFixed(6)}) translate(${-LOGO.cx} ${-LOGO.cy})"><path fill="${WHITE}" d="${LOGO.c}"/>`
    + `<path fill="${ORANGE}" d="${LOGO.gt}"/><path fill="${ORANGE}" d="${LOGO.bar}"/></g></svg>`;
  out(path.join(ROOT, 'public', 'icon.svg'), Buffer.from(svg));
  out(path.join(BRAND, 'logo.svg'), Buffer.from(svg));
  app.exit(0);
});
