/* Chorus agent status, read from the terminal screen (public/status.js draws it everywhere; test/unit/status-core.test.js).
   One set of states for desktop, phone, inbox and notifications:
     needs   – "Braucht dich": a permission/choice prompt or a y/n question is waiting
     working – "Arbeitet":    the agent shows its own busy line (esc to interrupt) or output is streaming
     done    – "Fertig":      it worked and is now quiet, waiting for the next prompt
     error   – "Fehler":      the process ended with an error, or the agent printed a hard error and stopped
     idle    – nothing happened yet (no pill)
   Also: the permission prompt itself (title, command, options) and a command split into what will really run. */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.StatusCore = make(); })(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // a box border goes, the indentation inside the box stays (it tells option text from its continuation)
  const clean = l => { l = String(l || ''); if (/^[\s╭╮╰╯─━┌┐└┘├┤┬┴┼═║╔╗╚╝]*$/.test(l)) return ''; return l.replace(/^\s*[│┃║]\s?/, '').replace(/\s*[│┃║]\s*$/, '').replace(/\s+$/, ''); };
  const BUSY = /\b(esc|ctrl\+c) to (interrupt|cancel|stop)\b/i;
  const OPTION = /^\s*(?:([❯›>●▶➜→*])\s*)?(\d)[.)]\s+(.+?)\s*$/;
  const QUESTION = /(do you want to|would you like to|allow (this|command|execution|the)|proceed\?|approve|permission|make this edit|continue\?)/i;
  const YESNO = /(\(y\/n\)|\[y\/n\]|\[Y\/n\]|\[y\/N\]|\(yes\/no\)|press enter to continue|press any key)\s*:?\s*$/i;
  const MENU = /(^|\n)\s*[❯›▶●]\s*\d[.)]\s|\(esc\)\s*$|esc to (cancel|go back)|enter to (confirm|select)|\(y\/n\)|\[y\/n\]|do you want to /im;
  const HARD = /(API Error[: ]|credit balance is too low|please run \/login|OAuth token (has )?expired|invalid api key|rate limit (reached|exceeded)|Request timed out|ECONNREFUSED|fatal:|Traceback \(most recent call last\))/i;

  /** the prompt waiting at the bottom of the screen: { title, command[], question, options[{n,label,selected}], selected } or null */
  function parsePrompt(lines) {
    const L = (lines || []).map(clean);
    let end = L.length - 1; while (end >= 0 && !L[end].trim()) end--;
    if (end < 0) return null;
    // the options block: consecutive numbered lines (wrapped option text continues on lines that start with spaces)
    // read upwards: a wrapped option's second line comes before (above it: after) its number, so it waits in `more`
    let i = end, opts = [], more = [];
    for (; i >= 0 && end - i < 18; i--) {
      const m = L[i].match(OPTION);
      if (m) { opts.unshift({ n: +m[2], label: [m[3], ...more].join(' ').replace(/\s*\(esc\)\s*$/i, '').trim(), selected: !!m[1] && m[1] !== '*' }); more = []; continue; }
      if (opts.length && /^\s{2,}\S/.test(L[i]) && !QUESTION.test(L[i]) && more.length < 3) { more.unshift(L[i].trim()); continue; }
      if (!opts.length && (/^\s*\(esc\)\s*$/i.test(L[i]) || /^\s*(esc to cancel|↑\/↓|enter to (confirm|select)|tab to amend)/i.test(L[i]) || !L[i].trim())) continue; // hints under the options
      if (opts.length) { i += more.length; break; } // those lines were not an option's after all
      if (end - i > 4) break;
    }
    opts = opts.filter((o, k) => k === 0 || o.n === opts[k - 1].n + 1);
    if (opts.length < 2 || opts[0].n !== 1) {
      const last = L[end].trim();
      if (YESNO.test(last)) return { kind: 'yesno', title: '', command: [], question: last, options: [{ n: 1, label: 'Yes', key: 'y' }, { n: 2, label: 'No', key: 'n' }], selected: 0 };
      return null;
    }
    // the question right above the options, then what it is about
    let q = i; while (q >= 0 && !L[q].trim()) q--;
    const question = q >= 0 && QUESTION.test(L[q]) ? L[q].trim() : '';
    if (!question && !/yes|no|allow|deny|proceed/i.test(opts.map(o => o.label).join(' '))) return null; // a numbered list in the output, not a prompt
    const body = []; let k = question ? q - 1 : q;
    for (; k >= 0 && body.length < 14; k--) { const t = L[k]; if (/^\s*$/.test(t) && body.length && body[0] === '') break; if (/^[╭┌─━]{3,}|^\s*[─━]{8,}\s*$/.test(lines[k] || '')) break; body.unshift(t); }
    while (body.length && !body[0].trim()) body.shift();
    while (body.length && !body[body.length - 1].trim()) body.pop();
    const title = body.length && /^(bash|shell|powershell)? ?command|^(edit|write|create|read|fetch|web ?fetch|web ?search|tool use|allow|run|execute|mcp)\b/i.test(body[0].trim()) ? body.shift().trim() : '';
    const command = []; for (const t of body) { if (!t.trim() && command.length) break; if (t.trim()) command.push(t.replace(/^\s{0,4}/, '').replace(/^\$\s+/, '')); }
    // Claude Code puts a one-line description under the command: plain words, no shell signs
    const desc = command.length > 1 && /^[A-ZÄÖÜ][^|;&$<>`={}\\/]*$/.test(command[command.length - 1]) ? command.pop() : '';
    const sel = opts.findIndex(o => o.selected);
    return { kind: 'permission', title, command, desc, question, options: opts.map(o => ({ n: o.n, label: o.label, selected: o.selected })), selected: sel < 0 ? 0 : sel };
  }

  /** the keys that pick option n of a prompt (arrow keys from the current selection, then Enter; Esc for "No (esc)") */
  function keysFor(prompt, n) {
    if (!prompt) return '';
    if (prompt.kind === 'yesno') { const o = prompt.options.find(x => x.n === n); return o ? o.key + '\r' : ''; }
    const idx = prompt.options.findIndex(o => o.n === n); if (idx < 0) return '';
    const d = idx - prompt.selected;
    return (d > 0 ? '\x1b[B'.repeat(d) : '\x1b[A'.repeat(-d)) + '\r';
  }
  /** which option means allow once / always / deny */
  function roles(prompt) {
    const r = { once: null, always: null, deny: null };
    if (!prompt) return r;
    for (const o of prompt.options) {
      const l = o.label.toLowerCase();
      if (/^no\b|deny|reject|tell (claude|codex|gemini)|cancel/.test(l)) { if (!r.deny) r.deny = o.n; }
      else if (/don.?t ask again|always|all edits|for this session|for the session|auto.?accept/.test(l)) { if (!r.always) r.always = o.n; }
      else if (/^yes|allow|proceed|approve|^ok/.test(l)) { if (!r.once) r.once = o.n; }
    }
    return r;
  }

  /** the state of one agent. s = { lines (screen tail), quietMs, burstMs (how long the last output streak lasted), worked (ever produced a burst), exited, exitCode } */
  function classify(s) {
    const lines = s.lines || [], tail = lines.slice(-12).map(clean).join('\n');
    if (s.exited) return s.exitCode && s.exitCode !== 0 && s.exitCode !== 130 ? 'error' : 'done';
    const quiet = s.quietMs == null ? Infinity : s.quietMs;
    if (quiet > 350 && parsePrompt(lines)) return 'needs';
    if (BUSY.test(tail) && quiet < 15000) return 'working';
    if (quiet > 1500 && MENU.test(lines.slice(-10).map(clean).join('\n'))) return 'needs'; // a menu or question it could not fully read: better asked once too often
    if (quiet < 2500 && (s.burstMs || 0) > 1200) return 'working';
    if (quiet > 1500 && HARD.test(lines.slice(-6).map(clean).join('\n'))) return 'error';
    if (s.worked) return 'done';
    return 'idle';
  }

  // ── a command, split into what really runs ──
  const RISK = [
    [/\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r|--recursive)\b/i, 'deletes recursively'], [/\bRemove-Item\b.*-Recurse/i, 'deletes recursively'], [/\b(del|erase|rd|rmdir)\s+\/s\b/i, 'deletes recursively'],
    [/\bgit\s+push\b.*(--force|-f\b|--force-with-lease)/i, 'force push'], [/\bgit\s+(reset\s+--hard|clean\s+-[a-z]*f)/i, 'throws away changes'],
    [/\b(curl|wget|iwr|Invoke-WebRequest)\b.*\|\s*(sh|bash|zsh|iex|Invoke-Expression|python)/i, 'runs code from the internet'],
    [/\b(npm|pnpm|yarn)\s+publish\b|\bcargo\s+publish\b|\btwine\s+upload\b|\bgh\s+release\s+create\b/i, 'publishes'],
    [/\bsudo\b|\brunas\b/i, 'admin rights'], [/\bchmod\s+(-R\s+)?777\b/i, 'opens permissions'], [/\b(mkfs|format\s+[a-z]:|diskpart|dd\s+if=)/i, 'disk level'],
    [/>\s*\/dev\/sd|>\s*\\\\\.\\/i, 'writes to a disk'], [/\b(shutdown|reboot|Stop-Computer|Restart-Computer)\b/i, 'shuts down'],
    [/\.ssh\b|id_rsa|\.aws\/credentials|\.env\b/i, 'touches secrets'], [/\bReg(istry)?\b.*\b(delete|add)\b|\breg\s+(delete|add)\b/i, 'changes the registry'],
  ];
  const WRAP = /^\s*(?:sudo\s+)?(?:[\w./\\-]*?)(bash|sh|zsh|dash|ksh|cmd(?:\.exe)?|pwsh(?:\.exe)?|powershell(?:\.exe)?|node|python3?|perl|ruby)\s+(?:[^'"]*?\s)?(-c|\/c|\/k|-Command|-command|-e|-EncodedCommand|-enc|-ec)\s+([\s\S]+)$/;
  function unquote(s) { s = s.trim(); if ((s[0] === '"' || s[0] === "'") && s[s.length - 1] === s[0]) return s.slice(1, -1); return s; }
  function decodePs(b64) { try { const bin = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary'); let out = ''; for (let i = 0; i + 1 < bin.length; i += 2) out += String.fromCharCode(bin.charCodeAt(i) | (bin.charCodeAt(i + 1) << 8)); return out; } catch { return ''; } }
  /** top-level split on ; && || | & and new lines; collects $(...) and `...` that run inside double quotes or bare words */
  function scan(cmd) {
    const parts = [], subs = []; let cur = '', q = '', depth = 0, sub = '', bt = false, btBuf = '';
    const push = sep => { if (cur.trim()) parts.push({ text: cur.trim(), sep }); cur = ''; };
    let sep = '';
    for (let i = 0; i < cmd.length; i++) {
      const c = cmd[i], n2 = cmd.slice(i, i + 2);
      if (depth) { // inside $( … )
        if (c === '(') depth++; if (c === ')') depth--;
        if (depth) sub += c; else { subs.push({ text: sub.trim(), via: '$( )' }); sub = ''; }
        cur += c; continue;
      }
      if (bt) { if (c === '`') { bt = false; subs.push({ text: btBuf.trim(), via: '` `' }); btBuf = ''; } else btBuf += c; cur += c; continue; }
      if (q === "'") { if (c === "'") q = ''; cur += c; continue; }
      if (c === '\\' && i + 1 < cmd.length && q !== "'") { cur += c + cmd[++i]; continue; }
      if (n2 === '$(' ) { depth = 1; cur += '$('; i++; continue; }
      if (c === '`') { bt = true; cur += c; continue; }
      if (q === '"') { if (c === '"') q = ''; cur += c; continue; }
      if (c === '"' || c === "'") { q = c; cur += c; continue; }
      if (n2 === '&&' || n2 === '||') { push(sep); sep = n2; i++; continue; }
      if (c === ';' || c === '\n' || c === '|' || (c === '&' && cmd[i + 1] !== '>' && cmd[i - 1] !== '>')) { push(sep); sep = c === '\n' ? '⏎' : c; continue; }
      cur += c;
    }
    push(sep);
    return { parts, subs };
  }
  /** returns [{ text, via, depth, risk[] }]: via = '' (the first command), ';' '&&' '||' '|' '&' '⏎' (chained), '$( )' '` `' (inside), 'bash -c' … (quoted), 'encoded' */
  function splitCommand(cmd, depth = 0, via = '', out = []) {
    cmd = String(cmd || '').replace(/\s*\\\r?\n\s*/g, ' '); // line continuations
    if (depth > 4 || !cmd.trim()) return out;
    const { parts, subs } = scan(cmd);
    parts.forEach((p, k) => {
      const risk = RISK.filter(([re]) => re.test(p.text)).map(([, why]) => why);
      out.push({ text: p.text, via: k === 0 ? via : p.sep || ';', depth, risk });
      const w = p.text.match(WRAP);
      if (w) {
        const flag = w[2].toLowerCase(), arg = w[3];
        if (/^-(encodedcommand|enc|ec)$/.test(flag)) { const dec = decodePs(unquote(arg).split(/\s/)[0]); if (dec) splitCommand(dec, depth + 1, 'encoded', out); }
        else splitCommand(unquote(arg), depth + 1, w[1].replace(/\.exe$/i, '').toLowerCase() + ' ' + w[2], out);
      }
      const ev = p.text.match(/^\s*(?:eval|Invoke-Expression|iex)\s+([\s\S]+)$/i);
      if (ev) splitCommand(unquote(ev[1]), depth + 1, 'eval', out);
      const ex = p.text.match(/\s-exec(?:dir)?\s+([\s\S]+?)\s*(\\;|\+|;)\s*$/);
      if (ex) splitCommand(ex[1], depth + 1, 'find -exec', out);
    });
    for (const s of subs) splitCommand(s.text, depth + 1, s.via, out);
    return out;
  }
  /** the summary a permission card shows */
  function analyse(cmd) {
    const parts = splitCommand(cmd).map(p => ({ text: p.text, via: p.via, depth: p.depth, risk: p.risk }));
    return { parts, hidden: parts.length > 1, risky: parts.some(p => p.risk.length), risks: [...new Set(parts.flatMap(p => p.risk))] };
  }
  /** a command shown wrapped in a box: lines that reach the box edge were cut mid-word, the others at a space */
  function joinWrapped(lines, width) {
    let s = '';
    lines.forEach((l, i) => { const t = l.replace(/\s+$/, ''); if (i === 0) s = t.trim(); else s += (width && lines[i - 1].replace(/\s+$/, '').length >= width - 1 ? '' : ' ') + t.trim(); });
    return s;
  }

  return { parsePrompt, keysFor, roles, classify, splitCommand, analyse, joinWrapped, clean, BUSY };
});
