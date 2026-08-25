const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const state = require('../modules/codegen/code-agent-state');

function tempDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'tf-code-agent-')); }

test('相同输入恢复未完成的 AI Coding Agent 运行', () => {
  const dir = tempDir();
  const input = { spec: { features: [] }, designHash: 'design-1', stack: 'fullstack-js', tasks: [{ id: 'html', title: 'HTML' }] };
  const first = state.createRun(dir, input);
  state.updateTask(dir, 'html', { status: 'running', attempts: 1 });
  const second = state.createRun(dir, input);
  assert.equal(first.resumed, false);
  assert.equal(second.resumed, true);
  assert.equal(second.state.runId, first.state.runId);
  assert.equal(second.state.tasks[0].attempts, 1);
});

test('规格或设计变化会创建新运行并保存旧检查点', () => {
  const dir = tempDir();
  const first = state.createRun(dir, { spec: { name: 'a' }, designHash: 'one' });
  const second = state.createRun(dir, { spec: { name: 'b' }, designHash: 'two' });
  assert.notEqual(second.state.runId, first.state.runId);
  const checkpoints = fs.readdirSync(path.join(dir, '.taskflow', 'code-agent', 'checkpoints'));
  assert.equal(checkpoints.length, 1);
});

test('操作日志记录运行 ID 且采用 JSONL', () => {
  const dir = tempDir();
  const run = state.createRun(dir, { spec: {} });
  state.appendOperation(dir, { taskId: 'css', written: ['public/style.css'] });
  const line = fs.readFileSync(path.join(dir, '.taskflow', 'code-agent', 'operations.jsonl'), 'utf8').trim();
  assert.equal(JSON.parse(line).runId, run.state.runId);
});

test('旧版 Agent 状态迁移前保存检查点', () => {
  const dir = tempDir();
  const folder = path.join(dir, '.taskflow', 'code-agent');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'state.json'), JSON.stringify({ version: 0, runId: 'legacy', fingerprint: 'old', status: 'running', tasks: [] }));
  const next = state.createRun(dir, { spec: { version: 2 }, tasks: [{ id: 'new-task' }] });
  assert.notEqual(next.state.runId, 'legacy');
  const checkpoint = fs.readdirSync(path.join(folder, 'checkpoints'))[0];
  const saved = JSON.parse(fs.readFileSync(path.join(folder, 'checkpoints', checkpoint), 'utf8'));
  assert.equal(saved.runId, 'legacy');
  assert.equal(saved.checkpointReason, 'migrated');
});
