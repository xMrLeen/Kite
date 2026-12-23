'use strict';
/* Live insights: Claude Code 5-hour usage windows (from local session logs), Codex rate limits, today's totals. */
const fs = require('fs'), path = require('path'), os = require('os'), https = require('https');
const who = require('./who');
const H = 3600e3, WINDOW = 5 * H;

/* The real limits of a Claude subscription: the same numbers Claude Code shows under /usage, asked from Anthropic with that account's own login.
   Asked at most once a minute per account; while the login is expired (Claude Code renews it the next time it runs) the local estimate below is shown instead. */
const live = new Map(); // account dir -> { at, wait, data, error }
function getJson(url, headers, ms = 7000) {
  return new Promise((resolve, reject) => {
    const r = https.get(url, { headers, timeout: ms }, res => {
      let b = ''; res.setEncoding('utf8'); res.on('data', c => { if (b.length < 1e6) b += c; });
      res.on('end', () => { if (res.statusCode !== 200) return reject(Object.assign(new Error('HTTP ' + res.statusCode), { status: res.statusCode })); try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    });
    r.on('timeout', () => r.destroy(new Error('timeout'))); r.on('error', reject);
  });
}
const LIMITS = [['five_hour', 'Current session', 'session'], ['seven_day', 'This week', 'week'], ['seven_day_opus', 'This week · Opus', 'opus'], ['seven_day_sonnet', 'This week · Sonnet', 'sonnet']];
async function claudeLive(dir, now) {
  const tk = who.claudeToken(dir); if (!tk) return null;
  const c = live.get(dir) || {}; live.set(dir, c);
  if (tk.exp && tk.exp < now) return { error: 'expired' };
  if (c.token === tk.token && now < (c.wait || 0)) return c.data ? { ...c.data, stale: !!c.error } : { error: c.error || 'pending' };
  c.token = tk.token;
  try {
    const j = await getJson('https://api.anthropic.com/api/oauth/usage', { authorization: 'Bearer ' + tk.token, 'anthropic-beta': 'oauth-2025-04-20', accept: 'application/json', 'user-agent': 'chorus' });
    const limits = LIMITS.filter(([k]) => j[k] && typeof j[k].utilization === 'number').map(([k, label, id]) => { const at = Date.parse(j[k].resets_at) || null; return { id, label, percent: Math.round(j[k].utilization), resetAt: at, msLeft: at ? Math.max(0, at - now) : null }; });
    const ex = j.extra_usage && j.extra_usage.is_enabled ? { used: j.extra_usage.used_credits, limit: j.extra_usage.monthly_limit, percent: typeof j.extra_usage.utilization === 'number' ? Math.round(j.extra_usage.utilization) : null } : null;
    c.data = { at: now, limits, extra: ex }; c.error = null; c.wait = now + 60e3;
    return c.data;
  } catch (e) {
    c.error = e.status === 401 || e.status === 403 ? 'expired' : e.status === 429 ? 'busy' : 'offline'; c.wait = now + (e.status === 429 ? 300e3 : 60e3);
    return c.data && now - c.data.at < 30 * 60e3 ? { ...c.data, stale: true } : { error: c.error };
  }
}
// Rough input+output token budgets per 5h window (community estimates; Anthropic does not publish exact numbers).
const PLANS = { pro: { name: 'Pro', tokens: 19000 }, max5: { name: 'Max 5×', tokens: 88000 }, max20: { name: 'Max 20×', tokens: 220000 } };
const PRICE = [ // $ per 1M tokens: input, output; the first match wins, so the newer, cheaper generations come before the old catch-alls
  [/opus-5-5/i, 4, 20], [/opus-(5|4-[5-8])/i, 5, 25], [/opus/i, 15, 75],
  [/(fable|mythos)-5-2/i, 8, 40], [/fable|mythos/i, 10, 50],
  [/haiku-5-5/i, .1, .5], [/haiku/i, 1, 5], [/sonnet-5/i, 2, 10], [/sonnet/i, 3, 15], [/.*/, 3, 15]];
const home = d => String(d || '').replace(/^~(?=$|[\\/])/, os.homedir());

function listFiles(dir, re, maxDepth, sinceMs, out = []) {
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (maxDepth > 0) listFiles(p, re, maxDepth - 1, sinceMs, out); }
    else if (re.test(e.name)) { try { const st = fs.statSync(p); if (st.mtimeMs >= sinceMs) out.push({ p, mtime: st.mtimeMs, size: st.size }); } catch {} }
  }
  return out;
}
function readTail(p, size, max = 25 * 1024 * 1024) {
  if (size <= max) return fs.readFileSync(p, 'utf8');
  const fd = fs.openSync(p, 'r'); const buf = Buffer.alloc(max);
  try { fs.readSync(fd, buf, 0, max, size - max); } finally { fs.closeSync(fd); }
  const s = buf.toString('utf8'); return s.slice(s.indexOf('\n') + 1);
}

function claudeEntries(dir, since) {
  const files = listFiles(path.join(home(dir), 'projects'), /\.jsonl$/, 3, since);
  const seen = new Set(), out = [];
  for (const f of files) {
    let txt; try { txt = readTail(f.p, f.size); } catch { continue; }
    for (const line of txt.split('\n')) {
      if (!line.includes('"usage"')) continue;
      let j; try { j = JSON.parse(line); } catch { continue; }
      const u = j.message && j.message.usage; if (!u || !j.timestamp) continue;
      const ts = Date.parse(j.timestamp); if (!(ts >= since)) continue;
      const key = (j.message.id || '') + ':' + (j.requestId || ''); if (key !== ':' && seen.has(key)) continue; seen.add(key);
      out.push({ ts, model: j.message.model || 'claude', input: u.input_tokens || 0, output: u.output_tokens || 0, cacheW: u.cache_creation_input_tokens || 0, cacheR: u.cache_read_input_tokens || 0 });
    }
  }
  return out.sort((a, b) => a.ts - b.ts);
}
function cost(e) { const [, i, o] = PRICE.find(([re]) => re.test(e.model)); return (e.input * i + e.output * o + e.cacheW * i * 1.25 + e.cacheR * i * 0.1) / 1e6; }
const shortModel = m => String(m).replace(/^claude-/, '').replace(/-\d{8}$/, '');

function blocks(entries) {
  const out = []; let b = null;
  for (const e of entries) {
    if (!b || e.ts >= b.end || e.ts - b.last >= WINDOW) {
      const start = Math.floor(e.ts / H) * H;
      b = { start, end: start + WINDOW, last: e.ts, first: e.ts, tokens: 0, total: 0, cost: 0, messages: 0, models: {} }; out.push(b);
    }
    b.last = e.ts; b.messages++; b.tokens += e.input + e.output; b.total += e.input + e.output + e.cacheW + e.cacheR;
    const c = cost(e); b.cost += c; const m = shortModel(e.model); b.models[m] = (b.models[m] || 0) + e.input + e.output;
  }
  return out;
}

function claudeReport(acc, asked, now) {
  const user = who.claude(acc.dir), plan = user && PLANS[user.plan] ? user.plan : asked; // the plan comes from the login; the picker is only for an account Chorus cannot read
  const entries = claudeEntries(acc.dir, now - 8 * 24 * H);
  const bl = blocks(entries);
  const cur = bl.find(b => now < b.end && now - b.last < WINDOW) || null;
  const dayStart = new Date(now); dayStart.setHours(0, 0, 0, 0);
  const today = { tokens: 0, total: 0, cost: 0, messages: 0 };
  const hourly = new Array(24).fill(0);
  for (const e of entries) {
    if (e.ts >= dayStart.getTime()) { today.tokens += e.input + e.output; today.total += e.input + e.output + e.cacheW + e.cacheR; today.cost += cost(e); today.messages++; }
    const h = Math.floor((now - e.ts) / H); if (h >= 0 && h < 24) hourly[23 - h] += e.input + e.output;
  }
  const past = bl.filter(b => b !== cur && b.start >= now - 8 * 24 * H);
  const peak = past.reduce((m, b) => Math.max(m, b.tokens), 0);
  const budget = PLANS[plan] ? PLANS[plan].tokens : PLANS.pro.tokens;
  const limit = Math.max(budget, peak);
  let block = null;
  if (cur) {
    const elapsedMin = Math.max(1, (now - cur.first) / 60000);
    const burn = cur.tokens / elapsedMin;
    const projected = Math.round(cur.tokens + burn * Math.max(0, (cur.end - now) / 60000));
    block = { start: cur.start, end: cur.end, msLeft: cur.end - now, tokens: cur.tokens, total: cur.total, cost: +cur.cost.toFixed(4), messages: cur.messages,
      burnPerMin: Math.round(burn), projected, percent: Math.min(999, Math.round(cur.tokens / limit * 100)), projectedPercent: Math.min(999, Math.round(projected / limit * 100)),
      models: Object.entries(cur.models).sort((a, b) => b[1] - a[1]).map(([name, tokens]) => ({ name, tokens })) };
  }
  return { tool: 'claude', account: acc.id, label: acc.label, active: !!acc.active, found: entries.length > 0, user, planKnown: !!(user && user.plan), plan, planName: user && user.planName || (PLANS[plan] || PLANS.pro).name, limit, peak,
    block, today: { ...today, cost: +today.cost.toFixed(4) }, hourly, last: entries.length ? entries[entries.length - 1].ts : null,
    week: { blocks: bl.filter(b => b.start >= now - 7 * 24 * H).length, tokens: bl.filter(b => b.start >= now - 7 * 24 * H).reduce((s, b) => s + b.tokens, 0) } };
}

function findRate(o, depth = 0) {
  if (!o || typeof o !== 'object' || depth > 5) return null;
  if (o.rate_limits && typeof o.rate_limits === 'object') return o.rate_limits;
  for (const v of Object.values(o)) { const r = findRate(v, depth + 1); if (r) return r; }
  return null;
}
function codexReport(acc, now) {
  const files = listFiles(path.join(home(acc.dir), 'sessions'), /\.jsonl$/, 4, now - 7 * 24 * H).sort((a, b) => b.mtime - a.mtime).slice(0, 6);
  let best = null, tokens = null;
  for (const f of files) {
    let txt; try { txt = readTail(f.p, f.size, 4 * 1024 * 1024); } catch { continue; }
    const lines = txt.split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes('rate_limits')) continue;
      let j; try { j = JSON.parse(lines[i]); } catch { continue; }
      const r = findRate(j); if (!r) continue;
      const ts = Date.parse(j.timestamp) || f.mtime;
      if (!best || ts > best.ts) { best = { ts, r }; const info = j.payload && j.payload.info; if (info && info.total_token_usage) tokens = info.total_token_usage.total_tokens || null; }
      break;
    }
    if (best) break;
  }
  const win = (w, ts) => {
    if (!w || typeof w.used_percent !== 'number') return null;
    const resetAt = w.resets_at ? (w.resets_at > 1e12 ? w.resets_at : w.resets_at * 1000) : (w.resets_in_seconds != null ? ts + w.resets_in_seconds * 1000 : null);
    const expired = resetAt && resetAt <= now;
    return { percent: expired ? 0 : Math.round(w.used_percent), windowMin: w.window_minutes || null, resetAt: expired ? null : resetAt, msLeft: resetAt && !expired ? resetAt - now : null };
  };
  return { tool: 'codex', account: acc.id, label: acc.label, active: !!acc.active, found: !!best, user: who.codex(acc.dir), updated: best ? best.ts : null, tokens,
    primary: best ? win(best.r.primary, best.ts) : null, secondary: best ? win(best.r.secondary, best.ts) : null };
}

module.exports = function insights({ accountsView, usageReport, terms }) {
  let cache = { key: '', at: 0, data: null };
  async function report(plan = 'pro') {
    const now = Date.now();
    if (cache.key === plan && now - cache.at < 8000) return refreshTimes(cache.data, now);
    const acc = accountsView();
    const list = t => (acc[t] ? acc[t].list.map(a => ({ ...a, active: a.id === acc[t].active })) : []);
    const claude = list('claude').map(a => { try { return claudeReport(a, plan, now); } catch (e) { return { tool: 'claude', account: a.id, label: a.label, active: a.active, found: false, error: e.message }; } });
    await Promise.all(claude.map(async (r, i) => { try { r.live = await claudeLive(list('claude')[i].dir, now); } catch { r.live = null; } }));
    const codex = list('codex').map(a => { try { return codexReport(a, now); } catch (e) { return { tool: 'codex', account: a.id, label: a.label, active: a.active, found: false, error: e.message }; } });
    let api = null; try { const u = usageReport(1); api = u.totals; } catch {}
    const live = [...terms.values()].filter(t => t.status !== 'exited').length;
    const data = { now, plan, plans: PLANS, claude, codex, api, terminals: { live, total: terms.size } };
    cache = { key: plan, at: now, data };
    return data;
  }
  function refreshTimes(d, now) {
    const c = JSON.parse(JSON.stringify(d)); c.now = now;
    for (const a of c.claude) if (a.block) { a.block.msLeft = a.block.end - now; if (a.block.msLeft <= 0) a.block = null; }
    for (const a of c.claude) if (a.live && a.live.limits) for (const l of a.live.limits) if (l.resetAt) l.msLeft = Math.max(0, l.resetAt - now);
    for (const a of c.codex) for (const k of ['primary', 'secondary']) if (a[k] && a[k].resetAt) a[k].msLeft = Math.max(0, a[k].resetAt - now);
    return c;
  }
  // today's totals over every Claude account plus the API chats, from local logs only (the Discord card); worked out at most once a minute
  let day = { at: 0, data: null };
  function today() {
    const now = Date.now(); if (day.data && now - day.at < 60e3) return day.data;
    const t = { tokens: 0, cost: 0, messages: 0 };
    try { const acc = accountsView(); for (const a of (acc.claude ? acc.claude.list : [])) { try { const r = claudeReport(a, 'pro', now); t.tokens += r.today.tokens; t.cost += r.today.cost; t.messages += r.today.messages; } catch {} } } catch {}
    try { const u = usageReport(1).totals || {}; t.tokens += (u.tokens != null ? u.tokens : (u.input || 0) + (u.output || 0)) || 0; t.cost += u.cost || 0; t.messages += u.requests || 0; } catch {}
    day = { at: now, data: t }; return t;
  }
  return { report, today, PLANS, _blocks: blocks };
};
