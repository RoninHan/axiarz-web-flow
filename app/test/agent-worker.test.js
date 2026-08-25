const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createAgent, createWorkerExecutor, ToolRegistry, workerEnvironment } = require('../packages/agent-sdk');

test('Agent Worker 在独立进程执行并通过主进程调用受控工具', async () => {
  const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-worker-fixture-'));
  const modulePath = path.join(fixtureDir, 'worker.js');
  fs.writeFileSync(modulePath, `exports.execute = async (input, context) => {
    await context.setState('running');
    await context.nextTurn('worker turn');
    const result = await context.executeTool('math.add', input);
    await context.checkpoint({ result }, 'worker');
    return { value: result.value, pid: process.pid };
  };\n`);
  const tools = new ToolRegistry([{ name: 'math.add', inputSchema: { type: 'object' }, execute: ({ a, b }) => ({ value: a + b }) }]);
  const agent = createAgent({
    agentId: 'worker-test', tools,
    executor: createWorkerExecutor({ modulePath, trustedRoots: [fixtureDir] }),
  });
  const result = await agent.run({ a: 20, b: 22 }).result;
  assert.equal(result.value, 42);
  assert.notEqual(result.pid, process.pid);
});

test('Agent Worker 拒绝未声明信任根或完整性不匹配的模块', () => {
  const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-worker-trust-'));
  const modulePath = path.join(fixtureDir, 'worker.js');
  fs.writeFileSync(modulePath, 'exports.execute = async () => true;\n');
  assert.throws(() => createWorkerExecutor({ modulePath }), (error) => error.code === 'AGENT_WORKER_TRUST_REQUIRED');
  assert.throws(() => createWorkerExecutor({ modulePath, trustedRoots: [fixtureDir], moduleSha256: '0'.repeat(64) }), (error) => error.code === 'AGENT_WORKER_INTEGRITY_FAILED');
  assert.throws(() => createWorkerExecutor({ modulePath, trustedRoots: [`${path.dirname(fixtureDir)}-outside`] }), (error) => error.code === 'AGENT_WORKER_TRUST_ROOT_INVALID');
});

test('Agent Worker 环境不继承密钥和 Electron 主进程模式', () => {
  const env = workerEnvironment({ PATH: '/bin', OPENAI_API_KEY: 'secret', ELECTRON_RUN_AS_NODE: '0', LANG: 'zh_CN' });
  assert.equal(env.PATH, '/bin');
  assert.equal(env.LANG, 'zh_CN');
  assert.equal(env.OPENAI_API_KEY, undefined);
  assert.equal(env.ELECTRON_RUN_AS_NODE, '1');
});

test('Agent Worker 对无响应任务执行硬超时并终止子进程', async () => {
  const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-worker-timeout-'));
  const modulePath = path.join(fixtureDir, 'worker.js');
  fs.writeFileSync(modulePath, 'exports.execute = async () => new Promise(() => {});\n');
  const agent = createAgent({
    agentId: 'worker-timeout-test',
    executor: createWorkerExecutor({ modulePath, trustedRoots: [fixtureDir], executionTimeoutMs: 120 }),
  });
  await assert.rejects(agent.run({}).result, (error) => error.code === 'AGENT_WORKER_TIMEOUT');
});

test('取消 Agent 会终止无响应 Worker 并保留取消语义', async () => {
  const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-worker-cancel-'));
  const modulePath = path.join(fixtureDir, 'worker.js');
  fs.writeFileSync(modulePath, 'exports.execute = async () => new Promise(() => {});\n');
  const agent = createAgent({
    agentId: 'worker-cancel-test',
    executor: createWorkerExecutor({ modulePath, trustedRoots: [fixtureDir], killTimeoutMs: 100, executionTimeoutMs: 5000 }),
  });
  const handle = agent.run({});
  setTimeout(() => handle.cancel('用户停止阶段'), 40);
  await assert.rejects(handle.result, (error) => error.code === 'AGENT_CANCELLED');
  assert.equal(handle.snapshot().status, 'cancelled');
});
