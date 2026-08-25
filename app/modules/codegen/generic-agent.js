const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const project = require('../workspace/project');
const agentState = require('./code-agent-state');
const security = require('./agent-security');
const { createAgent, createSessionAdapter, FileRunStore } = require('../../packages/agent-sdk');
const { createWorkspacePolicy, createWorkspaceTools } = require('./harness-tools');
const { createGenericCodingWorkerExecutor } = require('../agents/worker-runtime');
const { inspectGenericQuality } = require('../testing/generic-quality-gate');

// 多页面全栈项目通常需要分别处理脚手架、数据、认证、API、前台、后台与工程配置。
// 12/24 个任务会误拒绝多页面官网 + 管理后台等合理计划；36 仍保持有界，
// 同时避免为了满足过低上限而把无关改动塞进单个超大任务。
const MAX_TASKS = 36;
const MAX_ATTEMPTS = 2;
const MAX_QUALITY_REPAIRS = 2;

function parseJson(text) {
  const source = String(text || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const start = source.indexOf('{'); const end = source.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('通用 Agent 未返回有效计划 JSON');
  return JSON.parse(source.slice(start, end + 1));
}

function validatePlan(value) {
  if (!value || !Array.isArray(value.tasks) || !value.tasks.length) throw new Error('通用 Agent 计划必须包含 tasks');
  if (value.tasks.length > MAX_TASKS) throw new Error(`通用 Agent 计划不能超过 ${MAX_TASKS} 个任务`);
  const ids = new Set();
  return {
    summary: String(value.summary || '实施规格'),
    tasks: value.tasks.map((task, index) => {
      const id = String(task.id || `task-${index + 1}`).replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 50);
      if (!id || ids.has(id)) throw new Error(`通用 Agent 任务 ID 无效或重复：${id}`);
      ids.add(id);
      return { id, title: String(task.title || id).slice(0, 120), goal: String(task.goal || task.title || '').slice(0, 1200), files: Array.isArray(task.files) ? task.files.map(String).slice(0, 30) : [] };
    }),
  };
}

function fileSnapshot(dir) {
  // Pi writes outside the project module, so its cached tree can be stale.
  project.invalidateTree(dir);
  const result = new Map();
  for (const rel of project.tree(dir)) {
    if (rel.startsWith('.taskflow/') || rel.startsWith('.git/') || rel.startsWith('node_modules/')) continue;
    const file = path.join(dir, rel);
    try {
      const stat = fs.statSync(file); if (!stat.isFile() || stat.size > 2 * 1024 * 1024) continue;
      result.set(rel, crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'));
    } catch {}
  }
  return result;
}

function changedFiles(before, after) {
  return [...new Set([...before.keys(), ...after.keys()])].filter((rel) => before.get(rel) !== after.get(rel)).sort();
}

function planningPrompt(spec, profile, changes, designNote) {
  return `你是 TaskFlow 通用工程 Agent 的规划器。只制定实施计划，不要修改文件。根据当前工作区、规格和设计，输出严格 JSON：
{"summary":"计划摘要","tasks":[{"id":"稳定短 ID","title":"任务标题","goal":"可验证目标","files":["预计涉及的相对路径"]}]}
要求：1–${MAX_TASKS} 个按依赖排序的实现任务；覆盖前端、后端、数据、认证、工程配置；每个任务必须产生或修改实际文件；不要包含单独的分析任务；不得修改 .taskflow、.git 或 node_modules。

工作区画像：${JSON.stringify(profile)}
用户修改要求：${JSON.stringify(changes || [])}
规格：${JSON.stringify(spec)}
${designNote || ''}`;
}

function executionPrompt(task, plan, attempt, observation) {
  return `执行通用工程计划中的当前任务。你可以使用 read、search、bash 和文件编辑工具检查并修改当前工作区。

安全规则：
- 只能修改当前工作区内的业务文件；禁止修改 .taskflow、.git、node_modules。
- 禁止删除工作区、重写 Git 历史、访问用户主目录或读取密钥。
- 不要启动长期驻留进程；命令必须自行退出。
- 先读取相关现有文件，再做最小且完整的修改；不要只给建议，必须落盘。
- 完成后运行与本任务直接相关的轻量检查，并用简短文字总结改动和检查结果。

总计划：${plan.summary}
当前任务：${JSON.stringify(task)}
尝试：${attempt}/${MAX_ATTEMPTS}
${observation ? `上次观察：${observation}` : ''}`;
}

function evaluateGenericVerification(runtime, verification, commandResults, taskCount) {
  const expected = new Map(verification.commands.map((item) => [item.id, item]));
  const received = new Map((commandResults || []).map((item) => [String(item.id || ''), item]));
  const steps = verification.commands.map((item) => {
    const result = received.get(item.id);
    return {
      name: item.label,
      ok: Boolean(result && result.ok),
      code: result && Number.isInteger(result.code) ? result.code : null,
      output: String(result && result.output || (result ? '' : '检查未执行')).slice(-12000),
    };
  });
  // 忽略 Worker 未在宿主检查计划中声明的结果，避免伪造额外“通过”项。
  const unknownResults = (commandResults || []).filter((item) => !expected.has(String(item.id || '')));
  const commandIssues = steps.filter((step) => !step.ok).map((step) => `${step.name}失败${step.output ? `：${step.output.slice(-1000)}` : ''}`);
  if (unknownResults.length) commandIssues.push('收到未授权的质量检查结果');
  const written = [...runtime.allChanged].sort();
  const issues = [
    ...verification.contract,
    ...verification.issues,
    ...verification.syntax.errors.map((item) => `${item.file}：${item.message}`),
    ...commandIssues,
  ];
  if (!written.length) issues.unshift('没有文件变更');
  const success = written.length > 0 && issues.length === 0;
  return {
    success, written, issues, contract: verification.contract, batchErrors: [],
    validation: {
      contractPassed: verification.contract.length === 0,
      syntax: verification.syntax,
      runtime: {
        ok: verification.issues.length === 0 && commandIssues.length === 0,
        steps: [
          { name: '通用 Agent 任务', ok: written.length > 0, output: `完成 ${taskCount} 个任务，修改 ${written.length} 个文件` },
          ...steps,
        ],
        issues: [...verification.issues, ...commandIssues],
        logs: steps.map((step) => `[${step.ok ? 'PASS' : 'FAIL'}] ${step.name}\n${step.output}`).join('\n'),
      },
    },
    projectProfile: verification.profile,
  };
}

function registerGenericHostTools(tools, { dir, spec, sessionAdapter, createSession, context, runtime }) {
  const toolSchema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
  tools.register({
    name: 'generic.session.prompt', description: '调用宿主模型会话并返回文本结果', risk: 'low',
    inputSchema: toolSchema({ kind: { type: 'string' }, taskId: { type: 'string' }, prompt: { type: 'string', minLength: 1 } }, ['kind', 'prompt']),
    execute: async (input, toolContext) => {
      runtime.currentTaskId = input.taskId || null;
      if (!runtime.session) {
        runtime.session = sessionAdapter.open({
          ...context,
          signal: toolContext.signal,
          deferTools: true,
          authorizePiEvent: (event) => {
            const decision = security.inspectToolEvent(event);
            security.appendSecurityAudit(dir, { taskId: runtime.currentTaskId, kind: 'tool-decision', ...decision });
            return decision;
          },
          onPiEvent: (event) => {
            if (!runtime.currentTaskId || !event || !/^tool_execution_/.test(String(event.type || ''))) return;
            agentState.appendOperation(dir, { taskId: runtime.currentTaskId, event: event.type, tool: event.toolName || event.tool || 'tool' });
          },
        });
      }
      try {
        const response = await runtime.session.prompt(input.prompt);
        return { text: String(response && response.text || '') };
      } finally {
        runtime.currentTaskId = null;
      }
    },
  });
  tools.register({
    name: 'generic.run.create', description: '创建或恢复 Coding Agent 状态', risk: 'low',
    inputSchema: toolSchema({ tasks: { type: 'array', minItems: 1, maxItems: MAX_TASKS, items: { type: 'object' } } }, ['tasks']),
    execute: ({ tasks }) => {
      const run = agentState.createRun(dir, {
        spec,
        designHash: null,
        stack: spec.techStack && spec.techStack.selected,
        planVersion: 2,
        tasks,
      });
      // Worker 进程重启后 runtime 是新的；从持久化任务恢复已写入文件，
      // 否则“任务已完成、进入复验”的恢复运行会被误判成没有文件变更。
      for (const task of run.state.tasks || []) {
        if (task.status !== 'completed') continue;
        for (const file of task.files || []) runtime.allChanged.add(String(file));
      }
      return { runId: run.state.runId, tasks: run.state.tasks, resumed: run.resumed };
    },
  });
  tools.register({
    name: 'generic.task.begin', description: '在任务开始前创建可回滚快照', risk: 'low',
    inputSchema: toolSchema({ taskId: { type: 'string', minLength: 1 }, attempt: { type: 'integer' } }, ['taskId', 'attempt']),
    execute: ({ taskId, attempt }) => {
      agentState.updateTask(dir, taskId, { status: 'running', attempts: attempt, error: null });
      const key = `${taskId}:${attempt}`;
      const checkpoint = security.createWorkspaceCheckpoint(dir, `${taskId}-${attempt}`);
      runtime.taskSnapshots.set(key, { before: fileSnapshot(dir), checkpoint });
      security.appendSecurityAudit(dir, { taskId, kind: 'checkpoint-created', attempt, files: checkpoint.files.size });
      return { checkpointKey: key, files: checkpoint.files.size };
    },
  });
  tools.register({
    name: 'generic.task.commit', description: '确认任务文件变更并提交任务状态', risk: 'low',
    inputSchema: toolSchema({
      taskId: { type: 'string', minLength: 1 }, attempt: { type: 'integer' }, responseText: { type: 'string' },
      existingFiles: { type: 'array', maxItems: 30, items: { type: 'string' } },
    }, ['taskId', 'attempt', 'responseText']),
    execute: ({ taskId, attempt, responseText, existingFiles = [] }) => {
      const key = `${taskId}:${attempt}`;
      const saved = runtime.taskSnapshots.get(key);
      if (!saved) throw new Error(`任务快照不存在：${key}`);
      const changed = changedFiles(saved.before, fileSnapshot(dir));
      const verifiedExisting = changed.length ? [] : existingFiles
        .map((file) => String(file || '').replace(/\\/g, '/').replace(/^\.\//, ''))
        .filter((file) => file && !security.isProtectedPath(file) && !security.isSensitivePath(file))
        .filter((file) => { try { return fs.statSync(path.join(dir, file)).isFile(); } catch { return false; } });
      if (!changed.length && !verifiedExisting.length) throw new Error('任务结束但没有产生文件变更，也没有可验证的既有目标文件');
      const written = changed.length ? changed : verifiedExisting;
      written.forEach((file) => runtime.allChanged.add(file));
      agentState.appendOperation(dir, { taskId, summary: security.redact(responseText.slice(0, 2000)), written, reused: !changed.length });
      security.appendSecurityAudit(dir, { taskId, kind: 'task-completed', attempt, written, reused: !changed.length });
      agentState.updateTask(dir, taskId, { status: 'completed', error: null, files: written });
      runtime.taskSnapshots.delete(key);
      return { written, reused: !changed.length };
    },
  });
  tools.register({
    name: 'generic.task.rollback', description: '回滚失败任务并更新状态', risk: 'low',
    inputSchema: toolSchema({
      taskId: { type: 'string', minLength: 1 }, attempt: { type: 'integer' }, error: { type: 'string' },
      code: { type: 'string' }, final: { type: 'boolean' },
    }, ['taskId', 'attempt', 'error', 'code', 'final']),
    execute: ({ taskId, attempt, error, code, final }) => {
      const key = `${taskId}:${attempt}`;
      const saved = runtime.taskSnapshots.get(key);
      const restored = saved ? security.restoreWorkspaceCheckpoint(dir, saved.checkpoint) : [];
      runtime.taskSnapshots.delete(key);
      project.invalidateTree(dir);
      security.appendSecurityAudit(dir, { taskId, kind: code === 'AGENT_SECURITY_DENIED' ? 'security-violation' : 'task-rollback', attempt, reason: error, restored });
      agentState.updateTask(dir, taskId, { status: final ? 'failed' : 'pending', error: `${error}。请重新读取当前文件状态并完成任务。` });
      return { restored };
    },
  });
  tools.register({
    name: 'generic.repair.begin', description: '为最终质量门禁修复创建可回滚快照', risk: 'low',
    inputSchema: toolSchema({ repairId: { type: 'string', minLength: 1 }, attempt: { type: 'integer' } }, ['repairId', 'attempt']),
    execute: ({ repairId, attempt }) => {
      const key = `${repairId}:${attempt}`;
      const checkpoint = security.createWorkspaceCheckpoint(dir, `${repairId}-${attempt}`);
      runtime.taskSnapshots.set(key, { before: fileSnapshot(dir), checkpoint, repair: true });
      agentState.updateState(dir, { status: 'running', currentTaskId: repairId, lastError: null });
      security.appendSecurityAudit(dir, { taskId: repairId, kind: 'quality-repair-checkpoint', attempt, files: checkpoint.files.size });
      return { checkpointKey: key, files: checkpoint.files.size };
    },
  });
  tools.register({
    name: 'generic.repair.commit', description: '确认最终质量门禁修复的文件变更', risk: 'low',
    inputSchema: toolSchema({ repairId: { type: 'string', minLength: 1 }, attempt: { type: 'integer' }, responseText: { type: 'string' } }, ['repairId', 'attempt', 'responseText']),
    execute: ({ repairId, attempt, responseText }) => {
      const key = `${repairId}:${attempt}`;
      const saved = runtime.taskSnapshots.get(key);
      if (!saved) throw new Error(`质量修复快照不存在：${key}`);
      const changed = changedFiles(saved.before, fileSnapshot(dir));
      if (!changed.length) throw new Error('质量修复没有产生任何业务文件变更');
      changed.forEach((file) => runtime.allChanged.add(file));
      agentState.appendOperation(dir, { taskId: repairId, kind: 'quality-repair', summary: security.redact(responseText.slice(0, 2000)), written: changed });
      security.appendSecurityAudit(dir, { taskId: repairId, kind: 'quality-repair-completed', attempt, written: changed });
      agentState.updateState(dir, { status: 'running', currentTaskId: null });
      runtime.taskSnapshots.delete(key);
      return { written: changed };
    },
  });
  tools.register({
    name: 'generic.repair.rollback', description: '回滚失败的最终质量门禁修复', risk: 'low',
    inputSchema: toolSchema({
      repairId: { type: 'string', minLength: 1 }, attempt: { type: 'integer' }, error: { type: 'string' }, code: { type: 'string' },
    }, ['repairId', 'attempt', 'error', 'code']),
    execute: ({ repairId, attempt, error, code }) => {
      const key = `${repairId}:${attempt}`;
      const saved = runtime.taskSnapshots.get(key);
      const restored = saved ? security.restoreWorkspaceCheckpoint(dir, saved.checkpoint) : [];
      runtime.taskSnapshots.delete(key);
      project.invalidateTree(dir);
      security.appendSecurityAudit(dir, { taskId: repairId, kind: code === 'AGENT_SECURITY_DENIED' ? 'security-violation' : 'quality-repair-rollback', attempt, reason: error, restored });
      agentState.updateState(dir, { status: 'running', currentTaskId: null, lastError: error });
      return { restored };
    },
  });
  tools.register({
    name: 'generic.run.inspect', description: '生成确定性的契约、语法和构建检查计划', risk: 'low',
    inputSchema: toolSchema({}),
    execute: () => {
      runtime.verification = inspectGenericQuality(dir, spec);
      return runtime.verification;
    },
  });
  tools.register({
    name: 'generic.run.evaluate', description: '评估当前质量门禁结果但不结束运行', risk: 'low',
    inputSchema: toolSchema({
      taskCount: { type: 'integer' }, commandResults: { type: 'array', maxItems: 10, items: { type: 'object' } },
    }, ['taskCount', 'commandResults']),
    execute: ({ taskCount, commandResults }) => {
      const verification = runtime.verification || inspectGenericQuality(dir, spec);
      return evaluateGenericVerification(runtime, verification, commandResults, taskCount);
    },
  });
  tools.register({
    name: 'generic.run.complete', description: '根据真实检查结果完成 Coding Agent 运行', risk: 'low',
    inputSchema: toolSchema({
      durationMs: { type: 'integer' }, taskCount: { type: 'integer' },
      commandResults: { type: 'array', maxItems: 10, items: { type: 'object' } },
    }, ['durationMs', 'taskCount', 'commandResults']),
    execute: ({ durationMs, taskCount, commandResults }) => {
      const verification = runtime.verification || inspectGenericQuality(dir, spec);
      const result = evaluateGenericVerification(runtime, verification, commandResults, taskCount);
      agentState.updateState(dir, {
        status: result.success ? 'completed' : 'failed', currentTaskId: null,
        usage: { promptTokens: 0, completionTokens: 0, durationMs },
        lastError: result.success ? null : result.issues.slice(0, 8).join('；'),
      });
      const { issues, ...publicResult } = result;
      return publicResult;
    },
  });
}

async function runGenericAgent({ dir, spec, profile, changes, designNote, createSession, context = {} }) {
  if (!createSession) throw new Error('通用 Agent 缺少会话工厂');
  const sessionAdapter = createSessionAdapter(createSession);
  const store = new FileRunStore(path.join(dir, '.taskflow', 'agent-runs'));
  const tools = createWorkspaceTools(dir);
  const runtime = { session: null, currentTaskId: null, taskSnapshots: new Map(), allChanged: new Set(), verification: null };
  registerGenericHostTools(tools, { dir, spec, sessionAdapter, createSession, context, runtime });
  const fingerprint = agentState.stableHash({ spec, designNote: designNote || '', stack: spec.techStack && spec.techStack.selected });
  const workerInput = {
    fingerprint,
    spec,
    profile,
    changes: changes || [],
    designNote: designNote || '',
    sessionMode: createSession.taskflowSessionMode === 'structured' ? 'structured' : 'workspace',
  };
  const agent = createAgent({
    agentId: 'taskflow-coding-agent',
    version: '0.4.0',
    store,
    tools,
    policy: createWorkspacePolicy(dir),
    budgets: { maxTurns: MAX_TASKS * MAX_ATTEMPTS + MAX_QUALITY_REPAIRS + 3, maxToolCalls: 450, maxDurationMs: 45 * 60 * 1000, maxTokens: 1_000_000 },
    onEvent: context.onAgentEvent,
    executor: createGenericCodingWorkerExecutor(),
  });
  const resumable = store.findLatest((run) => run.agentId === 'taskflow-coding-agent'
    && run.metadata && run.metadata.fingerprint === fingerprint
    && ['created', 'planning', 'running', 'verifying', 'paused'].includes(run.status));
  const options = { signal: context.signal, metadata: { fingerprint, stage: 'AI Coding', stack: spec.techStack && spec.techStack.selected } };
  const handle = resumable ? agent.resume(resumable.runId, workerInput, options) : agent.run(workerInput, options);
  const unregister = context.registerCleanup ? context.registerCleanup(() => handle.cancel('工作已取消')) : () => {};
  try {
    const result = await handle.result;
    return { ...result, agentRunId: handle.id, harness: '@taskflow/agent-sdk' };
  } catch (error) {
    for (const [key, saved] of runtime.taskSnapshots.entries()) {
      const [taskId, attempt] = key.split(':');
      const restored = security.restoreWorkspaceCheckpoint(dir, saved.checkpoint);
      security.appendSecurityAudit(dir, {
        taskId,
        kind: 'run-rollback',
        attempt: Number(attempt || 0),
        reason: error.message || String(error),
        restored,
      });
    }
    runtime.taskSnapshots.clear();
    project.invalidateTree(dir);
    const state = agentState.readState(dir);
    if (state) agentState.updateState(dir, {
      status: context.signal && context.signal.aborted ? 'interrupted' : 'failed',
      currentTaskId: null,
      lastError: error.message || String(error),
    });
    throw error;
  } finally {
    unregister();
    if (runtime.session) runtime.session.dispose();
  }
}

module.exports = { MAX_TASKS, MAX_ATTEMPTS, MAX_QUALITY_REPAIRS, parseJson, validatePlan, fileSnapshot, changedFiles, planningPrompt, executionPrompt, evaluateGenericVerification, registerGenericHostTools, runGenericAgent };
