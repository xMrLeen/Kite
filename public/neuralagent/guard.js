/* NeuralAgent guard, ported from LePro10/NeuralAgent crates/na-daemon/src/neural/guard.rs (AGPL-3.0-only; rewritten in JavaScript and changed in December 2026, see NOTICE).
   What an agent or the Helper may do without asking, and what needs the user's OK. Pure, so the rules are easy to read and test
   (test/unit/neuralagent-guard.test.js). Works in the browser (window.NAGuard) and in Node (require).

     destructive(text)         why a PROMPT (prose for an agent) is destructive, or null. A limit the prompt itself states
                               ("no force push", "keine git-Operationen wie reset --hard") does not count.
     destructiveCommand(cmd)   why a shell command is destructive, or null (no prose rules: `echo no; rm -rf x` counts).
     safeCommand(cmd)          true for commands that only check, read or build: fine to run without asking.
     safePermission(tool, in)  a permission prompt that may be answered "yes": read-only tools or a safe shell command.
     verdict(prompt)           for a Chorus prompt (public/status-core.js parsePrompt): { tool, command, safe, destructive }.

   Chorus additions to the original: Windows/PowerShell forms (Remove-Item -Recurse, del /s, rd /s, Format-Volume, reg delete)
   and read-only Windows commands (dir, type, Get-ChildItem, Get-Content, Select-String …). */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.NAGuard = make(); })(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const RULES = [
    [[' rm -rf', ' rm -fr', ' rm -r', ' rm -f', ' rm --recursive', ' rm --force', ' rmdir ', ' shred ', ' -delete', 'rmtree', 'rimraf ',
      ' del /s', ' erase /s', ' rd /s'], 'deletes files'],
    [['git push --force', 'git push -f', 'push --force', 'force push', 'force-push', '--force-with-lease'], 'force-pushes'],
    [['reset --hard', 'git clean -', 'git checkout -- .', 'git checkout .', 'git restore .', 'git stash drop', 'git stash clear',
      'git reflog expire', 'git gc --prune', 'git filter-branch', 'filter-repo', 'update-ref -d'], 'throws away changes'],
    [['branch -d ', 'branch --delete', 'push origin --delete', 'push origin :'], 'deletes a branch'],
    [['drop table', 'drop database', 'drop schema', 'truncate table', 'delete from '], 'deletes data'],
    [['mkfs', ' dd if=', ' dd of=', '> /dev/', 'diskutil erase', 'format-volume', 'clear-disk', 'diskpart'], 'overwrites a disk'],
    [['chmod -r 777', 'chown -r ', 'sudo ', 'reg delete', 'remove-itemproperty'], 'changes system permissions'],
    [['--no-verify', '--dangerously-skip-permissions', 'bypasspermissions'], 'skips safety checks'],
    [['npm publish', 'pnpm publish', 'cargo publish', 'gh release create', 'git tag -d'], 'publishes or deletes a release'],
    [['kubectl delete', 'terraform destroy', 'docker system prune', 'docker rm -f'], 'tears down infrastructure'],
  ];
  const NOT = new Set(['no', 'not', 'never', 't', 'without', 'avoid', 'nor', 'keine', 'kein', 'keinen', 'keinesfalls', 'nicht', 'nie', 'niemals', 'ohne', 'verboten', 'forbidden']);
  const BREAK = new Set(['and', 'but', 'then', 'until', 'unless', 'before', 'after', 'so', 'und', 'aber', 'dann', 'bis', 'sondern', 'danach', 'anschließend']);
  const NOT_REALLY = ['hesitate', 'forget', 'fail', 'stop', 'wait', 'ask', 'zögern', 'vergessen', 'warten'];

  const indices = (t, p) => { const out = []; for (let i = t.indexOf(p); i >= 0; i = t.indexOf(p, i + 1)) out.push(i); return out; };

  /** whether the words right before a match forbid it ("no", "never", "don't", "keine", "nicht", "ohne" …, same clause, at most six words back) */
  function forbiddenHere(before) {
    const words = before.split(/\s+/).filter(Boolean), n = words.length;
    for (let k = n - 1; k >= Math.max(0, n - 6); k--) {
      const w = words[k];
      if (/[.!?:,]$/.test(w) || BREAK.has(w)) return false;
      if (NOT.has(w)) { const next = words[k + 1] || ''; return !NOT_REALLY.some(x => next.startsWith(x)); }
    }
    return false;
  }

  /** `git push` with -f, --force, a short flag holding f/d, --mirror/--prune/--delete or a +refspec, anywhere after `push` */
  function gitForcePush(t, hit) {
    return indices(t, ' git ').filter(hit).some(i => {
      const w = t.slice(i + 5).split(/\s+/).filter(Boolean); let k = 0;
      let sub = w[k++] || '';
      while (sub.startsWith('-')) { if (sub === '-c' || sub === '-C') k++; sub = w[k++] || ''; } // `git -C dir push …`
      if (sub !== 'push') return false;
      for (; k < w.length && w[k] !== 'git'; k++) {
        const x = w[k];
        if (x.startsWith('--force') || x === '--mirror' || x === '--prune' || x === '--delete' || x.startsWith('+') ||
          (x.startsWith('-') && !x.startsWith('--') && (x.includes('f') || x.includes('d')))) return true;
      }
      return false;
    });
  }

  /** a delete with its recurse flag after the path: `Remove-Item x -Recurse`, `rm build -r` (PowerShell aliases and GNU rm) */
  const DEL_VERBS = [' remove-item ', ' ri ', ' rm ', ' del ', ' erase ', ' rd '];
  function psRecurse(t, hit) {
    return DEL_VERBS.some(verb => indices(t, verb).some(i => hit(i) && / -r(ecurse)?\b/.test(t.slice(i + verb.length - 1))));
  }

  function scan(text, prose) {
    // shell punctuation and quotes become spaces, so `x;rm -rf y`, `"rm" -rf` and `\rm -rf` read like the plain command
    const flat = String(text || '').toLowerCase().replace(/[;&|()`"'\\{}$]/g, ' ');
    const t = ' ' + flat.split(/\s+/).filter(Boolean).join(' ') + ' ';
    const hit = i => !(prose && forbiddenHere(t.slice(0, i)));
    if (gitForcePush(t, hit)) return 'force-pushes';
    if (psRecurse(t, hit)) return 'deletes files';
    for (const [pats, why] of RULES) if (pats.some(p => indices(t, p).some(hit))) return why;
    return null;
  }

  const destructive = text => scan(text, true);
  const destructiveCommand = cmd => scan(cmd, false);

  const PLAIN = new Set(['ls', 'pwd', 'cat', 'head', 'tail', 'wc', 'grep', 'echo', 'which', 'tree', 'du', 'df', 'stat', 'file', 'cd', 'true', 'diff', 'jq',
    'pytest', 'tsc', 'eslint', 'prettier', 'vitest', 'jest', 'ruff', 'mypy', 'rustc', 'node', 'python3', 'python', 'go', 'deno', 'bun',
    // Windows (cmd and PowerShell; cmdlets are matched in lower case)
    'dir', 'type', 'where', 'where.exe', 'findstr', 'get-childitem', 'gci', 'get-content', 'gc', 'select-string', 'sls', 'test-path', 'get-location', 'resolve-path', 'measure-object', 'get-item']);

  function safePart(p) {
    if (!p) return true;
    const words = p.split(/\s+/).filter(Boolean);
    const first = words[0].toLowerCase(), second = words[1] || '', third = words[2] || '';
    // read-only tools with an option that writes, follows or runs something
    switch (first) {
      case 'sort': return !words.some(w => w.startsWith('-o') || w.startsWith('--output'));
      case 'uniq': return words.slice(1).filter(w => !w.startsWith('-')).length <= 1; // `uniq in out` writes `out`
      case 'rg': return !words.some(w => w.startsWith('--pre'));
      case 'tail': if (words.some(w => w.startsWith('-f') || w === '-F' || w.startsWith('--follow'))) return false; break;
      case 'get-content': case 'gc': if (words.some(w => /^-wait$/i.test(w))) return false; break;
      case 'get-childitem': case 'gci': case 'dir': if (words.some(w => /^-exec/i.test(w))) return false; break;
    }
    // `node -e`, `python -c` and friends run arbitrary code
    if (['node', 'python3', 'python', 'deno', 'bun'].includes(first)) return ['--version', '-v', '-V', 'test'].includes(second) || (first === 'bun' && second === 'test');
    if (first === 'go') return ['test', 'build', 'vet', 'version'].includes(second);
    if (first === 'find') return !p.includes('-delete') && !p.includes('-exec') && !p.includes('-ok');
    if (first === 'prettier' || first === 'eslint' || first === 'ruff') return !p.includes('--write') && !p.includes('--fix');
    if (PLAIN.has(first)) return true;
    switch (first) {
      case 'cargo': return ['test', 'check', 'build', 'clippy', 'nextest', 'tree', 'metadata'].includes(second) || (second === 'fmt' && p.includes('--check'));
      case 'npm': case 'pnpm': case 'yarn': {
        // the script name: skip flags (and the value of `--filter x`, `-C dir`) and `run`
        let task = '';
        for (let k = 1; k < words.length; k++) {
          const w = words[k];
          if (['--filter', '-F', '-C', '--dir', '--prefix', '--cwd', '-w', '--workspace'].includes(w)) k++;
          else if (!w.startsWith('-') && w !== 'run') { task = w; break; }
        }
        return ['test', 'typecheck', 'lint', 'build', 'check', 'tsc', 'ls', 'list', 'outdated', 'why'].includes(task) || /^(test|lint|check):/.test(task);
      }
      case 'npx': return ['tsc', 'vitest', 'jest', 'eslint', 'playwright'].includes(second) && !p.includes('--fix');
      case 'make': return ['test', 'check', 'lint', 'build', ''].includes(second);
      case 'git': {
        const args = words.slice(2);
        if (args.some(w => w.startsWith('--output') || w === '--ext-diff' || w.startsWith('--exec'))) return false;
        if (['status', 'diff', 'log', 'show', 'rev-parse', 'ls-files', 'blame'].includes(second)) return true;
        // listing only: `git branch -D x`, `git branch new`, `git remote remove` change things
        if (second === 'branch') return args.every(w => ['-a', '-r', '-v', '-vv', '--all', '--list', '--show-current', '--merged', '--no-merged'].includes(w));
        if (second === 'remote') return args.every(w => w === '-v' || w === '--verbose');
        return false;
      }
      case 'gh': return ['pr', 'issue', 'run'].includes(second) && ['view', 'list', 'status', 'checks', 'diff'].includes(third);
      case 'swift': case 'dotnet': case 'mvn': case 'gradle': case './gradlew': case 'gradlew': case '.\\gradlew': return second === 'test' || second === 'build';
    }
    return false;
  }

  /** commands that only check, read or build: safe to run (or let an agent run) without asking */
  function safeCommand(cmd) {
    const c = String(cmd || '').trim();
    if (!c || c.length > 300) return false;
    // no redirection, substitution, background jobs or extra lines: only plain commands chained by && ; || |
    if (/[><`\n\r\0]/.test(c) || c.includes('$(') || c.includes('${') || c.replace(/&&/g, '').includes('&')) return false;
    if (destructiveCommand(c)) return false;
    return c.split('&&').flatMap(p => p.split(';')).flatMap(p => p.split('||')).flatMap(p => p.split('|')).every(part => safePart(part.trim()));
  }

  const READ_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'WebSearch', 'WebFetch', 'NotebookRead', 'TodoWrite', 'TodoRead', 'BashOutput']);
  /** a permission prompt that may be answered "yes" without the user: read-only tools, or a shell command that is a safe check */
  function safePermission(tool, input) {
    if (READ_TOOLS.has(tool)) return true;
    if (tool === 'Bash' || tool === 'PowerShell') return !!(input && typeof input.command === 'string' && safeCommand(input.command));
    return false;
  }

  /** the tool a Chorus prompt is about, from its title ("Bash command", "Edit file", "Read file", "Fetch", "Web search" …) */
  function toolOf(title) {
    const t = String(title || '').trim().toLowerCase();
    if (/^(bash|shell)? ?command|^run\b|^execute\b|^allow (this )?(command|execution)/.test(t)) return 'Bash'; // Codex: "Allow command?"
    if (/^powershell/.test(t)) return 'PowerShell';
    if (/^read\b/.test(t)) return 'Read';
    if (/^web ?search/.test(t)) return 'WebSearch';
    if (/^(web ?)?fetch/.test(t)) return 'WebFetch';
    if (/^(edit|write|create)\b/.test(t)) return 'Edit';
    return t ? 'Other' : '';
  }

  /** for a prompt from StatusCore.parsePrompt: { tool, command, safe, destructive }. `command` is the joined command text. */
  function verdict(prompt) {
    if (!prompt) return null;
    const command = (prompt.command || []).map(s => String(s).trim()).filter(Boolean).join(' ');
    let tool = toolOf(prompt.title);
    if (!tool && command) tool = 'Bash'; // Codex: "Allow command?" with the command under it and no title
    const shell = tool === 'Bash' || tool === 'PowerShell';
    const bad = shell && command ? destructiveCommand(command) : null;
    return { tool, command, safe: !bad && safePermission(tool, shell ? { command } : {}), destructive: bad };
  }

  return { destructive, destructiveCommand, safeCommand, safePermission, toolOf, verdict, _forbiddenHere: forbiddenHere };
});
