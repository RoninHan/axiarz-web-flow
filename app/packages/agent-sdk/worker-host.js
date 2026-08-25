const path = require('path');

const modulePath = path.resolve(String(process.argv[2] || ''));
const pending = new Map();
const controller = new AbortController();
let requestSequence = 0;

function serializeError(error) {
  return { name: error && error.name || 'Error', code: error && error.code || 'AGENT_WORKER_FAILED', message: error && error.message || String(error), stack: error && error.stack };
}

function request(action, payload = {}) {
  const id = `worker:${++requestSequence}`;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    process.send({ type: 'context.request', id, action, payload });
  });
}

function createContext(runId, metadata) {
  return {
    runId,
    metadata: metadata || {},
    signal: controller.signal,
    setState: (state, detail) => request('setState', { state, detail }),
    emit: (eventType, payload) => request('emit', { eventType, payload }),
    nextTurn: (label) => request('nextTurn', { label }),
    executeTool: (name, input) => request('executeTool', { name, input }),
    consumeUsage: (usage) => request('consumeUsage', { usage }),
    checkpoint: (data, label) => request('checkpoint', { data, label }),
    loadCheckpoint: (label) => request('loadCheckpoint', { label }),
    throwIfAborted() {
      if (controller.signal.aborted) throw controller.signal.reason || new Error('Agent Worker 已取消');
    },
  };
}

process.on('message', async (message) => {
  if (!message || typeof message !== 'object') return;
  if (message.type === 'context.response') {
    const item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id);
    if (message.error) item.reject(Object.assign(new Error(message.error.message), message.error));
    else item.resolve(message.result);
    return;
  }
  if (message.type === 'cancel') {
    controller.abort(Object.assign(new Error(message.reason || 'Agent Worker 已取消'), { code: 'AGENT_CANCELLED' }));
    return;
  }
  if (message.type !== 'start') return;
  try {
    const workerModule = require(modulePath);
    const execute = typeof workerModule === 'function' ? workerModule : workerModule && workerModule.execute;
    if (typeof execute !== 'function') throw new Error('Worker 模块必须导出 execute(input, context)');
    const result = await execute(message.input, createContext(message.runId, message.metadata));
    process.send({ type: 'result', result });
  } catch (error) {
    process.send({ type: 'error', error: serializeError(error) });
  }
});

process.send({ type: 'ready' });
