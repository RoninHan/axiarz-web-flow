const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { validatePlan, applyOperations } = require('../modules/codegen/code-operations');

function tempDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'tf-code-ops-')); }

test('局部操作可创建文件并唯一替换代码块', () => {
  const dir = tempDir();
  fs.mkdirSync(path.join(dir, 'public'));
  fs.writeFileSync(path.join(dir, 'public', 'style.css'), '.button { color: red; }\n');
  const result = applyOperations(dir, { summary: '更新按钮', operations: [
    { op: 'replace_block', path: 'public/style.css', anchor: '.button { color: red; }', content: '.button { color: blue; }' },
    { op: 'create_file', path: 'public/theme.css', content: ':root { --primary: blue; }' },
  ] });
  assert.equal(result.operationCount, 2);
  assert.match(fs.readFileSync(path.join(dir, 'public', 'style.css'), 'utf8'), /blue/);
  assert.equal(fs.existsSync(path.join(dir, 'public', 'theme.css')), true);
});

test('重复 anchor 会拒绝整批修改且不覆盖文件', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'a.css'), '.x{}\n.x{}');
  assert.throws(() => applyOperations(dir, { operations: [
    { op: 'replace_block', path: 'a.css', anchor: '.x{}', content: '.y{}' },
  ] }), /不唯一/);
  assert.equal(fs.readFileSync(path.join(dir, 'a.css'), 'utf8'), '.x{}\n.x{}');
});

test('禁止越界和修改 TaskFlow 内部状态', () => {
  assert.throws(() => validatePlan({ operations: [{ op: 'create_file', path: '../escape.js', content: 'x' }] }), /非法/);
  assert.throws(() => validatePlan({ operations: [{ op: 'create_file', path: '.taskflow/state.json', content: 'x' }] }), /受保护/);
});

test('JSON 文件接受模型返回的结构化 content 并序列化写入', () => {
  const dir = tempDir();
  applyOperations(dir, { operations: [
    { op: 'create_file', path: 'package.json', content: { name: 'enterprise-web', scripts: { start: 'node server.js' } } },
  ] });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')), {
    name: 'enterprise-web',
    scripts: { start: 'node server.js' },
  });
});

test('非 JSON 源码仍拒绝非字符串 content', () => {
  assert.throws(() => validatePlan({ operations: [
    { op: 'create_file', path: 'server.js', content: { source: 'module.exports = true' } },
  ] }), /缺少有效的字符串 content/);
});
