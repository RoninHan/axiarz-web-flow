const { fork } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { AgentError } = require('./errors');

function workerEnvironment(source = process.env) {
  const safe = {};
  const allowed = /^(?:PATH|TMPDIR|TEMP|TMP|LANG|LC_ALL|SystemRoot|WINDIR|PATHEXT|ComSpec)$/i;
  for (const [key, value] of Object.entries(source || {})) if (allowed.test(key) && value != null) safe[key] = String(value);
  safe.ELECTRON_RUN_AS_NODE = '1';
  return safe;
}

function reviveError(value) {
  const error = new Error(value && value.message || 'Agent Worker 执行失败');
  if (value && value.name) error.name = value.name;
  if (value && value.code) error.code = value.code;
  if (value && value.stack) error.stack = value.stack;
  return error;
}

function inside(root, candidate) {
  return candidate === root || candidate.startsWith(`${root}${path.sep}`);
}

function verifyWorkerModule(modulePath, trustedRoots, expectedSha256) {
  if (!modulePath) throw new AgentError('AGENT_WORKER_MODULE_NOT_FOUND', 'Worker 模块路径为空');
  let candidate;
  try {
    candidate = fs.realpathSync(path.resolve(String(modulePath)));
    if (!fs.statSync(candidate).isFile()) throw new Error('not a file');
  } catch {
    throw new AgentError('AGENT_WORKER_MODULE_NOT_FOUND', `Worker 模块不存在：${path.resolve(String(modulePath))}`);
  }
  if (!Array.isArray(trustedRoots) || !trustedRoots.length) {
    throw new AgentError('AGENT_WORKER_TRUST_REQUIRED', 'Worker 必须声明至少一个可信模块根目录');
  }
  const roots = trustedRoots.map((root) => {
    try { return fs.realpathSync(path.resolve(String(root))); }
    catch { throw new AgentError('AGENT_WORKER_TRUST_ROOT_INVALID', `Worker 可信根目录不存在：${root}`); }
  });
  if (!roots.some((root) => inside(root, candidate))) {
    throw new AgentError('AGENT_WORKER_UNTRUSTED_MODULE', `Worker 模块不在可信根目录内：${candidate}`);
  }
  if (expectedSha256) {
    const expected = String(expectedSha256).toLowerCase();
    const actual = crypto.createHash('sha256').update(fs.readFileSync(candidate)).digest('hex');
    if (!/^[a-f0-9]{64}$/.test(expected) || !crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(expected))) {
      throw new AgentError('AGENT_WORKER_INTEGRITY_FAILED', `Worker 模块完整性校验失败：${candidate}`);
    }
  }
  return candidate;
}

class WorkerExecutor {
  constructor(options = {}) {
    this.modulePath = verifyWorkerModule(options.modulePath, options.trustedRoots, options.moduleSha256);
    this.hostPath = path.join(__dirname, 'worker-host.js');
    this.killTimeoutMs = Math.max(100, Number(options.killTimeoutMs || 1500));
    this.startupTimeoutMs = Math.max(100, Number(options.startupTimeoutMs || 5000));
    this.executionTimeoutMs = Math.max(100, Number(options.executionTimeoutMs || 30 * 60 * 1000));
  }

  execute(input, context) {
    return new Promise((resolve, reject) => {
      const child = fork(this.hostPath, [this.modulePath], {
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        env: workerEnvironment(),
        serialization: 'advanced',
      });
      let settled = false;
      let killTimer = null;
      let startupTimer = null;
      let executionTimer = null;
      let abortError = null;
      const finish = (error, result) => {
        if (settled) return;
        settled = true;
        if (killTimer) clearTimeout(killTimer);
        if (startupTimer) clearTimeout(startupTimer);
        if (executionTimer) clearTimeout(executionTimer);
        if (context.signal) context.signal.removeEventListener('abort', abort);
        try { child.disconnect(); } catch {}
        try { child.kill(); } catch {}
        if (error) reject(error); else resolve(result);
      };
      const respond = (id, result, error) => {
        if (!child.connected) return;
        child.send({ type: 'context.response', id, result, error: error ? { name: error.name, code: error.code, message: error.message } : null });
      };
      const handleRequest = async (message) => {
        const { action, payload = {} } = message;
        if (action === 'setState') return context.setState(payload.state, payload.detail);
        if (action === 'emit') return context.emit(payload.eventType, payload.payload);
        if (action === 'nextTurn') return context.nextTurn(payload.label);
        if (action === 'executeTool') return context.executeTool(payload.name, payload.input);
        if (action === 'consumeUsage') return context.consumeUsage(payload.usage);
        if (action === 'checkpoint') return context.checkpoint(payload.data, payload.label);
        if (action === 'loadCheckpoint') return context.loadCheckpoint(payload.label);
        throw new AgentError('AGENT_WORKER_ACTION_INVALID', `未知 Worker 上下文操作：${action}`);
      };
      const abort = () => {
        if (settled) return;
        abortError = context.signal && context.signal.reason instanceof Error
          ? context.signal.reason
          : Object.assign(new Error('Agent Worker 已取消'), { code: 'AGENT_CANCELLED' });
        try { if (child.connected) child.send({ type: 'cancel', reason: context.signal.reason && context.signal.reason.message }); } catch {}
        killTimer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, this.killTimeoutMs);
      };
      if (context.signal) {
        if (context.signal.aborted) abort();
        else context.signal.addEventListener('abort', abort, { once: true });
      }
      child.on('message', (message) => {
        if (!message || settled) return;
        if (message.type === 'ready') {
          if (startupTimer) clearTimeout(startupTimer);
          child.send({ type: 'start', runId: context.runId, metadata: context.metadata, input });
        }
        else if (message.type === 'context.request') Promise.resolve(handleRequest(message)).then((result) => respond(message.id, result)).catch((error) => respond(message.id, null, error));
        else if (message.type === 'result') finish(null, message.result);
        else if (message.type === 'error') finish(reviveError(message.error));
      });
      child.on('error', (error) => finish(error));
      child.on('exit', (code, signal) => {
        if (!settled) finish(abortError || Object.assign(new Error(`Agent Worker 意外退出：code=${code} signal=${signal || 'none'}`), { code: 'AGENT_WORKER_EXITED' }));
      });
      startupTimer = setTimeout(() => finish(Object.assign(new Error(`Agent Worker 启动超时：${this.startupTimeoutMs}ms`), { code: 'AGENT_WORKER_START_TIMEOUT' })), this.startupTimeoutMs);
      executionTimer = setTimeout(() => finish(Object.assign(new Error(`Agent Worker 执行超时：${this.executionTimeoutMs}ms`), { code: 'AGENT_WORKER_TIMEOUT' })), this.executionTimeoutMs);
    });
  }
}

function createWorkerExecutor(options) {
  const worker = new WorkerExecutor(options);
  return worker.execute.bind(worker);
}

module.exports = { WorkerExecutor, createWorkerExecutor, workerEnvironment, reviveError, verifyWorkerModule };
