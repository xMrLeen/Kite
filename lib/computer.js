'use strict';
/* PC control for Claude (lib/computer-mcp.js, "kite-computer"): the server side. Registers the MCP server for every Claude Code
   login under Settings → Accounts once (and again when a new login is missing it), unless switched off with
   POST /api/subagents/computer { on: false }. The question to the user, the pointer and the take-back all live in lib/computer.cs.
   POST /api/subagents/computer/look (public/theme.js) keeps the app's colours in <DATA_DIR>/computer-look.json, so the question
   and the bar look like Kite. */
const fs = require('fs'), path = require('path');

const NAME = 'kite-computer';
module.exports = function ({ DATA_DIR, registrar }) {
  const LAUNCH = [process.execPath, path.join(__dirname, 'computer-mcp.js')];
  const FILE = path.join(DATA_DIR, 'computer.json');
  const read = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } };
  const view = () => ({ on: read().on !== false, agents: registrar.targets().filter(t => t.tool === 'claude').map(t => ({ label: t.label, connected: registrar.registered(t, NAME) })) });
  async function set(on) {
    try { fs.writeFileSync(FILE, JSON.stringify({ on: !!on })); } catch {}
    const result = await registrar.connect(!!on, NAME, LAUNCH);
    return { ...view(), result };
  }
  if (process.platform === 'win32' && process.env.KITE_MCP !== '0') setTimeout(() => {
    if (read().on === false) return;
    let missing = []; try { missing = registrar.targets().filter(t => t.tool === 'claude' && !registrar.registered(t, NAME)); } catch {}
    if (missing.length) registrar.connect(true, NAME, LAUNCH).catch(() => {});
  }, 15000).unref();
  // the app's colours: { mode: dark|light|system, dark: { a, hi, on, two, n, s }, light: { ... } } (colours as #hex or "r,g,b")
  const LOOK = path.join(DATA_DIR, 'computer-look.json');
  const okCol = v => typeof v === 'string' && /^(#[0-9a-f]{3}|#[0-9a-f]{6}|\d{1,3}, ?\d{1,3}, ?\d{1,3})$/i.test(v.trim()) ? v.trim() : undefined;
  const pal = p => { const o = {}; for (const k of ['a', 'hi', 'on', 'two', 'n', 's']) { const c = okCol(p && p[k]); if (c) o[k] = c; } return o; };
  function look(b) {
    const j = { mode: ['dark', 'light', 'system'].includes(b && b.mode) ? b.mode : 'dark', dark: pal(b && b.dark), light: pal(b && b.light) };
    const txt = JSON.stringify(j);
    try { if (fs.readFileSync(LOOK, 'utf8') === txt) return { ok: true }; } catch {}
    try { fs.writeFileSync(LOOK, txt); } catch (e) { return { ok: false, error: e.message }; }
    return { ok: true };
  }
  return { NAME, LAUNCH, view, set, look };
};
