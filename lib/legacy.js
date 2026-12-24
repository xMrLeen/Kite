'use strict';
/* The names from before. The app was called BridgeForge, then Chorus, and is Kite since 3.0. What was set up under an old name keeps
   working: the data folder (~/.chorus or ~/.bridgeforge) is used where it is, and CHORUS_* variables count as KITE_* ones.
   Loaded first by everything that starts on its own (server.js, desktop/main.js, tools/signin-link.js, the MCP servers). */
const fs = require('fs'), path = require('path'), os = require('os');

const nameOf = k => k.replace(/^CHORUS(?=_|$)/, 'KITE');
for (const k of Object.keys(process.env)) if (nameOf(k) !== k && process.env[nameOf(k)] === undefined) process.env[nameOf(k)] = process.env[k];

const NEW = path.join(os.homedir(), '.kite');
function dataDir() {
  return process.env.KITE_HOME || process.env.BRIDGEFORGE_HOME
    || [NEW, path.join(os.homedir(), '.chorus'), path.join(os.homedir(), '.bridgeforge')].find(d => fs.existsSync(d)) || NEW;
}
module.exports = { nameOf, dataDir };
