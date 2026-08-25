const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createNativeCodingSessionFactory, relevantWorkspaceContext, normalizeChecks } = require('../modules/codegen/native-coding-session');
const { createWorkspacePolicy, createWorkspaceTools } = require('../modules/codegen/harness-tools');

function tempDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'tf-native-session-')); }

test('原生 Coding Session 规划后通过 Harness 工具写入文件并执行检查', async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'app.js'), 'module.exports = 40;\n');
  const responses = [
    '{"summary":"update","tasks":[{"id":"app","title":"App","goal":"update","files":["app.js"]}]}',
    JSON.stringify({ summary: 'updated', operations: [{ op: 'replace_block', path: 'app.js', anchor: '40', content: '42' }], checks: [{ command: 'node', args: ['--check', 'app.js'] }] }),
  ];
  const calls = [];
  const registry = createWorkspaceTools(dir);
  const signal = new AbortController().signal;
  const harness = {
    signal,
    executeTool: (name, input) => registry.execute(name, input, { signal, policy: createWorkspacePolicy(dir) }),
  };
  const factory = createNativeCodingSessionFactory(dir, { context: { dir }, callModel: async (prompt, context) => { calls.push({ prompt, context }); return responses.shift(); } });
  const session = factory({ harness, signal });
  const plan = await session.prompt('制定计划');
  assert.match(plan.text, /tasks/);
  const result = await session.prompt('当前任务：{"id":"app","title":"App","files":["app.js"]}');
  assert.match(result.text, /1 项检查通过/);
  assert.equal(fs.readFileSync(path.join(dir, 'app.js'), 'utf8'), 'module.exports = 42;\n');
  assert.equal(calls[0].context.operation, 'TaskFlow Agent · 工程规划');
  assert.equal(calls[1].context.operation, 'TaskFlow Agent · 工程任务 1');
  session.dispose();
  await assert.rejects(session.prompt('again'), /已关闭/);
});

test('原生 Coding Session 上下文排除内部状态和敏感文件', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'safe.js'), 'const safe = true;');
  fs.writeFileSync(path.join(dir, '.env'), 'TOKEN=secret');
  fs.mkdirSync(path.join(dir, '.taskflow'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.taskflow', 'state.json'), '{}');
  const context = relevantWorkspaceContext(dir, '当前任务：{"files":["safe.js"]}');
  assert.match(context, /safe\.js/);
  assert.doesNotMatch(context, /TOKEN=secret|\.taskflow\/state/);
  assert.deepEqual(normalizeChecks([{ command: 'node', args: ['--check', 'safe.js'] }, null]), [{ command: 'node', args: ['--check', 'safe.js'] }]);
});
