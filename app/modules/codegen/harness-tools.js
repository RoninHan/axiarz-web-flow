const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { isolatedEnv } = require('../../infrastructure/runner');
const project = require('../workspace/project');
const security = require('./agent-security');
const operations = require('./code-operations');
const { ToolRegistry } = require('../../packages/agent-sdk');

const MAX_READ_CHARS = 300000;
const MAX_SEARCH_RESULTS = 100;
const MAX_COMMAND_OUTPUT = 200000;
const SAFE_COMMANDS = new Set([
  'node', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'deno',
  'python', 'python3', 'pytest', 'go', 'cargo', 'rustc',
  'java', 'javac', 'mvn', 'mvnw', 'gradle', 'gradlew',
  'php', 'composer', 'dotnet',
]);

function agentCommandEnv() {
  const env = isolatedEnv();
  for (const key of Object.keys(env)) {
    if (/(?:API[_-]?KEY|ACCESS[_-]?TOKEN|AUTH[_-]?TOKEN|PASSWORD|PASSWD|PRIVATE[_-]?KEY|CLIENT[_-]?SECRET|CREDENTIAL)/i.test(key)) delete env[key];
  }
  return env;
}

function assertReadablePath(relative) {
  const normalized = operations.normalizePath(relative);
  if (security.isProtectedPath(normalized)) throw Object.assign(new Error(`禁止访问受保护文件：${normalized}`), { code: 'AGENT_SECURITY_DENIED' });
  if (security.isSensitivePath(normalized)) throw Object.assign(new Error(`禁止读取敏感文件：${normalized}`), { code: 'AGENT_SECURITY_DENIED' });
  return normalized;
}

function createWorkspacePolicy(dir, options = {}) {
  return async ({ tool, input }) => {
    let decision = { allowed: true, risk: tool.risk || 'low', reason: '工作区内受控操作' };
    if (tool.name === 'workspace.run_command') {
      const command = [input.command, ...(input.args || [])].join(' ');
      decision = security.classifyCommand(command);
      const executable = path.basename(String(input.command || '')).toLowerCase();
      if (!SAFE_COMMANDS.has(executable)) decision = { allowed: false, risk: 'blocked', reason: `命令不在 Harness 允许列表：${executable || '空命令'}` };
      const args = Array.isArray(input.args) ? input.args.map(String) : [];
      if (/^(?:node|python|python3)$/i.test(executable) && args.some((arg) => /^(?:-e|--eval|-p|--print|-c)$/.test(arg))) {
        decision = { allowed: false, risk: 'blocked', reason: '禁止解释器执行内联代码；请运行工作区内的脚本或静态检查' };
      }
      if (options.allowCommands === false) decision = { allowed: false, risk: 'blocked', reason: '当前 Agent 阶段不允许执行命令' };
    }
    const candidatePaths = [];
    if (input && input.path) candidatePaths.push(input.path);
    for (const operation of input && input.operations || []) if (operation.path) candidatePaths.push(operation.path);
    for (const relative of candidatePaths) {
      try { assertReadablePath(relative); }
      catch (error) { decision = { allowed: false, risk: 'blocked', reason: error.message }; break; }
    }
    if (decision.allowed !== false && tool.name === 'workspace.apply_operations') {
      for (const operation of input && input.operations || []) {
        if (!security.isEnvTemplatePath(operation.path)) continue;
        if (security.containsCredentialMaterial(operation.content)) {
          decision = { allowed: false, risk: 'blocked', reason: `环境变量示例包含疑似真实凭据：${operation.path}` };
          break;
        }
      }
    }
    if (decision.allowed !== false && tool.name === 'workspace.apply_operations' && typeof options.allowWritePath === 'function') {
      for (const operation of input && input.operations || []) {
        const relative = String(operation.path || '').replace(/\\/g, '/').replace(/^\.\//, '');
        if (!options.allowWritePath(relative, operation)) {
          decision = { allowed: false, risk: 'blocked', reason: `当前 Agent 无权修改：${relative}` };
          break;
        }
      }
    }
    security.appendSecurityAudit(dir, { kind: 'harness-tool-decision', tool: tool.name, allowed: decision.allowed !== false, risk: decision.risk, reason: decision.reason });
    return decision;
  };
}

function runCommand(dir, input, context) {
  const command = String(input.command || '').trim();
  const args = Array.isArray(input.args) ? input.args.map(String) : [];
  const timeoutMs = Math.max(1000, Math.min(300000, Number(input.timeoutMs || 120000)));
  return new Promise((resolve, reject) => {
    let output = ''; let settled = false;
    const child = spawn(command, args, { cwd: dir, shell: false, env: agentCommandEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    const append = (chunk) => { if (output.length < MAX_COMMAND_OUTPUT) output += chunk.toString().slice(0, MAX_COMMAND_OUTPUT - output.length); };
    child.stdout.on('data', append); child.stderr.on('data', append);
    const finish = (error, result) => {
      if (settled) return; settled = true; clearTimeout(timer);
      if (context.signal) context.signal.removeEventListener('abort', abort);
      if (error) reject(error); else resolve(result);
    };
    const abort = () => { try { child.kill('SIGTERM'); } catch {} finish(context.signal.reason || new Error('命令已取消')); };
    const timer = setTimeout(() => { try { child.kill('SIGTERM'); } catch {} finish(Object.assign(new Error(`命令执行超时：${timeoutMs}ms`), { code: 'AGENT_TOOL_TIMEOUT' })); }, timeoutMs);
    if (context.signal) {
      if (context.signal.aborted) return abort();
      context.signal.addEventListener('abort', abort, { once: true });
    }
    child.on('error', (error) => finish(error));
    // close 等待 stdout/stderr 排空，避免进程退出时丢失最后一段构建错误。
    child.on('close', (code, signal) => finish(null, { ok: code === 0, code, signal, output: security.redact(output), truncated: output.length >= MAX_COMMAND_OUTPUT }));
  });
}

function createWorkspaceTools(dir) {
  return new ToolRegistry([
    {
      name: 'workspace.list_files', description: '列出工作区业务文件', risk: 'low',
      inputSchema: { type: 'object', properties: { limit: { type: 'integer' } }, additionalProperties: false },
      execute: ({ limit = 500 }) => ({ files: project.tree(dir).filter((item) => !security.isProtectedPath(item) && !security.isSensitivePath(item)).slice(0, Math.max(1, Math.min(2000, limit))) }),
    },
    {
      name: 'workspace.read_file', description: '读取工作区内的单个非敏感文本文件', risk: 'low',
      inputSchema: { type: 'object', required: ['path'], properties: { path: { type: 'string', minLength: 1 }, maxChars: { type: 'integer' } }, additionalProperties: false },
      execute: ({ path: relative, maxChars = MAX_READ_CHARS }) => {
        const safe = assertReadablePath(relative);
        const content = project.readFile(dir, safe);
        const limit = Math.max(1, Math.min(MAX_READ_CHARS, maxChars));
        return { path: safe, content: content.slice(0, limit), truncated: content.length > limit };
      },
    },
    {
      name: 'workspace.search', description: '在工作区文本文件中搜索字符串或正则表达式', risk: 'low',
      inputSchema: { type: 'object', required: ['query'], properties: { query: { type: 'string', minLength: 1, maxLength: 500 }, regex: { type: 'boolean' }, caseSensitive: { type: 'boolean' } }, additionalProperties: false },
      execute: ({ query, regex = false, caseSensitive = false }) => {
        const matcher = regex ? new RegExp(query, caseSensitive ? 'g' : 'gi') : null;
        const needle = caseSensitive ? query : query.toLowerCase();
        const results = [];
        for (const relative of project.tree(dir)) {
          if (results.length >= MAX_SEARCH_RESULTS || security.isProtectedPath(relative) || security.isSensitivePath(relative)) continue;
          let content = ''; try { content = project.readFile(dir, relative); } catch { continue; }
          if (content.length > 2 * 1024 * 1024 || content.includes('\0')) continue;
          content.split('\n').forEach((line, index) => {
            if (results.length >= MAX_SEARCH_RESULTS) return;
            const matched = matcher ? (matcher.lastIndex = 0, matcher.test(line)) : (caseSensitive ? line : line.toLowerCase()).includes(needle);
            if (matched) results.push({ path: relative, line: index + 1, text: line.slice(0, 500) });
          });
        }
        return { results, truncated: results.length >= MAX_SEARCH_RESULTS };
      },
    },
    {
      name: 'workspace.apply_operations', description: '以原子方式应用结构化文件修改', risk: 'medium',
      inputSchema: { type: 'object', required: ['operations'], properties: { summary: { type: 'string' }, operations: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'object' } } }, additionalProperties: false },
      execute: (input) => { const result = operations.applyOperations(dir, input); project.invalidateTree(dir); return result; },
    },
    {
      name: 'workspace.run_command', description: '在工作区内执行无 shell 的有限时命令', risk: 'medium',
      inputSchema: { type: 'object', required: ['command'], properties: { command: { type: 'string', minLength: 1, maxLength: 200 }, args: { type: 'array', maxItems: 100, items: { type: 'string', maxLength: 2000 } }, timeoutMs: { type: 'integer' } }, additionalProperties: false },
      execute: (input, context) => runCommand(dir, input, context),
    },
  ]);
}

module.exports = { MAX_READ_CHARS, MAX_SEARCH_RESULTS, SAFE_COMMANDS, agentCommandEnv, createWorkspacePolicy, createWorkspaceTools, runCommand };
