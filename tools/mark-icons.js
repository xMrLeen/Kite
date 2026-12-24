'use strict';
/* Makes every picture of the Kite logo: the vectors in public/brand (kite.svg, kite-sail.svg, kite-wing.svg, kite-tail.svg, logo.svg,
   mark.svg), favicons, app icons, .ico and .icns files, maskable and monochrome, and the ones with the name (og-image, launch screens).
   A yellow kite in the sky: a blue plate, a white sail, a yellow wing, and a yellow tail that is also a terminal's cursor.
   Run with Electron (it draws on a canvas): desktop\node_modules\electron\dist\electron.exe tools/mark-icons.js
   The same three paths are in public/intro.js, and as points in lib/computer.cs (Ui.Mark): change them there too. */
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), BRAND = path.join(ROOT, 'public', 'brand');
app.setPath('userData', path.join(require('os').tmpdir(), 'kite-mark-icons'));

const LOGO = { // in a 1000 px space, centred
  sail: 'M729.2 24.1Q757.3 20 741 43.2L258.3 732.6Q242 755.8 243 727.5L262.5 121Q263.4 92.7 291.5 88.5Z',
  wing: 'M785.5 74.4Q801.8 51.2 807.5 79L896.7 512.3Q902.5 540.1 876.1 550.7L312.9 776.5Q286.6 787 302.8 763.8Z',
  tail: 'M178.4 807.6Q185.7 797.2 196.1 804.5L256.6 846.8Q267 854.1 259.7 864.6L186.2 969.5Q178.9 980 168.4 972.7L108 930.4Q97.5 923.1 104.9 912.6Z',
};
const SKY = ['#2F8BFF', '#0A4FD0'], NIGHT = ['#12264E', '#080D1A'], PLATE = SKY, WHITE = '#FFFFFF', YELLOW = '#FFC61A', INK = '#10203A', BOX = 'viewBox="0 0 1000 1000"';

// draws one picture in the page and returns PNG bytes as base64
function drawFn() {
  return async function (o) {
    const w = o.w || o.size, h = o.h || o.size, c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
    if (o.plate) { // the sky, and on app icons a thin light on the upper edge, like the glass in the app
      const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, o.plate[0]); g.addColorStop(1, o.plate[1]);
      x.fillStyle = g; x.beginPath(); x.roundRect(0, 0, w, h, o.round ? w * o.round : 0); x.fill();
      if (o.round && w >= 48) { const e = Math.max(1, w / 128), r = x.createLinearGradient(0, 0, 0, h); r.addColorStop(0, 'rgba(255,255,255,.55)'); r.addColorStop(.4, 'rgba(255,255,255,.08)'); r.addColorStop(1, 'rgba(255,255,255,.12)'); x.strokeStyle = r; x.lineWidth = e; x.beginPath(); x.roundRect(e / 2, e / 2, w - e, h - e, w * o.round - e / 2); x.stroke(); }
    }
    const side = o.side || w * o.scale, cx = o.cx == null ? w / 2 : o.cx, cy = o.cy == null ? h / 2 : o.cy;
    if (side) {
      x.save(); x.translate(cx, cy); x.scale(side / 1000, side / 1000); x.translate(-500, -500);
      for (const [k, col] of [['sail', o.c], ['wing', o.p], ['tail', o.p]]) { if (o.only && !o.only.includes(k)) continue; x.fillStyle = o.mono || col; x.fill(new Path2D(o.logo[k])); }
      x.restore();
    }
    for (const t of o.text || []) { x.font = t.weight + ' ' + t.size + 'px "DM Sans"'; await document.fonts.load(x.font, t.s); x.letterSpacing = (t.track || 0) + 'px'; x.textAlign = 'center'; x.textBaseline = 'alphabetic'; x.fillStyle = t.color; x.fillText(t.s, t.x == null ? w / 2 : t.x, t.y); }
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
// .icns (macOS): a header, then one block per size
function icns(by) {
  const T = [['icp4', 16], ['icp5', 32], ['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic08', 256], ['ic13', 256], ['ic09', 512], ['ic14', 512], ['ic10', 1024]];
  const parts = T.map(([t, s]) => { const h = Buffer.alloc(8); h.write(t, 0, 'ascii'); h.writeUInt32BE(by[s].length + 8, 4); return Buffer.concat([h, by[s]]); });
  const head = Buffer.alloc(8); head.write('icns', 0, 'ascii'); head.writeUInt32BE(8 + parts.reduce((n, b) => n + b.length, 0), 4);
  return Buffer.concat([head, ...parts]);
}

process.on('unhandledRejection', e => { console.error(e); app.exit(1); }); // never hang on a failed draw
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await w.loadURL('about:blank');
  const font = fs.readFileSync(path.join(ROOT, 'public', 'fonts', 'dm-sans-latin-opsz-normal.woff2')).toString('base64');
  await w.webContents.executeJavaScript(`(async () => { const f = new FontFace('DM Sans', 'url(data:font/woff2;base64,${font})', { weight: '100 1000' }); await f.load(); document.fonts.add(f); return true; })()`);
  const draw = async o => Buffer.from(await w.webContents.executeJavaScript('(' + drawFn().toString() + ')(' + JSON.stringify({ logo: LOGO, c: WHITE, p: YELLOW, ...o }) + ')'), 'base64');
  const out = (name, buf) => { fs.writeFileSync(name, buf); console.log('wrote', path.relative(ROOT, name), buf.length); };
  const brand = (name, buf) => out(path.join(BRAND, name), buf);
  const extra = async (name, o) => { if (fs.existsSync(path.join(BRAND, name))) brand(name, await draw(o)); }; // pictures only some copies keep

  // the vectors
  const pth = (k, col) => `<path${col ? ` fill="${col}"` : ''} d="${LOGO[k]}"/>`, svg = (note, body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" ${BOX}><!-- ${note} -->${body}</svg>\n`);
  brand('kite.svg', svg('Kite logo, colour master: white sail, yellow wing and tail (#FFC61A), no background.', pth('sail', WHITE) + pth('wing', YELLOW) + pth('tail', YELLOW)));
  brand('kite-sail.svg', svg('the sail of the kite. Black: the app paints it through a CSS mask in the text colour (sky.css).', pth('sail')));
  brand('kite-wing.svg', svg('the wing of the kite; same viewBox as kite-sail.svg. Painted in the chosen colour.', pth('wing')));
  brand('kite-tail.svg', svg('the tail of the kite, which is also a cursor; same viewBox as kite-sail.svg. Painted in the chosen colour, blinks while an agent works.', pth('tail')));
  brand('mark.svg', svg('the whole kite in one colour, for a CSS mask.', pth('sail') + pth('wing') + pth('tail')));

  // small sizes get a bigger logo, so it still reads at 16 px
  const tile = size => draw({ size, plate: PLATE, round: .225, scale: size <= 24 ? .82 : size <= 48 ? .76 : .68 });
  // app icons on the sky
  const appPng = {};
  for (const s of [16, 24, 32, 48, 64, 128, 180, 192, 256, 512, 1024]) { appPng[s] = await tile(s); brand(`app-${s}.png`, appPng[s]); }
  brand('apple-touch-icon.png', await draw({ size: 180, plate: PLATE, scale: .62 })); // iOS rounds it itself
  const appIco = ico([16, 24, 32, 48, 64, 128, 256].map(s => [s, appPng[s]]));
  brand('app.ico', appIco); brand('app.icns', icns(appPng));
  out(path.join(ROOT, 'public', 'icon.ico'), appIco);       // window and taskbar (desktop/main.js)
  out(path.join(ROOT, 'public', 'icon.png'), appPng[512]);  // tray and other platforms
  // favicons: the logo on its plate, so the white sail reads on light and dark tabs alike
  const fav = {};
  for (const s of [16, 32, 48]) { fav[s] = await tile(s); brand(`favicon-${s}.png`, fav[s]); }
  brand('favicon.ico', ico([16, 32, 48].map(s => [s, fav[s]])));
  // Android: maskable (full bleed, the logo inside the safe circle) and monochrome (white on nothing)
  for (const s of [192, 512]) brand(`maskable-${s}.png`, await draw({ size: s, plate: PLATE, scale: .54 }));
  brand('monochrome-512.png', await draw({ size: 512, scale: .8, mono: '#FFFFFF' }));
  brand('badge-96.png', await draw({ size: 96, scale: .88, mono: '#FFFFFF' }));
  // the vector app icon: the logo on the rounded plate
  const k = 64 * .68 / 1000;
  const tileSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="${SKY[0]}"/><stop offset="1" stop-color="${SKY[1]}"/></linearGradient></defs><rect width="64" height="64" rx="14.4" fill="url(#s)"/>`
    + `<g transform="translate(32 32) scale(${k.toFixed(6)}) translate(-500 -500)">${pth('sail', WHITE)}${pth('wing', YELLOW)}${pth('tail', YELLOW)}</g></svg>\n`;
  out(path.join(ROOT, 'public', 'icon.svg'), Buffer.from(tileSvg)); brand('logo.svg', Buffer.from(tileSvg));

  // with the name: the link preview and the iPhone's launch screens
  brand('og-image.png', await draw({ w: 1200, h: 630, plate: NIGHT, side: 270, cy: 205, text: [{ s: 'Kite', size: 132, weight: 800, track: -1, color: WHITE, y: 468 }, { s: 'Your coding agents, from your phone.', size: 30, weight: 400, color: '#B4C0D6', y: 535 }] }));
  for (const [W, H] of [[1290, 2796], [1179, 2556], [1170, 2532], [1242, 2688], [750, 1334]])
    brand(`launch-${W}x${H}.png`, await draw({ w: W, h: H, plate: NIGHT, side: W * .3, cy: H * .44, text: [{ s: 'Kite', size: W * .13, weight: 800, track: -W * .001, color: WHITE, y: H * .44 + W * .3 }] }));

  // the layers behind the older looks (public/brand.css): the sail, and wing and tail in the logo's yellow
  await extra('logo-part-neutral-256.png', { size: 256, scale: .92, only: ['sail'] }); await extra('logo-part-left-256.png', { size: 256, scale: .92, only: ['wing'] }); await extra('logo-part-right-256.png', { size: 256, scale: .92, only: ['tail'] });
  await extra('logo-part-neutral-512.png', { size: 512, scale: .92, only: ['sail'] }); await extra('logo-part-left-512.png', { size: 512, scale: .92, only: ['wing'] }); await extra('logo-part-right-512.png', { size: 512, scale: .92, only: ['tail'] });
  // the bare logo in sizes, for dark and for light grounds, and the name on its own
  for (const s of [128, 256, 512, 1024]) await extra(`logo-${s}.png`, { size: s, scale: .92 });
  for (const s of [256, 1024]) await extra(`logo-on-light-${s}.png`, { size: s, scale: .92, c: INK });
  await extra('logo-mono-light-1024.png', { size: 1024, scale: .92, mono: '#FFFFFF' }); await extra('logo-mono-dark-1024.png', { size: 1024, scale: .92, mono: INK });
  for (const s of [512, 1024]) {
    await extra(`lockup-${s}.png`, { size: s, side: s * .56, cy: s * .36, text: [{ s: 'Kite', size: s * .27, weight: 800, track: -s * .002, color: WHITE, y: s * .9 }] });
    await extra(`wordmark-${s}.png`, { w: s, h: Math.round(s * .4), side: 0, scale: 0, text: [{ s: 'Kite', size: s * .4, weight: 800, track: -s * .003, color: WHITE, y: s * .32 }] });
  }
  app.exit(0);
});
