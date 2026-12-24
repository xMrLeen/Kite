'use strict';
/*
 * Sign-in without passwords: GitHub and Google (OAuth 2.0 authorization code flow with state + PKCE, Google also OIDC nonce),
 * an allow-list of the accounts that may get in, and what a server reachable from the internet needs on top
 * (trusted proxy, secure cookies, HSTS, rate limits, CSRF and CORS checks). Docs: SETUP-AUTH.md, DEPLOY.md.
 *
 * Everything is set with environment variables (or <data dir>/kite.env, see loadEnvFile):
 *   KITE_PUBLIC_URL        https://kite.example.com  (the address people open; the OAuth callbacks hang off it)
 *   GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET, GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET
 *   KITE_ALLOWED_USERS     you@example.com, github:yourlogin, google:you@gmail.com  (empty: nobody gets in through OAuth)
 *   KITE_TRUST_PROXY       1 (a proxy on this machine: cloudflared, Caddy, nginx) or a list of proxy IPs
 *   KITE_CORS_ORIGINS      other origins allowed to call the API with cookies (default: none)
 *   KITE_LOCAL_SIGNIN      0 switches off the local sign-in key (desktop app, tools/signin-link.js)
 *   KITE_SESSION_DAYS      how long a session lasts without use (default 30)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { nameOf } = require('./legacy');

// KEY=VALUE lines from <data dir>/kite.env (or chorus.env, from before the rename); what is already in the environment wins. Lets the Windows app and a Pi share one way to configure.
function loadEnvFile(dataDir) {
  let text = '';
  try { text = fs.readFileSync(path.join(dataDir, 'kite.env'), 'utf8'); } catch { try { text = fs.readFileSync(path.join(dataDir, 'chorus.env'), 'utf8'); } catch { return; } }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if (/^(['"]).*\1$/.test(v)) v = v.slice(1, -1);
    const k = nameOf(m[1]); if (process.env[k] === undefined) process.env[k] = v;
  }
}

const b64url = buf => Buffer.from(buf).toString('base64url');
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const LOOPBACK = /^(127\.\d+\.\d+\.\d+|::1|localhost)$/;
const list = s => String(s || '').split(/[\s,;]+/).map(x => x.trim()).filter(Boolean);
function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function parseCookies(str = '') {
  const out = {};
  for (const part of String(str).split(';')) {
    const i = part.indexOf('=');
    if (i > 0) { const v = part.slice(i + 1).trim(); try { out[part.slice(0, i).trim()] = decodeURIComponent(v); } catch { out[part.slice(0, i).trim()] = v; } }
  }
  return out;
}

module.exports = function makeAuth({ PORT, DATA_DIR, createSession }) {
  const env = process.env;
  const PUBLIC_URL = String(env.KITE_PUBLIC_URL || env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
  let publicOrigin = '';
  try { if (PUBLIC_URL) publicOrigin = new URL(PUBLIC_URL).origin; } catch { console.error('  KITE_PUBLIC_URL is not a valid URL: ' + PUBLIC_URL); }
  const PUBLIC_HTTPS = publicOrigin.startsWith('https:');
  const BASE = publicOrigin || 'http://localhost:' + PORT; // where the providers send the browser back to
  const SESSION_TTL = Math.max(1, Number(env.KITE_SESSION_DAYS) || 30) * 864e5;
  const trustRaw = String(env.KITE_TRUST_PROXY || '').trim().toLowerCase();
  const TRUST = ['1', 'true', 'yes', 'loopback'].includes(trustRaw) ? 'loopback' : (trustRaw && trustRaw !== '0' && trustRaw !== 'false' ? new Set(list(trustRaw)) : null);
  const CORS = new Set(list(env.KITE_CORS_ORIGINS).map(o => { try { return new URL(o).origin; } catch { return ''; } }).filter(Boolean));
  const LOCAL_SIGNIN = env.KITE_LOCAL_SIGNIN !== '0';

  const PROVIDERS = {
    github: {
      name: 'GitHub', id: env.GITHUB_CLIENT_ID || '', secret: env.GITHUB_CLIENT_SECRET || '',
      authorize: 'https://github.com/login/oauth/authorize', token: 'https://github.com/login/oauth/access_token', scope: 'read:user user:email',
    },
    google: {
      name: 'Google', id: env.GOOGLE_CLIENT_ID || '', secret: env.GOOGLE_CLIENT_SECRET || '',
      authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', scope: 'openid email profile',
    },
  };
  const configured = id => !!(PROVIDERS[id] && PROVIDERS[id].id && PROVIDERS[id].secret);
  const callbackUrl = id => BASE + '/auth/' + id + '/callback';

  // ── who may get in ──
  // "you@example.com" (a verified email at either provider), "github:login", "github:12345" (the numeric account id, survives renames),
  // "google:you@gmail.com", or a bare GitHub login.
  const ALLOW = list(env.KITE_ALLOWED_USERS || env.ALLOWED_USERS).map(s => s.toLowerCase());
  function allowed(p) { // p: { provider, id, login, emails: [verified, lower case] }
    for (const e of ALLOW) {
      const m = e.match(/^(github|google):(.+)$/);
      const prov = m ? m[1] : null, val = m ? m[2] : e;
      if (prov && prov !== p.provider) continue;
      if (val.includes('@')) { if (p.emails.includes(val)) return true; continue; }
      if (p.provider !== 'github') continue;
      if (/^\d+$/.test(val) ? String(p.id) === val : (p.login || '').toLowerCase() === val) return true;
    }
    return false;
  }

  // ── proxies and the client's address ──
  const sockIp = req => (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const trusted = req => !!TRUST && (TRUST === 'loopback' ? LOOPBACK.test(sockIp(req)) : TRUST.has(sockIp(req)));
  // the request came through a proxy (tunnel, Caddy, nginx): never treat it as "from this computer", even when the socket is local
  const proxied = req => !!(req.headers['x-forwarded-for'] || req.headers['cf-connecting-ip'] || req.headers.forwarded || req.headers['x-real-ip'] || req.headers['x-forwarded-host']);
  function clientIp(req) {
    if (trusted(req)) {
      const cf = req.headers['cf-connecting-ip'];
      if (cf) return String(cf).trim();
      const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
      if (xff.length) return xff[xff.length - 1].replace(/^::ffff:/, ''); // the address the (one) trusted proxy saw
      if (req.headers['x-real-ip']) return String(req.headers['x-real-ip']).trim();
    }
    return sockIp(req);
  }
  // a request straight from this computer: local socket, no proxy in between
  const directLocal = req => LOOPBACK.test(sockIp(req)) && !proxied(req);
  function secureReq(req) {
    if (req.socket.encrypted) return true;
    if (trusted(req)) return String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' || (PUBLIC_HTTPS && !!req.headers['cf-connecting-ip']);
    return PUBLIC_HTTPS && !directLocal(req); // https outside, plain http only over the loopback hop
  }
  function cookieAttrs(req, maxAgeSec, sameSite = 'Strict', p = '/') {
    return '; HttpOnly; SameSite=' + sameSite + '; Path=' + p + '; Max-Age=' + maxAgeSec + (secureReq(req) ? '; Secure' : '');
  }
  const sessionCookie = (req, token) => 'bf_session=' + token + cookieAttrs(req, Math.floor(SESSION_TTL / 1000));
  const clearSessionCookie = req => 'bf_session=' + cookieAttrs(req, 0);

  // ── rate limits: a sliding window per bucket and address ──
  const hits = new Map();
  function limit(bucket, ip, max, windowMs) {
    const k = bucket + '|' + ip, now = Date.now();
    const arr = (hits.get(k) || []).filter(t => now - t < windowMs);
    const ok = arr.length < max;
    if (ok) arr.push(now);
    hits.set(k, arr);
    return ok;
  }
  setInterval(() => { const now = Date.now(); for (const [k, arr] of hits) if (!arr.length || now - arr[arr.length - 1] > 3600e3) hits.delete(k); }, 600e3).unref();

  // ── origins: CSRF and CORS ──
  function originAllowed(req, origin) {
    if (!origin) return true;
    let o; try { o = new URL(origin); } catch { return false; }
    if (publicOrigin && o.origin === publicOrigin) return true;
    if (CORS.has(o.origin)) return true;
    const host = req.headers['x-forwarded-host'] && trusted(req) ? String(req.headers['x-forwarded-host']).split(',')[0].trim() : req.headers.host;
    return o.host === host;
  }
  // state-changing calls must come from Kite's own pages (the session cookie is SameSite=Strict as well, and JSON bodies need a preflight)
  function csrfOk(req) {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return true;
    const origin = req.headers.origin;
    if (origin && !originAllowed(req, origin)) return false;
    if (!origin && req.headers['sec-fetch-site'] === 'cross-site') return false;
    if (origin && req.headers['sec-fetch-site'] === 'cross-site' && !CORS.has(origin)) return false;
    return true;
  }
  // CORS: closed unless KITE_CORS_ORIGINS names the origin. Returns true when the request was answered here (a preflight).
  function cors(req, res) {
    const origin = req.headers.origin;
    const ok = origin && CORS.has(origin);
    if (ok) { res.setHeader('access-control-allow-origin', origin); res.setHeader('access-control-allow-credentials', 'true'); res.setHeader('vary', 'Origin'); }
    if (req.method !== 'OPTIONS') return false;
    if (ok) { res.writeHead(204, { 'access-control-allow-methods': 'GET, POST, PUT, DELETE', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '600' }); }
    else res.writeHead(origin ? 403 : 204);
    res.end();
    return true;
  }
  function securityHeaders(req, res) {
    if (secureReq(req)) res.setHeader('strict-transport-security', 'max-age=31536000; includeSubDomains');
  }

  // ── the local sign-in key: only processes of this user on this computer can read it ──
  // The desktop app trades it for a session (no password, no provider needed on your own PC); tools/signin-link.js turns it into a one-time link.
  const KEY_FILE = path.join(DATA_DIR, 'local-signin.key');
  let localKey = '';
  if (LOCAL_SIGNIN) {
    try { localKey = fs.readFileSync(KEY_FILE, 'utf8').trim(); } catch {}
    if (!/^[a-f0-9]{64}$/.test(localKey)) { localKey = crypto.randomBytes(32).toString('hex'); try { fs.writeFileSync(KEY_FILE, localKey, { mode: 0o600 }); } catch (e) { console.error('  local sign-in key:', e.message); } }
  }

  // ── OAuth ──
  const pending = new Map(); // state → { provider, verifier, nonce, at }
  const STATE_TTL = 10 * 60e3;
  function redirect(res, location, cookies = []) {
    res.writeHead(302, { location, 'cache-control': 'no-store', ...(cookies.length ? { 'set-cookie': cookies } : {}) });
    res.end();
  }
  const fail = (req, res, code) => redirect(res, '/?auth_error=' + encodeURIComponent(code), ['bf_oauth=' + cookieAttrs(req, 0, 'Lax', '/auth')]);

  function start(req, res, id) {
    if (!configured(id)) return fail(req, res, 'not_configured');
    // the flow has to begin where it ends: the state cookie belongs to the address in KITE_PUBLIC_URL
    if (publicOrigin && !directLocal(req)) {
      const host = trusted(req) && req.headers['x-forwarded-host'] ? String(req.headers['x-forwarded-host']).split(',')[0].trim() : req.headers.host;
      if (host !== new URL(publicOrigin).host) return redirect(res, publicOrigin + '/auth/' + id);
    }
    const now = Date.now();
    for (const [k, v] of pending) if (now - v.at > STATE_TTL) pending.delete(k);
    if (pending.size > 500) return fail(req, res, 'busy');
    const state = b64url(crypto.randomBytes(32)), verifier = b64url(crypto.randomBytes(48)), nonce = b64url(crypto.randomBytes(16));
    pending.set(state, { provider: id, verifier, nonce, at: now });
    const P = PROVIDERS[id];
    const q = new URLSearchParams({
      client_id: P.id, redirect_uri: callbackUrl(id), response_type: 'code', scope: P.scope, state,
      code_challenge: b64url(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
      ...(id === 'google' ? { nonce, prompt: 'select_account' } : { allow_signup: 'false' }),
    });
    // SameSite=Lax: the provider sends the browser back with a top-level GET from its own site
    redirect(res, P.authorize + '?' + q, ['bf_oauth=' + state + cookieAttrs(req, STATE_TTL / 1000, 'Lax', '/auth')]);
  }

  async function postForm(url, form) {
    const r = await fetch(url, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'Kite' }, body: new URLSearchParams(form), signal: AbortSignal.timeout(15000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error('token exchange failed: ' + (j.error_description || j.error || r.status));
    return j;
  }
  async function getJson(url, token) {
    const r = await fetch(url, { headers: { accept: 'application/json', authorization: 'Bearer ' + token, 'user-agent': 'Kite', 'x-github-api-version': '2022-11-28' }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(url + ' answered ' + r.status);
    return r.json();
  }
  async function profileOf(id, code, st) {
    const P = PROVIDERS[id];
    const tok = await postForm(P.token, { client_id: P.id, client_secret: P.secret, code, redirect_uri: callbackUrl(id), grant_type: 'authorization_code', code_verifier: st.verifier });
    if (id === 'github') {
      if (!tok.access_token) throw new Error('no access token');
      const u = await getJson('https://api.github.com/user', tok.access_token);
      let emails = [];
      try { emails = (await getJson('https://api.github.com/user/emails', tok.access_token)).filter(e => e.verified).map(e => String(e.email).toLowerCase()); } catch {}
      return { provider: 'github', id: u.id, login: u.login, emails, label: '@' + u.login };
    }
    // Google: the ID token came straight from Google's token endpoint over TLS with our secret (OIDC core 3.1.3.7), so its claims are checked, not its signature
    const parts = String(tok.id_token || '').split('.');
    if (parts.length !== 3) throw new Error('no ID token');
    const c = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (!['https://accounts.google.com', 'accounts.google.com'].includes(c.iss)) throw new Error('wrong issuer');
    if (c.aud !== P.id) throw new Error('wrong audience');
    if (!c.exp || c.exp * 1000 < Date.now() - 60e3) throw new Error('ID token expired');
    if (!c.nonce || !safeEqual(c.nonce, st.nonce)) throw new Error('nonce mismatch');
    const email = c.email_verified === true || c.email_verified === 'true' ? String(c.email || '').toLowerCase() : '';
    return { provider: 'google', id: c.sub, login: '', emails: email ? [email] : [], label: email || c.sub };
  }

  async function callback(req, res, id, u) {
    const ip = clientIp(req);
    const state = u.searchParams.get('state') || '', code = u.searchParams.get('code') || '';
    const cookieState = parseCookies(req.headers.cookie).bf_oauth || '';
    const st = state && pending.get(state);
    if (u.searchParams.get('error')) { if (st) pending.delete(state); return fail(req, res, 'cancelled'); }
    if (!st || !cookieState || !safeEqual(cookieState, state) || st.provider !== id || Date.now() - st.at > STATE_TTL || !code) return fail(req, res, 'state');
    pending.delete(state); // single use
    let p;
    try { p = await profileOf(id, code, st); }
    catch (e) { console.error('  sign-in with ' + PROVIDERS[id].name + ' failed: ' + e.message); return fail(req, res, 'provider'); }
    if (!ALLOW.length || !allowed(p)) {
      console.warn('  refused sign-in: ' + id + ' ' + (p.login || p.emails[0] || p.id) + ' from ' + ip + ' (not in KITE_ALLOWED_USERS)');
      return fail(req, res, ALLOW.length ? 'not_allowed' : 'no_allow_list');
    }
    const token = createSession(req, id, { account: id + ':' + (p.login || p.emails[0] || p.id) });
    redirect(res, '/', [sessionCookie(req, token), 'bf_oauth=' + cookieAttrs(req, 0, 'Lax', '/auth')]);
  }

  function readJson(req) {
    return new Promise(resolve => {
      let s = ''; req.on('data', d => { s += d; if (s.length > 4096) req.destroy(); });
      req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch { resolve({}); } });
      req.on('error', () => resolve({}));
    });
  }
  const send = (res, code, obj, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }); res.end(JSON.stringify(obj)); };

  // /auth/* — returns true when the request was answered
  async function handle(req, res, u, hooks = {}) {
    const p = u.pathname, ip = clientIp(req);
    if (!p.startsWith('/auth/')) return false;
    if (!limit('auth', ip, 40, 600e3)) { res.writeHead(429, { 'retry-after': '600', 'content-type': 'text/plain' }); res.end('Too many sign-in attempts. Try again in a few minutes.'); return true; }
    const mm = p.match(/^\/auth\/(github|google)(\/callback)?$/);
    if (mm && req.method === 'GET') { if (mm[2]) await callback(req, res, mm[1], u); else start(req, res, mm[1]); return true; }
    if (p === '/auth/local' && req.method === 'POST') {
      // only from this computer, never through a proxy or tunnel, and only with the key from the data folder
      if (!LOCAL_SIGNIN || !localKey || !directLocal(req) || !csrfOk(req) || req.headers.origin) { send(res, 403, { error: 'Local sign-in is only for this computer' }); return true; }
      const body = (req.headers['content-type'] || '').includes('application/json') ? await readJson(req) : {};
      const key = req.headers['x-kite-local-key'] || body.key || '';
      if (!safeEqual(String(key).trim(), localKey)) { send(res, 403, { error: 'Wrong local key' }); return true; }
      if (body.link && hooks.pairLink) { send(res, 200, { link: hooks.pairLink() }); return true; }
      const token = createSession(req, 'local', { account: 'this computer' });
      send(res, 200, { ok: true, token, maxAge: Math.floor(SESSION_TTL / 1000) }, { 'set-cookie': sessionCookie(req, token) });
      return true;
    }
    send(res, 404, { error: 'Not found' });
    return true;
  }

  const view = () => ({
    providers: Object.keys(PROVIDERS).filter(configured).map(id => ({ id, name: PROVIDERS[id].name, url: '/auth/' + id })),
    allowList: ALLOW.length > 0, localSignin: LOCAL_SIGNIN,
  });

  function describe() {
    const on = Object.keys(PROVIDERS).filter(configured).map(id => PROVIDERS[id].name);
    console.log('  Sign-in: ' + (on.length ? on.join(' + ') + ' · callbacks at ' + BASE + '/auth/<github|google>/callback' : 'no OAuth provider set up (SETUP-AUTH.md)') + (on.length && !ALLOW.length ? ' · \x1b[33mKITE_ALLOWED_USERS is empty, nobody can sign in\x1b[0m' : ''));
    if (LOCAL_SIGNIN) console.log('  On this computer: node tools/signin-link.js prints a one-time sign-in link.');
    if (PUBLIC_URL) console.log('  Public:  ' + PUBLIC_URL + (TRUST ? '  (behind a trusted proxy)' : ''));
  }

  return {
    PUBLIC_URL, publicOrigin, SESSION_TTL, view, describe, handle, allowed, configured, callbackUrl,
    clientIp, proxied, directLocal, trusted, secureReq, sessionCookie, clearSessionCookie, cookieAttrs,
    limit, csrfOk, cors, originAllowed, securityHeaders,
  };
};
module.exports.loadEnvFile = loadEnvFile;
