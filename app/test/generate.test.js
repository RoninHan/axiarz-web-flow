const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { batchesForIssues, engineeringBatches, modelServiceBatches, selectedForRepair, inspectExistingFiles, failedAppendGroups, taskId, FRONTEND_BATCHES } = require('../modules/codegen/generate');

test('增量修復只選擇契約缺失對應的生成批次', () => {
  const stack = { lang: 'fullstack-js', entry: 'server.js' };
  const selected = batchesForIssues([
    '缺數據表 users',
    '缺 API POST /api/auth/login',
    '缺 package.json',
  ], stack);
  assert.deepEqual([...selected].sort(), ['Controller+Route 層', 'Model+Service 層', '工程化', '後端骨架'].sort());
  assert.equal(selected.has('前端 HTML'), false);
});

test('增量修復可精確選擇缺失的前端文件', () => {
  const selected = batchesForIssues(['缺前端 public/app.js'], { lang: 'fullstack-js', entry: 'server.js' });
  assert.deepEqual([...selected], ['前端 JS']);
});

test('CSS 拆为多个小输出任务并按顺序组合到同一文件', () => {
  const css = FRONTEND_BATCHES.filter((batch) => batch.group === '前端 CSS');
  assert.equal(css.length, 4);
  assert.ok(css.every((batch) => batch.append && batch.path === 'public/style.css'));
  assert.ok(css.every((batch) => batch.maxTokens <= 4500));
  assert.deepEqual(css.map((batch) => batch.name), [
    '前端 CSS · 基础与 Token', '前端 CSS · 布局', '前端 CSS · 组件', '前端 CSS · 状态与响应式',
  ]);
});

test('Model 与 Service 按数据表拆分生成', () => {
  const spec = { dataModels: [{ table: 'users' }, { table: 'tickets' }] };
  const batches = modelServiceBatches(spec, { lang: 'node' });
  assert.equal(batches.length, 2);
  assert.match(batches[0].system, /models\/users\.model\.js/);
  assert.match(batches[1].system, /services\/tickets\.service\.js/);
  assert.ok(batches.every((batch) => batch.group === 'Model+Service 層'));
});

test('工程化文件逐文件生成且修复选择支持任务组', () => {
  const batches = engineeringBatches('fullstack-js');
  assert.deepEqual(batches.map((batch) => batch.name), [
    '工程化 · package.json', '工程化 · .env.example', '工程化 · .gitignore',
    '工程化 · schema.sql', '工程化 · seed.js', '工程化 · README.md',
  ]);
  assert.ok(batches.every((batch) => batch.raw && batch.path));
  assert.equal(selectedForRepair(batches[0], new Set(['工程化'])), true);
  assert.equal(selectedForRepair(batches[0], new Set(['前端 CSS'])), false);
});

test('修复任务只读取相关现有文件作为 inspect 上下文', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-inspect-'));
  fs.mkdirSync(path.join(dir, 'public'));
  fs.writeFileSync(path.join(dir, 'public', 'style.css'), '.stable { color: green; }');
  fs.writeFileSync(path.join(dir, 'unrelated.js'), 'secret unrelated content');
  const text = inspectExistingFiles(dir, { path: 'public/style.css' });
  assert.match(text, /stable/);
  assert.doesNotMatch(text, /secret unrelated/);
});

test('Agent 任务 ID 对相同计划稳定', () => {
  const batch = { name: '前端 CSS · 布局' };
  assert.equal(taskId(2, batch), taskId(2, batch));
  assert.notEqual(taskId(2, batch), taskId(3, batch));
});

test('组合 CSS 任一任务失败会标记整组不可提交', () => {
  const groups = failedAppendGroups([{ batch: '前端 CSS · 组件' }], FRONTEND_BATCHES);
  assert.deepEqual([...groups], ['前端 CSS']);
  assert.equal(failedAppendGroups([{ batch: '前端 HTML' }], FRONTEND_BATCHES).size, 0);
});
