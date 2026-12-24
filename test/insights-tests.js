'use strict';
// Insights tests: Claude 5-hour window from local logs, plan budgets, Codex rate limits, today totals.
const http = require('http'), os = require('os'), fs = require('fs'), path = require('path'), assert = require('assert');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-ins-'));
process.env.KITE_HOME = HOME;
process.env.KITE_MCP = '0'; // leave the MCP settings of your own Claude Code and Codex alone
const { server } = require('../server.js');
const blocks = require('../lib/insights.js')({ accountsView: () => ({}), usageReport: () => ({}), terms: new Map() })._blocks;
let passed = 0; const ok = n => { passed++; console.log('  \x1b[32m✓\x1b[0m ' + n); };
const H = 3600e3;
function req(port, method, p, body, cookie) {
  return new Promise((resolve, reject) => {
    const data = body !== undefined ? JSON.stringify(body) : undefined;
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...(data ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) } }, res => {
      let b = ''; res.on('data', c => b += c); res.on('end', () => { let j = null; try { j = JSON.parse(b); } catch {} resolve({ status: res.statusCode, headers: res.headers, json: j }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
const line = (ts, inp, out, model = 'claude-sonnet-4-5-20250929', id) => JSON.stringify({ type: 'assistant', timestamp: new Date(ts).toISOString(), requestId: 'r' + id, message: { id: 'm' + id, model, usage: { input_tokens: inp, output_tokens: out, cache_creation_input_tokens: 1000, cache_read_input_tokens: 5000 } } });
(async () => {
  // pure block logic
  const t0 = Date.parse('2026-10-05T09:20:00Z');
  const b = blocks([{ ts: t0, model: 'x', input: 10, output: 5, cacheW: 0, cacheR: 0 }, { ts: t0 + 4 * H, model: 'x', input: 1, output: 1, cacheW: 0, cacheR: 0 }, { ts: t0 + 5.5 * H, model: 'x', input: 1, output: 1, cacheW: 0, cacheR: 0 }]);
  assert.equal(b.length, 2); assert.equal(new Date(b[0].start).toISOString(), '2026-10-05T09:00:00.000Z'); assert.equal(b[0].tokens, 17);
  ok('5-hour windows start on the full hour and roll over after 5 h');

  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const P = server.address().port;
  let r = await req(P, 'POST', '/auth/local', { key: require('fs').readFileSync(require('path').join(process.env.KITE_HOME, 'local-signin.key'), 'utf8').trim() });
  const cookie = ((r.headers['set-cookie'] || [])[0] || '').split(';')[0];
  r = await req(P, 'GET', '/api/insights'); assert.equal(r.status, 401); ok('insights require login');
  r = await req(P, 'POST', '/api/accounts/claude', { label: 'Work', activate: true }, cookie);
  const work = r.json.accounts.claude.list.find(a => a.label === 'Work');
  const now = Date.now(), dir = path.join(work.dir.replace(/^~/, os.homedir()), 'projects', 'demo');
  fs.mkdirSync(dir, { recursive: true });
  const lines = [line(now - 30 * H, 30000, 20000, 'claude-opus-4-1', 1), line(now - 2 * H, 4000, 6000, undefined, 2), line(now - 1 * H, 2000, 3000, undefined, 3), line(now - 1 * H, 2000, 3000, undefined, 3), line(now - 10 * 60e3, 1000, 1000, 'claude-opus-4-1', 4)];
  fs.writeFileSync(path.join(dir, 's1.jsonl'), lines.join('\n') + '\n');
  r = await req(P, 'POST', '/api/accounts/codex', { label: 'Main', activate: true }, cookie);
  const cx = r.json.accounts.codex.list.find(a => a.label === 'Main');
  const cdir = path.join(cx.dir.replace(/^~/, os.homedir()), 'sessions', '2026', '10', '05'); fs.mkdirSync(cdir, { recursive: true });
  fs.writeFileSync(path.join(cdir, 'rollout-1.jsonl'), JSON.stringify({ timestamp: new Date(now - 60e3).toISOString(), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { total_tokens: 12345 } }, rate_limits: { primary: { used_percent: 42, window_minutes: 300, resets_in_seconds: 3600 }, secondary: { used_percent: 12.4, window_minutes: 10080, resets_in_seconds: 86400 } } } }) + '\n');

  r = await req(P, 'GET', '/api/insights?plan=pro', undefined, cookie); assert.equal(r.status, 200);
  const c = r.json.claude.find(a => a.label === 'Work'); assert.ok(c && c.found && c.active);
  const blk = c.block; assert.ok(blk, 'active block');
  const startExp = Math.floor((now - 2 * H) / H) * H; assert.equal(blk.start, startExp);
  assert.ok(blk.msLeft > 2 * H - 5000 && blk.msLeft <= 3 * H + 5000, 'left ' + blk.msLeft);
  ok('active Claude window found · ' + (blk.msLeft / H).toFixed(2) + ' h left · resets ' + new Date(blk.end).toTimeString().slice(0, 5));
  assert.equal(blk.tokens, 10000 + 5000 + 2000); assert.equal(blk.messages, 3); ok('duplicate log lines counted once (17k tokens, 3 messages)');
  assert.equal(c.peak, 50000); assert.equal(c.limit, 50000); assert.equal(blk.percent, 34); ok('budget learns from your biggest past window (50k → 34%)');
  assert.ok(blk.burnPerMin > 0 && blk.projected > blk.tokens); assert.ok(blk.models[0].name.startsWith('sonnet')); assert.ok(blk.cost > 0);
  ok('burn rate, projection, models and cost computed');
  r = await req(P, 'GET', '/api/insights?plan=max20', undefined, cookie);
  const c2 = r.json.claude.find(a => a.label === 'Work'); assert.equal(c2.limit, 220000); assert.equal(c2.block.percent, 8); ok('plan switch (Max 20× → 8%)');
  assert.equal(c2.hourly.length, 24); assert.ok(c2.hourly.reduce((s, v) => s + v, 0) >= 17000); ok('24-hour activity chart data');
  // the default account is the real ~/.claude: on a computer where Claude Code is used it has logs, so the empty state is only checked without them
  const d = r.json.claude.find(a => a.label !== 'Work'); assert.ok(d);
  if (fs.existsSync(path.join(os.homedir(), '.claude', 'projects'))) ok('account without logs: skipped, this computer\'s default account has real logs');
  else { assert.ok(!d.found && !d.block); ok('account without logs shows an empty state'); }
  const k = r.json.codex.find(a => a.label === 'Main'); assert.ok(k.found);
  assert.equal(k.primary.percent, 42); assert.ok(Math.abs(k.primary.msLeft - (H - 60e3)) < 10000); assert.equal(k.secondary.percent, 12); assert.equal(k.tokens, 12345);
  ok('Codex 5-hour + weekly limits read from session log');
  assert.ok(r.json.terminals && typeof r.json.terminals.live === 'number'); ok('terminal counts included');
  for (const f of ['/insights.js', '/insights.css', '/premium.css']) { r = await req(P, 'GET', f); assert.equal(r.status, 200, f); }
  ok('dashboard assets served');
  console.log('\n  ' + passed + ' insights tests passed\n'); process.exit(0);
})().catch(e => { console.error('\n  \x1b[31m✗ FAILED:\x1b[0m', e); process.exit(1); });
