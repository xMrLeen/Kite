/* Drag and drop files onto a terminal, or paste a copied picture into it with Ctrl+V (lib/termdrop.js): each file is copied into that terminal's temp folder
   (%TEMP%\chorus-drops\<terminal id>) and its path is pasted at the cursor, quoted when it has spaces, without Enter.
   Claude Code, Codex and the shells take it from there (a picture path becomes an image for Claude Code).
   The folder is deleted when the terminal is closed. */
(function () {
  'use strict';
  if (typeof S === 'undefined' || typeof api !== 'function') return;
  const PART = 6 << 20; // raw bytes per request (8 MB as base64)

  const css = document.createElement('style');
  css.textContent = '.pane.td-over{outline:2px dashed var(--honey,#E6B460);outline-offset:-4px}'
    + '.pane.td-over .pane-body::after{content:attr(data-td);position:absolute;inset:auto 12px 12px auto;padding:6px 10px;border-radius:10px;font:600 12px/1 var(--sans,system-ui);color:#1C1406;background:var(--honey,#E6B460);pointer-events:none;z-index:5}';
  document.head.appendChild(css);

  const hasFiles = e => !!e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
  const paneOf = e => e.target && e.target.closest && e.target.closest('.pane[data-id]');
  const quote = p => /[\s'"&()|;<>^%!,$`{}[\]]/.test(p) ? '"' + p + '"' : p;
  const b64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
  const label = () => (window.CI18N && CI18N.lang === 'en') ? 'Drop: the file goes into a temp folder, its path into the terminal' : 'Loslassen: Datei kommt in einen Temp-Ordner, ihr Pfad ins Terminal';

  async function upload(id, file, onPart) {
    let up = null, out = null;
    for (let off = 0; off < file.size || !up; off += PART) {
      const data = await b64(file.slice(off, off + PART));
      out = await api('/api/term-drop', { method: 'POST', body: up ? { up, data } : { term: id, name: file.name, size: file.size, data } });
      up = out.up; if (onPart) onPart(Math.min(file.size, off + PART));
      if (out.done) break;
    }
    return out.path;
  }

  function insert(id, text) {
    const p = S.panes.get(id); if (!p) return;
    if (p.term && typeof p.term.paste === 'function') p.term.paste(text); // bracketed paste when the program asked for it
    else send({ t: 'input', id, d: text });
    try { if (typeof setActive === 'function') setActive(id); if (p.term && p.term.focus) p.term.focus(); } catch {}
  }

  let over = null;
  const clear = () => { if (over) over.classList.remove('td-over'); over = null; };
  document.addEventListener('dragover', e => {
    if (!hasFiles(e)) return;
    const pane = paneOf(e); if (!pane) { clear(); return; }
    e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
    if (over !== pane) { clear(); over = pane; pane.classList.add('td-over'); const b = pane.querySelector('.pane-body'); if (b) b.dataset.td = label(); }
  }, true);
  document.addEventListener('dragleave', e => { if (over && !(e.relatedTarget && over.contains(e.relatedTarget))) clear(); }, true);
  // saves the files into the terminal's temp folder, then puts their paths at the cursor
  async function save(id, files) {
    const p = S.panes.get(id);
    if (!p || !files.length) return [];
    if (p.meta && p.meta.status === 'exited') { toast('This terminal has ended. Restart it first.', 'bad'); return []; }
    const total = files.reduce((n, f) => n + f.size, 0), big = total > 50 << 20;
    if (big) toast('Copying ' + files.length + ' file' + (files.length === 1 ? '' : 's') + ' (' + Math.round(total / (1 << 20)) + ' MB)…', 'ok');
    const paths = [];
    for (const f of files) {
      try { paths.push(quote(await upload(id, f))); }
      catch (err) { toast(f.name + ': ' + err.message, 'bad'); }
    }
    if (paths.length) insert(id, paths.join(' ') + ' ');
    return paths;
  }

  document.addEventListener('drop', e => {
    const pane = hasFiles(e) && paneOf(e); clear();
    if (!pane) return;
    e.preventDefault(); e.stopPropagation();
    save(pane.dataset.id, [...(e.dataTransfer.files || [])]);
  }, true);

  // Ctrl+V of a copied picture (a screenshot, "Copy image" in a browser) or of files copied in Explorer: saved the same way.
  // As soon as the clipboard also holds text, the normal text paste of the terminal stays as it is.
  const stamp = () => { const d = new Date(), z = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + '_' + z(d.getHours()) + '-' + z(d.getMinutes()) + '-' + z(d.getSeconds()); };
  function clipFiles(cd) {
    let files = [...(cd.files || [])];
    if (!files.length) files = [...(cd.items || [])].filter(i => i.kind === 'file').map(i => i.getAsFile()).filter(Boolean);
    // the browser calls every clipboard picture "image.png": give it a name that says when it was pasted
    return files.map((f, i) => /^image\.\w+$/i.test(f.name || '') || !f.name
      ? new File([f], 'paste-' + stamp() + (files.length > 1 ? '-' + (i + 1) : '') + '.' + ((f.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/\+.*$/, '')), { type: f.type })
      : f);
  }
  document.addEventListener('paste', e => {
    const pane = paneOf(e), cd = e.clipboardData;
    if (!pane || !cd) return;
    if ((cd.getData('text/plain') || '').trim()) return; // text: the terminal pastes it as always
    const files = clipFiles(cd); if (!files.length) return;
    e.preventDefault(); e.stopImmediatePropagation();
    save(pane.dataset.id, files);
  }, true);

  // A real Ctrl+V never becomes a paste event in a terminal: xterm sends ^V to the program (PowerShell and Claude Code read
  // the clipboard themselves for text). So Ctrl+V is looked at first: a picture on the clipboard (and no text) is saved like a
  // drop; anything else, or a clipboard the page may not read, sends ^V exactly as before.
  const PICK = it => it.types.find(t => /^image\//.test(t));
  async function clipPicture() {
    const items = await navigator.clipboard.read();
    if (items.some(it => it.types.includes('text/plain'))) return null;
    const it = items.find(PICK); if (!it) return null;
    const type = PICK(it), blob = await it.getType(type);
    return clipFiles({ files: [new File([blob], 'image.' + (type.split('/')[1] || 'png'), { type })] })[0];
  }
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey && !e.altKey && !e.metaKey && (e.key === 'v' || e.key === 'V'))) return;
    const pane = paneOf(e);
    if (!pane || !(e.target.tagName === 'TEXTAREA' && e.target.closest('.xterm'))) return;
    if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') return;
    e.preventDefault(); e.stopImmediatePropagation();
    const id = pane.dataset.id;
    clipPicture().then(f => f ? save(id, [f]) : send({ t: 'input', id, d: '\x16' }), () => send({ t: 'input', id, d: '\x16' }));
  }, true);

  window.BFTermDrop = { upload, insert, quote, save };
})();
