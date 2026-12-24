#!/usr/bin/env node
'use strict';
// Prints a one-time sign-in link (valid 5 minutes) for the Kite server running on this computer.
// It proves you are on this machine by reading the local sign-in key from the data folder (lib/auth.js), so no password is involved.
// Use it before GitHub/Google sign-in is set up, or on a Raspberry Pi over SSH:  node tools/signin-link.js  → open the link on your phone.
//   --port 7777   another port (default: KITE_PORT / PORT / 7777)
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const DATA_DIR = require('../lib/legacy').dataDir();
require('../lib/auth').loadEnvFile(DATA_DIR);
const i = process.argv.indexOf('--port');
const PORT = Number(i > 0 ? process.argv[i + 1] : (process.env.KITE_PORT || process.env.PORT)) || 7777;

let key = '';
try { key = fs.readFileSync(path.join(DATA_DIR, 'local-signin.key'), 'utf8').trim(); }
catch { console.error('No local sign-in key in ' + DATA_DIR + '. Start Kite once first (and KITE_LOCAL_SIGNIN must not be 0).'); process.exit(1); }

const body = JSON.stringify({ link: true });
const r = http.request({ host: '127.0.0.1', port: PORT, method: 'POST', path: '/auth/local', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-kite-local-key': key } }, res => {
  let s = ''; res.on('data', d => s += d);
  res.on('end', () => {
    let j = {}; try { j = JSON.parse(s); } catch {}
    if (res.statusCode !== 200 || !j.link) { console.error('Kite refused: ' + (j.error || res.statusCode)); process.exit(1); }
    console.log('\nOne-time sign-in link (5 minutes, works once):\n\n  ' + j.link + '\n');
  });
});
r.on('error', e => { console.error('Kite is not running on port ' + PORT + ' (' + e.message + ')'); process.exit(1); });
r.end(body);
