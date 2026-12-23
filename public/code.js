/* Code: a VS Code-like view of a folder next to the agents.
   - Explorer with git colours, tabs, VS Code's own editor (Monaco, loaded only when the view opens), Ctrl+S saves.
   - Files an agent changes on disk update live in the editor, with the changed lines lit for a moment.
   - Go to file (Ctrl+P), search in files (Ctrl+Shift+F), compare with the last commit, hand code to an agent or the chat.
   - Opening folders: Windows' own folder dialog in the desktop app (lib/desktop-preload.js), a picker inside Chorus elsewhere,
     recent folders, dropping a folder from Explorer. The same picker sits next to "Working folder" in New terminal and Settings.
   Server side: lib/codefs.js (/api/fs/*). */
'use strict';
(function () {
Object.assign(ICONS, {
  folder: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  file: '<path d="M6.5 3.5h7l4 4v13h-11z"/><path d="M13.5 3.5v4h4"/>',
  files: '<path d="M8.5 3.5h6.5l4 4v10h-10.5z"/><path d="M15 3.5v4h4M5.5 7v13.5h10"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.4-4.4"/>',
  fileplus: '<path d="M6.5 3.5h7l4 4v13h-11z"/><path d="M13.5 3.5v4h4M12 11v6M9 14h6"/>',
  folderplus: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/><path d="M12 10.5v5M9.5 13h5"/>',
  chev: '<path d="m9 6 6 6-6 6"/>',
  fold: '<path d="M7 4l5 5 5-5M7 20l5-5 5 5"/>',
  branch: '<circle cx="6.5" cy="5.5" r="2"/><circle cx="6.5" cy="18.5" r="2"/><circle cx="17.5" cy="7" r="2"/><path d="M6.5 7.5v9M17.5 9c0 4.5-5.5 3.5-10 7.5"/>',
  diff: '<path d="M6 4v10M1.5 9h9M13.5 20h9M14 4h7l-3 3M21 4l-3-3"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  side: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16"/>',
});
const LS = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
const WIN = navigator.platform.startsWith('Win') || /Windows/.test(navigator.userAgent);
const C = {
  root: null, kids: new Map(), open: new Set(), sel: null, fresh: new Map(), git: { repo: false, files: {}, dirs: new Set() },
  tabs: [], cur: null, home: null, side: 'files', files: null, filesAt: 0, ed: null, diffEd: null, entered: false, busy: false, tick: 0,
};
const key = p => WIN ? String(p).toLowerCase() : String(p);
const SEP = () => (C.home && C.home.sep) || (WIN ? '\\' : '/');
const base = p => String(p).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;
const join = (a, b) => String(a).replace(/[\\/]+$/, '') + SEP() + b;
const parentOf = p => { const s = String(p).replace(/[\\/]+$/, ''); const i = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/')); return i > 0 ? (/^[a-z]:$/i.test(s.slice(0, i)) ? s.slice(0, i) + '\\' : s.slice(0, i)) : s; };
const inside = (p, dir) => { const a = key(p), d = key(String(dir).replace(/[\\/]+$/, '')); return a === d || a.startsWith(d + '\\') || a.startsWith(d + '/'); };
const rel = p => C.root && inside(p, C.root) ? String(p).slice(String(C.root).replace(/[\\/]+$/, '').length + 1).replace(/\\/g, '/') : p;
const q = s => encodeURIComponent(s);
const short = p => { const hm = C.home && C.home.home; return hm && inside(p, hm) ? '~' + String(p).slice(hm.length) : p; };

/* ── file types: a small coloured tag, no pictures ── */
const FT = [
  [/(^|[\\/])(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|[^\\/]+\.lock)$/i, 'LK', 'var(--muted)'],
  [/\.(m?js|cjs|jsx)$/i, 'JS', 'var(--honey)'], [/\.(ts|tsx|mts|cts)$/i, 'TS', 'var(--slate)'], [/\.(json5?|jsonc)$/i, '{}', 'var(--honey)'],
  [/\.(css|scss|sass|less)$/i, '#', 'var(--rose)'], [/\.(html?|vue|svelte|astro|xml)$/i, '<>', 'var(--clay)'], [/\.(md|mdx|txt|rst)$/i, 'MD', '#9A9AA2'],
  [/\.py$/i, 'PY', 'var(--slate)'], [/\.rs$/i, 'RS', 'var(--clay)'], [/\.go$/i, 'GO', 'var(--slate)'], [/\.(java|kt|kts|scala)$/i, 'JV', 'var(--clay)'],
  [/\.(c|h|cpp|hpp|cc|cs|swift|m)$/i, 'C', 'var(--slate)'], [/\.(php|rb|lua|dart|ex|exs)$/i, '{ }', 'var(--rose)'],
  [/\.(sh|bash|zsh|ps1|psm1|bat|cmd|fish)$/i, '$_', 'var(--sage)'], [/\.(ya?ml|toml|ini|cfg|conf|properties)$|(^|[\\/])\.env/i, 'CF', '#9A9AA2'],
  [/\.(png|jpe?g|gif|webp|svg|ico|bmp|avif)$/i, 'IMG', 'var(--rose)'], [/\.(sql|db|sqlite|prisma)$/i, 'DB', 'var(--sage)'],
  [/(^|[\\/])(dockerfile|docker-compose[^\\/]*|\.dockerignore)$/i, 'DK', 'var(--slate)'], [/(^|[\\/])\.git\w*$/i, 'GIT', 'var(--clay)'],
];
const ftag = name => { for (const [re, t, c] of FT) if (re.test(name)) return h('span', { class: 'cx-ft', style: 'color:' + c }, t); return h('span', { class: 'cx-fi', html: svg('file') }); };
const HIDE = new Set(['.git', '.DS_Store']);
const DIM = new Set(['node_modules', 'dist', 'build', 'out', '.next', '.cache', 'coverage', '__pycache__', '.venv', 'venv', 'target']);

/* ── the view ── */
$('#nav [data-view="chat"]').after(h('button', { 'data-view': 'code', onclick: () => go('code') }, h('i', { 'data-icon': 'code' }), h('span', {}, 'Code')));
$('#bottomnav [data-view="chat"]').after(h('button', { 'data-view': 'code', onclick: () => go('code') }, h('i', { 'data-icon': 'code' }), h('span', {}, 'Code')));
const view = h('section', { class: 'view', id: 'view-code' });
view.innerHTML = `
  <header class="topbar">
    <div class="title"><h2>Code</h2><button type="button" class="cx-rootbtn" id="cxRoot" hidden title="Switch folder"><i>${svg('folder')}</i><span></span><small></small></button></div>
    <div class="actions">
      <button class="btn ghost sm" id="cxGoto" type="button" title="Go to file (Ctrl+P)"><i>${svg('search')}</i><span>Go to file</span><span class="cx-kbd">Ctrl P</span></button>
      <button class="btn ghost sm" id="cxRun" type="button" title="Open a terminal or an agent in this folder"><i>${svg('term')}</i><span>Terminal here</span></button>
      <button class="btn primary sm" id="cxOpen" type="button" title="Open folder (Ctrl+O)"><i>${svg('folder')}</i><span>Open folder</span></button>
    </div>
  </header>
  <div class="cx-body">
    <aside class="cx-side">
      <div class="cx-stabs"><button type="button" data-s="files" class="on"><i>${svg('files')}</i>Explorer</button><button type="button" data-s="search"><i>${svg('search')}</i>Search</button></div>
      <div class="cx-spane on" data-s="files">
        <div class="cx-shead"><b id="cxTitle"></b>
          <button class="icon-btn" type="button" data-a="newfile" title="New file">${svg('fileplus')}</button>
          <button class="icon-btn" type="button" data-a="newdir" title="New folder">${svg('folderplus')}</button>
          <button class="icon-btn" type="button" data-a="refresh" title="Refresh">${svg('restart')}</button>
          <button class="icon-btn" type="button" data-a="fold" title="Collapse all">${svg('fold')}</button>
        </div>
        <div class="cx-tree" id="cxTree" tabindex="0"></div>
      </div>
      <div class="cx-spane" data-s="search">
        <div class="cx-sform"><input id="cxQ" placeholder="Search in files" spellcheck="false" autocomplete="off"><button type="button" data-o="cs" title="Match case">Aa</button><button type="button" data-o="re" title="Regular expression">.*</button></div>
        <div class="cx-smeta" id="cxSMeta"></div><div class="cx-sres" id="cxSRes"></div>
      </div>
    </aside>
    <div class="cx-split" id="cxSplit"></div>
    <div class="cx-main">
      <div class="cx-tabs" id="cxTabs"></div>
      <div class="cx-crumbs" id="cxCrumbs" hidden></div>
      <div class="cx-banner" id="cxBanner" hidden></div>
      <div class="cx-ed" id="cxEd" hidden></div>
      <div class="cx-diff" id="cxDiff" hidden></div>
      <div class="cx-other" id="cxOther"></div>
      <div class="cx-status" id="cxStatus">
        <span class="it btnish" id="cxBranch" hidden></span><span class="it cx-watch hide-m" id="cxWatch" title="Files that change on disk (an agent at work) update here by themselves">live</span>
        <span class="sp"></span><span class="it cx-msg" id="cxMsg"></span>
        <span class="it" id="cxPos"></span><span class="it hide-m" id="cxIndent"></span><span class="it hide-m" id="cxEnc"></span><span class="it hide-m" id="cxEol"></span><span class="it" id="cxLang"></span>
      </div>
    </div>
    <div class="cx-welcome" id="cxWelcome"></div>
  </div>`;
$('#view-terminals').parentNode.append(view);
paintIcons(document);
const V = id => document.getElementById(id);

/* ── Monaco, VS Code's editor: loaded the first time the view opens ── */
let monacoP = null;
function loadMonaco() {
  if (monacoP) return monacoP;
  monacoP = new Promise((ok, bad) => {
    document.head.append(h('link', { rel: 'stylesheet', href: '/vendor/monaco/vs/editor/editor.main.css' }));
    const s = document.createElement('script'); s.src = '/vendor/monaco/vs/loader.js';
    s.onload = () => { window.require.config({ paths: { vs: '/vendor/monaco/vs' } }); window.require(['vs/editor/editor.main'], () => ok(setupMonaco(window.monaco)), bad); };
    s.onerror = () => bad(new Error('The editor could not be loaded (monaco-editor missing?)'));
    document.head.append(s);
  }).catch(e => { monacoP = null; throw e; });
  return monacoP;
}
const FONT = '"JetBrains Mono","Cascadia Code","SF Mono",Menlo,Consolas,monospace';
function setupMonaco(m) {
  m.editor.defineTheme('chorus', { base: 'vs-dark', inherit: true, rules: [
    { token: 'comment', foreground: '6E6E78', fontStyle: 'italic' }, { token: 'keyword', foreground: 'DA957A' }, { token: 'keyword.json', foreground: 'DA957A' },
    { token: 'string', foreground: '8CC2A3' }, { token: 'string.key.json', foreground: '9DB1C7' }, { token: 'string.value.json', foreground: '8CC2A3' },
    { token: 'number', foreground: 'E6B460' }, { token: 'regexp', foreground: 'D9A3A6' }, { token: 'type', foreground: '9DB1C7' }, { token: 'type.identifier', foreground: '9DB1C7' },
    { token: 'tag', foreground: 'DA957A' }, { token: 'metatag', foreground: 'DA957A' }, { token: 'attribute.name', foreground: 'E6B460' }, { token: 'attribute.value', foreground: '8CC2A3' },
    { token: 'delimiter', foreground: '9A9AA2' }, { token: 'variable', foreground: 'E4E4E7' }, { token: 'variable.predefined', foreground: 'D9A3A6' }, { token: 'constant', foreground: 'E6B460' },
  ], colors: {
    'editor.background': '#0E0E10', 'editor.foreground': '#E4E4E7', 'editorLineNumber.foreground': '#45454D', 'editorLineNumber.activeForeground': '#C9C9CF',
    'editorCursor.foreground': '#E6B460', 'editor.selectionBackground': '#E6B46038', 'editor.inactiveSelectionBackground': '#E6B4601C', 'editor.selectionHighlightBackground': '#E6B4601A',
    'editor.lineHighlightBackground': '#16161A', 'editor.lineHighlightBorder': '#00000000', 'editor.wordHighlightBackground': '#FFFFFF10', 'editor.wordHighlightStrongBackground': '#FFFFFF16',
    'editor.findMatchBackground': '#E6B46066', 'editor.findMatchHighlightBackground': '#E6B4602A', 'editorBracketMatch.background': '#E6B46020', 'editorBracketMatch.border': '#E6B46066',
    'editorIndentGuide.background1': '#1E1E23', 'editorIndentGuide.activeBackground1': '#3A3A41', 'editorWhitespace.foreground': '#2A2A30',
    'editorWidget.background': '#161618', 'editorWidget.border': '#2A2A30', 'editorHoverWidget.background': '#161618', 'editorHoverWidget.border': '#2A2A30',
    'editorSuggestWidget.background': '#161618', 'editorSuggestWidget.border': '#2A2A30', 'editorSuggestWidget.selectedBackground': '#26262B', 'editorSuggestWidget.highlightForeground': '#E6B460',
    'list.hoverBackground': '#1E1E22', 'list.activeSelectionBackground': '#26262B', 'list.highlightForeground': '#E6B460', 'input.background': '#0E0E10', 'input.border': '#2A2A30',
    'focusBorder': '#00000000', 'scrollbarSlider.background': '#FFFFFF12', 'scrollbarSlider.hoverBackground': '#FFFFFF20', 'scrollbarSlider.activeBackground': '#FFFFFF2A',
    'minimap.background': '#0E0E10', 'minimapSlider.background': '#FFFFFF0E', 'editorGutter.background': '#0E0E10', 'editorOverviewRuler.border': '#00000000',
    'editorGutter.modifiedBackground': '#E6B46099', 'editorGutter.addedBackground': '#8CC2A399', 'editorGutter.deletedBackground': '#D9645A99',
    'diffEditor.insertedTextBackground': '#8CC2A31F', 'diffEditor.removedTextBackground': '#D9645A24', 'diffEditor.insertedLineBackground': '#8CC2A312', 'diffEditor.removedLineBackground': '#D9645A14',
    'editorStickyScroll.background': '#0E0E10', 'editorStickyScrollHover.background': '#17171A', 'menu.background': '#161618', 'menu.selectionBackground': '#26262B', 'menu.border': '#2A2A30',
    'peekView.border': '#DA957A', 'peekViewEditor.background': '#121214', 'peekViewResult.background': '#141416',
  } });
  // JavaScript and TypeScript: syntax errors yes, but no red lines for every import it cannot see
  const ts = m.typescript || (m.languages && m.languages.typescript);
  try {
    for (const d of [ts.javascriptDefaults, ts.typescriptDefaults]) d.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false });
    ts.typescriptDefaults.setCompilerOptions({ target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, allowJs: true, jsx: ts.JsxEmit.Preserve, allowNonTsExtensions: true, moduleResolution: ts.ModuleResolutionKind.NodeJs });
  } catch {}
  return m;
}
const opts = () => ({
  theme: 'chorus', automaticLayout: true, fontFamily: FONT, fontSize: isMobile() ? 12 : 13, lineHeight: 20, fontLigatures: false,
  minimap: { enabled: !isMobile(), renderCharacters: false, maxColumn: 90, showSlider: 'mouseover' }, smoothScrolling: true, cursorBlinking: 'smooth', cursorSmoothCaretAnimation: 'on',
  scrollBeyondLastLine: false, padding: { top: 8, bottom: 8 }, stickyScroll: { enabled: true }, renderLineHighlight: 'all', roundedSelection: true,
  bracketPairColorization: { enabled: false }, guides: { indentation: true, bracketPairs: false }, fixedOverflowWidgets: true, mouseWheelZoom: true,
  scrollbar: { verticalScrollbarSize: 11, horizontalScrollbarSize: 11, useShadows: false }, overviewRulerLanes: 2, unicodeHighlight: { ambiguousCharacters: false },
});
async function editor() {
  const m = await loadMonaco();
  if (C.ed) return C.ed;
  C.ed = m.editor.create(V('cxEd'), { ...opts(), model: null });
  const ed = C.ed;
  ed.onDidChangeCursorPosition(() => status());
  ed.onDidChangeModelContent(() => { clearTimeout(C.dirtyT); C.dirtyT = setTimeout(() => { renderTabs(); }, 120); });
  ed.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, () => save());
  const ctx = (id, label, order, run) => ed.addAction({ id, label, contextMenuGroupId: '0_chorus', contextMenuOrder: order, run });
  ctx('chorus.agent', 'Ask an agent about this…', 1, () => agentMenu(caretEvent(ed), snippet(ed), parentOf(C.cur.path)));
  ctx('chorus.explain', 'Explain in Chat', 2, () => toChat('Explain this code briefly and point out anything that looks wrong:\n\n' + snippet(ed)));
  ctx('chorus.diff', 'Compare with last commit', 3, () => toggleDiff(C.cur));
  ctx('chorus.reveal', 'Reveal in Explorer', 4, () => reveal(C.cur.path));
  return ed;
}
// what is selected (or the whole file, if it is short) as a block an agent can read
function snippet(ed) {
  const t = C.cur, m = ed.getModel(), sel = ed.getSelection();
  let a = sel.startLineNumber, b = sel.endLineNumber, text = m.getValueInRange(sel);
  if (!text.trim()) { a = 1; b = Math.min(m.getLineCount(), 400); text = m.getValueInRange({ startLineNumber: a, startColumn: 1, endLineNumber: b, endColumn: m.getLineMaxColumn(b) }); }
  return t.path + (a === 1 && b === m.getLineCount() ? '' : ' (lines ' + a + '–' + b + ')') + ':\n```' + m.getLanguageId() + '\n' + text.slice(0, 20000) + '\n```\n';
}
function caretEvent(ed) {
  const pos = ed.getScrolledVisiblePosition(ed.getPosition()) || { left: 40, top: 40 }, r = ed.getDomNode().getBoundingClientRect();
  return { clientX: r.left + pos.left + 8, clientY: r.top + pos.top + 22, preventDefault() {}, stopPropagation() {} };
}

/* ── agents and the chat ── */
function pasteOnly(p, text) { send({ t: 'input', id: p.meta.id, d: '\x1b[200~' + text.replace(/\r?\n/g, '\n') + '\x1b[201~' }); }
function agents() { const dk = window.BFDevkit; return dk && dk.agentsIn ? dk.agentsIn() : []; }
function toChat(text) { go('chat'); const pr = $('#prompt'); pr.value = text; pr.dispatchEvent(new Event('input')); pr.focus(); pr.setSelectionRange(0, 0); }
function agentMenu(e, text, cwd) {
  const list = agents();
  ctxMenu(e, [
    ...list.map(a => ({ label: 'Send to ' + a.meta.name + ' (you add the question)', fn: () => { pasteOnly(a, text); go('terminals'); setActive(a.meta.id); setTimeout(() => a.focus && a.focus(), 60); } })),
    list.length && { sep: true },
    { label: 'Ask in Chat', fn: () => toChat(text + '\n') },
    { label: 'Start Claude Code with it', fn: () => { S.dkFix = { text, enter: false }; launch('claude', { cwd: cwd || C.root }); } },
  ]);
}
function runMenu(e, dir) {
  const pick = ['shell', 'claude', 'codex', 'gemini', 'opencode', 'aider'].map(id => S.presets.find(p => p.id === id)).filter(p => p && p.installed !== false);
  ctxMenu(e, pick.map(p => ({ label: p.name + ' in ' + base(dir), fn: () => launch(p.id, { cwd: dir }) })));
}
const reveal = p => api('/api/fs/reveal', { method: 'POST', body: { path: p } }).catch(err => toast(err.message, 'bad'));
const copy = t => navigator.clipboard.writeText(t).then(() => toast('Copied', 'ok'), () => toast('Could not copy', 'bad'));

/* ── opening a folder ── */
async function home() { if (!C.home) C.home = await api('/api/fs/home').catch(() => ({ recent: [], places: [], drives: [], sep: SEP() })); return C.home; }
async function pickFolder(start, title) {
  if (window.chorusDesktop && chorusDesktop.pickFolder) { try { return await chorusDesktop.pickFolder(start || '', title || 'Choose a folder'); } catch {} }
  return inAppPicker(start, title);
}
async function chooseRoot() { const d = await pickFolder(C.root || (await home()).defaultCwd, 'Open folder'); if (d) openRoot(d); }
async function openRoot(dir, { restore } = {}) {
  if (!restore) C.userOpened = true; // the remembered folder must not come back over this one
  let r; try { r = await api('/api/fs/list?path=' + q(dir)); } catch (e) { toast(e.message, 'bad'); return false; }
  if (C.root && key(C.root) === key(r.path)) { if (S.view !== 'code') go('code'); return true; }
  if (!restore) {
    const dirty = C.tabs.filter(isDirty);
    if (dirty.length && !confirm(dirty.length + ' file(s) have unsaved changes. Close them anyway?')) return false;
    for (const t of [...C.tabs]) dropTab(t);
    C.open = new Set();
  }
  C.root = r.path; C.kids = new Map([[key(r.path), r.entries]]); C.files = null; C.sel = null; C.git = { repo: false, files: {}, dirs: new Set() };
  api('/api/fs/recent', { method: 'POST', body: { dir: r.path } }).then(x => { if (C.home) C.home.recent = x.recent; }).catch(() => {});
  if (S.view !== 'code') go('code');
  head(); renderTree(); renderTabs(); show(); persist();
  refreshTree(); gitStatus();
  return true;
}
function closeRoot() {
  const dirty = C.tabs.filter(isDirty);
  if (dirty.length && !confirm(dirty.length + ' file(s) have unsaved changes. Close them anyway?')) return;
  for (const t of [...C.tabs]) dropTab(t);
  C.root = null; C.kids.clear(); C.open.clear(); persist(); head(); renderTree(); renderTabs(); show(); welcome();
}
function head() {
  const b = V('cxRoot'); b.hidden = !C.root;
  if (C.root) { b.querySelector('span').textContent = base(C.root); b.querySelector('small').textContent = short(parentOf(C.root)); b.title = C.root + ' — click to switch'; }
  V('cxTitle').textContent = C.root ? base(C.root) : '';
  V('cxGoto').hidden = V('cxRun').hidden = !C.root;
  V('cxWelcome').hidden = !!C.root;
}
V('cxOpen').onclick = chooseRoot;
const under = el => { const r = el.getBoundingClientRect(); return { clientX: r.left, clientY: r.bottom + 6, preventDefault() {}, stopPropagation() {} }; }; // a menu below a button
V('cxRun').onclick = e => runMenu(under(e.currentTarget), C.root);
V('cxGoto').onclick = () => quickOpen();
V('cxRoot').onclick = async e => {
  const at = under(e.currentTarget), hm = await home();
  ctxMenu(at, [
    { label: 'Open folder…', fn: chooseRoot },
    ...(hm.recent || []).filter(d => key(d) !== key(C.root)).slice(0, 8).map(d => ({ label: base(d) + '  —  ' + short(parentOf(d)), fn: () => openRoot(d) })),
    { sep: true }, { label: 'Copy path', fn: () => copy(C.root) }, { label: 'Reveal in Explorer', fn: () => reveal(C.root) }, { label: 'Close folder', danger: true, fn: closeRoot },
  ]);
};

async function welcome() {
  const w = V('cxWelcome'); if (C.root) { w.hidden = true; return; }
  w.hidden = false;
  const hm = await home();
  const item = (dir, sub, badge, name) => { const b = h('button', { class: 'cx-witem', type: 'button', title: dir }, badge || h('i', { html: svg('folder') }), h('b', {}, name || base(dir)), h('span', {}, sub || short(parentOf(dir)))); b.onclick = () => openRoot(dir); return b; };
  const seen = new Set(), agentDirs = [];
  for (const p of S.panes.values()) { const d = p.meta.cwd; if (d && !seen.has(key(d))) { seen.add(key(d)); agentDirs.push([d, p]); } }
  const list = (title, kids) => kids.length ? h('div', { class: 'cx-wlist' }, h('h4', {}, title), h('div', { class: 'lst' }, kids)) : null;
  const btn = h('button', { class: 'btn primary', type: 'button', onclick: chooseRoot }, 'Choose a folder…');
  w.replaceChildren(h('div', { class: 'cx-wcard' },
    h('div', { class: 'cx-wtop' }, h('span', { class: 'cx-wmark', html: svg('code') }), h('div', {}, h('h3', {}, 'Open a folder'), h('p', { class: 'muted' }, 'Read and edit your code right next to your agents. Whatever they change on disk shows up here live.'))),
    h('div', { class: 'cx-wbtns' }, btn, h('span', { class: 'muted sm' }, 'Ctrl+O · or drop a folder from Explorer anywhere here')),
    list('Recent', (hm.recent || []).slice(0, 8).map(d => item(d))),
    list('Where your agents work', agentDirs.slice(0, 6).map(([d, p]) => item(d, p.meta.name + ' · ' + short(d), toolBadge(presetOf(p.meta.preset))))),
    list('Places', (hm.places || []).map(pl => item(pl.dir, short(pl.dir), null, pl.name))),
  ));
}

/* ── explorer ── */
async function loadDir(dir) {
  try { const r = await api('/api/fs/list?path=' + q(dir)); C.kids.set(key(dir), r.entries); return r.entries; }
  catch (e) { C.kids.set(key(dir), []); toast(e.message, 'bad'); return []; }
}
function renderTree() {
  const box = V('cxTree'); if (!C.root) return box.replaceChildren();
  const frag = document.createDocumentFragment(), now = Date.now();
  const walk = (dir, d) => {
    const kids = C.kids.get(key(dir));
    if (!kids) { frag.append(h('div', { class: 'cx-row note', style: '--d:' + d }, 'loading…')); return; }
    if (!kids.length && d) frag.append(h('div', { class: 'cx-row note', style: '--d:' + d }, 'empty'));
    for (const e of kids) {
      if (HIDE.has(e.name)) continue;
      const p = join(dir, e.name), k = key(p), open = e.dir && C.open.has(k), g = C.git.files[k], gd = e.dir && C.git.dirs.has(k);
      const fr = C.fresh.get(k);
      const row = h('div', { class: 'cx-row' + (open ? ' open' : '') + (C.sel === k ? ' sel' : '') + (g ? ' g-' + g : '') + (gd ? ' gdir' : '') + (DIM.has(e.name) ? ' dim' : '') + (fr && now - fr < 2600 ? ' fresh' : ''), style: '--d:' + d, 'data-p': p, 'data-dir': e.dir ? '1' : '', title: p },
        h('span', { class: 'chev' + (e.dir ? '' : ' none'), html: svg('chev') }), e.dir ? h('span', { class: 'cx-fi dir', html: svg('folder') }) : ftag(e.name), h('span', { class: 'nm' }, e.name), h('span', { class: 'gs' }, g || ''));
      frag.append(row);
      if (open) walk(p, d + 1);
    }
  };
  walk(C.root, 0);
  const top = box.scrollTop; box.replaceChildren(frag); box.scrollTop = top;
}
async function toggleDir(p) {
  const k = key(p);
  if (C.open.has(k)) C.open.delete(k); else { C.open.add(k); if (!C.kids.has(k)) { renderTree(); await loadDir(p); } }
  renderTree(); persist();
}
V('cxTree').addEventListener('click', e => {
  const r = e.target.closest('.cx-row[data-p]'); if (!r) return;
  C.sel = key(r.dataset.p);
  if (r.dataset.dir) toggleDir(r.dataset.p); else { renderTree(); openFile(r.dataset.p); }
});
V('cxTree').addEventListener('auxclick', e => { const r = e.target.closest('.cx-row[data-p]'); if (r && e.button === 1 && !r.dataset.dir) { e.preventDefault(); openFile(r.dataset.p); } });
V('cxTree').addEventListener('contextmenu', e => {
  const r = e.target.closest('.cx-row[data-p]'), p = r ? r.dataset.p : C.root, dir = r ? !!r.dataset.dir : true; if (!C.root) return;
  if (r) { C.sel = key(p); renderTree(); }
  const nm = () => V('cxTree').querySelector('.cx-row.sel .nm') || V('cxTitle');
  const where = dir ? p : parentOf(p);
  ctxMenu(e, [
    !dir && { label: 'Open', fn: () => openFile(p) },
    { label: 'New file…', fn: () => create(where, false) }, { label: 'New folder…', fn: () => create(where, true) },
    { sep: true },
    !dir && { label: 'Ask an agent about this file…', fn: () => agentMenu(e, 'Have a look at ' + p + '\n', parentOf(p)) },
    { label: 'Open a terminal here…', fn: () => runMenu(e, where) },
    dir && r && { label: 'Open as the folder', fn: () => openRoot(p) },
    { sep: true },
    { label: 'Copy path', fn: () => copy(p) }, { label: 'Copy relative path', fn: () => copy(rel(p)) }, { label: 'Reveal in Explorer', fn: () => reveal(p) },
    r && { sep: true }, r && { label: 'Rename…', fn: () => renameItem(p, nm()) }, r && { label: 'Move to recycle bin', danger: true, fn: () => removeItem(p, dir) },
  ]);
});
V('view-code').querySelector('.cx-shead').addEventListener('click', e => {
  const a = e.target.closest('[data-a]'); if (!a || !C.root) return;
  const sel = C.sel && V('cxTree').querySelector('.cx-row.sel'), where = sel ? (sel.dataset.dir ? sel.dataset.p : parentOf(sel.dataset.p)) : C.root;
  if (a.dataset.a === 'newfile') create(where, false);
  if (a.dataset.a === 'newdir') create(where, true);
  if (a.dataset.a === 'refresh') { C.kids = new Map(); C.files = null; loadDir(C.root).then(() => { renderTree(); refreshTree(); gitStatus(); }); }
  if (a.dataset.a === 'fold') { C.open.clear(); renderTree(); persist(); }
});
async function create(dir, isDir) {
  const name = await editName(V('cxTitle'), { label: isDir ? 'New folder name' : 'New file name (folders with /)', max: 200 });
  if (!name) return;
  try {
    const r = await api('/api/fs/new', { method: 'POST', body: { path: join(dir, name.replace(/[\\/]+/g, SEP())), dir: isDir } });
    if (key(dir) !== key(C.root)) C.open.add(key(dir));
    await refreshTree(true);
    if (!isDir) openFile(r.path);
  } catch (e) { toast(e.message, 'bad'); }
}
async function renameItem(p, anchor) {
  const name = await editName(anchor, { value: base(p), label: 'New name', max: 200 }); if (!name) return;
  try {
    const r = await api('/api/fs/rename', { method: 'POST', body: { from: p, to: join(parentOf(p), name) } });
    for (const t of C.tabs) if (inside(t.path, p)) { const np = r.path + t.path.slice(p.length); retarget(t, np); }
    await refreshTree(true); renderTabs();
  } catch (e) { toast(e.message, 'bad'); }
}
async function removeItem(p, dir) {
  if (!confirm('Move “' + base(p) + '” to the recycle bin?')) return;
  try { await api('/api/fs/delete', { method: 'POST', body: { path: p } }); for (const t of [...C.tabs]) if (inside(t.path, p) && !isDirty(t)) dropTab(t); await refreshTree(true); renderTabs(); show(); toast('Moved to the recycle bin', 'ok'); }
  catch (e) { toast(e.message, 'bad'); }
}
// the listed folders again, quietly: new files (an agent at work) light up for a moment
async function refreshTree(force) {
  if (!C.root) return;
  const dirs = [C.root, ...[...C.open].map(k => findDir(k)).filter(Boolean)];
  let changed = !!force;
  await Promise.all(dirs.slice(0, 40).map(async d => {
    let r; try { r = await api('/api/fs/list?path=' + q(d)); } catch { return; }
    const old = C.kids.get(key(d)), sig = x => x.map(e => e.name + (e.dir ? '/' : '')).join('|');
    if (old && sig(old) === sig(r.entries)) return;
    if (old) { const had = new Set(old.map(e => e.name)); for (const e of r.entries) if (!had.has(e.name)) C.fresh.set(key(join(d, e.name)), Date.now()); }
    C.kids.set(key(d), r.entries); changed = true; C.files = null;
  }));
  if (changed) renderTree();
}
// an open folder's real spelling from its key
function findDir(k) {
  if (key(C.root) === k) return C.root;
  const look = dir => { for (const e of C.kids.get(key(dir)) || []) if (e.dir) { const p = join(dir, e.name), pk = key(p); if (pk === k) return p; if (k.startsWith(pk + '\\') || k.startsWith(pk + '/')) { const f = look(p); if (f) return f; } } return null; };
  return look(C.root);
}
async function gitStatus() {
  if (!C.root) return;
  const g = await api('/api/fs/git?root=' + q(C.root)).catch(() => null); if (!g) return;
  const files = {}, dirs = new Set(), orig = {};
  for (const [p, s] of Object.entries(g.files || {})) { const k = key(p); files[k] = s; orig[k] = p; let d = parentOf(p); for (let i = 0; i < 40 && inside(d, C.root) && key(d) !== key(C.root); i++) { dirs.add(key(d)); d = parentOf(d); } }
  const before = JSON.stringify([C.git.branch, Object.entries(C.git.files)]);
  C.git = { repo: g.repo, branch: g.branch, files, dirs, orig, top: g.top };
  if (JSON.stringify([C.git.branch, Object.entries(files)]) !== before) { renderTree(); renderCrumbs(); }
  const b = V('cxBranch'); b.hidden = !g.repo; if (g.repo) { b.innerHTML = '<i>' + svg('branch') + '</i>' + esc(g.branch || 'HEAD') + (Object.keys(files).length ? ' · ' + Object.keys(files).length + ' changed' : ''); b.title = 'Git: ' + g.top; }
}
V('cxBranch').onclick = () => { if (!C.git.repo) return; const changed = Object.keys(C.git.files).filter(k => C.git.files[k] !== 'D'); if (!changed.length) return toast('No changes since the last commit', 'ok'); const r = V('cxBranch').getBoundingClientRect(), p = k => C.git.orig[k] || k; ctxMenu({ clientX: r.left, clientY: r.top - 8 - Math.min(changed.length, 14) * 30, preventDefault() {}, stopPropagation() {} }, changed.slice(0, 14).map(k => ({ label: C.git.files[k] + '  ' + rel(p(k)), fn: () => openFile(p(k), { diff: C.git.files[k] === 'M' }) }))); };

/* ── tabs and the editor ── */
const isDirty = t => t.kind === 'text' && t.model && t.model.getAlternativeVersionId() !== t.saved;
async function openFile(path, { line, col, len, diff, quiet } = {}) {
  let t = C.tabs.find(x => key(x.path) === key(path));
  if (!t) {
    let r; try { r = await api('/api/fs/read?path=' + q(path)); } catch (e) { if (!quiet) toast(e.message, 'bad'); return null; }
    t = { path: r.path, mtime: r.mtime, size: r.size, kind: r.image ? 'image' : (r.binary || r.tooBig) ? 'info' : 'text', why: r.tooBig ? 'big' : r.binary ? 'binary' : '', bom: r.bom, eol: r.eol };
    if (t.kind === 'text') {
      const m = await loadMonaco();
      const uri = m.Uri.file(r.path); const old = m.editor.getModel(uri); if (old) old.dispose();
      t.model = m.editor.createModel(r.text, undefined, uri); t.saved = t.model.getAlternativeVersionId();
    }
    C.tabs.push(t);
  }
  await activate(t, { quiet });
  if (diff && t.kind === 'text' && !t.diff) await toggleDiff(t);
  if (line && t.kind === 'text' && C.ed) {
    const pos = { lineNumber: line, column: col || 1 };
    C.ed.setSelection({ startLineNumber: line, startColumn: col || 1, endLineNumber: line, endColumn: (col || 1) + (len || 0) });
    C.ed.revealPositionInCenter(pos); if (!quiet) C.ed.focus();
  }
  persist();
  return t;
}
async function activate(t, { quiet } = {}) {
  if (C.cur && C.cur !== t && C.cur.kind === 'text' && C.ed && !C.cur.diff) C.cur.vs = C.ed.saveViewState();
  C.cur = t;
  if (t && t.kind === 'text') {
    const ed = await editor();
    if (C.cur !== t) return;
    if (!t.diff) { ed.setModel(t.model); if (t.vs) ed.restoreViewState(t.vs); }
  }
  show(); renderTabs(); if (!quiet && t && t.kind === 'text' && !t.diff && C.ed) C.ed.focus();
  C.sel = t ? key(t.path) : C.sel; renderTree(); persist();
}
function show() {
  const t = C.cur && C.tabs.includes(C.cur) ? C.cur : null; if (!t) C.cur = null;
  V('cxEd').hidden = !(t && t.kind === 'text' && !t.diff);
  V('cxDiff').hidden = !(t && t.diff);
  const o = V('cxOther'); o.hidden = !!(t && t.kind === 'text');
  if (!t) o.replaceChildren(C.root ? h('div', { class: 'cx-water' }, h('span', { class: 'wm', html: svg('code') }),
    ...[['Go to file', 'Ctrl P'], ['Search in files', 'Ctrl Shift F'], ['Save', 'Ctrl S'], ['Command palette (editor)', 'F1'], ['Open folder', 'Ctrl O'], ['Hide the explorer', 'Ctrl B']].map(([a, k]) => h('div', {}, h('span', {}, a), h('kbd', {}, k)))) : '');
  else if (t.kind === 'image') o.replaceChildren(h('img', { class: 'cx-img', src: '/api/fs/raw?path=' + q(t.path) + '&v=' + (t.mtime | 0), alt: base(t.path) }));
  else if (t.kind === 'info') o.replaceChildren(h('div', { class: 'cx-info' }, h('b', {}, base(t.path)), t.why === 'big' ? 'This file is too large to open here (' + (t.size / 1048576).toFixed(1) + ' MB).' : 'This looks like a binary file, so it is not shown as text.', h('br'), h('button', { class: 'btn ghost sm', type: 'button', onclick: () => reveal(t.path) }, 'Reveal in Explorer')));
  banner(); renderCrumbs(); status();
}
function renderTabs() {
  const box = V('cxTabs'), names = {};
  for (const t of C.tabs) { const n = base(t.path).toLowerCase(); names[n] = (names[n] || 0) + 1; }
  box.replaceChildren(...C.tabs.map(t => {
    const x = h('button', { class: 'x', type: 'button', title: 'Close (Ctrl+W)', html: svg('x') });
    x.onclick = e => { e.stopPropagation(); closeTab(t); };
    const el = h('div', { class: 'cx-tab' + (t === C.cur ? ' on' : '') + (isDirty(t) ? ' dirty' : '') + (t.gone ? ' gone' : ''), title: t.path + (t.gone ? ' (deleted on disk)' : '') },
      ftag(base(t.path)), h('span', { class: 'tn' }, base(t.path)), names[base(t.path).toLowerCase()] > 1 ? h('span', { class: 'td' }, base(parentOf(t.path))) : null, t.diff ? h('span', { class: 'td' }, '↔ last commit') : null, x);
    el.onclick = () => activate(t);
    el.onauxclick = e => { if (e.button === 1) { e.preventDefault(); closeTab(t); } };
    el.oncontextmenu = e => ctxMenu(e, [
      { label: 'Close', fn: () => closeTab(t) }, { label: 'Close others', fn: () => C.tabs.filter(o => o !== t).forEach(o => closeTab(o)) }, { label: 'Close saved', fn: () => C.tabs.filter(o => !isDirty(o)).forEach(o => closeTab(o)) },
      { sep: true }, t.kind === 'text' && { label: t.diff ? 'Back to the editor' : 'Compare with last commit', fn: () => toggleDiff(t) },
      { label: 'Copy path', fn: () => copy(t.path) }, { label: 'Reveal in Explorer', fn: () => reveal(t.path) }, { label: 'Show in the explorer', fn: () => showInTree(t.path) },
    ]);
    return el;
  }));
  const on = box.querySelector('.cx-tab.on'); if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  V('cxCrumbs').hidden = !C.cur;
}
function closeTab(t) {
  if (isDirty(t) && !confirm('“' + base(t.path) + '” has unsaved changes. Close it without saving?')) return;
  const i = C.tabs.indexOf(t); dropTab(t);
  if (C.cur === t) { C.cur = null; const n = C.tabs[Math.min(i, C.tabs.length - 1)]; if (n) activate(n); }
  renderTabs(); show(); persist();
}
function dropTab(t) {
  const i = C.tabs.indexOf(t); if (i >= 0) C.tabs.splice(i, 1);
  if (t.diff) closeDiff(t);
  if (C.ed && t.model && C.ed.getModel() === t.model) C.ed.setModel(null);
  if (t.model) t.model.dispose();
  if (C.cur === t) C.cur = null;
}
function retarget(t, np) {
  t.path = np;
  if (t.model) { const m = window.monaco, text = t.model.getValue(), dirty = isDirty(t), vs = C.cur === t && C.ed ? C.ed.saveViewState() : t.vs; const was = t.model; t.model = m.editor.createModel(text, undefined, m.Uri.file(np)); t.saved = dirty ? -1 : t.model.getAlternativeVersionId(); if (C.ed && C.ed.getModel() === was) { C.ed.setModel(t.model); if (vs) C.ed.restoreViewState(vs); } was.dispose(); }
}
async function showInTree(p) {
  if (!C.root || !inside(p, C.root)) return;
  setSide('files');
  let d = parentOf(p); const chain = [];
  while (inside(d, C.root) && key(d) !== key(C.root)) { chain.unshift(d); d = parentOf(d); }
  for (const x of chain) { C.open.add(key(x)); if (!C.kids.has(key(x))) await loadDir(x); }
  C.sel = key(p); renderTree(); persist();
  const r = V('cxTree').querySelector('.cx-row.sel'); if (r) r.scrollIntoView({ block: 'center' });
}
function renderCrumbs() {
  const c = V('cxCrumbs'), t = C.cur; if (!t) { c.hidden = true; return; }
  c.hidden = false;
  const parts = rel(t.path).split(/[\\/]/), kids = [];
  parts.forEach((p, i) => { if (i) kids.push(h('span', { class: 'sep' }, '›')); kids.push(h('span', { class: 'cr' + (i === parts.length - 1 ? ' last' : '') }, p)); });
  kids.push(h('span', { class: 'sp' }));
  const g = C.git.files[key(t.path)];
  if (t.kind === 'text' && C.git.repo && (g === 'M' || t.diff)) kids.push(h('button', { class: 'chip' + (t.diff ? ' on' : ''), type: 'button', title: 'Compare with the last commit', onclick: () => toggleDiff(t) }, t.diff ? 'Back to editing' : 'Changes'));
  if (t.kind === 'text') kids.push(h('button', { class: 'chip', type: 'button', title: 'Hand the selection (or the file) to an agent or the chat', onclick: e => C.ed && agentMenu(e, snippet(C.ed), parentOf(t.path)) }, 'Ask an agent'));
  c.replaceChildren(...kids);
}
function banner() {
  const b = V('cxBanner'), t = C.cur;
  if (!t || !t.conflict) { b.hidden = true; return; }
  b.hidden = false;
  b.replaceChildren(h('span', {}, t.gone ? 'This file was deleted on disk. Saving puts it back.' : 'This file changed on disk while you have unsaved changes here.'), h('span', { class: 'sp' }),
    !t.gone ? h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { t.conflict = false; reloadFromDisk(t, { force: true }); } }, 'Take the disk version') : null,
    h('button', { class: 'btn ghost sm', type: 'button', onclick: () => save(t, true) }, 'Keep mine and save'),
    h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { t.conflict = false; banner(); } }, 'Later'));
}
let msgT = 0;
function say(text, onclick) {
  const m = V('cxMsg'); m.textContent = text; m.className = 'it cx-msg' + (onclick ? ' link' : ''); m.onclick = onclick || null;
  clearTimeout(msgT); msgT = setTimeout(() => { m.textContent = ''; m.onclick = null; m.className = 'it cx-msg'; }, 6000);
}
function status() {
  const t = C.cur, txt = t && t.kind === 'text' && C.ed && C.ed.getModel() === t.model;
  const set = (id, v) => { V(id).textContent = v || ''; };
  if (!txt) { for (const id of ['cxPos', 'cxIndent', 'cxEnc', 'cxEol']) set(id, ''); set('cxLang', t ? (t.kind === 'image' ? 'Picture' : '') : ''); return; }
  const p = C.ed.getPosition(), sel = C.ed.getSelection(), mo = t.model.getOptions(), n = sel && !sel.isEmpty() ? t.model.getValueInRange(sel).length : 0;
  set('cxPos', 'Ln ' + p.lineNumber + ', Col ' + p.column + (n ? ' (' + n + ' selected)' : ''));
  set('cxIndent', (mo.insertSpaces ? 'Spaces: ' : 'Tab size: ') + mo.tabSize);
  set('cxEnc', t.bom ? 'UTF-8 with BOM' : 'UTF-8'); set('cxEol', t.model.getEOL() === '\r\n' ? 'CRLF' : 'LF');
  const id = t.model.getLanguageId(), l = window.monaco.languages.getLanguages().find(x => x.id === id);
  set('cxLang', l && l.aliases && l.aliases[0] || id);
}
async function save(t = C.cur, force) {
  if (!t || t.kind !== 'text') return;
  try {
    const r = await api('/api/fs/write', { method: 'PUT', body: { path: t.path, text: t.model.getValue(), bom: !!t.bom, mtime: force ? undefined : t.mtime, force: !!force } });
    t.mtime = r.mtime; t.saved = t.model.getAlternativeVersionId(); t.conflict = false; t.gone = false;
    renderTabs(); banner(); say('Saved ' + base(t.path)); C.files = null; setTimeout(gitStatus, 300);
  } catch (e) {
    if (/changed on disk/i.test(e.message)) { t.conflict = true; if (C.cur === t) banner(); toast('The file changed on disk — choose which version to keep', 'bad'); }
    else toast(e.message, 'bad');
  }
}
// someone else (usually an agent) changed an open file: take it over, keep the cursor and the undo history, light up what changed
async function reloadFromDisk(t, { force } = {}) {
  let r; try { r = await api('/api/fs/read?path=' + q(t.path)); } catch { return; }
  t.mtime = r.mtime; t.gone = false;
  if (t.kind !== 'text' || r.text == null) { show(); return; }
  const m = t.model, old = m.getLinesContent(), now = r.text.split(/\r\n|\n/);
  if (m.getValue() === r.text || old.join('\n') === now.join('\n')) { t.saved = m.getAlternativeVersionId(); renderTabs(); return; }
  let a = 0; while (a < old.length && a < now.length && old[a] === now[a]) a++;
  let b = 0; while (b < old.length - a && b < now.length - a && old[old.length - 1 - b] === now[now.length - 1 - b]) b++;
  const onScreen = C.ed && C.ed.getModel() === m, vs = onScreen ? C.ed.saveViewState() : null;
  m.pushStackElement(); m.pushEditOperations([], [{ range: m.getFullModelRange(), text: r.text }], () => null); m.pushStackElement();
  t.saved = m.getAlternativeVersionId(); t.conflict = false;
  if (vs) C.ed.restoreViewState(vs);
  const from = a + 1, to = Math.max(from, Math.min(now.length - b, from + 400));
  const decos = m.deltaDecorations([], [{ range: { startLineNumber: from, startColumn: 1, endLineNumber: to, endColumn: 1 }, options: { isWholeLine: true, className: 'cx-flash-line', linesDecorationsClassName: 'cx-flash-gutter' } }]);
  setTimeout(() => { if (!m.isDisposed()) m.deltaDecorations(decos, []); }, 3700);
  renderTabs();
  if (!force) {
    const where = from === to ? 'line ' + from : 'lines ' + from + '–' + to;
    say('Changed on disk · ' + base(t.path) + ' · ' + where, () => { activate(t).then(() => { C.ed.revealLinesInCenter(from, to); }); });
  }
}
// open files and folders are looked at every two seconds while the view is open
async function poll() {
  if (C.busy || S.view !== 'code' || document.hidden || !C.root) return;
  C.busy = true;
  try {
    const list = C.tabs.filter(t => t.kind !== 'info');
    if (list.length) {
      const r = await api('/api/fs/stat', { method: 'POST', body: { paths: list.map(t => t.path) } });
      for (const t of list) {
        const s = r.stats[t.path];
        if (!s) { if (!t.gone) { t.gone = true; t.conflict = true; renderTabs(); if (C.cur === t) banner(); } continue; }
        if (t.gone) { t.gone = false; t.conflict = false; if (!isDirty(t)) await reloadFromDisk(t); renderTabs(); if (C.cur === t) banner(); continue; }
        if (Math.abs(s.mtime - t.mtime) <= 1) continue;
        if (t.kind === 'image') { t.mtime = s.mtime; if (C.cur === t) show(); continue; }
        if (isDirty(t)) { if (!t.conflict) { t.conflict = true; t.mtime = s.mtime; if (C.cur === t) banner(); } }
        else await reloadFromDisk(t);
      }
    }
    if (++C.tick % 2 === 0) { await refreshTree(); await gitStatus(); }
  } catch {} finally { C.busy = false; }
}
setInterval(poll, 2000);
window.addEventListener('focus', () => { if (S.view === 'code' && C.root) { C.tick = 1; poll(); } });

/* ── compare with the last commit ── */
async function toggleDiff(t) {
  if (!t || t.kind !== 'text') return;
  if (t.diff) { closeDiff(t); await activate(t); return; }
  let r; try { r = await api('/api/fs/git-head?path=' + q(t.path)); } catch (e) { return toast(e.message, 'bad'); }
  if (r.isNew) toast('This file is not in the last commit yet — everything is new', 'ok');
  const m = await loadMonaco();
  if (C.cur && C.cur !== t && C.cur.kind === 'text' && C.ed && !C.cur.diff) C.cur.vs = C.ed.saveViewState();
  if (!C.diffEd) C.diffEd = m.editor.createDiffEditor(V('cxDiff'), { ...opts(), minimap: { enabled: false }, originalEditable: false, renderSideBySide: !isMobile(), useInlineViewWhenSpaceIsLimited: true, renderOverviewRuler: true });
  if (C.ed && C.ed.getModel() === t.model) C.ed.setModel(null);
  t.diff = m.editor.createModel(r.text, t.model.getLanguageId());
  C.cur = t; C.diffEd.setModel({ original: t.diff, modified: t.model });
  show(); renderTabs();
  setTimeout(() => { try { const ch = C.diffEd.getLineChanges(); if (ch && ch[0]) C.diffEd.getModifiedEditor().revealLineInCenter(ch[0].modifiedStartLineNumber || 1); } catch {} }, 300);
}
function closeDiff(t) { if (C.diffEd) C.diffEd.setModel(null); if (t.diff) t.diff.dispose(); t.diff = null; }

/* ── go to file ── */
let qo = null;
async function quickOpen() {
  if (!C.root) return chooseRoot();
  if (qo) { qo.input.focus(); return; }
  const input = h('input', { placeholder: 'Type a file name (fuzzy) — ' + base(C.root), spellcheck: 'false', autocomplete: 'off' }), lst = h('div', { class: 'lst' });
  const el = h('div', { class: 'cx-qo' }, input, lst); document.body.append(el);
  qo = { el, input, sel: 0, items: [] };
  const close = () => { if (!qo) return; qo.el.remove(); window.removeEventListener('mousedown', away, true); qo = null; };
  const away = e => { if (!el.contains(e.target)) close(); };
  window.addEventListener('mousedown', away, true);
  const draw = () => {
    const s = input.value.trim().replace(/\\/g, '/');
    const all = C.files || [];
    const scored = []; for (const f of all) { const sc = fuzzy(s, f); if (sc > -1) scored.push([sc, f]); }
    scored.sort((x, y) => y[0] - x[0]);
    qo.items = scored.slice(0, 60).map(x => x[1]); qo.sel = Math.min(qo.sel, Math.max(0, qo.items.length - 1));
    lst.replaceChildren(...(qo.items.length ? qo.items.map((f, i) => { const it = h('div', { class: 'it' + (i === qo.sel ? ' sel' : '') }, ftag(f), h('b', {}, f.split('/').pop()), h('span', {}, f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '')); it.onmousedown = e => { e.preventDefault(); pick(i); }; return it; }) : [h('div', { class: 'none' }, C.files ? 'No file matches' : 'Listing the files…')]));
    const on = lst.querySelector('.sel'); if (on) on.scrollIntoView({ block: 'nearest' });
  };
  const pick = i => { const f = qo.items[i]; close(); if (f) { const p = join(C.root, f.replace(/\//g, SEP())); openFile(p).then(() => showInTree(p)); } };
  input.addEventListener('input', () => { qo.sel = 0; draw(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); if (C.ed) C.ed.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); qo.sel = Math.min(qo.sel + 1, qo.items.length - 1); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); qo.sel = Math.max(qo.sel - 1, 0); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(qo.sel); }
  });
  draw(); input.focus();
  if (!C.files || Date.now() - C.filesAt > 20000) {
    try { const r = await api('/api/fs/files?root=' + q(C.root)); C.files = r.files; C.filesAt = Date.now(); } catch (e) { C.files = []; toast(e.message, 'bad'); }
    if (qo) draw();
  }
}
function fuzzy(s, f) {
  if (!s) return 100 - f.split('/').length;
  const l = f.toLowerCase(), q2 = s.toLowerCase(), name = l.slice(l.lastIndexOf('/') + 1), nameAt = l.length - name.length;
  let sc = 0, last = -1;
  for (const ch of q2) {
    if (ch === ' ') continue;
    const j = l.indexOf(ch, last + 1); if (j < 0) return -1;
    sc += (j === last + 1 ? 6 : 1) + (j >= nameAt ? 3 : 0) + (j === 0 || '/._- '.includes(l[j - 1]) ? 4 : 0); last = j;
  }
  if (name.startsWith(q2)) sc += 30; else if (name.includes(q2)) sc += 15;
  return sc - f.length * 0.02;
}

/* ── search in files ── */
const SO = { cs: false, re: false };
function setSide(s) {
  C.side = s;
  for (const b of $$('.cx-stabs button', view)) b.classList.toggle('on', b.dataset.s === s);
  for (const p of $$('.cx-spane', view)) p.classList.toggle('on', p.dataset.s === s);
  view.classList.remove('noside');
  if (s === 'search') setTimeout(() => { const i = V('cxQ'); i.focus(); i.select(); }, 20);
}
$$('.cx-stabs button', view).forEach(b => b.onclick = () => setSide(b.dataset.s));
$$('.cx-sform [data-o]', view).forEach(b => b.onclick = () => { SO[b.dataset.o] = !SO[b.dataset.o]; b.classList.toggle('on', SO[b.dataset.o]); runSearch(); });
let sT = 0, sN = 0;
V('cxQ').addEventListener('input', () => { clearTimeout(sT); sT = setTimeout(runSearch, 320); });
V('cxQ').addEventListener('keydown', e => { if (e.key === 'Enter') { clearTimeout(sT); runSearch(); } });
async function runSearch() {
  const s = V('cxQ').value, n = ++sN, meta = V('cxSMeta'), res = V('cxSRes');
  if (!C.root || s.length < 2) { meta.textContent = s ? 'Type at least two characters' : ''; res.replaceChildren(); return; }
  meta.textContent = 'Searching…';
  let r; try { r = await api('/api/fs/grep?root=' + q(C.root) + '&q=' + q(s) + '&cs=' + (SO.cs ? 1 : 0) + '&re=' + (SO.re ? 1 : 0)); } catch (e) { if (n === sN) { meta.textContent = e.message; res.replaceChildren(); } return; }
  if (n !== sN) return;
  const by = new Map(); for (const x of r.hits) { if (!by.has(x.file)) by.set(x.file, []); by.get(x.file).push(x); }
  meta.textContent = r.hits.length ? r.hits.length + (r.hits.length >= 600 ? '+' : '') + ' results in ' + by.size + ' files' : 'No results';
  let re = null; try { re = new RegExp(SO.re ? s : s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), SO.cs ? '' : 'i'); } catch {}
  const mark = t => { const m = re && re.exec(t); if (!m || !m[0]) return esc(t); return esc(t.slice(0, m.index)) + '<mark>' + esc(m[0]) + '</mark>' + esc(t.slice(m.index + m[0].length)); };
  const out = [];
  for (const [f, hits] of by) {
    const p = join(C.root, f.replace(/\//g, SEP()));
    const head = h('div', { class: 'cx-sfile', title: p }, ftag(f), h('span', { class: 'nm' }, f), h('span', { class: 'ct' }, String(hits.length)));
    head.onclick = () => openFile(p);
    out.push(head);
    for (const x of hits) { const row = h('div', { class: 'cx-shit', html: '<span class="ln">' + x.line + '</span><span class="tx">' + mark(x.text.replace(/^\s+/, '').slice(0, 220)) + '</span>' }); row.onclick = () => openFile(p, { line: x.line, col: x.col, len: SO.re ? 0 : s.length }); out.push(row); }
  }
  res.replaceChildren(...out);
}

/* ── the explorer's width, hiding it ── */
(() => {
  const sp = V('cxSplit'), side = view.querySelector('.cx-side'); const w = LS.get('bfCodeSide', 0); if (w) side.style.setProperty('--cx-side', w + 'px');
  sp.addEventListener('pointerdown', e => {
    e.preventDefault(); sp.setPointerCapture(e.pointerId); sp.classList.add('drag');
    const x0 = e.clientX, w0 = side.getBoundingClientRect().width;
    const mv = ev => side.style.setProperty('--cx-side', Math.max(170, Math.min(innerWidth * 0.6, w0 + ev.clientX - x0)) + 'px');
    const up = () => { sp.classList.remove('drag'); sp.removeEventListener('pointermove', mv); LS.set('bfCodeSide', Math.round(side.getBoundingClientRect().width)); };
    sp.addEventListener('pointermove', mv); sp.addEventListener('pointerup', up, { once: true });
  });
})();
const toggleSide = () => view.classList.toggle('noside');

/* ── keys (only while the view is open) ── */
window.addEventListener('keydown', e => {
  if (S.view !== 'code' || !(e.ctrlKey || e.metaKey) || e.altKey) return;
  if (document.querySelector('dialog[open]')) return;
  const k = e.key.toLowerCase(); let fn = null;
  if (!e.shiftKey && k === 'o') fn = chooseRoot;
  else if (C.root && !e.shiftKey && k === 'p') fn = quickOpen;
  else if (C.root && e.shiftKey && k === 'f') fn = () => setSide('search');
  else if (C.root && e.shiftKey && k === 'e') fn = () => setSide('files');
  else if (!e.shiftKey && k === 's' && C.cur) fn = () => save();
  else if (!e.shiftKey && k === 'w' && C.cur) fn = () => closeTab(C.cur);
  else if (!e.shiftKey && k === 'b' && C.root) fn = toggleSide;
  else if (k === 'tab' && C.tabs.length > 1) { const i = C.tabs.indexOf(C.cur); fn = () => activate(C.tabs[(i + (e.shiftKey ? -1 : 1) + C.tabs.length) % C.tabs.length]); }
  if (fn) { e.preventDefault(); e.stopPropagation(); fn(); }
}, true);

/* ── dropping a folder (or a file) from Explorer ── */
const pathOf = f => window.chorusDesktop && chorusDesktop.pathFor ? chorusDesktop.pathFor(f) : '';
view.addEventListener('dragover', e => { if ([...(e.dataTransfer.types || [])].includes('Files')) { e.preventDefault(); view.classList.add('cx-over'); } });
view.addEventListener('dragleave', e => { if (!view.contains(e.relatedTarget)) view.classList.remove('cx-over'); });
view.addEventListener('drop', async e => {
  view.classList.remove('cx-over');
  const f = e.dataTransfer.files && e.dataTransfer.files[0]; if (!f) return;
  e.preventDefault();
  const p = pathOf(f); if (!p) return toast('Dropping folders works in the Chorus desktop app. Use “Open folder” here.', 'bad');
  const isDir = await api('/api/fs/list?path=' + q(p) + '&files=0').then(() => true, () => false);
  if (isDir) openRoot(p);
  else { if (!C.root || !inside(p, C.root)) await openRoot(parentOf(p)); openFile(p); }
});

/* ── the folder picker inside Chorus (when Windows' own dialog is not there: phone, browser, before a restart) ── */
let pk = null;
function inAppPicker(start, title) {
  return new Promise(async resolve => {
    if (!pk) { pk = h('dialog', { class: 'modal cx-pick' }); document.body.append(pk); }
    pk.innerHTML = '<form method="dialog" class="modal-card"><div class="modal-head"><h3></h3><button class="icon-btn" value="cancel" aria-label="Close">✕</button></div>' +
      '<div class="cx-pk-bar"><button type="button" class="icon-btn" data-a="up" title="Up one level">' + svg('up') + '</button><input class="cx-pk-path" spellcheck="false" aria-label="Folder"></div>' +
      '<div class="cx-pk-places"></div><div class="cx-pk-list"></div>' +
      '<div class="modal-foot"><button type="button" class="btn ghost" data-a="mk">New folder</button><span class="sp"></span><button class="btn ghost" value="cancel">Cancel</button><button class="btn primary" value="ok">Choose this folder</button></div></form>';
    pk.querySelector('h3').textContent = title || 'Choose a folder';
    const hm = await home(), inp = pk.querySelector('.cx-pk-path'), lst = pk.querySelector('.cx-pk-list'), ok = pk.querySelector('[value="ok"]');
    let cur = null, parent = null;
    const chip = (label, dir) => { const b = h('button', { class: 'chip', type: 'button', title: dir }, label); b.onclick = () => nav(dir); return b; };
    pk.querySelector('.cx-pk-places').replaceChildren(...(hm.places || []).map(p => chip(p.name, p.dir)), ...(hm.drives || []).map(d => chip(d.replace(/\\$/, ''), d)), ...(hm.recent || []).slice(0, 4).map(d => chip(base(d), d)));
    async function nav(dir) {
      let r; try { r = await api('/api/fs/list?path=' + q(dir) + '&files=0'); } catch (e) { toast(e.message, 'bad'); inp.value = cur || ''; return; }
      cur = r.path; parent = r.parent; inp.value = cur; ok.textContent = 'Choose “' + base(cur) + '”';
      const dirs = r.entries.filter(e => e.dir && !HIDE.has(e.name));
      lst.replaceChildren(...(dirs.length ? dirs.map(e => { const b = h('button', { type: 'button' }, h('i', { html: svg('folder') }), e.name); b.onclick = () => nav(join(cur, e.name)); return b; }) : [h('div', { class: 'note' }, 'No folders in here. “Choose” picks this one.')]));
      lst.scrollTop = 0;
    }
    pk.querySelector('[data-a="up"]').onclick = () => parent && nav(parent);
    pk.querySelector('[data-a="mk"]').onclick = async e => {
      const name = await editName(e.currentTarget, { label: 'Folder name', max: 120 }); if (!name || !cur) return;
      try { const r = await api('/api/fs/new', { method: 'POST', body: { path: join(cur, name), dir: true } }); nav(r.path); } catch (err) { toast(err.message, 'bad'); }
    };
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); nav(inp.value); } });
    pk.onclose = () => resolve(pk.returnValue === 'ok' ? cur : null);
    pk.returnValue = '';
    await nav(start || hm.defaultCwd || hm.home);
    pk.showModal();
  });
}

/* ── the folder field of New terminal and Settings: Browse… and recent folders ── */
function browseField(input, title, after) {
  if (!input || input.dataset.cx) return; input.dataset.cx = '1';
  const row = h('span', { class: 'cx-inrow' }); input.replaceWith(row);
  const b = h('button', { class: 'btn ghost sm', type: 'button', title: 'Choose the folder' }, h('i', { html: svg('folder') }), h('span', {}, 'Browse…'));
  b.onclick = async e => { e.preventDefault(); const d = await pickFolder(input.value.trim() || (await home()).defaultCwd, title); if (d) { input.value = d; input.dispatchEvent(new Event('input', { bubbles: true })); if (after) after(d); } };
  row.append(input, b);
}
const lc = $('#launchCwd'), ld = $('#launcher');
browseField(lc, 'Working folder for the new terminal', () => paintRecents());
browseField($('#setCwd'), 'Default working folder');
const recents = h('div', { class: 'cx-recents' }); $('#installHint').before(recents);
async function paintRecents() {
  const hm = await home(), seen = new Set(), dirs = [];
  const add = d => { if (d && !seen.has(key(d))) { seen.add(key(d)); dirs.push(d); } };
  add(C.root); for (const d of hm.recent || []) add(d);
  const v = key(lc.value.trim());
  recents.replaceChildren(...(dirs.length ? [h('span', {}, 'Recent:')] : []), ...dirs.slice(0, 6).map(d => { const b = h('button', { type: 'button', class: key(d) === v ? 'on' : '', title: d }, h('i', { html: svg('folder') }), h('span', {}, base(d))); b.onclick = () => { lc.value = d; paintRecents(); }; return b; }));
}
lc.addEventListener('input', () => { for (const b of recents.querySelectorAll('button')) b.classList.toggle('on', key(b.title) === key(lc.value.trim())); });
const sm = ld.showModal.bind(ld);
ld.showModal = function () { if (S.view === 'code' && C.root && !lc.value.trim()) lc.value = C.root; C.home = null; paintRecents(); return sm(); };
ld.addEventListener('close', () => { const d = lc.value.trim(); if (ld.returnValue === 'launch' && d) api('/api/fs/recent', { method: 'POST', body: { dir: d } }).then(x => { if (C.home) C.home.recent = x.recent; }).catch(() => {}); });
ld.addEventListener('dragover', e => { if ([...(e.dataTransfer.types || [])].includes('Files')) { e.preventDefault(); ld.classList.add('cx-over'); } });
ld.addEventListener('dragleave', e => { if (!ld.contains(e.relatedTarget) || e.relatedTarget === null) ld.classList.remove('cx-over'); });
ld.addEventListener('drop', async e => {
  ld.classList.remove('cx-over'); const f = e.dataTransfer.files && e.dataTransfer.files[0]; if (!f) return; e.preventDefault();
  const p = pathOf(f); if (!p) return;
  const isDir = await api('/api/fs/list?path=' + q(p) + '&files=0').then(() => true, () => false);
  lc.value = isDir ? p : parentOf(p); paintRecents();
});

/* ── a terminal's folder → Code ── */
Pane.prototype.menu = function (e, find = () => this.titleEl) {
  ctxMenu(e, [{ label: 'Rename', fn: () => this.rename(find()) }, this.meta.cwd && { label: 'Open its folder in Code', fn: () => openRoot(this.meta.cwd) }, { sep: true }, { label: 'Close', danger: true, fn: () => closePane(this.meta.id) }]);
};

/* ── remembered between starts: folder, open files, unsaved text ── */
function persist() {
  if (!C.restored) return;
  LS.set('bfCode', { root: C.root, tabs: C.tabs.map(t => t.path), cur: C.cur && C.cur.path, open: [...C.open].map(findDir).filter(Boolean), side: view.classList.contains('noside') });
}
window.addEventListener('pagehide', () => {
  const dirty = {}; let n = 0;
  for (const t of C.tabs) if (isDirty(t)) { const v = t.model.getValue(); if ((n += v.length) < 3e6) dirty[t.path] = v; }
  LS.set('bfCodeDirty', dirty); persist();
});
async function restore() {
  const s = LS.get('bfCode', null), dirty = LS.get('bfCodeDirty', {});
  try {
    if (s && s.root && !C.userOpened) {
      if (await openRoot(s.root, { restore: true })) {
        for (const d of s.open || []) if (inside(d, C.root)) { C.open.add(key(d)); await loadDir(d); }
        renderTree();
        for (const p of (s.tabs || []).slice(0, 20)) {
          const t = await openFile(p, { quiet: true });
          if (t && t.kind === 'text' && dirty[p] != null && dirty[p] !== t.model.getValue()) t.model.pushEditOperations([], [{ range: t.model.getFullModelRange(), text: dirty[p] }], () => null);
        }
        const cur = s.cur && C.tabs.find(t => key(t.path) === key(s.cur)); if (cur) await activate(cur, { quiet: true });
        if (s.side) view.classList.add('noside');
      }
    }
  } finally { C.restored = true; LS.set('bfCodeDirty', {}); persist(); renderTabs(); show(); }
}
async function enter() {
  if (!C.entered) { C.entered = true; home().then(() => { if (!C.root) welcome(); }); restore().then(() => { if (!C.root) welcome(); }); loadMonaco().catch(e => toast(e.message, 'bad')); }
  else { if (!C.root) welcome(); C.tick = 1; poll(); }
  requestAnimationFrame(() => { if (C.ed) C.ed.layout(); if (C.diffEd) C.diffEd.layout(); });
}
head(); show();
const _go = go;
go = function (v) { const r = _go.apply(this, arguments); if (v === 'code') enter(); return r; };

/* ── the command palette (Ctrl+K) ── */
const prevExtra = window.BFPaletteExtra;
window.BFPaletteExtra = () => {
  const it = prevExtra ? prevExtra() : [];
  it.push({ g: 'Code', label: 'Code: Open folder…', hint: 'Ctrl+O', run: () => { go('code'); chooseRoot(); } });
  if (C.root) it.push({ g: 'Code', label: 'Code: Go to file…', hint: 'Ctrl+P', run: () => { go('code'); quickOpen(); } }, { g: 'Code', label: 'Code: Search in files', hint: 'Ctrl+Shift+F', run: () => { go('code'); setSide('search'); } });
  for (const d of ((C.home && C.home.recent) || []).slice(0, 6)) if (!C.root || key(d) !== key(C.root)) it.push({ g: 'Code', label: 'Code: Open ' + base(d), hint: short(d), run: () => openRoot(d) });
  const p = S.active && S.panes.get(S.active); if (p && p.meta.cwd) it.push({ g: 'Code', label: 'Code: Open the folder of ' + p.meta.name, hint: short(p.meta.cwd), run: () => openRoot(p.meta.cwd) });
  return it;
};
window.BFCode = { C, openRoot, openFile, pickFolder, quickOpen, save };
})();
