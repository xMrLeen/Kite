'use strict';
/* Who is signed in to Claude Code and Codex, read from the CLIs' own login files on this computer.
   claude()/codex() return only the name, e-mail and plan. claudeToken() is for lib/insights.js, which uses it for one thing:
   asking Anthropic for the real usage limits of that same account (what /usage shows inside Claude Code). */
const fs = require('fs'), path = require('path'), os = require('os');

const home = d => path.resolve(String(d || '').replace(/^~(?=$|[\\/])/, os.homedir()));
const memo = new Map(); // file -> { m, s, v }: .claude.json can be megabytes, so it is parsed again only when it changes
function pick(f, fn) {
  let st; try { st = fs.statSync(f); } catch { return null; }
  const c = memo.get(f); if (c && c.m === st.mtimeMs && c.s === st.size) return c.v;
  let v = null; try { v = fn(JSON.parse(fs.readFileSync(f, 'utf8'))) || null; } catch {}
  memo.set(f, { m: st.mtimeMs, s: st.size, v }); return v;
}

const PLAN = { max20: 'Max 20×', max5: 'Max 5×', pro: 'Pro', team: 'Team', enterprise: 'Enterprise', free: 'Free', plus: 'Plus', business: 'Business', edu: 'Edu' };
const planName = k => PLAN[k] || (k ? k[0].toUpperCase() + k.slice(1) : null);
function claudePlan(sub, tier) {
  const s = String(sub || '').toLowerCase(), t = String(tier || '').toLowerCase();
  if (/20x/.test(t)) return 'max20';
  if (/5x/.test(t) || s === 'max') return 'max5';
  return s || (/pro/.test(t) ? 'pro' : null);
}

// the default account keeps its settings in ~/.claude.json, an account with its own CLAUDE_CONFIG_DIR keeps them inside that folder
function claudeFiles(dir) {
  const d = home(dir || '~/.claude'), def = d === path.join(os.homedir(), '.claude');
  return { cfg: def ? [path.join(os.homedir(), '.claude.json'), path.join(d, '.claude.json')] : [path.join(d, '.claude.json')], cred: path.join(d, '.credentials.json') };
}
const credOf = f => pick(f, j => j.claudeAiOauth ? { token: j.claudeAiOauth.accessToken || '', exp: j.claudeAiOauth.expiresAt || 0, sub: j.claudeAiOauth.subscriptionType || '', tier: j.claudeAiOauth.rateLimitTier || '' } : null);
function claude(dir) {
  const f = claudeFiles(dir);
  let oa = null; for (const c of f.cfg) if ((oa = pick(c, j => j.oauthAccount ? { email: j.oauthAccount.emailAddress || '', name: j.oauthAccount.displayName || '', org: j.oauthAccount.organizationName || '', billing: j.oauthAccount.billingType || '' } : null))) break;
  const cr = credOf(f.cred), plan = cr ? claudePlan(cr.sub, cr.tier) : null;
  if (!oa && !cr) return null;
  return { email: oa ? oa.email : '', name: oa ? oa.name : '', org: oa ? oa.org : '', plan, planName: planName(plan), subscription: !!(cr && cr.token) };
}
function claudeToken(dir) { const cr = credOf(claudeFiles(dir).cred); return cr && cr.token ? { token: cr.token, exp: cr.exp } : null; }

function jwt(t) { try { return JSON.parse(Buffer.from(String(t).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); } catch { return null; } }
function codex(dir) {
  return pick(path.join(home(dir || '~/.codex'), 'auth.json'), j => {
    const p = j.tokens && jwt(j.tokens.id_token);
    if (p) { const a = p['https://api.openai.com/auth'] || {}, plan = String(a.chatgpt_plan_type || '').toLowerCase() || null; return { email: p.email || '', name: p.name || '', plan, planName: planName(plan), subscription: true }; }
    return j.OPENAI_API_KEY ? { email: '', name: '', plan: 'api', planName: 'API key', subscription: false } : null;
  });
}

module.exports = { claude, claudeToken, codex, planName };
