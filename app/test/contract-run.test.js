const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runWithRetries, saveHistory } = require('../modules/testing/contract-run');

const result = (ok) => ({ scenario: 'authorized', actor: 'member', tenantId: null, method: 'GET', path: '/api/items', durationMs: 5, ok, issues: ok ? [] : ['timeout'] });

test('契約失敗重試後通過會標記 flaky', async () => {
  let calls = 0;
  const report = await runWithRetries(async () => {
    calls++;
    const ok = calls > 1;
    return { pass: ok ? 1 : 0, fail: ok ? 0 : 1, results: [result(ok)] };
  }, 2);
  assert.equal(calls, 2);
  assert.equal(report.attempts, 2);
  assert.equal(report.flaky, 1);
  assert.equal(report.results[0].flaky, true);
});

test('契約持续失败时遵守重试上限', async () => {
  let calls = 0;
  const report = await runWithRetries(async () => {
    calls++;
    return { pass: 0, fail: 1, results: [result(false)] };
  }, 2);
  assert.equal(calls, 3);
  assert.equal(report.attempts, 3);
  assert.equal(report.flaky, 0);
});

test('契約历史原子保存并限制条数', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-contract-history-'));
  saveHistory(dir, { pass: 1, fail: 0, flaky: 0, attempts: 1, results: [result(true)] }, 2);
  const history = saveHistory(dir, { pass: 0, fail: 1, flaky: 0, attempts: 2, results: [result(false)] }, 2);
  saveHistory(dir, { pass: 1, fail: 0, flaky: 1, attempts: 2, results: [result(true)] }, 2);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, '.taskflow', 'http-contract-history.json'), 'utf8'));
  assert.equal(history.length, 2);
  assert.equal(saved.length, 2);
  assert.equal(saved[1].flaky, 1);
});
