const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { AgentError } = require('./errors');

function safeId(value) {
  const id = String(value || '');
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{5,127}$/.test(id)) throw new AgentError('AGENT_RUN_ID_INVALID', `Agent runId 无效：${id}`);
  return id;
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function writeAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(temp, file);
}

class FileRunStore {
  constructor(root) {
    if (!root) throw new AgentError('AGENT_STORE_INVALID', 'FileRunStore 缺少根目录');
    this.root = path.resolve(root);
  }

  folder(runId) { return path.join(this.root, safeId(runId)); }
  stateFile(runId) { return path.join(this.folder(runId), 'run.json'); }
  eventFile(runId) { return path.join(this.folder(runId), 'events.jsonl'); }

  create(snapshot) {
    if (this.load(snapshot.runId)) throw new AgentError('AGENT_RUN_EXISTS', `Agent 运行已存在：${snapshot.runId}`);
    writeAtomic(this.stateFile(snapshot.runId), snapshot);
    return snapshot;
  }

  load(runId) { return readJson(this.stateFile(runId)); }

  update(runId, patch) {
    const current = this.load(runId);
    if (!current) throw new AgentError('AGENT_RUN_NOT_FOUND', `Agent 运行不存在：${runId}`);
    const next = { ...current, ...patch };
    writeAtomic(this.stateFile(runId), next);
    return next;
  }

  appendEvent(runId, event) {
    const file = this.eventFile(runId);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify(event)}\n`, { mode: 0o600 });
  }

  events(runId) {
    try { return fs.readFileSync(this.eventFile(runId), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)); }
    catch { return []; }
  }

  checkpoint(runId, label, data) {
    const name = String(label || 'latest').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) || 'latest';
    const checkpoint = { runId: safeId(runId), label: name, at: new Date().toISOString(), data };
    writeAtomic(path.join(this.folder(runId), 'checkpoints', `${name}.json`), checkpoint);
    writeAtomic(path.join(this.folder(runId), 'checkpoint.json'), checkpoint);
    return checkpoint;
  }

  loadCheckpoint(runId, label) {
    if (!label) return readJson(path.join(this.folder(runId), 'checkpoint.json'));
    const name = String(label).replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80);
    return readJson(path.join(this.folder(runId), 'checkpoints', `${name}.json`));
  }

  list() {
    let entries = [];
    try { entries = fs.readdirSync(this.root, { withFileTypes: true }); } catch { return []; }
    return entries.filter((entry) => entry.isDirectory()).map((entry) => this.load(entry.name)).filter(Boolean)
      .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)));
  }

  findLatest(predicate = () => true) { return this.list().find(predicate) || null; }
}

module.exports = { FileRunStore, safeId, writeAtomic };
