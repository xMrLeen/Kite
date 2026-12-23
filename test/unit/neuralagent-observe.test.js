'use strict';
// Observations, prompt descriptions and stuck detection ported from NeuralAgent (public/neuralagent/observe.js),
// the agent catalog (lib/neuralagent/catalog.js) and the server route's judge (lib/neuralagent/index.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const O = require('../../public/neuralagent/observe.js');
const C = require('../../lib/neuralagent/catalog.js');
const NA = require('../../lib/neuralagent/index.js')();

test('repeats coalesce', () => {
  const log = new O.ObsLog();
  const a = log.push({ id: 's1', kind: 'waiting', text: 'a', at: 0 });
  log.markSeen();
  const kept = log.push({ id: 's1', kind: 'waiting', text: 'b', at: 30000 });
  assert.equal(kept, a);
  assert.equal(log.list().length, 1);
  assert.equal(log.list()[0].count, 2);
  assert.equal(log.list()[0].text, 'b');
  assert.equal(log.list()[0].seen, false, 'a repeat is new again');
  log.push({ id: 's1', kind: 'done', text: 'c', at: 40000 });
  log.push({ id: 's1', kind: 'waiting', text: 'd', at: 200000 });
  assert.equal(log.list().length, 3);
  for (let i = 0; i < 60; i++) log.push({ id: 's' + i, kind: 'done', text: 'x', at: 300000 + i });
  assert.equal(log.list().length, O.KEEP);
});

test('notice shape', () => {
  assert.equal(O.agentText('Web · Fix', 'waiting', 'wants to run `npm test`'), 'Web · Fix needs input: wants to run `npm test`');
  assert.equal(O.agentText('Web · Fix', 'done', ' '), 'Web · Fix finished');
  assert.equal(O.clip('abcdef', 3), 'abc…');
});

test('prompts in one line', () => {
  assert.equal(O.describePrompt({ kind: 'permission', title: 'Bash command', command: ['cargo test'], options: [] }), 'wants to run `cargo test`');
  assert.equal(O.describePrompt({ kind: 'permission', title: '', command: ['git push'], options: [] }), 'wants to run `git push`');
  assert.equal(O.describePrompt({ kind: 'permission', title: 'Edit file', command: ['src/app.js'], options: [] }), 'wants to use Edit: `src/app.js`');
  assert.equal(O.describePrompt({ kind: 'permission', title: '', command: [], question: 'Do you want to proceed?', options: [{ n: 1, label: 'Yes' }, { n: 2, label: 'No' }] }), 'asks: Do you want to proceed? (1. Yes, 2. No)');
  assert.equal(O.describePrompt({ kind: 'yesno', question: 'Continue? (y/n)', options: [] }), 'asks: Continue? (y/n)');
});

test('stuck once per episode', () => {
  const st = new O.Stuck();
  const screen = t => O.screenPrint(['✻ Thinking… (' + t + 's · ↓ ' + (t * 7) + ' tokens · esc to interrupt)', '╭────╮', '│ > │']);
  assert.equal(screen(12), screen(900), 'timers, counters and glyphs do not count as progress');
  assert.deepEqual(st.check([{ id: 's1', working: true, print: screen(12) }], 0), []);
  assert.deepEqual(st.check([{ id: 's1', working: true, print: screen(450) }], O.STUCK_MS / 2), []);
  assert.deepEqual(st.check([{ id: 's1', working: true, print: screen(900) }], O.STUCK_MS), ['s1']);
  assert.equal(st.still('s1', O.STUCK_MS), O.STUCK_MS);
  assert.deepEqual(st.check([{ id: 's1', working: true, print: screen(1800) }], O.STUCK_MS * 2), [], 'reported once');
  assert.deepEqual(st.check([{ id: 's1', working: true, print: 'Done with step two' }], O.STUCK_MS * 2), [], 'progress starts over');
  assert.deepEqual(st.check([{ id: 's1', working: false, print: '' }], O.STUCK_MS * 4), []);
  assert.equal(st.still('s1'), 0, 'not working: forgotten');
});

test('catalog', () => {
  assert.equal(C.parseVersion('2.1.312 (Claude Code)\n'), '2.1.312');
  assert.equal(C.parseVersion('opencode v2.0.25'), '2.0.25');
  assert.equal(C.parseVersion('codex-cli 0.98.0'), '0.98.0');
  assert.equal(C.parseVersion(''), null);
  const ids = C.AGENTS.map(a => a.id);
  assert.equal(new Set(ids).size, ids.length, 'ids unique');
  assert.equal(C.resumeArgs('codex', 'abc-123'), 'codex resume abc-123');
  assert.equal(C.resumeArgs('claude', 'x; rm -rf /'), null, 'session ids are checked');
  assert.equal(C.resumeArgs('aider', 'abc'), null, 'cannot resume');
  assert.deepEqual(C.startArgs('gemini', 'fix it', false), { line: "gemini -i 'fix it'", typeIn: '' });
  assert.deepEqual(C.startArgs('claude', 'say "hi" & it\'s $HOME', true), { line: "claude 'say ''hi'' & it''s $HOME'", typeIn: '' }, 'PowerShell literal');
  assert.deepEqual(C.startArgs('claude', "it's", false), { line: "claude 'it'\\''s'", typeIn: '' });
  assert.deepEqual(C.startArgs('aider', 'fix it'), { line: 'aider', typeIn: 'fix it' });
  assert.equal(C.startArgs('nope', 'x'), null);
  assert.match(C.install(C.agent('claude'), true), /install\.ps1/);
});

test('server judge', () => {
  assert.deepEqual(NA.judge({ command: 'npm test' }), { kind: 'command', destructive: null, safe: true });
  assert.deepEqual(NA.judge({ command: 'git push -f' }), { kind: 'command', destructive: 'force-pushes', safe: false });
  assert.deepEqual(NA.judge({ text: 'Never force push.' }), { kind: 'prompt', destructive: null });
  assert.deepEqual(NA.judge({ tool: 'Read', input: { file_path: 'x' } }), { kind: 'permission', safe: true, destructive: null });
  assert.equal(NA.judge({}), null);
  assert.equal(NA.judge(null), null);
});
