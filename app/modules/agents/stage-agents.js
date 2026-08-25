const fs = require('fs');
const path = require('path');
const project = require('../workspace/project');
const { callLLMWithRecovery, extractJSON, reviewCode: structuredReview, savePrompt } = require('../ai/llm');
const { createAgent, FileRunStore, ToolRegistry } = require('../../packages/agent-sdk');
const { createWorkspacePolicy, createWorkspaceTools } = require('../codegen/harness-tools');
const { isTestArtifact } = require('../testing/test-adapter');
const security = require('../codegen/agent-security');
const { createStageWorkerExecutor } = require('./worker-runtime');
const { staticCheck } = require('../testing/static-check');
const { resolveStack, hasStack } = require('../planning/stacks');

const DEPENDENCY_FILES = new Set(['package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'pyproject.toml', 'requirements.txt', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'composer.json', 'composer.lock', 'go.mod', 'go.sum', 'Cargo.toml', 'Cargo.lock']);

function emitTo(context, event) {
  if (typeof context.onAgentEvent === 'function') context.onAgentEvent(event);
}

async function runStageAgent({ dir, agentId, input, executor, workerKind, context = {}, tools, policy, budgets }) {
  const store = new FileRunStore(path.join(dir, '.taskflow', 'agent-runs'));
  const agent = createAgent({
    agentId, version: '0.2.0', store, tools, policy, budgets,
    onEvent: (event) => emitTo(context, event),
    executor: workerKind ? createStageWorkerExecutor({ executionTimeoutMs: budgets && budgets.maxDurationMs }) : executor,
  });
  const handle = agent.run(workerKind ? { ...input, kind: workerKind } : input, { signal: context.signal, metadata: { stageId: context.stageId || null, jobId: context.jobId || null } });
  const unregister = context.registerCleanup ? context.registerCleanup(() => handle.cancel('阶段工作已取消')) : () => {};
  try {
    const result = await handle.result;
    return { ...result, agentRunId: handle.id, harness: '@taskflow/agent-sdk' };
  } finally { unregister(); }
}

async function runCodeAgent(dir, spec, execute, context = {}) {
  const tools = new ToolRegistry([{
    name: 'stage.code.generate', description: '执行内置技术栈的确定性代码生成流水线', risk: 'medium',
    inputSchema: { type: 'object', properties: { stack: {} }, additionalProperties: false },
    execute: () => execute(),
  }]);
  return runStageAgent({
    dir, agentId: 'taskflow-coding-agent', context, tools, workerKind: 'code',
    input: { stack: spec && spec.techStack && spec.techStack.selected || null },
    budgets: { maxTurns: 4, maxToolCalls: 400, maxDurationMs: 45 * 60 * 1000, maxTokens: 1_000_000 },
  });
}

function sourceText(files, maxChars = 48000) {
  let output = '';
  for (const file of files || []) {
    const next = `--- ${file.path} ---\n${String(file.content || '')}\n\n`;
    if (output.length + next.length > maxChars) break;
    output += next;
  }
  return output;
}

function safeWorkspaceFiles(files) {
  return (files || []).filter((file) => file && file.path
    && !security.isSensitivePath(file.path)
    && !security.isProtectedPath(file.path));
}

function filesToOperations(dir, files) {
  if (!files || typeof files !== 'object' || Array.isArray(files)) throw new Error('测试 Agent 必须返回 files 对象');
  const entries = Object.entries(files);
  if (!entries.length) throw new Error('测试 Agent 返回零文件');
  if (entries.length > 20) throw new Error('测试 Agent 单轮文件数超过 20');
  return entries.map(([relative, content]) => {
    if (typeof content !== 'string' || !content.trim()) throw new Error(`测试文件内容为空：${relative}`);
    const normalized = String(relative).replace(/\\/g, '/').replace(/^\.\//, '');
    return { op: fs.existsSync(path.join(dir, normalized)) ? 'replace_file' : 'create_file', path: normalized, content };
  });
}

async function runTestAgent(dir, spec, adapter, sources, context = {}, options = {}) {
  const safeSources = safeWorkspaceFiles(sources);
  const tools = createWorkspaceTools(dir);
  tools.register({
    name: 'stage.test.generate', description: '调用配置模型生成结构化测试操作', risk: 'medium',
    inputSchema: { type: 'object', required: ['adapterId'], properties: { adapterId: { type: 'string' } }, additionalProperties: false },
    execute: async () => {
      const system = `你是 TaskFlow 专属测试 Agent。根据真实项目代码、规格和测试适配器生成可执行的生产级测试。\n硬性要求：\n- 只输出 JSON：{"files":{"相对路径":"完整文件内容"}}。\n- 文件必须位于适配器测试目录或是必要的测试依赖清单。\n- 覆盖 P0 验收标准、成功/失败路径、认证、权限和边界条件。\n- 数据库测试必须使用每个测试进程独立的临时数据库，且必须在加载应用/数据库模块之前设置数据库路径，禁止并发测试共享生产或开发数据库。\n- 若项目只有登录接口而没有注册接口，测试必须使用项目声明的种子账号；不得虚构无法创建的随机账号。\n- 禁止 skip、only、恒真断言，不得 mock 被测核心逻辑。\n- 不修改业务代码，不执行安装，不输出 Markdown。`;
      const user = `测试适配器：${JSON.stringify({ id: adapter.id, label: adapter.label, language: adapter.language, roots: adapter.roots, run: adapter.run })}\n\n规格：${JSON.stringify(spec)}\n\n真实项目代码：\n${sourceText(safeSources)}`;
      savePrompt(context, 'taskflow-test-agent', system, user);
      const callModel = options.callModel || ((prompt) => callLLMWithRecovery(prompt, undefined, { ...context, operation: 'TaskFlow Test Agent', responseFormat: 'json', maxTokens: 12000, maxAttempts: 2, timeoutMs: 120000 }));
      const raw = await callModel({ system, user });
      const parsed = typeof raw === 'string' ? extractJSON(raw) : raw;
      const operations = filesToOperations(dir, parsed && parsed.files);
      for (const operation of operations) if (!isTestArtifact(adapter, operation.path)) throw new Error(`测试 Agent 试图写入非测试文件：${operation.path}`);
      return { operations };
    },
  });
  const policy = createWorkspacePolicy(dir, { allowCommands: false, allowWritePath: (relative) => isTestArtifact(adapter, relative) });
  return runStageAgent({
    dir, agentId: 'taskflow-test-agent', context, tools, policy, workerKind: 'test',
    input: { adapter: { id: adapter.id, label: adapter.label }, sourceCount: safeSources.length },
    budgets: { maxTurns: 4, maxToolCalls: 24, maxDurationMs: 5 * 60 * 1000, maxTokens: 120000 },
  });
}

async function runReviewAgent(dir, files, spec, context = {}, options = {}) {
  const safeFiles = safeWorkspaceFiles(files);
  const tools = new ToolRegistry([{
    name: 'stage.review.analyze', description: '调用结构化 Review 能力分析安全与质量问题', risk: 'low',
    inputSchema: { type: 'object', required: ['fileCount'], properties: { fileCount: { type: 'integer' } }, additionalProperties: false },
    execute: async () => {
      const review = options.review || structuredReview;
      const findings = await review({ files: safeFiles, spec }, undefined, { ...context, operation: `TaskFlow Review Agent · ${spec && spec.reviewDomain || '代码'}` });
      if (!Array.isArray(findings)) throw new Error('Review Agent 返回格式无效');
      return { findings };
    },
  }]);
  return runStageAgent({
    dir, agentId: 'taskflow-review-agent', context, tools, workerKind: 'review',
    input: { filePaths: safeFiles.map((file) => file.path), fileCount: safeFiles.length },
    budgets: { maxTurns: 3, maxToolCalls: 4, maxDurationMs: 3 * 60 * 1000, maxTokens: 80000 },
  });
}

function repairContext(dir, findings, limit = 42000) {
  const paths = [...new Set((findings || []).map((item) => item && item.file).filter(Boolean))]
    .filter((relative) => !security.isSensitivePath(relative) && !security.isProtectedPath(relative));
  const files = [];
  for (const relative of paths) {
    try { files.push({ path: relative, content: project.readFile(dir, relative) }); } catch {}
  }
  return sourceText(files, limit);
}

function testRepairContext(dir, payload, limit = 60000) {
  const issue = String(payload || '');
  const candidates = project.tree(dir).filter((relative) => /\.(?:[cm]?[jt]sx?|py|java|kt|php|go|rs|html?|css|json|sql|ya?ml)$/i.test(relative));
  const score = (relative) => {
    let value = 0;
    if (issue.includes(relative)) value += 1000;
    if (issue.includes(path.basename(relative))) value += 300;
    if (/^(?:test|tests|spec|__tests__)\//i.test(relative) || /\.(?:test|spec)\./i.test(relative)) value += 180;
    if (/\.html?$/i.test(relative)) value += 160;
    if (/^(?:src|app|public|server|routes|controllers|services|models)\//i.test(relative)) value += 100;
    if (/^(?:package\.json|server\.[cm]?js|src\/app\.[cm]?js)$/i.test(relative)) value += 80;
    return value;
  };
  const prioritized = candidates.map((relative, index) => ({ relative, index, score: score(relative) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ relative }) => relative);
  const files = prioritized.map((relative) => {
    try { return { path: relative, content: project.readFile(dir, relative) }; } catch { return null; }
  });
  return sourceText(safeWorkspaceFiles(files), limit);
}

function reconcileRepairOperations(dir, value) {
  if (!value || !Array.isArray(value.operations)) return value;
  return {
    ...value,
    operations: value.operations.map((operation) => {
      if (!operation || !operation.path) return operation;
      const relative = String(operation.path).replace(/\\/g, '/').replace(/^\.\//, '');
      if (security.isProtectedPath(relative) || security.isSensitivePath(relative)) return operation;
      const exists = fs.existsSync(path.join(dir, relative));
      if (operation.op === 'create_file' && exists) return { ...operation, op: 'replace_file', path: relative };
      if (operation.op === 'replace_file' && !exists) return { ...operation, op: 'create_file', path: relative };
      return { ...operation, path: relative };
    }),
  };
}

async function runRepairAgent(dir, kind, payload, context = {}, options = {}) {
  const findings = kind === 'review' && Array.isArray(payload) ? payload : [];
  const allowed = new Set(findings.map((item) => String(item.file || '').replace(/\\/g, '/'))
    .filter((relative) => relative && !security.isSensitivePath(relative) && !security.isProtectedPath(relative)));
  if (findings.some((item) => item.source === 'dependency' || item.category === 'dependencies')) for (const file of DEPENDENCY_FILES) allowed.add(file);
  const tools = createWorkspaceTools(dir);
  tools.register({
    name: 'stage.repair.generate', description: '调用配置模型生成最小结构化修复操作', risk: 'medium',
    inputSchema: { type: 'object', required: ['repairKind'], properties: { repairKind: { enum: ['test', 'review'] }, observation: { type: 'string', maxLength: 2000 } }, additionalProperties: false },
    execute: async ({ observation = '' }) => {
      const system = `你是 TaskFlow 专属代码修复 Agent。只输出 JSON：{"summary":"摘要","operations":[{"op":"replace_block|replace_file|append_block|create_file|delete_block","path":"相对路径","anchor":"唯一原文片段（需要时）","content":"内容（需要时）"}]}。只做解决问题所需的最小修改，不得修改 .taskflow、.git、node_modules 或敏感文件，不执行命令，不输出 Markdown。`;
      const issue = kind === 'test' ? `测试失败输出：\n${String(payload || '').slice(0, 12000)}` : `Review 问题：\n${JSON.stringify(findings)}`;
      const retryNote = observation ? `\n\n上一版操作反馈：\n${observation}` : '';
      const user = `${issue}${retryNote}\n\n相关真实文件（当前最新版本）：\n${kind === 'review' ? repairContext(dir, findings) : testRepairContext(dir, payload)}`;
      savePrompt(context, `taskflow-${kind}-repair-agent`, system, user);
      const callModel = options.callModel || ((prompt) => callLLMWithRecovery(prompt, undefined, { ...context, operation: `TaskFlow ${kind} Repair Agent`, responseFormat: 'json', maxTokens: 12000, maxAttempts: 2, timeoutMs: 120000 }));
      const raw = await callModel({ system, user });
      const parsed = typeof raw === 'string' ? extractJSON(raw) : raw;
      return reconcileRepairOperations(dir, parsed);
    },
  });
  const policy = createWorkspacePolicy(dir, { allowCommands: false, allowWritePath: (relative) => kind === 'test' || allowed.has(relative) });
  const checkpoint = security.createWorkspaceCheckpoint(dir, `${kind}-repair`);
  try {
    const result = await runStageAgent({
      dir, agentId: kind === 'test' ? 'taskflow-test-repair-agent' : 'taskflow-review-repair-agent', context, tools, policy, workerKind: 'repair',
      input: { repairKind: kind },
      budgets: { maxTurns: 4, maxToolCalls: 20, maxDurationMs: 5 * 60 * 1000, maxTokens: 120000 },
    });
    const spec = project.readSpec(dir) || {};
    const selected = spec.techStack && spec.techStack.selected;
    const stack = hasStack(selected) ? resolveStack(selected) : { lang: 'javascript' };
    const syntax = staticCheck(dir, stack);
    if (!syntax.ok) {
      const error = new Error(`回修产生语法错误：${syntax.errors.map((item) => `${item.file} ${item.message}`).join('；')}`);
      error.code = 'REPAIR_STATIC_GATE_FAILED';
      throw error;
    }
    return { ...result, validation: { ...(result.validation || {}), syntax } };
  } catch (error) {
    const restored = security.restoreWorkspaceCheckpoint(dir, checkpoint);
    project.invalidateTree(dir);
    security.appendSecurityAudit(dir, { kind: 'stage-repair-rollback', repairKind: kind, reason: error && error.message || String(error), restored });
    if (error && error.code === 'REPAIR_STATIC_GATE_FAILED') error.message += `；已自动回滚 ${restored.length} 个文件`;
    throw error;
  }
}

module.exports = { DEPENDENCY_FILES, filesToOperations, safeWorkspaceFiles, repairContext, testRepairContext, reconcileRepairOperations, runStageAgent, runCodeAgent, runTestAgent, runReviewAgent, runRepairAgent };
