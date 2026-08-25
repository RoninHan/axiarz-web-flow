const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const diagnostics = require('../infrastructure/diagnostics');

test('诊断日志和导出包脱敏密钥、Token 与密码', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-diagnostics-'));
  diagnostics.init(root);
  diagnostics.record('failure', { apiKey: 'sk-secret-value', nested: { password: '123', message: 'Bearer abc.def.ghi' } });
  const bundle = diagnostics.createBundle(null);
  const text = JSON.stringify(bundle);
  assert.doesNotMatch(text, /sk-secret|abc\.def|"123"/);
  assert.match(text, /REDACTED/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('诊断日志超过限制时支持轮转初始化', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-diagnostics-'));
  const dir = path.join(root, 'diagnostics'); fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'main.jsonl'), 'x'.repeat(2 * 1024 * 1024 + 1));
  diagnostics.init(root);
  assert.equal(fs.existsSync(path.join(dir, 'main.previous.jsonl')), true);
  fs.rmSync(root, { recursive: true, force: true });
});
