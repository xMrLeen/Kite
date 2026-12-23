'use strict';
/* Teammates, skills, memory and routines.
   - A teammate is a named agent with a role and a brief (what it owns, standards, tone, limits), its own memory file and skills.
     It runs on Claude Code or Codex: the brief goes in as a file it reads first, so nothing long or odd is typed into a shell.
   - Memory is a plain Markdown list the agent itself adds to; you can read, fix and delete entries. Anything that looks like a
     secret (keys, tokens, passwords) is refused on save and flagged on read.
   - A skill is a procedure with a narrow trigger, steps, a check and what needs approval. A finished conversation can be drafted
     into one ("Save as skill"); you edit it before it is saved.
   - A routine runs a teammate on a schedule in a fresh terminal, with an approval threshold, and keeps its history.
   - /api/team/start starts any agent with a first prompt (the task board, the phone's "New agent"). */
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const rid = () => crypto.randomBytes(5).toString('hex');
const clip = (s, n) => String(s == null ? '' : s).slice(0, n);
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(v, null, 2)); fs.renameSync(tmp, f); };
const slugify = s => clip(String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''), 48) || 'skill';

// things that must never sit in memory or a skill
const SECRET = [
  [/\bsk-(ant-|proj-)?[A-Za-z0-9_-]{20,}/, 'API key'], [/\bgh[pousr]_[A-Za-z0-9]{30,}/, 'GitHub token'], [/\bAKIA[0-9A-Z]{16}\b/, 'AWS key'], [/\bAIza[0-9A-Za-z_-]{30,}/, 'Google key'],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/, 'Slack token'], [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'private key'], [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, 'login token (JWT)'],
  [/\b(password|passwort|passwd|pwd|secret|token|api[_ -]?key)\s*[:=]\s*\S{6,}/i, 'password or key'],
];
// a random-looking word: long, mixed case and digits, and as unpredictable as a generated key (names and paths are not)
function entropy(s) { const f = {}; for (const c of s) f[c] = (f[c] || 0) + 1; return Object.values(f).reduce((h, n) => h - n / s.length * Math.log2(n / s.length), 0); }
const randomToken = l => (l.match(/[A-Za-z0-9+/=_-]{32,}/g) || []).some(w => (w.match(/\//g) || []).length < 3 && /\d/.test(w) && /[A-Z]/.test(w) && /[a-z]/.test(w) && entropy(w) >= 4.3);
const secretsIn = text => String(text || '').split('\n').map((l, i) => { const hit = SECRET.find(([re]) => re.test(l)) || (randomToken(l) && [0, 'random-looking key']); return hit ? { line: i + 1, why: hit[1] } : null; }).filter(Boolean);

/* when a routine runs next. s = { kind: 'daily'|'weekdays'|'interval', at: 'HH:MM', every: hours } */
function nextRun(s, from = Date.now()) {
  if (!s) return 0;
  if (s.kind === 'interval') { const h = Math.max(0.25, Math.min(168, Number(s.every) || 24)); return from + h * 3600e3; }
  const [hh, mm] = String(s.at || '09:00').split(':').map(Number), d = new Date(from);
  d.setSeconds(0, 0); d.setHours(hh || 0, mm || 0);
  if (d.getTime() <= from) d.setDate(d.getDate() + 1);
  if (s.kind === 'weekdays') while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return d.getTime();
}

module.exports = function team({ DATA_DIR, SESS, terms, makeTerm, broadcast, ask, defaultCwd }) {
  const DIR = path.join(DATA_DIR, 'team'), MATES = path.join(DIR, 'mates.json'), ROUT = path.join(DIR, 'routines.json');
  const SKILLS = path.join(DIR, 'skills'), MEM = path.join(DIR, 'memory'), RUNS = path.join(DIR, 'runs');
  let mates = readJson(MATES, []), routines = readJson(ROUT, []);
  const saveMates = () => { writeJson(MATES, mates); broadcast({ t: 'team', what: 'mates' }); };
  const saveRout = () => { writeJson(ROUT, routines); broadcast({ t: 'team', what: 'routines' }); };
  const memFile = id => path.join(MEM, id + '.md');

  // ── skills ──
  function skills() {
    let ds = []; try { ds = fs.readdirSync(SKILLS, { withFileTypes: true }).filter(d => d.isDirectory()); } catch {}
    return ds.map(d => { const f = path.join(SKILLS, d.name, 'SKILL.md'); let raw = ''; try { raw = fs.readFileSync(f, 'utf8'); } catch { return null; } const fm = raw.match(/^---\n([\s\S]*?)\n---/); const get = k => fm && (fm[1].match(new RegExp('^' + k + ':\\s*(.*)$', 'm')) || [])[1] || ''; return { slug: d.name, name: get('name') || d.name, description: get('description'), file: f, updated: fs.statSync(f).mtimeMs }; }).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
  }
  const SKILL_TEMPLATE = (name, desc, body) => `---\nname: ${name}\ndescription: ${desc}\n---\n\n${body.trim()}\n`;
  const EMPTY_SKILL = '## When to use\n- \n\n## Steps\n1. \n\n## Check that it worked\n- \n\n## Ask first\n- ';
  function saveSkill({ slug, name, description, body }) {
    name = clip(name, 60).trim(); description = clip(description, 300).replace(/\n/g, ' ').trim(); body = clip(body, 20000);
    if (!name) throw new Error('A skill needs a name');
    const leaks = secretsIn(name + '\n' + description + '\n' + body); if (leaks.length) throw Object.assign(new Error('Looks like a secret (' + leaks[0].why + ', line ' + leaks[0].line + '). Skills are instructions, not a key store.'), { status: 422, leaks });
    const s = slug && fs.existsSync(path.join(SKILLS, slug)) ? slug : slugify(name);
    fs.mkdirSync(path.join(SKILLS, s), { recursive: true });
    fs.writeFileSync(path.join(SKILLS, s, 'SKILL.md'), SKILL_TEMPLATE(name, description, body));
    broadcast({ t: 'team', what: 'skills' });
    return s;
  }
  const DRAFT = {
    de: 'Aus einem Gespräch zwischen Nutzer und Coding-Agent machst du einen wiederverwendbaren Skill. Antworte NUR mit JSON: {"name": kurzer Name, "description": ein Satz, WANN er gilt (enger Auslöser), "body": Markdown mit genau den Abschnitten "## Wann", "## Schritte" (nummeriert, konkret, mit den echten Befehlen/Pfaden aus dem Gespräch), "## Prüfen" (woran man Erfolg erkennt), "## Vorher fragen" (heikle Aktionen)}. Keine Geheimnisse, keine Schlüssel, keine personenbezogenen Daten. Deutsch.',
    en: 'You turn a conversation between a user and a coding agent into a reusable skill. Reply with JSON ONLY: {"name": short name, "description": one sentence on WHEN it applies (a narrow trigger), "body": Markdown with exactly the sections "## When", "## Steps" (numbered, concrete, with the real commands/paths from the conversation), "## Check" (how to know it worked), "## Ask first" (sensitive actions)}. No secrets, no keys, no personal data. English.',
  };
  async function draftSkill({ term, text, lang }) {
    lang = lang === 'en' ? 'en' : 'de';
    let conv = clip(text, 30000);
    if (!conv && term) { const t = terms().get(term); conv = SESS.turns(t, 40).map(x => (x.role === 'user' ? 'USER: ' : 'AGENT: ') + x.text).join('\n\n').slice(-30000); if (!conv && t) conv = 'Agent: ' + t.name + ' in ' + t.cwd; }
    if (!conv) throw new Error('Nothing to make a skill from');
    try {
      const r = await ask(DRAFT[lang], conv, { timeout: 90000 });
      const j = JSON.parse((r.text.match(/\{[\s\S]*\}/) || ['{}'])[0]);
      if (!j.name || !j.body) throw new Error('unusable draft');
      return { name: clip(j.name, 60), description: clip(j.description, 300), body: String(j.body), by: 'model', model: r.model };
    } catch (e) { // no model, or it answered nonsense: a template with the first request in it
      const first = (conv.match(/USER: ([^\n]+)/) || [, conv.split('\n')[0]])[1];
      return { name: clip(first, 40), description: '', body: EMPTY_SKILL.replace('## Steps\n1. ', '## Steps\n1. ' + clip(first, 200)), by: 'template', error: e.message };
    }
  }

  // ── teammates ──
  const pubMate = m => ({ ...m, memoryCount: memEntries(m.id).length });
  function memEntries(id) { let raw = ''; try { raw = fs.readFileSync(memFile(id), 'utf8'); } catch { return []; } return raw.split('\n').map((l, i) => ({ i, text: l })).filter(x => /^\s*[-*]\s+\S/.test(x.text)).map(x => ({ line: x.i, text: x.text.replace(/^\s*[-*]\s+/, ''), secret: !!secretsIn(x.text).length })); }
  function cleanMate(b, old = {}) {
    const engine = b.engine === 'codex' ? 'codex' : 'claude';
    return { ...old, name: clip(b.name ?? old.name, 40).trim() || 'Teammate', role: clip(b.role ?? old.role, 80), task: clip(b.task ?? old.task, 2000), standards: clip(b.standards ?? old.standards, 2000), tone: clip(b.tone ?? old.tone, 400), limits: clip(b.limits ?? old.limits, 2000),
      engine, model: /^[A-Za-z0-9][A-Za-z0-9._:\-[\]/]{0,79}$/.test(String(b.model ?? old.model ?? '')) ? String(b.model ?? old.model) : '', cwd: clip(b.cwd ?? old.cwd, 400), skills: (Array.isArray(b.skills) ? b.skills : old.skills || []).map(String).filter(s => /^[a-z0-9-]{1,48}$/.test(s)).slice(0, 20), updated: Date.now() };
  }
  function brief(m, { instruction = '', resultFile = '' } = {}) {
    const sk = skills().filter(s => (m.skills || []).includes(s.slug));
    fs.mkdirSync(MEM, { recursive: true }); if (!fs.existsSync(memFile(m.id))) fs.writeFileSync(memFile(m.id), '# Memory of ' + m.name + '\n\n');
    return [`# You are ${m.name}${m.role ? ' — ' + m.role : ''}`, 'You are a teammate in Chorus. Stay in this role for the whole session.',
      m.task && '## What you own\n' + m.task, m.standards && '## Standards (what good work looks like)\n' + m.standards, m.tone && '## Tone\n' + m.tone,
      '## Limits\n' + (m.limits || 'Ask before deleting data, force-pushing, publishing, spending money or anything you cannot undo.'),
      `## Memory\nYour memory file: ${memFile(m.id)}\nRead it now. When you learn something that should still matter next week (a decision, a preference, a constraint, a lesson), add one line "- <fact>" to it. Never write secrets there: no keys, tokens, passwords or personal data. Keep it short; fix lines that became wrong.`,
      sk.length && '## Skills\nRead a skill file when the task matches its trigger, and follow it:\n' + sk.map(s => `- ${s.name}: ${s.description} → ${s.file}`).join('\n'),
      instruction && '## This run\n' + instruction, resultFile && `When you are done, write a short result (3–6 lines: what you did, what needs the user) to ${resultFile}.`].filter(Boolean).join('\n\n') + '\n';
  }
  const FLAGS = { claude: { plan: ' --permission-mode plan', ask: ' --permission-mode auto', edits: ' --permission-mode auto' }, codex: { plan: ' --sandbox read-only', ask: '', edits: ' --full-auto' } };
  function launch(m, { instruction = '', approval = 'ask', name, resultFile = '', tab } = {}) {
    const run = rid(), dir = path.join(RUNS, run); fs.mkdirSync(dir, { recursive: true });
    const bf = path.join(dir, 'brief.md'); fs.writeFileSync(bf, brief(m, { instruction, resultFile }));
    const say = `Read the file ${bf} first: it is your briefing as ${m.name}. Then ${instruction ? 'do what its section "This run" says' : 'say in one line that you are ready and wait for my message'}.`;
    const cmd = m.engine + (FLAGS[m.engine][approval] || '') + (m.model ? ' --model ' + m.model : '') + ' "' + say.replace(/"/g, "'") + '"';
    const cwd = m.cwd && fs.existsSync(m.cwd) ? m.cwd : defaultCwd();
    const t = makeTerm({ preset: m.engine, own: true, cmd, cwd, name: clip(name || m.name, 60), tab });
    return { term: t.id, run, cwd };
  }
  // a plain agent with a first prompt: typed in once its input box is up (the same way you would), so no shell quoting touches it
  function typeWhenReady(t, text) {
    const t0 = Date.now(), iv = setInterval(() => {
      if (t.status !== 'running') return clearInterval(iv);
      const quiet = t.lastOut ? Date.now() - t.lastOut : 0;
      if ((t.lastOut && quiet > 1500 && Date.now() - t0 > 2500) || Date.now() - t0 > 30000) { clearInterval(iv); t.write(text); setTimeout(() => t.write('\r'), 150); }
    }, 250);
  }

  // ── routines ──
  function runRoutine(r, why) {
    const m = mates.find(x => x.id === r.mate); if (!m) { r.error = 'The teammate is gone'; saveRout(); return null; }
    const run = { id: rid(), at: Date.now(), why, status: 'running', term: '', result: '' };
    const resultFile = path.join(RUNS, 'r-' + r.id + '-' + run.id + '.md');
    try { const l = launch(m, { instruction: r.instruction, approval: r.approval, name: r.name + ' · ' + new Date().toLocaleDateString(), resultFile }); run.term = l.term; run.resultFile = resultFile; r.error = ''; }
    catch (e) { run.status = 'failed'; run.result = e.message; r.error = e.message; }
    r.runs = [run, ...(r.runs || [])].slice(0, 20); r.last = run.at; saveRout();
    return run;
  }
  function checkRuns() {
    let changed = false;
    for (const r of routines) {
      for (const run of r.runs || []) {
        if (run.status !== 'running') continue;
        let res = ''; try { res = fs.readFileSync(run.resultFile, 'utf8'); } catch {}
        const t = terms().get(run.term);
        if (res.trim()) { run.status = 'done'; run.result = res.slice(0, 1200); changed = true; }
        else if (!t || t.status !== 'running') { run.status = t && t.exitCode === 0 ? 'done' : 'failed'; run.result = run.result || (t ? 'Ended without a result' : 'Terminal closed'); changed = true; }
      }
      if (!r.paused && r.next && Date.now() >= r.next) { r.next = nextRun(r.schedule); runRoutine(r, 'schedule'); changed = true; }
    }
    if (changed) saveRout();
  }
  const tick = setInterval(checkRuns, 30000); tick.unref();
  for (const r of routines) if (!r.paused && (!r.next || r.next < Date.now())) r.next = nextRun(r.schedule); // missed while off: no catch-up storm, just the next one

  function cleanRoutine(b, old = {}) {
    const s = b.schedule || old.schedule || {}, kind = ['daily', 'weekdays', 'interval'].includes(s.kind) ? s.kind : 'daily';
    const schedule = { kind, at: /^\d{1,2}:\d{2}$/.test(s.at || '') ? s.at : '09:00', every: Math.max(0.25, Math.min(168, Number(s.every) || 24)) };
    return { ...old, name: clip(b.name ?? old.name, 60).trim() || 'Routine', mate: String(b.mate ?? old.mate ?? ''), instruction: clip(b.instruction ?? old.instruction, 4000), schedule,
      approval: ['plan', 'ask', 'edits'].includes(b.approval) ? b.approval : old.approval || 'plan', paused: b.paused ?? old.paused ?? false, next: nextRun(schedule) };
  }

  async function api(req, res, p, m, body, json) {
    const fail = (e, code = 400) => json(res, e.status || code, { error: e.message, ...(e.leaks ? { leaks: e.leaks } : {}) });
    try {
      if (p === '/api/team' && m === 'GET') return json(res, 200, { mates: mates.map(pubMate), skills: skills().map(({ file, ...s }) => s), routines, memoryDir: MEM }), true;
      // teammates
      if (p === '/api/team/mates' && m === 'POST') { const x = { id: rid(), created: Date.now(), ...cleanMate(body) }; mates.push(x); saveMates(); return json(res, 200, { mate: pubMate(x) }), true; }
      let mm = p.match(/^\/api\/team\/mates\/([a-f0-9]{10})(\/(memory|launch))?$/);
      if (mm) {
        const x = mates.find(y => y.id === mm[1]); if (!x) return json(res, 404, { error: 'No such teammate' }), true;
        if (!mm[3] && m === 'PUT') { Object.assign(x, cleanMate(body, x)); saveMates(); return json(res, 200, { mate: pubMate(x) }), true; }
        if (!mm[3] && m === 'DELETE') { mates = mates.filter(y => y !== x); saveMates(); return json(res, 200, { ok: true }), true; }
        if (mm[3] === 'memory' && m === 'GET') { let raw = ''; try { raw = fs.readFileSync(memFile(x.id), 'utf8'); } catch {} return json(res, 200, { raw, entries: memEntries(x.id), file: memFile(x.id) }), true; }
        if (mm[3] === 'memory' && m === 'PUT') {
          const raw = clip(body.raw, 100000), leaks = secretsIn(raw);
          if (leaks.length) return json(res, 422, { error: 'Not saved: line ' + leaks[0].line + ' looks like a secret (' + leaks[0].why + '). Memory never holds secrets.', leaks }), true;
          fs.mkdirSync(MEM, { recursive: true }); fs.writeFileSync(memFile(x.id), raw); saveMates();
          return json(res, 200, { entries: memEntries(x.id) }), true;
        }
        if (mm[3] === 'launch' && m === 'POST') return json(res, 200, launch(x, { instruction: clip(body.prompt, 8000), approval: body.approval || 'ask', tab: body.tab })), true;
      }
      // skills
      if (p === '/api/team/skills' && m === 'POST') return json(res, 200, { slug: saveSkill(body) }), true;
      if (p === '/api/team/skills/draft' && m === 'POST') return json(res, 200, { draft: await draftSkill(body) }), true;
      mm = p.match(/^\/api\/team\/skills\/([a-z0-9-]{1,48})$/);
      if (mm) {
        const f = path.join(SKILLS, mm[1], 'SKILL.md'); if (!fs.existsSync(f)) return json(res, 404, { error: 'No such skill' }), true;
        if (m === 'GET') { const raw = fs.readFileSync(f, 'utf8'), fm = raw.match(/^---\n([\s\S]*?)\n---\n?/), get = k => fm && (fm[1].match(new RegExp('^' + k + ':\\s*(.*)$', 'm')) || [])[1] || ''; return json(res, 200, { slug: mm[1], name: get('name'), description: get('description'), body: fm ? raw.slice(fm[0].length).trim() : raw }), true; }
        if (m === 'PUT') return json(res, 200, { slug: saveSkill({ ...body, slug: mm[1] }) }), true;
        if (m === 'DELETE') { fs.rmSync(path.join(SKILLS, mm[1]), { recursive: true, force: true }); for (const x of mates) x.skills = (x.skills || []).filter(s => s !== mm[1]); saveMates(); broadcast({ t: 'team', what: 'skills' }); return json(res, 200, { ok: true }), true; }
      }
      // routines
      if (p === '/api/team/routines' && m === 'POST') { const r = { id: rid(), created: Date.now(), runs: [], ...cleanRoutine(body) }; if (!mates.some(x => x.id === r.mate)) return json(res, 400, { error: 'Choose a teammate' }), true; routines.push(r); saveRout(); return json(res, 200, { routine: r }), true; }
      mm = p.match(/^\/api\/team\/routines\/([a-f0-9]{10})(\/run)?$/);
      if (mm) {
        const r = routines.find(y => y.id === mm[1]); if (!r) return json(res, 404, { error: 'No such routine' }), true;
        if (mm[2] && m === 'POST') { const run = runRoutine(r, 'now'); return json(res, run ? 200 : 400, run ? { run } : { error: r.error }), true; }
        if (m === 'PUT') { Object.assign(r, cleanRoutine(body, r)); saveRout(); return json(res, 200, { routine: r }), true; }
        if (m === 'DELETE') { routines = routines.filter(y => y !== r); saveRout(); return json(res, 200, { ok: true }), true; }
      }
      // any agent with a first prompt (task board, phone)
      if (p === '/api/team/start' && m === 'POST') {
        const prompt = clip(body.prompt, 20000).trim(), mate = body.mate && mates.find(x => x.id === body.mate);
        if (mate) return json(res, 200, launch(mate, { instruction: prompt, approval: body.approval || 'ask', name: body.name, tab: body.tab })), true;
        const preset = ['claude', 'codex', 'gemini', 'opencode', 'aider', 'shell'].includes(body.preset) ? body.preset : 'claude';
        const cwd = body.cwd && fs.existsSync(String(body.cwd)) ? String(body.cwd) : defaultCwd();
        const t = makeTerm({ preset, cwd, name: clip(body.name, 60) || undefined, tab: body.tab });
        if (prompt) typeWhenReady(t, prompt);
        return json(res, 200, { term: t.id, cwd: t.cwd }), true;
      }
    } catch (e) { return fail(e), true; }
    return false;
  }
  return { api, nextRun, secretsIn };
};
module.exports.nextRun = nextRun;
module.exports.secretsIn = secretsIn;
