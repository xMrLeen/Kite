'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { nextRun, secretsIn } = require('../../lib/team.js');

const at = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi).getTime();

test('routine schedule: daily at a time, today if still ahead, else tomorrow', () => {
  assert.equal(nextRun({ kind: 'daily', at: '09:30' }, at(2026, 11, 11, 8, 0)), at(2026, 11, 11, 9, 30));
  assert.equal(nextRun({ kind: 'daily', at: '09:30' }, at(2026, 11, 11, 9, 30)), at(2026, 11, 12, 9, 30));
});
test('routine schedule: weekdays skip the weekend', () => {
  // Fri 13 Nov 2026 after 18:00 → Mon 16 Nov
  assert.equal(nextRun({ kind: 'weekdays', at: '18:00' }, at(2026, 11, 13, 19, 0)), at(2026, 11, 16, 18, 0));
});
test('routine schedule: interval in hours, bounded', () => {
  assert.equal(nextRun({ kind: 'interval', every: 6 }, 1000), 1000 + 6 * 3600e3);
  assert.equal(nextRun({ kind: 'interval', every: 0 }, 0), 24 * 3600e3); // 0 is not a valid interval → default
  assert.equal(nextRun({ kind: 'interval', every: 0.01 }, 0), 0.25 * 3600e3);
});
test('memory/skills: secrets are found', () => {
  for (const s of ['key sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz012345', 'ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'password: hunter2hunter2', '-----BEGIN RSA PRIVATE KEY-----', 'AKIAIOSFODNN7EXAMPLE', 'token = Zx9Qw3Er7Ty1Ui5Op8As2Df6Gh4Jk0LzXcVbNm']) assert.equal(secretsIn(s).length, 1, s);
});
test('memory/skills: ordinary notes, paths and names are not secrets', () => {
  for (const s of ['- The user prefers pnpm over npm', '- Tests live in C:\\Users\\someone\\Desktop\\__projects\\exampleapp\\test\\unit', '- Deploy target: /home/runner/work/MyProject2/MyProject2/dist/assets', '- getUserMediaPermissionStateForMicrophoneDevice2 is the hook', '- Use the release-notes-editor-for-version-2026 skill']) assert.deepEqual(secretsIn(s), [], s);
});
