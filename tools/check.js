'use strict';
/* npm run check: every script of the app parses (the project has no build step, no TypeScript and no linter; this is the
   stand-in), and the newer client layers print nothing to the console in production. */
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const dirs = ['public', 'lib', 'tools', 'test/unit', 'desktop'], files = ['server.js']; // desktop: main.js once sat here with half a line commented out, and nothing noticed
for (const d of dirs) for (const f of fs.readdirSync(path.join(ROOT, d))) if (f.endsWith('.js')) files.push(path.join(d, f));
const QUIET = ['public/i18n.js', 'public/net-core.js', 'public/net.js', 'public/status-core.js', 'public/status.js', 'public/dictate-core.js', 'public/dictate.js', 'public/remote.js', 'public/desktop.js', 'public/motion.js', 'lib/remote.js', 'lib/sessions.js', 'lib/team.js'];
let bad = 0;
for (const f of files) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  if (/^\s*(import|export)\s/m.test(src)) continue; // ES modules are checked by the browser
  try { new vm.Script(src.replace(/^#!.*/, ''), { filename: f }); } catch (e) { bad++; console.log('✗ ' + f + ': ' + e.message); continue; }
  if (QUIET.includes(f.replace(/\\/g, '/')) && /\bconsole\.(log|debug|info|warn)\(/.test(src)) { bad++; console.log('✗ ' + f + ': console output in production code'); }
}
console.log(bad ? bad + ' problem(s)' : '✓ ' + files.length + ' files parse, no console output in the remote/dictation/team layers');
process.exit(bad ? 1 : 0);
