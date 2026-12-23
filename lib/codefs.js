// Files for the code view (public/code.js): browse folders, read and save files, find files by name, search inside them, git status.
// Same rights as a terminal in Chorus (only signed-in devices get here), so it can reach the whole computer.
'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const { execFile, spawn } = require('child_process');

const MAX_READ = 6 << 20; // larger files are not opened in the editor
const SKIP = new Set(['node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', '.next', '.nuxt', '.cache', '.turbo', '.venv', 'venv', '__pycache__', 'target', '.gradle', '.idea', 'coverage', '.parcel-cache', 'bower_components', '.pnpm-store']);
const IMG = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.bmp': 'image/bmp', '.avif': 'image/avif' };

module.exports = function codefs({ dataDir, defaultCwd }) {
  const recentFile = path.join(dataDir, 'code-recent.json');
  let recent = [];
  try { recent = JSON.parse(fs.readFileSync(recentFile, 'utf8')).filter(x => typeof x === 'string'); } catch {}
  const remember = dir => {
    recent = [dir, ...recent.filter(x => x.toLowerCase() !== dir.toLowerCase())].slice(0, 12);
    fsp.writeFile(recentFile, JSON.stringify(recent)).catch(() => {});
  };

  const full = p => {
    p = String(p || '').trim().replace(/^["']|["']$/g, '');
    if (!p) throw Object.assign(new Error('No path given'), { code: 400 });
    if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) p = path.join(os.homedir(), p.slice(1));
    if (process.platform === 'win32' && /^[a-z]:$/i.test(p)) p += '\\';
    return path.resolve(p);
  };
  const drives = () => process.platform !== 'win32' ? ['/'] : 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(l => l + ':\\').filter(d => { try { fs.accessSync(d); return true; } catch { return false; } });

  async function list(dir, withFiles) {
    const out = [];
    for (const d of await fsp.readdir(dir, { withFileTypes: true })) {
      let isDir = d.isDirectory();
      if (d.isSymbolicLink()) { try { isDir = (await fsp.stat(path.join(dir, d.name))).isDirectory(); } catch { continue; } }
      if (!isDir && !withFiles) continue;
      if (process.platform === 'win32' && !isDir && /^(ntuser\.dat|desktop\.ini|thumbs\.db)/i.test(d.name)) continue;
      out.push({ name: d.name, dir: isDir });
      if (out.length >= 5000) break;
    }
    return out.sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  }

  // every file under a folder, for "go to file" (Ctrl+P); kept for a moment because it is asked for on every key
  const walked = new Map();
  async function walk(root) {
    const c = walked.get(root); if (c && Date.now() - c.at < 20000) return c;
    const files = []; let capped = false;
    const go = async (dir, rel, depth) => {
      if (files.length >= 30000) { capped = true; return; }
      let ents; try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const d of ents) {
        if (d.isDirectory()) { if (!SKIP.has(d.name) && depth < 14) await go(path.join(dir, d.name), rel + d.name + '/', depth + 1); }
        else if (d.isFile()) files.push(rel + d.name);
        if (files.length >= 30000) { capped = true; return; }
      }
    };
    await go(root, '', 0);
    const r = { at: Date.now(), files, capped }; walked.set(root, r);
    if (walked.size > 8) walked.delete(walked.keys().next().value);
    return r;
  }

  // search inside files: ripgrep when it is installed (fast, knows .gitignore), else a plain walk
  function rg(root, q, { cs, regex }) {
    return new Promise(resolve => {
      const args = ['--json', '--max-count', '50', '--max-filesize', '2M', '--max-columns', '400'];
      if (!cs) args.push('--ignore-case'); if (!regex) args.push('--fixed-strings');
      args.push('--', q, '.');
      let p; try { p = spawn('rg', args, { cwd: root, windowsHide: true }); } catch { return resolve(null); }
      const hits = []; let buf = '', done = false;
      const end = v => { if (!done) { done = true; try { p.kill(); } catch {} resolve(v); } };
      p.on('error', () => end(null));
      p.stdout.on('data', d => {
        buf += d; let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          try { const j = JSON.parse(line); if (j.type === 'match') { hits.push({ file: j.data.path.text.replace(/^\.[\\/]/, '').replace(/\\/g, '/'), line: j.data.line_number, text: (j.data.lines.text || '').replace(/\r?\n$/, '').slice(0, 300), col: j.data.submatches[0] ? j.data.submatches[0].start + 1 : 1 }); if (hits.length >= 600) return end(hits); } } catch {}
        }
      });
      p.on('close', () => end(hits));
      setTimeout(() => end(hits), 15000);
    });
  }
  async function grep(root, q, opt) {
    const viaRg = await rg(root, q, opt); if (viaRg) return { hits: viaRg, engine: 'ripgrep' };
    let re; try { re = new RegExp(opt.regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), opt.cs ? '' : 'i'); } catch (e) { throw Object.assign(new Error('Pattern: ' + e.message), { code: 400 }); }
    const hits = [], t0 = Date.now(), { files } = await walk(root);
    for (const rel of files) {
      if (hits.length >= 600 || Date.now() - t0 > 12000) break;
      let buf; try { const st = await fsp.stat(path.join(root, rel)); if (st.size > 2 << 20) continue; buf = await fsp.readFile(path.join(root, rel)); } catch { continue; }
      if (buf.subarray(0, 8000).includes(0)) continue;
      const lines = buf.toString('utf8').split('\n'); let n = 0;
      for (let i = 0; i < lines.length && n < 50; i++) { const m = re.exec(lines[i]); if (m) { hits.push({ file: rel, line: i + 1, col: m.index + 1, text: lines[i].replace(/\r$/, '').slice(0, 300) }); n++; } }
    }
    return { hits, engine: 'node' };
  }

  const git = (cwd, args) => new Promise(res => execFile('git', args, { cwd, windowsHide: true, maxBuffer: 32 << 20, timeout: 8000 }, (e, out) => res(e ? null : out)));
  async function gitStatus(root) {
    const top = await git(root, ['rev-parse', '--show-toplevel']); if (!top) return { repo: false };
    const base = path.resolve(top.trim());
    const [st, br] = await Promise.all([git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']), git(root, ['rev-parse', '--abbrev-ref', 'HEAD'])]);
    const files = {}; const parts = (st || '').split('\0');
    for (let i = 0; i < parts.length; i++) {
      const e = parts[i]; if (e.length < 4) continue;
      const x = e[0], y = e[1], f = e.slice(3);
      if (x === 'R' || x === 'C') i++; // the old name follows
      files[path.join(base, f)] = x === '?' ? 'U' : (x === 'A' ? 'A' : (x === 'D' || y === 'D') ? 'D' : 'M');
    }
    return { repo: true, top: base, branch: (br || '').trim(), files };
  }

  async function api(req, res, p, m, body, json) {
    const u = new URL(req.url, 'http://x'), q = k => u.searchParams.get(k);
    try {
      if (p === '/api/fs/home' && m === 'GET') {
        const home = os.homedir(), places = [['Home', home], ['Desktop', path.join(home, 'Desktop')], ['Documents', path.join(home, 'Documents')], ['Downloads', path.join(home, 'Downloads')]].filter(([, d]) => fs.existsSync(d));
        return json(res, 200, { home, sep: path.sep, defaultCwd: defaultCwd() || home, places: places.map(([name, dir]) => ({ name, dir })), drives: drives(), recent: recent.filter(d => fs.existsSync(d)) });
      }
      if (p === '/api/fs/recent' && m === 'POST') { const d = full(body.dir); if (!fs.statSync(d).isDirectory()) return json(res, 400, { error: 'Not a folder' }); remember(d); return json(res, 200, { recent }); }
      if (p === '/api/fs/list' && m === 'GET') {
        const dir = full(q('path'));
        const entries = await list(dir, q('files') !== '0');
        const parent = path.dirname(dir);
        return json(res, 200, { path: dir, parent: parent === dir ? null : parent, entries });
      }
      if (p === '/api/fs/stat' && m === 'POST') {
        const out = {};
        for (const f of (Array.isArray(body.paths) ? body.paths : []).slice(0, 200)) { try { const s = await fsp.stat(full(f)); out[f] = { mtime: s.mtimeMs, size: s.size }; } catch { out[f] = null; } }
        return json(res, 200, { stats: out });
      }
      if (p === '/api/fs/read' && m === 'GET') {
        const f = full(q('path')), s = await fsp.stat(f);
        if (s.isDirectory()) return json(res, 400, { error: 'That is a folder' });
        const base = { path: f, size: s.size, mtime: s.mtimeMs };
        if (IMG[path.extname(f).toLowerCase()]) return json(res, 200, { ...base, image: true });
        if (s.size > MAX_READ) return json(res, 200, { ...base, tooBig: true });
        const buf = await fsp.readFile(f);
        if (buf.subarray(0, 8000).includes(0)) return json(res, 200, { ...base, binary: true });
        const bom = buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF;
        const text = buf.toString('utf8', bom ? 3 : 0);
        return json(res, 200, { ...base, text, bom, eol: /\r\n/.test(text.slice(0, 20000)) ? 'CRLF' : 'LF' });
      }
      if (p === '/api/fs/raw' && m === 'GET') { // pictures for the preview; never run as a page
        const f = full(q('path')), type = IMG[path.extname(f).toLowerCase()];
        if (!type) return json(res, 415, { error: 'Not a picture' });
        const buf = await fsp.readFile(f);
        res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" });
        return res.end(buf);
      }
      if (p === '/api/fs/write' && m === 'PUT') {
        const f = full(body.path); if (typeof body.text !== 'string') return json(res, 400, { error: 'No text' });
        if (body.mtime && !body.force) { try { const s = await fsp.stat(f); if (Math.abs(s.mtimeMs - body.mtime) > 1) return json(res, 409, { error: 'The file changed on disk since you opened it', mtime: s.mtimeMs }); } catch {} }
        let text = body.text; if (body.eol === 'CRLF') text = text.replace(/\r?\n/g, '\r\n');
        await fsp.writeFile(f, (body.bom ? '﻿' : '') + text, 'utf8');
        const s = await fsp.stat(f);
        return json(res, 200, { ok: true, mtime: s.mtimeMs, size: s.size });
      }
      if (p === '/api/fs/new' && m === 'POST') {
        const f = full(body.path); if (fs.existsSync(f)) return json(res, 409, { error: 'Something with that name is already there' });
        if (body.dir) await fsp.mkdir(f, { recursive: true }); else { await fsp.mkdir(path.dirname(f), { recursive: true }); await fsp.writeFile(f, '', { flag: 'wx' }); }
        walked.clear(); return json(res, 200, { ok: true, path: f });
      }
      if (p === '/api/fs/rename' && m === 'POST') {
        const a = full(body.from), b = full(body.to); if (fs.existsSync(b) && a.toLowerCase() !== b.toLowerCase()) return json(res, 409, { error: 'Something with that name is already there' });
        await fsp.rename(a, b); walked.clear(); return json(res, 200, { ok: true, path: b });
      }
      if (p === '/api/fs/delete' && m === 'POST') { // to the recycle bin, so a slip can be undone
        const f = full(body.path); if (!fs.existsSync(f)) return json(res, 404, { error: 'Not found' });
        if (process.platform === 'win32') {
          const isDir = fs.statSync(f).isDirectory();
          const ps = `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::Delete${isDir ? 'Directory' : 'File'}($env:CHORUS_DEL, 'OnlyErrorDialogs', 'SendToRecycleBin')`;
          await new Promise((ok, bad) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, env: { ...process.env, CHORUS_DEL: f }, timeout: 30000 }, e => e ? bad(new Error('Could not move it to the recycle bin')) : ok()));
        } else await fsp.rm(f, { recursive: true });
        walked.clear(); return json(res, 200, { ok: true });
      }
      if (p === '/api/fs/reveal' && m === 'POST') { // show it in Explorer / Finder
        const f = full(body.path);
        if (process.platform === 'win32') spawn('explorer.exe', fs.statSync(f).isDirectory() ? [f] : ['/select,', f], { detached: true, stdio: 'ignore' }).unref();
        else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [process.platform === 'darwin' ? '-R' : path.dirname(f), ...(process.platform === 'darwin' ? [f] : [])], { detached: true, stdio: 'ignore' }).unref();
        return json(res, 200, { ok: true });
      }
      if (p === '/api/fs/files' && m === 'GET') { const r = await walk(full(q('root'))); return json(res, 200, { files: r.files, capped: r.capped }); }
      if (p === '/api/fs/grep' && m === 'GET') {
        const query = q('q') || ''; if (query.length < 2) return json(res, 200, { hits: [] });
        return json(res, 200, await grep(full(q('root')), query, { cs: q('cs') === '1', regex: q('re') === '1' }));
      }
      if (p === '/api/fs/git' && m === 'GET') return json(res, 200, await gitStatus(full(q('root'))));
      if (p === '/api/fs/git-head' && m === 'GET') { // the file as of the last commit, for "compare with last commit"
        const f = full(q('path')), top = await git(path.dirname(f), ['rev-parse', '--show-toplevel']);
        if (!top) return json(res, 404, { error: 'Not in a git repository' });
        const rel = path.relative(path.resolve(top.trim()), f).replace(/\\/g, '/');
        const text = await git(path.dirname(f), ['show', 'HEAD:' + rel]);
        return json(res, 200, { text: text == null ? '' : text, isNew: text == null });
      }
    } catch (e) {
      const code = e.code === 400 ? 400 : e.code === 'ENOENT' ? 404 : e.code === 'EACCES' || e.code === 'EPERM' ? 403 : 500;
      return json(res, code, { error: code === 404 ? 'Not found: ' + (e.path || '') : code === 403 ? 'No permission: ' + (e.path || '') : e.message });
    }
    return false;
  }
  return { api };
};
