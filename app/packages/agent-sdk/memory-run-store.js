const { AgentError } = require('./errors');
const { safeId } = require('./file-run-store');

function copy(value) {
  return value === undefined ? undefined : structuredClone(value);
}

class MemoryRunStore {
  constructor() {
    this.runs = new Map();
    this.eventLog = new Map();
    this.checkpoints = new Map();
  }

  create(snapshot) {
    const runId = safeId(snapshot && snapshot.runId);
    if (this.runs.has(runId)) throw new AgentError('AGENT_RUN_EXISTS', `Agent 运行已存在：${runId}`);
    this.runs.set(runId, copy(snapshot));
    return copy(snapshot);
  }

  load(runId) { return copy(this.runs.get(safeId(runId)) || null); }

  update(runId, patch) {
    const id = safeId(runId);
    const current = this.runs.get(id);
    if (!current) throw new AgentError('AGENT_RUN_NOT_FOUND', `Agent 运行不存在：${id}`);
    const next = { ...current, ...copy(patch) };
    this.runs.set(id, next);
    return copy(next);
  }

  appendEvent(runId, event) {
    const id = safeId(runId);
    const events = this.eventLog.get(id) || [];
    events.push(copy(event));
    this.eventLog.set(id, events);
  }

  events(runId) { return copy(this.eventLog.get(safeId(runId)) || []); }

  checkpoint(runId, label, data) {
    const id = safeId(runId);
    const name = String(label || 'latest').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) || 'latest';
    const value = { runId: id, label: name, at: new Date().toISOString(), data: copy(data) };
    const byLabel = this.checkpoints.get(id) || new Map();
    byLabel.set(name, value); byLabel.set('latest', value);
    this.checkpoints.set(id, byLabel);
    return copy(value);
  }

  loadCheckpoint(runId, label) {
    const byLabel = this.checkpoints.get(safeId(runId));
    return copy(byLabel && byLabel.get(label ? String(label).replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) : 'latest') || null);
  }

  list() {
    return [...this.runs.values()].map(copy)
      .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)));
  }

  findLatest(predicate = () => true) { return this.list().find(predicate) || null; }
}

module.exports = { MemoryRunStore };
