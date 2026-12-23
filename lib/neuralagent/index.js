'use strict';
/* The NeuralAgent parts on the server (ported parts and changes: NOTICE):
     GET  /api/neuralagent/catalog[?refresh=1]   known agent CLIs, installed or not, with version (cached 10 minutes)
     POST /api/neuralagent/guard                 { command } | { text } | { tool, input } → what the guard says about it
   The rules themselves are shared with the browser: public/neuralagent/guard.js. */
const catalog = require('./catalog');
const guard = require('../../public/neuralagent/guard.js');

module.exports = function () {
  let cache = null, at = 0, running = null;
  async function list(refresh) {
    if (!refresh && cache && Date.now() - at < 10 * 60000) return cache;
    if (!running) running = catalog.detect().then(r => { cache = r; at = Date.now(); return r; }).finally(() => { running = null; });
    return running;
  }

  function judge(b) {
    b = b && typeof b === 'object' ? b : {};
    const str = v => typeof v === 'string' ? v.slice(0, 20000) : '';
    if (str(b.command)) { const c = str(b.command); const why = guard.destructiveCommand(c); return { kind: 'command', destructive: why, safe: !why && guard.safeCommand(c) }; }
    if (str(b.text)) return { kind: 'prompt', destructive: guard.destructive(str(b.text)) };
    if (str(b.tool)) { const input = b.input && typeof b.input === 'object' ? b.input : {}; const c = str(input.command); return { kind: 'permission', safe: guard.safePermission(str(b.tool), c ? { command: c } : input), destructive: c ? guard.destructiveCommand(c) : null }; }
    return null;
  }

  async function api(req, res, p, m, body, json) {
    if (p === '/api/neuralagent/catalog' && m === 'GET') {
      const refresh = new URL(req.url, 'http://x').searchParams.get('refresh') === '1';
      return json(res, 200, { agents: await list(refresh), checked: at }), true;
    }
    if (p === '/api/neuralagent/guard' && m === 'POST') {
      const r = judge(body);
      return r ? json(res, 200, r) : json(res, 400, { error: 'Send { command }, { text } or { tool, input }.' }), true;
    }
    return false;
  }

  return { api, list, judge };
};
