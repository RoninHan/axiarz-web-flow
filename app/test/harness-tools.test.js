const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { agentCommandEnv, createWorkspacePolicy, createWorkspaceTools } = require('../modules/codegen/harness-tools');

function tempDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'tf-harness-tools-')); }

test('Harness 工作区工具支持检索、读取和原子写入', async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'app.js'), 'const greeting = "hello";\n');
  const tools = createWorkspaceTools(dir);
  const context = { policy: createWorkspacePolicy(dir), signal: new AbortController().signal };
  const listed = await tools.execute('workspace.list_files', {}, context);
  assert.deepEqual(listed.files, ['app.js']);
  const searched = await tools.execute('workspace.search', { query: 'greeting' }, context);
  assert.equal(searched.results[0].path, 'app.js');
  const changed = await tools.execute('workspace.apply_operations', {
    summary: 'change greeting', operations: [{ op: 'replace_block', path: 'app.js', anchor: 'hello', content: 'hi' }],
  }, context);
  assert.deepEqual(changed.written, ['app.js']);
  assert.match(fs.readFileSync(path.join(dir, 'app.js'), 'utf8'), /hi/);
});

test('Harness 工作区策略拒绝敏感文件和破坏性命令', async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, '.env'), 'SECRET=value');
  const tools = createWorkspaceTools(dir);
  const context = { policy: createWorkspacePolicy(dir), signal: new AbortController().signal };
  await assert.rejects(tools.execute('workspace.read_file', { path: '.env' }, context), (error) => error.code === 'AGENT_POLICY_DENIED');
  await assert.rejects(tools.execute('workspace.run_command', { command: 'rm', args: ['-rf', 'build'] }, context), (error) => error.code === 'AGENT_POLICY_DENIED');
  await assert.rejects(tools.execute('workspace.run_command', { command: 'curl', args: ['https://example.com'] }, context), (error) => error.code === 'AGENT_POLICY_DENIED');
  await assert.rejects(tools.execute('workspace.run_command', { command: 'node', args: ['-e', 'process.exit(0)'] }, context), (error) => error.code === 'AGENT_POLICY_DENIED');
});

test('Harness 允许无凭据环境变量模板并拒绝模板内嵌真实密钥', async () => {
  const dir = tempDir();
  const tools = createWorkspaceTools(dir);
  const context = { policy: createWorkspacePolicy(dir), signal: new AbortController().signal };
  const created = await tools.execute('workspace.apply_operations', {
    summary: 'environment template',
    operations: [{ op: 'create_file', path: '.env.example', content: 'PORT=3000\nJWT_SECRET=change-me\n' }],
  }, context);
  assert.deepEqual(created.written, ['.env.example']);
  assert.match((await tools.execute('workspace.read_file', { path: '.env.example' }, context)).content, /change-me/);
  await assert.rejects(tools.execute('workspace.apply_operations', {
    summary: 'unsafe template',
    operations: [{ op: 'replace_file', path: '.env.example', content: 'OPENAI_API_KEY=sk-abcdefghijklmnop\n' }],
  }, context), (error) => error.code === 'AGENT_POLICY_DENIED' && /真实凭据/.test(error.message));
});

test('Harness 命令工具以无 shell 模式执行并返回结果', async () => {
  const dir = tempDir();
  const tools = createWorkspaceTools(dir);
  const result = await tools.execute('workspace.run_command', { command: 'node', args: ['--version'], timeoutMs: 5000 }, { policy: createWorkspacePolicy(dir), signal: new AbortController().signal });
  assert.equal(result.ok, true);
  assert.match(result.output, /^v\d+/);
});

test('Harness 命令环境不会把宿主密钥传给生成工程', () => {
  const previous = process.env.INTERNAL_CLIENT_SECRET;
  process.env.INTERNAL_CLIENT_SECRET = 'must-not-leak';
  try {
    const env = agentCommandEnv();
    assert.equal(env.INTERNAL_CLIENT_SECRET, undefined);
    assert.equal(env.OPENAI_API_KEY, undefined);
    assert.ok(env.PATH);
  } finally {
    if (previous === undefined) delete process.env.INTERNAL_CLIENT_SECRET;
    else process.env.INTERNAL_CLIENT_SECRET = previous;
  }
});
