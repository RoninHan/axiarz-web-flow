const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const audit = require('../modules/delivery/audit-bundle');

test('audit bundle copies allowlisted evidence and writes integrity index', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskflow-audit-'));
  const root = path.join(dir, '.taskflow'); fs.mkdirSync(path.join(root, 'test-runs', 'run-1'), { recursive: true });
  fs.writeFileSync(path.join(root, 'test-report.json'), JSON.stringify({ ok: true, pass: 3 }));
  fs.writeFileSync(path.join(root, 'review.json'), JSON.stringify({ gate: { ok: true } }));
  fs.writeFileSync(path.join(root, 'test-runs', 'run-1', 'screen.png'), Buffer.from('image'));
  fs.mkdirSync(path.join(root, 'llm-outputs')); fs.writeFileSync(path.join(root, 'llm-outputs', 'secret.txt'), 'secret');
  const preview = audit.preview(dir);
  assert.equal(preview.files.length, 3);
  assert.equal(preview.files.some((item) => item.path.includes('secret')), false);
  const result = audit.create(dir, preview.token);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, result.path, 'index.json'), 'utf8'));
  assert.equal(manifest.files.length, 3);
  assert.ok(manifest.files.every((item) => /^[a-f0-9]{64}$/.test(item.sha256)));
  assert.equal(fs.existsSync(path.join(dir, result.path, 'index.html')), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('audit bundle rejects changed evidence after preview', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskflow-audit-change-')); const root = path.join(dir, '.taskflow'); fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'test-report.json'), '{}'); const preview = audit.preview(dir);
  fs.writeFileSync(path.join(root, 'test-report.json'), '{"ok":true}');
  assert.throws(() => audit.create(dir, preview.token), /已变化/);
  fs.rmSync(dir, { recursive: true, force: true });
});
