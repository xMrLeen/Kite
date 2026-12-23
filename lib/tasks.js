'use strict';
/* Chorus tasks board (Todo / In progress / Review / Done) + prompt snippets. Stored in DATA_DIR/tasks.json, synced to all devices. */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const STATUSES = ['todo', 'progress', 'review', 'done'];
const PRIOS = ['low', 'normal', 'high'];
module.exports = function tasks({ DATA_DIR, broadcast }) {
  const FILE = path.join(DATA_DIR, 'tasks.json');
  let db = { tasks: [], snippets: [] };
  try { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); if (Array.isArray(j.tasks)) db.tasks = j.tasks; if (Array.isArray(j.snippets)) db.snippets = j.snippets; } catch {}
  const save = () => { try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(FILE + '.tmp', JSON.stringify(db, null, 1)); fs.renameSync(FILE + '.tmp', FILE); } catch {} };
  const id = () => crypto.randomBytes(6).toString('hex');
  const push = () => broadcast({ t: 'tasks', tasks: db.tasks, snippets: db.snippets });
  const clean = (b, cur = {}) => {
    const o = {};
    if (b.title !== undefined) { o.title = String(b.title).replace(/\s+/g, ' ').trim().slice(0, 200); if (!o.title) throw Object.assign(new Error('Title is required'), { code: 400 }); }
    if (b.notes !== undefined) o.notes = String(b.notes).slice(0, 5000);
    if (b.status !== undefined) { if (!STATUSES.includes(b.status)) throw Object.assign(new Error('Status must be todo, progress, review or done'), { code: 400 }); o.status = b.status; }
    if (b.priority !== undefined) { if (!PRIOS.includes(b.priority)) throw Object.assign(new Error('Priority must be low, normal or high'), { code: 400 }); o.priority = b.priority; }
    if (b.term !== undefined) o.term = b.term ? String(b.term).slice(0, 40) : null;
    if (b.termName !== undefined) o.termName = b.termName ? String(b.termName).slice(0, 60) : null;
    if (o.status && o.status !== cur.status) { o.moved = Date.now(); if (o.status === 'done') o.doneAt = Date.now(); }
    return o;
  };
  function api(req, res, p, m, body, json) {
    try {
      if (p === '/api/tasks' && m === 'GET') return json(res, 200, { tasks: db.tasks, snippets: db.snippets, statuses: STATUSES }), true;
      if (p === '/api/tasks' && m === 'POST') {
        const t = { id: id(), status: 'todo', priority: 'normal', notes: '', created: Date.now(), ...clean({ status: 'todo', ...body }) };
        if (!t.title) throw Object.assign(new Error('Title is required'), { code: 400 });
        t.updated = t.created; t.order = Math.min(0, ...db.tasks.map(x => x.order || 0)) - 1;
        db.tasks.push(t); save(); push(); return json(res, 201, { task: t }), true;
      }
      if (p === '/api/tasks/order' && m === 'POST') {
        const ids = Array.isArray(body.ids) ? body.ids : [];
        ids.forEach((x, i) => { const t = db.tasks.find(y => y.id === x); if (t) { t.order = i; if (body.status && STATUSES.includes(body.status) && t.status !== body.status) Object.assign(t, clean({ status: body.status }, t), { updated: Date.now() }); } });
        save(); push(); return json(res, 200, { ok: true }), true;
      }
      if (p === '/api/tasks/clear-done' && m === 'POST') { const n = db.tasks.length; db.tasks = db.tasks.filter(t => t.status !== 'done'); save(); push(); return json(res, 200, { removed: n - db.tasks.length }), true; }
      let mm = p.match(/^\/api\/tasks\/([a-f0-9]{12})$/);
      if (mm) {
        const t = db.tasks.find(x => x.id === mm[1]); if (!t) return json(res, 404, { error: 'Task not found' }), true;
        if (m === 'PATCH' || m === 'PUT') { Object.assign(t, clean(body, t), { updated: Date.now() }); save(); push(); return json(res, 200, { task: t }), true; }
        if (m === 'DELETE') { db.tasks = db.tasks.filter(x => x !== t); save(); push(); return json(res, 200, { ok: true }), true; }
      }
      if (p === '/api/snippets' && m === 'POST') {
        const s = { id: id(), name: String(body.name || '').trim().slice(0, 60), text: String(body.text || '').slice(0, 10000), created: Date.now() };
        if (!s.name || !s.text) throw Object.assign(new Error('Name and text are required'), { code: 400 });
        db.snippets.unshift(s); db.snippets = db.snippets.slice(0, 100); save(); push(); return json(res, 201, { snippet: s }), true;
      }
      mm = p.match(/^\/api\/snippets\/([a-f0-9]{12})$/);
      if (mm && m === 'DELETE') { db.snippets = db.snippets.filter(x => x.id !== mm[1]); save(); push(); return json(res, 200, { ok: true }), true; }
    } catch (e) { return json(res, e.code || 500, { error: e.message }), true; }
    return false;
  }
  return { api, list: () => db };
};
