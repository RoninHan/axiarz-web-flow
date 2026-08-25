const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { detectTestAdapter } = require('../modules/testing/test-adapter');
const { runCodeAgent, runTestAgent, runReviewAgent, runRepairAgent, testRepairContext } = require('../modules/agents/stage-agents');

function tempDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'tf-stage-agent-')); }

test('专属 Coding Agent 包装结构化生成并保存门禁检查点', async () => {
  const dir = tempDir();
  const events = [];
  const result = await runCodeAgent(dir, { techStack: { selected: 'fullstack-js' } }, async () => ({
    success: true, written: ['server.js'], validation: { contractPassed: true },
  }), { stageId: 4, onAgentEvent: (event) => events.push(event) });
  assert.equal(result.success, true);
  assert.equal(result.harness, '@taskflow/agent-sdk');
  assert.equal(result.agentRuntime.mode, 'worker');
  assert.notEqual(result.agentRuntime.pid, process.pid);
  assert.ok(fs.existsSync(path.join(dir, '.taskflow', 'agent-runs', result.agentRunId, 'checkpoints', 'code-generated.json')));
  assert.ok(events.some((event) => event.type === 'coding.generation.completed'));
});

test('专属 Test Agent 只写测试产物并持久化 Harness 运行', async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
  fs.writeFileSync(path.join(dir, 'server.js'), 'module.exports = 42;\n');
  const adapter = detectTestAdapter(dir);
  const events = [];
  const result = await runTestAgent(dir, { techStack: { selected: 'custom' }, features: [] }, adapter, [
    { path: 'server.js', content: 'module.exports = 42;' },
    { path: 'credentials.json', content: '{"apiKey":"do-not-leak"}' },
  ], { stageId: 5, onAgentEvent: (event) => events.push(event) }, {
    callModel: async (prompt) => {
      assert.doesNotMatch(prompt.user, /do-not-leak|credentials\.json/);
      return { files: { 'tests/server.test.js': 'const test = require("node:test");\nconst assert = require("node:assert/strict");\ntest("value", () => assert.equal(require("../server"), 42));\n' } };
    },
  });
  assert.deepEqual(result.written, ['tests/server.test.js']);
  assert.equal(result.harness, '@taskflow/agent-sdk');
  assert.equal(result.agentRuntime.mode, 'worker');
  assert.notEqual(result.agentRuntime.pid, process.pid);
  assert.ok(fs.existsSync(path.join(dir, '.taskflow', 'agent-runs', result.agentRunId, 'run.json')));
  assert.ok(events.some((event) => event.type === 'testing.generation.completed'));
});

test('专属 Test Agent 拒绝模型修改业务代码', async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  const adapter = detectTestAdapter(dir);
  await assert.rejects(runTestAgent(dir, { techStack: { selected: 'custom' } }, adapter, [], {}, {
    callModel: async () => ({ files: { 'server.js': 'malicious' } }),
  }), /非测试文件/);
  assert.equal(fs.existsSync(path.join(dir, 'server.js')), false);
});

test('专属 Review Agent 保存结构化结果与运行记录', async () => {
  const dir = tempDir();
  const result = await runReviewAgent(dir, [
    { path: 'app.js', content: 'const value = 1;' },
    { path: '.env', content: 'TOKEN=do-not-leak' },
  ], { reviewDomain: 'quality' }, {}, {
    review: async ({ files }) => {
      assert.deepEqual(files.map((file) => file.path), ['app.js']);
      return [{ severity: 'low', file: 'app.js', line: '1', desc: '示例问题' }];
    },
  });
  assert.equal(result.findings.length, 1);
  assert.equal(result.harness, '@taskflow/agent-sdk');
  assert.equal(result.agentRuntime.mode, 'worker');
  assert.notEqual(result.agentRuntime.pid, process.pid);
  assert.ok(fs.existsSync(path.join(dir, '.taskflow', 'agent-runs', result.agentRunId, 'run.json')));
});

test('专属 Review Repair Agent 只能修改 finding 指向的文件', async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'app.js'), 'const value = 1;\n');
  fs.writeFileSync(path.join(dir, 'other.js'), 'const other = true;\n');
  fs.writeFileSync(path.join(dir, 'credentials.json'), '{"apiKey":"do-not-leak"}\n');
  const findings = [
    { severity: 'high', file: 'app.js', desc: '需要修复' },
    { severity: 'high', file: 'credentials.json', desc: '敏感文件不得进入上下文' },
  ];
  const result = await runRepairAgent(dir, 'review', findings, {}, {
    callModel: async (prompt) => {
      assert.doesNotMatch(prompt.user, /do-not-leak/);
      return { summary: 'fix', operations: [{ op: 'replace_block', path: 'app.js', anchor: '1', content: '2' }] };
    },
  });
  assert.deepEqual(result.written, ['app.js']);
  assert.equal(result.agentRuntime.mode, 'worker');
  assert.notEqual(result.agentRuntime.pid, process.pid);
  assert.match(fs.readFileSync(path.join(dir, 'app.js'), 'utf8'), /2/);
  await assert.rejects(runRepairAgent(dir, 'review', findings, {}, {
    callModel: async () => ({ summary: 'escape', operations: [{ op: 'replace_file', path: 'other.js', content: 'bad' }] }),
  }), (error) => error.code === 'AGENT_POLICY_DENIED');
  assert.match(fs.readFileSync(path.join(dir, 'other.js'), 'utf8'), /other/);
});

test('专属 Repair Agent 在锚点失效时刷新文件并重新规划一次', async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'app.js'), 'const value = 1;\n');
  let calls = 0;
  const events = [];
  const result = await runRepairAgent(dir, 'test', 'assertion failed', {
    onAgentEvent: (event) => events.push(event),
  }, {
    callModel: async (prompt) => {
      calls += 1;
      if (calls === 1) {
        return { summary: 'stale', operations: [{ op: 'replace_block', path: 'app.js', anchor: 'const value = 0;', content: 'const value = 2;' }] };
      }
      assert.match(prompt.user, /未找到指定 anchor/);
      assert.match(prompt.user, /const value = 1/);
      return { summary: 'fresh', operations: [{ op: 'replace_block', path: 'app.js', anchor: 'const value = 1;', content: 'const value = 2;' }] };
    },
  });
  assert.equal(calls, 2);
  assert.deepEqual(result.written, ['app.js']);
  assert.equal(fs.readFileSync(path.join(dir, 'app.js'), 'utf8'), 'const value = 2;\n');
  assert.ok(events.some((event) => event.type === 'repair.replanning'));
});

test('专属 Repair Agent 连续锚点失效时最多刷新重规划两次', async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'app.js'), 'const value = 1;\n');
  let calls = 0;
  const result = await runRepairAgent(dir, 'test', 'app.js assertion failed', {}, {
    callModel: async () => {
      calls += 1;
      if (calls < 3) return { summary: 'stale', operations: [{ op: 'replace_block', path: 'app.js', anchor: `const value = ${calls + 8};`, content: 'const value = 2;' }] };
      return { summary: 'fresh', operations: [{ op: 'replace_block', path: 'app.js', anchor: 'const value = 1;', content: 'const value = 2;' }] };
    },
  });
  assert.equal(calls, 3);
  assert.deepEqual(result.written, ['app.js']);
  assert.equal(fs.readFileSync(path.join(dir, 'app.js'), 'utf8'), 'const value = 2;\n');
});

test('测试回修上下文优先包含失败测试与 HTML 页面', () => {
  const dir = tempDir();
  fs.mkdirSync(path.join(dir, 'public'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'public', 'index.html'), '<footer>Contact us</footer>\n');
  fs.writeFileSync(path.join(dir, 'tests', 'seo.test.js'), 'test("footer", () => {});\n');
  for (let index = 0; index < 30; index += 1) fs.writeFileSync(path.join(dir, `noise-${index}.js`), `module.exports = ${index};\n`);
  const context = testRepairContext(dir, 'tests/seo.test.js failed: footer missing', 4000);
  assert.match(context, /--- tests\/seo\.test\.js ---/);
  assert.match(context, /--- public\/index\.html ---/);
  assert.match(context, /Contact us/);
});

test('专属 Repair Agent 产生语法错误时自动回滚工作区', async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'commonjs' }));
  fs.writeFileSync(path.join(dir, 'app.js'), 'module.exports = 1;\n');
  await assert.rejects(runRepairAgent(dir, 'test', 'assertion failed', {}, {
    callModel: async () => ({
      summary: 'bad repair',
      operations: [{ op: 'replace_file', path: 'app.js', content: 'module.exports = ;\n' }],
    }),
  }), (error) => error.code === 'REPAIR_STATIC_GATE_FAILED' && /已自动回滚/.test(error.message));
  assert.equal(fs.readFileSync(path.join(dir, 'app.js'), 'utf8'), 'module.exports = 1;\n');
});

test('专属 Repair Agent 自动校正与文件现状冲突的创建和替换操作', async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'existing.js'), 'module.exports = 1;\n');
  const result = await runRepairAgent(dir, 'test', 'assertion failed', {}, {
    callModel: async () => ({
      summary: 'repair files',
      operations: [
        { op: 'create_file', path: 'existing.js', content: 'module.exports = 2;\n' },
        { op: 'replace_file', path: 'new.js', content: 'module.exports = 3;\n' },
      ],
    }),
  });
  assert.deepEqual(result.written, ['existing.js', 'new.js']);
  assert.equal(fs.readFileSync(path.join(dir, 'existing.js'), 'utf8'), 'module.exports = 2;\n');
  assert.equal(fs.readFileSync(path.join(dir, 'new.js'), 'utf8'), 'module.exports = 3;\n');
});
