const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseJson, validatePlan, changedFiles, registerGenericHostTools, runGenericAgent } = require('../modules/codegen/generic-agent');
const { createSessionAdapter } = require('../packages/agent-sdk');
const { createWorkspaceTools } = require('../modules/codegen/harness-tools');
const genericWorker = require('../modules/agents/workers/generic-coding-worker');

function tempDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'tf-generic-agent-')); }

test('通用 Agent 计划解析围栏 JSON 并限制重复任务', () => {
  const plan = validatePlan(parseJson('```json\n{"summary":"build","tasks":[{"id":"app","title":"App","goal":"create"}]}\n```'));
  assert.equal(plan.tasks[0].id, 'app');
  assert.throws(() => validatePlan({ tasks: [{ id: 'same' }, { id: 'same' }] }), /重复/);
  assert.equal(validatePlan({ tasks: Array.from({ length: 36 }, (_, index) => ({ id: `task-${index + 1}` })) }).tasks.length, 36);
  assert.equal(genericWorker.validatePlan({ tasks: Array.from({ length: 36 }, (_, index) => ({ id: `task-${index + 1}` })) }).tasks.length, 36);
  assert.throws(() => validatePlan({ tasks: Array.from({ length: 37 }, (_, index) => ({ id: `task-${index + 1}` })) }), /不能超过 36/);
});

test('Worker 可修复模型在 JSON 字符串中返回的未转义换行', () => {
  const parsed = genericWorker.parseJson('{"operations":[{"content":"line 1\nline 2"}]}');
  assert.equal(parsed.operations[0].content, 'line 1\nline 2');
});

test('文件观察只返回新增和变化文件', () => {
  assert.deepEqual(changedFiles(new Map([['a', '1'], ['b', '2']]), new Map([['a', '3'], ['b', '2'], ['c', '4']])), ['a', 'c']);
});

test('恢复运行时重建已完成任务的文件变更清单', async () => {
  const dir = tempDir();
  const spec = { techStack: { selected: 'custom' } };
  const tasks = [{ id: 'app', title: 'App', files: ['app.js'] }];
  const context = {};
  const createSession = () => ({ prompt: async () => ({ text: '' }), dispose() {} });
  const sessionAdapter = createSessionAdapter(createSession);
  const firstRuntime = { session: null, currentTaskId: null, taskSnapshots: new Map(), allChanged: new Set(), verification: null };
  const firstTools = createWorkspaceTools(dir);
  registerGenericHostTools(firstTools, { dir, spec, sessionAdapter, createSession, context, runtime: firstRuntime });
  await firstTools.execute('generic.run.create', { tasks });
  await firstTools.execute('generic.task.begin', { taskId: 'app', attempt: 1 });
  fs.writeFileSync(path.join(dir, 'app.js'), 'module.exports = true;\n');
  await firstTools.execute('generic.task.commit', { taskId: 'app', attempt: 1, responseText: 'created' });

  const resumedRuntime = { session: null, currentTaskId: null, taskSnapshots: new Map(), allChanged: new Set(), verification: null };
  const resumedTools = createWorkspaceTools(dir);
  registerGenericHostTools(resumedTools, { dir, spec, sessionAdapter, createSession, context, runtime: resumedRuntime });
  const resumed = await resumedTools.execute('generic.run.create', { tasks });
  assert.equal(resumed.resumed, true);
  assert.deepEqual([...resumedRuntime.allChanged], ['app.js']);
});

test('通用 Agent 按计划执行任务、记录变更并持久化完成状态', async () => {
  const dir = tempDir();
  const events = [];
  const responses = [
    { text: '{"summary":"create app","tasks":[{"id":"scaffold","title":"Scaffold","goal":"create package","files":["package.json"]}]}' },
    { text: 'created package' },
  ];
  const result = await runGenericAgent({
    dir, spec: { techStack: { selected: 'next' } }, profile: { primary: '尚未识别' }, changes: [], designNote: '',
    context: { onAgentEvent: (event) => events.push(event) },
    createSession: () => ({ prompt: async () => {
      const response = responses.shift();
      if (responses.length === 0) {
        fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"worker-app"}');
        fs.writeFileSync(path.join(dir, 'README.md'), '# Worker App');
        fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\n');
      }
      return response;
    }, dispose() {} }),
  });
  assert.equal(result.success, true);
  assert.equal(result.harness, '@taskflow/agent-sdk');
  assert.equal(result.agentRuntime.mode, 'worker');
  assert.notEqual(result.agentRuntime.pid, process.pid);
  assert.match(result.agentRunId, /^[a-f0-9-]{36}$/);
  assert.deepEqual(result.written, ['.gitignore', 'README.md', 'package.json']);
  const state = JSON.parse(fs.readFileSync(path.join(dir, '.taskflow/code-agent/state.json'), 'utf8'));
  assert.equal(state.status, 'completed');
  assert.equal(state.tasks[0].status, 'completed');
  const harnessState = JSON.parse(fs.readFileSync(path.join(dir, '.taskflow/agent-runs', result.agentRunId, 'run.json'), 'utf8'));
  assert.equal(harnessState.status, 'completed');
  assert.ok(events.some((event) => event.type === 'coding.task.completed'));
});

test('通用 Agent 的结构化会话由 Worker 调用受控工具落盘', async () => {
  const dir = tempDir();
  const responses = [
    { text: '{"summary":"structured","tasks":[{"id":"package","title":"Package","goal":"create","files":["package.json"]}]}' },
    { text: '{"summary":"created","operations":[{"op":"create_file","path":"package.json","content":"{\\"name\\":\\"worker-app\\"}"},{"op":"create_file","path":"README.md","content":"# Worker App"},{"op":"create_file","path":".gitignore","content":"node_modules/\\n"}],"checks":[]}' },
  ];
  const createSession = () => ({ prompt: async () => responses.shift(), dispose() {} });
  createSession.taskflowSessionMode = 'structured';
  const result = await runGenericAgent({
    dir,
    spec: { techStack: { selected: 'custom' } },
    profile: { primary: '新项目' },
    changes: [],
    designNote: '',
    createSession,
  });
  assert.equal(result.success, true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name, 'worker-app');
  assert.deepEqual(result.written, ['.gitignore', 'README.md', 'package.json']);
});

test('通用 Agent 任务失败后回滚不完整文件并由 Worker 重试', async () => {
  const dir = tempDir();
  const events = [];
  let promptCount = 0;
  const createSession = () => ({
    async prompt() {
      promptCount += 1;
      if (promptCount === 1) return { text: '{"summary":"retry","tasks":[{"id":"app","title":"App","goal":"create","files":["app.js"]}]}' };
      if (promptCount === 2) {
        fs.writeFileSync(path.join(dir, 'partial.js'), 'incomplete');
        throw Object.assign(new Error('模拟首次执行失败'), { code: 'MODEL_FAILED' });
      }
      assert.equal(fs.existsSync(path.join(dir, 'partial.js')), false);
      fs.writeFileSync(path.join(dir, 'app.js'), 'module.exports = true;');
      fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"retry-app"}');
      fs.writeFileSync(path.join(dir, 'README.md'), '# Retry App');
      fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\n');
      return { text: 'retry completed' };
    },
    dispose() {},
  });
  const result = await runGenericAgent({
    dir,
    spec: { techStack: { selected: 'custom' } },
    profile: { primary: '新项目' },
    changes: [],
    designNote: '',
    createSession,
    context: { onAgentEvent: (event) => events.push(event) },
  });
  assert.equal(result.success, true);
  assert.equal(fs.existsSync(path.join(dir, 'partial.js')), false);
  assert.equal(fs.existsSync(path.join(dir, 'app.js')), true);
  assert.ok(events.some((event) => event.type === 'coding.task.failed' && event.retrying === true));
  const state = JSON.parse(fs.readFileSync(path.join(dir, '.taskflow/code-agent/state.json'), 'utf8'));
  assert.equal(state.tasks[0].attempts, 2);
});

test('取消或 Worker 中断时宿主恢复尚未提交的任务快照', async () => {
  const dir = tempDir();
  const controller = new AbortController();
  let promptCount = 0;
  const createSession = (sessionContext) => ({
    async prompt() {
      promptCount += 1;
      if (promptCount === 1) return { text: '{"summary":"cancel","tasks":[{"id":"app","title":"App","goal":"create","files":["partial.js"]}]}' };
      fs.writeFileSync(path.join(dir, 'partial.js'), 'unfinished');
      setTimeout(() => controller.abort(new Error('用户取消')), 10);
      return new Promise((resolve, reject) => sessionContext.signal.addEventListener('abort', () => reject(sessionContext.signal.reason), { once: true }));
    },
    dispose() {},
  });
  await assert.rejects(runGenericAgent({
    dir,
    spec: { techStack: { selected: 'custom' } },
    profile: { primary: '新项目' },
    changes: [],
    designNote: '',
    createSession,
    context: { signal: controller.signal },
  }), /取消/);
  assert.equal(fs.existsSync(path.join(dir, 'partial.js')), false);
  const state = JSON.parse(fs.readFileSync(path.join(dir, '.taskflow/code-agent/state.json'), 'utf8'));
  assert.equal(state.status, 'interrupted');
});

test('通用 Agent 的真实质量门禁拒绝语法错误', async () => {
  const dir = tempDir();
  const responses = [
    { text: '{"summary":"broken","tasks":[{"id":"app","title":"App","goal":"create","files":["app.js"]}]}' },
    { text: '{"summary":"broken app","operations":[{"op":"create_file","path":"app.js","content":"const = 1;"},{"op":"create_file","path":"package.json","content":"{\\"name\\":\\"broken-app\\"}"},{"op":"create_file","path":"README.md","content":"# Broken"},{"op":"create_file","path":".gitignore","content":"node_modules/\\n"}],"checks":[]}' },
  ];
  const createSession = () => ({ prompt: async () => responses.shift(), dispose() {} });
  createSession.taskflowSessionMode = 'structured';
  const result = await runGenericAgent({
    dir, spec: { techStack: { selected: 'custom' } }, profile: { primary: '新项目' }, changes: [], designNote: '', createSession,
  });
  assert.equal(result.success, false);
  assert.equal(result.validation.syntax.ok, false);
  assert.match(result.validation.syntax.errors[0].file, /app\.js/);
  const state = JSON.parse(fs.readFileSync(path.join(dir, '.taskflow/code-agent/state.json'), 'utf8'));
  assert.equal(state.status, 'failed');
});

test('通用 Agent 在最终质量门禁失败后自动修复并重新验证', async () => {
  const dir = tempDir();
  const events = [];
  const responses = [
    { text: '{"summary":"repair","tasks":[{"id":"app","title":"App","goal":"create","files":["app.js"]}]}' },
    { text: '{"summary":"broken app","operations":[{"op":"create_file","path":"app.js","content":"const = 1;"},{"op":"create_file","path":"package.json","content":"{\\"name\\":\\"repair-app\\"}"},{"op":"create_file","path":"README.md","content":"# Repair"},{"op":"create_file","path":".gitignore","content":"node_modules/\\n"}],"checks":[]}' },
    { text: '{"summary":"fixed syntax","operations":[{"op":"replace_file","path":"app.js","content":"module.exports = true;\\n"}],"checks":[{"command":"node","args":["--check","app.js"]}]}' },
  ];
  const createSession = () => ({ prompt: async () => responses.shift(), dispose() {} });
  createSession.taskflowSessionMode = 'structured';
  const result = await runGenericAgent({
    dir,
    spec: { techStack: { selected: 'custom' } },
    profile: { primary: '新项目' },
    changes: [],
    designNote: '',
    createSession,
    context: { onAgentEvent: (event) => events.push(event) },
  });
  assert.equal(result.success, true);
  assert.equal(result.qualityRepairs, 1);
  assert.equal(result.validation.syntax.ok, true);
  assert.match(fs.readFileSync(path.join(dir, 'app.js'), 'utf8'), /module\.exports/);
  assert.ok(events.some((event) => event.type === 'coding.quality.repair.started'));
  assert.ok(events.some((event) => event.type === 'coding.quality.repair.completed'));
  const state = JSON.parse(fs.readFileSync(path.join(dir, '.taskflow/code-agent/state.json'), 'utf8'));
  assert.equal(state.status, 'completed');
});

test('模型建议的未授权内联检查不会回滚有效文件并由宿主门禁接管', async () => {
  const dir = tempDir();
  const responses = [
    { text: '{"summary":"safe check","tasks":[{"id":"app","title":"App","goal":"create","files":["app.js"]}]}' },
    { text: '{"summary":"created","operations":[{"op":"create_file","path":"app.js","content":"module.exports = true;\\n"},{"op":"create_file","path":"package.json","content":"{\\"name\\":\\"safe-check-app\\"}"},{"op":"create_file","path":"README.md","content":"# Safe Check"},{"op":"create_file","path":".gitignore","content":"node_modules/\\n"}],"checks":[{"command":"node","args":["-e","process.exit(0)"]}]}' },
  ];
  const createSession = () => ({ prompt: async () => responses.shift(), dispose() {} });
  createSession.taskflowSessionMode = 'structured';
  const result = await runGenericAgent({
    dir, spec: { techStack: { selected: 'custom' } }, profile: { primary: '新项目' }, changes: [], designNote: '', createSession,
  });
  assert.equal(result.success, true);
  assert.equal(fs.existsSync(path.join(dir, 'app.js')), true);
  assert.match(fs.readFileSync(path.join(dir, 'app.js'), 'utf8'), /module\.exports/);
});

test('模型建议的临时失败检查不会回滚有效文件并由最终质量门禁接管', async () => {
  const dir = tempDir();
  const responses = [
    { text: JSON.stringify({ summary: 'plan', tasks: [{ id: 't1', title: 'write', goal: 'write', files: ['index.js'] }] }) },
    { text: JSON.stringify({
      summary: 'write file',
      operations: [
        { op: 'create_file', path: 'index.js', content: "console.log('ok')\n" },
        { op: 'create_file', path: 'package.json', content: '{"name":"diagnostic-check-app"}' },
        { op: 'create_file', path: 'README.md', content: '# Diagnostic Check\n' },
        { op: 'create_file', path: '.gitignore', content: 'node_modules/\n' },
      ],
      checks: [{ command: 'node', args: ['missing-test-file.js'] }],
    }) },
  ];
  const createSession = () => ({ prompt: async () => responses.shift(), dispose() {} });
  createSession.taskflowSessionMode = 'structured';

  const result = await runGenericAgent({
    dir,
    spec: { techStack: { selected: 'custom' } },
    profile: {},
    changes: [],
    createSession,
  });

  assert.equal(result.success, true);
  assert.match(fs.readFileSync(path.join(dir, 'index.js'), 'utf8'), /console\.log/);
});

test('续跑时允许零操作任务复用已经存在的目标文件', async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'index.js'), "console.log('existing')\n");
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"existing-app"}');
  fs.writeFileSync(path.join(dir, 'README.md'), '# Existing\n');
  fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\n');
  const responses = [
    { text: JSON.stringify({ summary: 'plan', tasks: [{ id: 't1', title: 'reuse', goal: 'reuse', files: ['index.js'] }] }) },
    { text: JSON.stringify({ summary: 'already complete', operations: [], checks: [{ command: 'node', args: ['--check', 'index.js'] }] }) },
  ];
  const createSession = () => ({ prompt: async () => responses.shift(), dispose() {} });
  createSession.taskflowSessionMode = 'structured';
  const result = await runGenericAgent({ dir, spec: { techStack: { selected: 'custom' } }, profile: {}, changes: [], createSession });
  assert.equal(result.success, true);
  assert.deepEqual(result.written, ['index.js']);
});

test('新建真实 .env 的结构化操作会安全降级为 .env.example', async () => {
  const dir = tempDir();
  const responses = [
    { text: JSON.stringify({ summary: 'plan', tasks: [{ id: 'env', title: 'env', goal: 'env', files: ['.env.example'] }] }) },
    { text: JSON.stringify({ summary: 'env', operations: [
      { op: 'create_file', path: '.env', content: 'PORT=3000\n' },
      { op: 'create_file', path: 'package.json', content: '{"name":"env-template-app"}' },
      { op: 'create_file', path: 'README.md', content: '# Env Template\n' },
      { op: 'create_file', path: '.gitignore', content: '.env\nnode_modules/\n' },
    ], checks: [] }) },
  ];
  const createSession = () => ({ prompt: async () => responses.shift(), dispose() {} });
  createSession.taskflowSessionMode = 'structured';
  const result = await runGenericAgent({ dir, spec: { techStack: { selected: 'custom' } }, profile: {}, changes: [], createSession });
  assert.equal(result.success, true);
  assert.equal(fs.existsSync(path.join(dir, '.env')), false);
  assert.equal(fs.readFileSync(path.join(dir, '.env.example'), 'utf8'), 'PORT=3000\n');
});

test('通用 Agent 执行 package build 并阻止失败工程进入下一阶段', async () => {
  const dir = tempDir();
  const responses = [
    { text: '{"summary":"build gate","tasks":[{"id":"app","title":"App","goal":"create","files":["package.json"]}]}' },
    { text: '{"summary":"failing build","operations":[{"op":"create_file","path":"package.json","content":"{\\"name\\":\\"build-app\\",\\"scripts\\":{\\"build\\":\\"node build.js\\"}}"},{"op":"create_file","path":"build.js","content":"process.exitCode = 2;"},{"op":"create_file","path":"README.md","content":"# Build"},{"op":"create_file","path":".gitignore","content":"node_modules/\\n"}],"checks":[]}' },
  ];
  const createSession = () => ({ prompt: async () => responses.shift(), dispose() {} });
  createSession.taskflowSessionMode = 'structured';
  const result = await runGenericAgent({
    dir, spec: { techStack: { selected: 'custom' } }, profile: { primary: '新项目' }, changes: [], designNote: '', createSession,
  });
  assert.equal(result.success, false);
  assert.equal(result.validation.runtime.ok, false);
  assert.equal(result.validation.runtime.steps.find((step) => step.name === '前后端构建').ok, false);
  assert.match(result.validation.runtime.issues.join('\n'), /前后端构建失败/);
});
