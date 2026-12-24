'use strict';
// Puts the official Node.js 24 for Windows into desktop/vendor/tools, for the installer. The download is checked against nodejs.org's SHA-256 list.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { execFileSync } = require('child_process');
const BASE = 'https://nodejs.org/dist/latest-v24.x/';
const vendor = path.join(__dirname, '..', 'desktop', 'vendor'), tools = path.join(vendor, 'tools');
const get = async f => { const r = await fetch(BASE + f); if (!r.ok) throw new Error(f + ': HTTP ' + r.status); return Buffer.from(await r.arrayBuffer()); };
(async () => {
  if (fs.existsSync(tools)) throw new Error(tools + ' is already there. Move it away first.');
  const m = /^([0-9a-f]{64}) {2}(node-v[\d.]+-win-x64)\.zip$/m.exec((await get('SHASUMS256.txt')).toString());
  if (!m) throw new Error('no Windows zip in SHASUMS256.txt');
  const zip = await get(m[2] + '.zip');
  if (crypto.createHash('sha256').update(zip).digest('hex') !== m[1]) throw new Error('the download is damaged');
  fs.mkdirSync(vendor, { recursive: true });
  fs.writeFileSync(path.join(vendor, 'node.zip'), zip);
  execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', 'node.zip'], { cwd: vendor });
  fs.renameSync(path.join(vendor, m[2]), tools);
  fs.rmSync(path.join(vendor, 'node.zip'));
  // agents installed with this npm go to the user's own folder, so a Chorus update does not remove them
  fs.writeFileSync(path.join(tools, 'node_modules', 'npm', 'npmrc'), 'prefix=${APPDATA}\\npm\n');
  console.log(m[2]);
})().catch(e => { console.error(e.message); process.exit(1); });
