'use strict';
/* Chorus remote, the server half (public/remote.js is the phone half):
   - messages from the phone carry an id: written once, acked every time (a resend after a reconnect is not typed twice)
   - what each agent did over time (bursts of output, exits), for "Catch me up"
   - "Catch me up" and "write it as a clear prompt" through any connected model (the same chat() as the Chat view)
   - restart the service from the phone: a fresh server takes over the port, the terminals come back with their sessions
   Nothing here logs prompts, terminal contents or tokens. */
const fs = require('fs'), path = require('path'), os = require('os');
const { spawn, execFileSync } = require('child_process');

module.exports = function remote({ ROOT, VERSION, terms, broadcast, shutdown, chat, providers }) {
  const START = Date.now();

  // ── messages with ids ──
  const SEEN = new Map(); // mid -> { ok, error, at }
  function remember(mid, ok, error) { SEEN.set(mid, { ok, error, at: Date.now() }); if (SEEN.size > 2000) SEEN.delete(SEEN.keys().next().value); }
  function input(t, m, ws) {
    const mid = String(m.mid).slice(0, 48), prev = SEEN.get(mid);
    const ack = (ok, error) => { try { ws.send(JSON.stringify({ t: 'ack', mid, ok, ...(error ? { error } : {}) })); } catch {} };
    if (prev) return ack(prev.ok, prev.error); // sent again after a reconnect: it was written the first time
    if (!t) { remember(mid, false, 'gone'); return ack(false, 'gone'); }
    if (t.status !== 'running') { remember(mid, false, 'stopped'); return ack(false, 'stopped'); }
    if (typeof m.d !== 'string' || m.d.length > 200000) { remember(mid, false, 'invalid'); return ack(false, 'invalid'); }
    t.write(m.d);
    if (m.submit) setTimeout(() => t.write('\r'), 120); // agents' input boxes take a typed burst as a paste: Enter goes separately
    remember(mid, true); ack(true);
  }

  // ── what each agent did ──
  const ACT = new Map(); // id -> { name, segs: [{ from, to, bytes }], exit: { at, code } | null, created }
  function rec(id) { let a = ACT.get(id); if (!a) { const t = terms().get(id); a = { name: t ? t.name : '', segs: [], exit: null, created: Date.now() }; ACT.set(id, a); } return a; }
  function activity(id, n) {
    const a = rec(id), now = Date.now(), s = a.segs[a.segs.length - 1];
    if (s && now - s.to < 8000) { s.to = now; s.bytes += n; } else { a.segs.push({ from: now, to: now, bytes: n }); if (a.segs.length > 300) a.segs.shift(); }
  }
  function exited(id, code) { rec(id).exit = { at: Date.now(), code }; }
  function timeline(since) {
    const out = [];
    for (const [id, a] of ACT) {
      const t = terms().get(id); if (!t && !a.exit) continue;
      const segs = a.segs.filter(s => s.to >= since && s.bytes > 1500 && s.to - s.from > 3000); // real work, not a typed prompt or a cursor blink
      out.push({ id, name: t ? t.name : a.name, preset: t ? t.preset : '', closed: !t, exit: a.exit && a.exit.at >= since ? a.exit : null,
        worked: segs.reduce((n, s) => n + Math.min(s.to, Date.now()) - Math.max(s.from, since), 0), bursts: segs.length, lastOut: a.segs.length ? a.segs[a.segs.length - 1].to : 0 });
    }
    return out;
  }

  // ── a one-shot answer from whichever model is connected ──
  const ORDER = ['claude-sub', 'anthropic', 'chatgpt-sub', 'openai', 'google', 'groq', 'mistral', 'deepseek', 'xai', 'openrouter', 'ollama', 'custom'];
  function pick() { const list = providers(); return ORDER.map(id => list.find(p => p.id === id)).find(Boolean) || list[0] || null; }
  function ask(system, prompt, { timeout = 60000 } = {}) {
    const p = pick();
    if (!p) return Promise.reject(Object.assign(new Error('No model is connected (Settings → Providers).'), { code: 'no-model' }));
    return new Promise((resolve, reject) => {
      let text = '', err = '', model = p.model, ended = false, buf = '', status = 200;
      const closers = [];
      const done = () => { if (ended) return; ended = true; clearTimeout(timer); if (err || !text.trim()) reject(new Error(err || 'The model gave no answer.')); else resolve({ text: text.trim(), provider: p.id, model }); };
      const parse = () => { let i; while ((i = buf.indexOf('\n\n')) >= 0) { const ch = buf.slice(0, i); buf = buf.slice(i + 2); if (!ch.startsWith('data:')) continue; try { const j = JSON.parse(ch.slice(5)); if (j.delta) text += j.delta; if (j.error) err = String(j.error); if (j.done && j.model) model = j.model; } catch {} } };
      const res = { headersSent: false, writeHead(c) { status = c; this.headersSent = true; return this; }, setHeader() {}, write(s) { buf += s; parse(); return true; },
        end(s) { if (s && status !== 200) { try { err = JSON.parse(s).error; } catch { err = String(s); } } else if (s) { buf += s; parse(); } done(); }, on(ev, f) { if (ev === 'close') closers.push(f); return this; } };
      const timer = setTimeout(() => { err = 'The model took too long.'; for (const f of closers) try { f(); } catch {} done(); }, timeout);
      Promise.resolve().then(() => chat({ provider: p.id, model: p.model || '', system, messages: [{ role: 'user', content: prompt }] }, res)).catch(e => { err = e.message; done(); });
    });
  }

  const REFINE = {
    de: `Du formulierst diktierte Sprache in eine klare, präzise Anweisung für einen KI-Coding-Agenten um.
Regeln: Bedeutung exakt beibehalten, nichts hinzufügen, nichts weglassen, keine Annahmen. Schreib in derselben Sprache wie das Diktat.
Alle technischen Begriffe, Bezeichner, Dateinamen, Pfade, URLs, Befehle, Flags, Versionsnummern und Zahlen zeichengenau übernehmen.
Füllwörter, Wiederholungen und Selbstkorrekturen ("nein, ich meine") auflösen. Wenn sinnvoll, nummerierte Schritte. Keine Einleitung, keine Erklärung, keine Anführungszeichen drumherum: nur die Anweisung.`,
    en: `You rewrite dictated speech into a clear, precise instruction for an AI coding agent.
Rules: keep the meaning exactly, add nothing, drop nothing, assume nothing. Write in the same language as the dictation.
Copy every technical term, identifier, file name, path, URL, command, flag, version and number character for character.
Resolve fillers, repetitions and self-corrections ("no, I mean"). Use numbered steps when it helps. No preamble, no explanation, no surrounding quotes: only the instruction.`,
  };
  const CATCHUP = {
    de: 'Du fasst für den Nutzer zusammen, was seine Coding-Agenten getan haben, während er weg war. Ein einziger kurzer Absatz (höchstens 5 Sätze), Deutsch, sachlich. Zuerst, was ihn jetzt braucht (Fragen, Freigaben, Fehler), dann was fertig ist, dann was noch läuft. Agenten beim Namen nennen. Nichts erfinden, was nicht in den Daten steht. Keine Aufzählung, kein Markdown.',
    en: 'You summarise for the user what their coding agents did while they were away. One short paragraph (at most 5 sentences), plain and factual. First what needs them now (questions, approvals, errors), then what finished, then what is still running. Name the agents. Do not invent anything that is not in the data. No list, no Markdown.',
  };
  const clip = (s, n) => String(s || '').slice(0, n);

  // ── restart: a new server waits for the port, the old one saves its sessions and leaves ──
  function parentIsApp() {
    try { const name = execFileSync(process.platform === 'win32' ? 'powershell.exe' : 'ps', process.platform === 'win32' ? ['-NoProfile', '-Command', '(Get-Process -Id ' + process.ppid + ').ProcessName'] : ['-o', 'comm=', '-p', String(process.ppid)], { timeout: 4000, windowsHide: true }).toString().trim(); return /chorus|electron/i.test(name); } catch { return false; }
  }
  let restarting = false;
  function restart() {
    if (restarting) return false; restarting = true;
    const env = { ...process.env, CHORUS_WAIT_PORT: '1' };
    // started by the desktop app: the new server leaves when the app quits, like the old one did
    if (!env.CHORUS_PARENT_PID && parentIsApp()) env.CHORUS_PARENT_PID = String(process.ppid);
    const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: ROOT, env, detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    setTimeout(() => { try { shutdown(); } catch {} process.exit(0); }, 300);
    return true;
  }
  // the server that took over after a restart follows the desktop app's life
  function adopt(stop) {
    const pid = Number(process.env.CHORUS_PARENT_PID);
    if (!pid) return;
    const t = setInterval(() => { try { process.kill(pid, 0); } catch { clearInterval(t); stop(); } }, 3000); t.unref();
  }

  async function api(req, res, p, m, body, json) {
    if (p === '/api/remote/info' && m === 'GET') {
      const model = pick();
      return json(res, 200, { host: os.hostname(), version: VERSION, uptime: Date.now() - START, pid: process.pid, terms: terms().size, model: model ? { id: model.id, name: model.name } : null, restartable: true }), true;
    }
    if (p === '/api/remote/restart' && m === 'POST') {
      if (!restart()) return json(res, 409, { error: 'Already restarting' }), true;
      return json(res, 202, { ok: true, back: 'in a few seconds' }), true;
    }
    if (p === '/api/remote/activity' && m === 'GET') {
      const since = Number(new URL(req.url, 'http://x').searchParams.get('since')) || Date.now() - 3600e3;
      return json(res, 200, { since, now: Date.now(), agents: timeline(since) }), true;
    }
    if (p === '/api/remote/catchup' && m === 'POST') {
      const lang = body.lang === 'en' ? 'en' : 'de', since = Number(body.since) || Date.now() - 3600e3;
      const tl = new Map(timeline(since).map(a => [a.id, a]));
      const agents = (Array.isArray(body.agents) ? body.agents : []).slice(0, 24).map(a => {
        const t = tl.get(a.id) || {};
        return { name: clip(a.name, 60), status: clip(a.status, 12), prompt: clip(a.prompt, 300), workedMin: Math.round((t.worked || 0) / 6e4), exit: t.exit ? t.exit.code : null, tail: (Array.isArray(a.lines) ? a.lines : []).slice(-14).map(l => clip(l, 200)).join('\n') };
      });
      for (const a of tl.values()) if (a.closed && a.exit) agents.push({ name: a.name, status: 'closed', workedMin: Math.round(a.worked / 6e4), exit: a.exit.code, tail: '' });
      if (!agents.length) return json(res, 200, { text: '', by: 'none' }), true;
      const mins = Math.max(1, Math.round((Date.now() - since) / 6e4));
      const data = agents.map(a => `## ${a.name}\nstatus: ${a.status}${a.workedMin ? ` · worked ${a.workedMin} min` : ''}${a.exit != null ? ` · exited with code ${a.exit}` : ''}${a.prompt ? `\nwaiting on: ${a.prompt}` : ''}\nlast lines:\n${a.tail || '(nothing new)'}`).join('\n\n');
      const plain = s => s.replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, '$1$2').replace(/`([^`]+)`/g, '$1').replace(/^#+\s*/gm, '').replace(/^\s*[-*]\s+/gm, '').trim(); // shown as a plain paragraph
      try { const r = await ask(CATCHUP[lang], `Away for ${mins} minutes. The agents:\n\n${data}`, { timeout: 45000 }); return json(res, 200, { text: plain(r.text), by: 'model', model: r.model }), true; }
      catch (e) { return json(res, 200, { text: '', by: 'none', error: e.message, code: e.code || '' }), true; } // the phone then writes its own short summary
    }
    if (p === '/api/dictate/refine' && m === 'POST') {
      const lang = body.lang === 'en' ? 'en' : 'de', text = clip(body.text, 8000).trim();
      if (!text) return json(res, 400, { error: 'empty' }), true;
      try { const r = await ask(REFINE[lang], text, { timeout: 45000 }); return json(res, 200, { text: r.text.replace(/^["'„“]+|["'“”]+$/g, '').trim(), model: r.model }), true; }
      catch (e) { return json(res, e.code === 'no-model' ? 409 : 502, { error: e.message, code: e.code || '' }), true; }
    }
    return false;
  }

  return { input, activity, exited, timeline, ask, api, adopt, restart };
};
