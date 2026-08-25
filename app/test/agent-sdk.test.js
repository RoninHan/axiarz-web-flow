const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  VERSION, createAgent, FileRunStore, MemoryRunStore, ToolRegistry, AgentBudgetError, AgentCancelledError,
} = require('../packages/agent-sdk');

function tempDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'tf-agent-sdk-')); }

async function collect(stream) {
  const result = [];
  for await (const event of stream) result.push(event);
  return result;
}

test('Agent SDK 执行完整状态机、工具、事件和检查点', async () => {
  const store = new FileRunStore(tempDir());
  const tools = new ToolRegistry([{
    name: 'math.add', description: 'add', inputSchema: {
      type: 'object', required: ['a', 'b'], additionalProperties: false,
      properties: { a: { type: 'number' }, b: { type: 'number' } },
    },
    execute: ({ a, b }) => a + b,
  }]);
  const agent = createAgent({
    agentId: 'sdk-test', store, tools,
    executor: async (input, context) => {
      context.setState('planning'); context.nextTurn('plan');
      context.setState('running');
      const sum = await context.executeTool('math.add', input);
      context.checkpoint({ sum }, 'calculated');
      context.setState('verifying');
      return { sum };
    },
  });
  const handle = agent.run({ a: 2, b: 3 });
  const eventPromise = collect(handle.events);
  assert.deepEqual(await handle.result, { sum: 5 });
  const events = await eventPromise;
  assert.equal(store.load(handle.id).status, 'completed');
  assert.equal(store.loadCheckpoint(handle.id, 'calculated').data.sum, 5);
  assert.ok(events.some((event) => event.type === 'agent.tool.completed'));
  assert.ok(events.some((event) => event.type === 'agent.run.completed'));
  assert.equal(events.every((event, index) => event.sequence === index + 1), true);
});

test('Agent SDK 在工具执行前校验 schema 与授权策略', async () => {
  let executions = 0;
  const tools = new ToolRegistry([{
    name: 'workspace.write', inputSchema: { type: 'object', required: ['path'], properties: { path: { type: 'string' } } },
    execute: () => { executions += 1; },
  }]);
  const agent = createAgent({
    tools,
    policy: ({ input }) => ({ allowed: !input.path.endsWith('.env'), reason: '敏感文件' }),
    executor: async (_, context) => { context.setState('running'); await context.executeTool('workspace.write', { path: '.env' }); },
  });
  await assert.rejects(agent.run({}).result, (error) => error.code === 'AGENT_POLICY_DENIED');
  assert.equal(executions, 0);

  const schemaAgent = createAgent({
    tools,
    executor: async (_, context) => { context.setState('running'); await context.executeTool('workspace.write', {}); },
  });
  await assert.rejects(schemaAgent.run({}).result, (error) => error.code === 'AGENT_TOOL_INPUT_INVALID');
});

test('Agent SDK 强制轮次预算并保留可诊断失败状态', async () => {
  const store = new FileRunStore(tempDir());
  const agent = createAgent({
    store, budgets: { maxTurns: 1 },
    executor: async (_, context) => { context.setState('running'); context.nextTurn('one'); context.nextTurn('two'); },
  });
  const handle = agent.run({});
  await assert.rejects(handle.result, AgentBudgetError);
  const saved = store.load(handle.id);
  assert.equal(saved.status, 'failed');
  assert.equal(saved.error.code, 'AGENT_BUDGET_EXCEEDED');
});

test('Agent SDK 取消运行并关闭事件流', async () => {
  const store = new FileRunStore(tempDir());
  const agent = createAgent({
    store,
    executor: async (_, context) => {
      context.setState('running');
      await new Promise((resolve, reject) => context.signal.addEventListener('abort', () => reject(context.signal.reason), { once: true }));
    },
  });
  const handle = agent.run({});
  assert.equal(handle.cancel(new AgentCancelledError('用户停止')), true);
  await assert.rejects(handle.result, (error) => error.code === 'AGENT_CANCELLED');
  assert.equal(store.load(handle.id).status, 'cancelled');
  const events = await collect(handle.events);
  assert.ok(events.some((event) => event.type === 'agent.run.cancelled'));
});

test('Agent SDK 从持久化的非终态 run 恢复', async () => {
  const store = new FileRunStore(tempDir());
  const runId = 'resume-run-123';
  store.create({
    schemaVersion: 1, runId, agentId: 'resume-agent', agentVersion: '0.1.0', status: 'running', input: { value: 1 },
    metadata: {}, budgets: {}, usage: { turns: 1, toolCalls: 0, tokens: 0, durationMs: 10 }, sequence: 0,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), resumeCount: 0, error: null,
  });
  const agent = createAgent({ agentId: 'resume-agent', store, executor: async (input, context) => { context.setState('running'); return input.value + 1; } });
  const handle = agent.resume(runId);
  assert.equal(await handle.result, 2);
  assert.equal(store.load(runId).resumeCount, 1);
  assert.equal(store.load(runId).status, 'completed');
});

test('Agent SDK 暴露稳定版本并支持无文件系统的 MemoryRunStore', async () => {
  assert.equal(VERSION, '0.2.0');
  const store = new MemoryRunStore();
  const agent = createAgent({
    agentId: 'memory-store-agent', store,
    executor: async (input, context) => {
      context.setState('running');
      context.checkpoint({ value: input.value }, 'memory');
      return { value: input.value + 1 };
    },
  });
  const handle = agent.run({ value: 9 });
  assert.deepEqual(await handle.result, { value: 10 });
  assert.equal(store.load(handle.id).status, 'completed');
  assert.equal(store.loadCheckpoint(handle.id, 'memory').data.value, 9);
  const copy = store.load(handle.id);
  copy.status = 'failed';
  assert.equal(store.load(handle.id).status, 'completed');
});
