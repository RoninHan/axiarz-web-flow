const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const retention = require('../modules/workspace/retention');

test('retention cleanup previews old artifacts, moves to trash and restores them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskflow-retain-')); const old = path.join(dir, '.taskflow', 'test-runs', 'old-run'); fs.mkdirSync(old, { recursive: true }); fs.writeFileSync(path.join(old, 'report.json'), '{}');
  const date = new Date(Date.now() - 40 * 86400000); fs.utimesSync(old, date, date);
  const preview = retention.preview(dir, { days: 30, categories: ['tests'] }); assert.equal(preview.items.length, 1);
  const result = retention.apply(dir, preview.policy, preview.token); assert.equal(result.moved, 1); assert.equal(fs.existsSync(old), false);
  const trash = retention.listTrash(dir); assert.equal(trash.length, 1);
  assert.equal(retention.restore(dir, result.runId).restored, 1); assert.equal(fs.existsSync(old), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('retention never selects current reports or recent artifacts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskflow-retain-safe-')); fs.mkdirSync(path.join(dir, '.taskflow', 'llm-outputs'), { recursive: true }); fs.writeFileSync(path.join(dir, '.taskflow', 'test-report.json'), '{}'); fs.writeFileSync(path.join(dir, '.taskflow', 'llm-outputs', 'recent.txt'), 'x');
  assert.equal(retention.preview(dir, { days: 30, categories: ['llm', 'tests'] }).items.length, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});
