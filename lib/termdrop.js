'use strict';
/* Files dropped on a terminal (public/termdrop.js): saved into a temp folder of that terminal, %TEMP%\chorus-drops\<terminal id>,
   and their path goes into the terminal, so an agent (or a shell) can open them. The folder goes when the terminal is closed;
   a restarted agent keeps it. Folders nobody owns any more (Chorus was quit) are swept after an hour.

     POST /api/term-drop { term, name, size, data }  first part: makes the file, returns { up, path, done }
     POST /api/term-drop { up, data }                 the next parts (base64, at most 8 MB each), in order
   JSON in parts, so the CSRF guard of the API (JSON only) stays as it is and big files still fit. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const MAX_FILE = 4 * 2 ** 30; // 4 GB per file (not 4 << 30: that is 0 in 32-bit shifts)
const MAX_PART = 8 << 20;   // 8 MB per part (base64 in the 16 MB JSON limit)
const ORPHAN_MS = 60 * 60000;

module.exports = function ({ terms, root = path.join(os.tmpdir(), 'chorus-drops') }) {
  const ups = new Map(); // up -> { file, size, got, term, at }
  const dirOf = id => path.join(root, id);
  const okId = id => typeof id === 'string' && /^[a-f0-9]{4,32}$/.test(id);

  // a file name that is safe on every system and does not overwrite an earlier drop: "shot.png", "shot (2).png"
  function place(dir, name) {
    let base = String(name || 'file').replace(/[\x00-\x1f<>:"/\\|?*]+/g, '_').replace(/^[\s.]+|[\s.]+$/g, '').slice(0, 120) || 'file';
    if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(base)) base = '_' + base;
    const ext = path.extname(base), stem = base.slice(0, base.length - ext.length);
    for (let n = 1; n < 1000; n++) {
      const f = path.join(dir, n === 1 ? base : stem + ' (' + n + ')' + ext);
      if (!fs.existsSync(f)) return f;
    }
    return path.join(dir, crypto.randomBytes(4).toString('hex') + ext);
  }

  function remove(id) {
    if (!okId(id)) return;
    for (const [k, u] of ups) if (u.term === id) ups.delete(k);
    fs.rm(dirOf(id), { recursive: true, force: true }, () => {});
  }
  function moved(oldId, newId) { // a restarted agent gets a new terminal id; its drops stay with it
    if (!okId(oldId) || !okId(newId) || !fs.existsSync(dirOf(oldId))) return;
    try { fs.renameSync(dirOf(oldId), dirOf(newId)); } catch {}
  }
  function sweep() {
    let names = []; try { names = fs.readdirSync(root); } catch { return; }
    const live = terms();
    for (const n of names) {
      if (live.has(n)) continue;
      try { if (Date.now() - fs.statSync(dirOf(n)).mtimeMs > ORPHAN_MS) fs.rmSync(dirOf(n), { recursive: true, force: true }); } catch {}
    }
    for (const [k, u] of ups) if (Date.now() - u.at > 10 * 60000) ups.delete(k);
  }
  setTimeout(sweep, 5000).unref();
  setInterval(sweep, 30 * 60000).unref();

  async function api(req, res, p, m, b, json) {
    if (p !== '/api/term-drop' || m !== 'POST') return false;
    b = b && typeof b === 'object' ? b : {};
    const data = typeof b.data === 'string' ? Buffer.from(b.data, 'base64') : Buffer.alloc(0);
    if (data.length > MAX_PART) return json(res, 413, { error: 'Part too large' }), true;
    let u;
    if (b.up) {
      u = ups.get(String(b.up));
      if (!u) return json(res, 404, { error: 'Upload not found (the terminal was closed?)' }), true;
    } else {
      const term = String(b.term || ''), size = Number(b.size);
      if (!okId(term) || !terms().has(term)) return json(res, 404, { error: 'No such terminal' }), true;
      if (!Number.isFinite(size) || size < 0 || size > MAX_FILE) return json(res, 413, { error: 'Files can be up to 4 GB' }), true;
      const dir = dirOf(term); fs.mkdirSync(dir, { recursive: true });
      const file = place(dir, b.name);
      fs.writeFileSync(file, '');
      u = { file, size, got: 0, term, at: Date.now() };
      b.up = crypto.randomBytes(12).toString('hex'); ups.set(b.up, u);
    }
    if (u.got + data.length > u.size) { ups.delete(b.up); fs.rm(u.file, { force: true }, () => {}); return json(res, 400, { error: 'More data than announced' }), true; }
    if (data.length) await fs.promises.appendFile(u.file, data);
    u.got += data.length; u.at = Date.now();
    const done = u.got >= u.size;
    if (done) ups.delete(b.up);
    return json(res, 200, { up: b.up, path: u.file, done }), true;
  }

  return { api, remove, moved, sweep, root, dirOf };
};
