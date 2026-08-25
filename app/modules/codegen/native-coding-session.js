const path = require('path');
const project = require('../workspace/project');
const security = require('./agent-security');
const { callLLMWithRecovery, extractJSON, savePrompt } = require('../ai/llm');

const PLAN_SYSTEM = `你是 TaskFlow Coding Agent 的工程规划器。根据用户提供的工作区画像、规格和设计约束输出严格 JSON 计划。只输出 JSON，不要 Markdown 或解释；任务必须小而可验证，并按依赖顺序排列。`;
const OPERATIONS_SYSTEM = `你是 TaskFlow Coding Agent 的执行器。你不能直接访问文件系统，只能根据提供的真实工作区上下文返回结构化修改。
只输出严格 JSON：
{"summary":"本轮完成内容","operations":[{"op":"create_file|replace_file|replace_block|append_block|delete_block","path":"工作区相对路径","anchor":"仅块操作需要，必须唯一","content":"完整内容或替换内容"}],"checks":[{"command":"node|npm|python3|pytest|go|cargo|mvn|gradle|php|composer","args":["参数"]}]}
规则：
- 1–20 个最小且完整的文件操作；现有文件使用 replace_file/replace_block，不得 create_file 覆盖。
- 禁止 .taskflow、.git、node_modules、敏感文件、绝对路径和 ..。
- 不要返回 shell 字符串；checks 必须拆成 command + args，最多 3 项，只运行当前任务可用的轻量检查。
- 不得只给建议；必须生成会让当前任务真实完成的 operations。`;

function relevantWorkspaceContext(dir, prompt, limits = {}) {
  const maxFiles = Math.max(5, Math.min(60, Number(limits.maxFiles || 30)));
  const maxChars = Math.max(10000, Math.min(120000, Number(limits.maxChars || 70000)));
  const taskMatch = String(prompt || '').match(/当前任务：(\{[^\n]+\})/);
  let task = null;
  try { task = taskMatch ? JSON.parse(taskMatch[1]) : null; } catch {}
  const preferred = new Set([
    ...((task && Array.isArray(task.files)) ? task.files : []),
    'package.json', 'pyproject.toml', 'requirements.txt', 'pom.xml', 'build.gradle', 'go.mod', 'Cargo.toml',
    'server.js', 'app.js', 'main.js', 'main.py', 'README.md',
  ]);
  const tree = project.tree(dir).filter((relative) => !security.isProtectedPath(relative) && !security.isSensitivePath(relative));
  const ordered = [...tree].sort((a, b) => {
    const aPreferred = preferred.has(a) || [...preferred].some((item) => item && (a.endsWith(`/${item}`) || a.startsWith(`${path.dirname(item)}/`)));
    const bPreferred = preferred.has(b) || [...preferred].some((item) => item && (b.endsWith(`/${item}`) || b.startsWith(`${path.dirname(item)}/`)));
    return Number(bPreferred) - Number(aPreferred) || a.localeCompare(b);
  });
  const excerpts = []; let used = 0;
  for (const relative of ordered.slice(0, maxFiles)) {
    let content = ''; try { content = project.readFile(dir, relative); } catch { continue; }
    if (content.includes('\0') || content.length > 2 * 1024 * 1024) continue;
    const room = maxChars - used; if (room <= 0) break;
    const excerpt = content.slice(0, Math.min(12000, room)); used += excerpt.length;
    excerpts.push(`--- ${relative}${content.length > excerpt.length ? '（节选）' : ''} ---\n${excerpt}`);
  }
  return `工作区文件树：\n${tree.slice(0, 1000).join('\n') || '（空工作区）'}\n\n相关文件内容：\n${excerpts.join('\n\n') || '（当前没有业务文件）'}`;
}

function normalizeChecks(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 3).map((item) => ({ command: String(item && item.command || ''), args: Array.isArray(item && item.args) ? item.args.map(String).slice(0, 50) : [] })).filter((item) => item.command);
}

class NativeCodingSession {
  constructor(options) {
    this.dir = options.dir;
    this.context = options.context || {};
    this.harness = options.harness;
    this.signal = options.signal || (this.harness && this.harness.signal);
    this.deferTools = options.deferTools === true;
    this.callModel = options.callModel || ((prompt, context) => callLLMWithRecovery(prompt, undefined, context));
    this.promptCount = 0;
    this.disposed = false;
  }

  async prompt(text) {
    if (this.disposed) throw new Error('TaskFlow 原生编码会话已关闭');
    this.promptCount += 1;
    if (this.promptCount === 1) {
      savePrompt(this.context, 'taskflow-agent-plan', PLAN_SYSTEM, text);
      const output = await this.callModel({ system: PLAN_SYSTEM, user: text }, {
        ...this.context, signal: this.signal, operation: 'TaskFlow Agent · 工程规划', responseFormat: 'json', maxTokens: 5000, maxAttempts: 2, timeoutMs: 90000,
      });
      return { text: output };
    }
    const workspace = relevantWorkspaceContext(this.dir, text);
    const user = `${text}\n\n${workspace}`;
    savePrompt(this.context, `taskflow-agent-task-${this.promptCount - 1}`, OPERATIONS_SYSTEM, user);
    const output = await this.callModel({ system: OPERATIONS_SYSTEM, user }, {
      ...this.context, signal: this.signal, operation: `TaskFlow Agent · 工程任务 ${this.promptCount - 1}`, responseFormat: 'json', codeGeneration: true, maxTokens: 16000, maxAttempts: 2, timeoutMs: 180000,
    });
    if (this.deferTools) return { text: output };
    const plan = extractJSON(output);
    const applied = await this.harness.executeTool('workspace.apply_operations', { summary: plan.summary || '', operations: plan.operations });
    const checks = [];
    for (const check of normalizeChecks(plan.checks)) {
      const result = await this.harness.executeTool('workspace.run_command', { ...check, timeoutMs: 120000 });
      checks.push({ ...check, ...result });
      if (!result.ok) {
        const error = new Error(`检查失败：${check.command} ${check.args.join(' ')}\n${String(result.output || '').slice(-4000)}`);
        error.code = 'AGENT_CHECK_FAILED';
        throw error;
      }
    }
    return { text: `${plan.summary || '任务已完成'}；写入 ${applied.written.join('、')}${checks.length ? `；${checks.length} 项检查通过` : ''}` };
  }

  dispose() { this.disposed = true; }
}

function createNativeCodingSessionFactory(dir, options = {}) {
  const factory = (sessionContext = {}) => new NativeCodingSession({
    dir,
    context: { ...(options.context || {}), ...sessionContext },
    harness: sessionContext.harness,
    signal: sessionContext.signal,
    deferTools: sessionContext.deferTools,
    callModel: options.callModel,
  });
  factory.taskflowSessionMode = 'structured';
  return factory;
}

module.exports = { PLAN_SYSTEM, OPERATIONS_SYSTEM, NativeCodingSession, createNativeCodingSessionFactory, relevantWorkspaceContext, normalizeChecks };
