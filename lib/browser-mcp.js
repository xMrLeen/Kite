'use strict';
/* What Claude Code, Codex and Kite Chat start as their "kite-browser" MCP server: node browser-mcp.js <Kite data folder>.
   Hands the conversation to Playwright MCP, connected to the agents' browser built into the Kite app (lib/appbrowser.js serves
   the DevTools endpoint; the pages are tabs next to the chat). Before each tool call it checks that the app is there.
   stdout belongs to the MCP protocol: nothing else may be printed there. */
const legacy = require('./legacy'); // first: agentbrowser.js reads KITE_* when it loads
const path = require('path');
const { spawn } = require('child_process');
const ab = require('./agentbrowser');

const dataDir = process.argv[2] || legacy.dataDir();
const cli = path.join(__dirname, '..', 'node_modules', '@playwright', 'mcp', 'cli.js');

// page snapshots and screenshots go to --output-dir, not into the agent's project folder; files added to a chat are saved there too,
// so browser_file_upload may attach them. Full paths, so a screenshot can be attached as it was reported.
const p = spawn(process.execPath, [cli, '--cdp-endpoint', ab.ENDPOINT, '--output-dir', ab.filesDir(dataDir), '--image-responses', 'allow', '--file-paths', 'absolute'], { stdio: ['pipe', 'inherit', 'inherit'] });
p.on('exit', code => process.exit(code || 0));
p.stdin.on('error', () => {});
let buf = '', queue = Promise.resolve();
process.stdin.on('data', d => {
  buf += d; let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i + 1); buf = buf.slice(i + 1);
    queue = queue.then(() => line.includes('"tools/call"') ? ab.ensure(dataDir).catch(e => process.stderr.write('Kite agent browser: ' + e.message + '\n')) : null).then(() => p.stdin.write(line));
  }
});
process.stdin.on('end', () => queue.then(() => p.stdin.end()));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => p.kill(s));
