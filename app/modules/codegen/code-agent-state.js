const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const VERSION = 1;
const ROOT = path.join('.taskflow', 'code-agent');

function now() { return new Date().toISOString(); }
function statePath(dir) { return path.join(dir, ROOT, 'state.json'); }
function operationsPath(dir) { return path.join(dir, ROOT, 'operations.jsonl'); }
function stableHash(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value || null)).digest('hex');
}

function readState(dir) {
  try { return JSON.parse(fs.readFileSync(statePath(dir), 'utf8')); } catch { return null; }
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2));
  fs.renameSync(temp, file);
}

function createRun(dir, input = {}) {
  const fingerprint = stableHash({
    spec: input.spec,
    designHash: input.designHash || null,
    stack: input.stack || null,
    planVersion: input.planVersion || 1,
    tasks: Array.isArray(input.tasks) ? input.tasks.map((task) => ({ id: task.id, files: task.files || [] })) : [],
  });
  const previous = readState(dir);
  if (previous && previous.version === VERSION && previous.fingerprint === fingerprint && !['completed', 'invalidated'].includes(previous.status)) {
    const resumed = { ...previous, status: 'running', resumedAt: now(), updatedAt: now() };
    writeJsonAtomic(statePath(dir), resumed);
    return { state: resumed, resumed: true };
  }
  if (previous && (previous.version !== VERSION || previous.fingerprint !== fingerprint)) {
    writeCheckpoint(dir, previous, previous.version !== VERSION ? 'migrated' : 'invalidated');
  }
  const createdAt = now();
  const state = {
    version: VERSION,
    runId: crypto.randomUUID(),
    fingerprint,
    designHash: input.designHash || null,
    status: 'running',
    createdAt,
    updatedAt: createdAt,
    currentTaskId: null,
    tasks: Array.isArray(input.tasks) ? input.tasks.map((task, index) => ({
      id: String(task.id || `task-${index + 1}`),
      title: String(task.title || task.id || `Task ${index + 1}`),
      status: 'pending',
      attempts: 0,
      files: Array.isArray(task.files) ? task.files : [],
      error: null,
    })) : [],
    usage: { promptTokens: 0, completionTokens: 0, durationMs: 0 },
    lastError: null,
  };
  writeJsonAtomic(statePath(dir), state);
  return { state, resumed: false };
}

function updateState(dir, patch) {
  const current = readState(dir);
  if (!current) throw new Error('AI Coding Agent 状态不存在');
  const next = { ...current, ...patch, updatedAt: now() };
  writeJsonAtomic(statePath(dir), next);
  return next;
}

function updateTask(dir, taskId, patch) {
  const current = readState(dir);
  if (!current) throw new Error('AI Coding Agent 状态不存在');
  let found = false;
  const tasks = current.tasks.map((task) => {
    if (task.id !== taskId) return task;
    found = true;
    return { ...task, ...patch };
  });
  if (!found) throw new Error(`未知 Agent 任务: ${taskId}`);
  return updateState(dir, { tasks, currentTaskId: patch.status === 'running' ? taskId : current.currentTaskId });
}

function appendOperation(dir, entry) {
  const state = readState(dir);
  if (!state) throw new Error('AI Coding Agent 状态不存在');
  const file = operationsPath(dir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify({ at: now(), runId: state.runId, ...entry })}\n`);
}

function writeCheckpoint(dir, state = readState(dir), reason = 'manual') {
  if (!state) return null;
  const folder = path.join(dir, ROOT, 'checkpoints');
  fs.mkdirSync(folder, { recursive: true });
  const stamp = now().replace(/[:.]/g, '-');
  const file = path.join(folder, `${stamp}-${reason}.json`);
  writeJsonAtomic(file, { ...state, checkpointReason: reason, checkpointAt: now() });
  return file;
}

module.exports = { VERSION, ROOT, stableHash, readState, createRun, updateState, updateTask, appendOperation, writeCheckpoint };
