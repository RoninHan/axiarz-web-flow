const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');

class JobCancelledError extends Error {
  constructor(message = '工作已取消') {
    super(message);
    this.name = 'JobCancelledError';
    this.code = 'JOB_CANCELLED';
  }
}

class JobManager extends EventEmitter {
  constructor(options = {}) {
    super();
    this.jobs = new Map();
    this.maxJobs = Math.max(10, options.maxJobs || 200);
    this.concurrency = Math.max(1, Math.min(8, options.concurrency || 2));
    this.file = options.file || null;
    this.waiters = new Map();
  }

  configure(file, concurrency = this.concurrency) {
    this.file = file;
    this.concurrency = Math.max(1, Math.min(8, concurrency || 2));
    this.jobs.clear();
    if (file && fs.existsSync(file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        for (const item of Array.isArray(parsed.jobs) ? parsed.jobs : []) {
          if (!item || !item.id) continue;
          const status = ['running', 'queued'].includes(item.status) ? 'interrupted' : item.status;
          this.jobs.set(item.id, { ...item, status, finishedAt: item.finishedAt || (status === 'interrupted' ? new Date().toISOString() : undefined), controller: new AbortController(), cleanups: new Set() });
        }
      } catch { /* 损坏队列不会阻止应用启动 */ }
    }
    this.prune(); this.persist();
    return this.list();
  }

  persist() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ version: 1, concurrency: this.concurrency, jobs: this.list() }, null, 2), { mode: 0o600 });
    fs.renameSync(temp, this.file);
  }

  activeCount() { return [...this.jobs.values()].filter((job) => job.status === 'running').length; }

  context(job) {
    return {
      id: job.id,
      signal: job.controller.signal,
      registerCleanup: (fn) => { job.cleanups.add(fn); return () => job.cleanups.delete(fn); },
      throwIfCancelled: () => { if (job.controller.signal.aborted) throw new JobCancelledError(); },
    };
  }

  acquire(id, meta = {}) {
    const existing = this.jobs.get(id);
    if (existing && existing.status === 'running') return Promise.resolve(this.context(existing));
    if (existing && existing.status === 'queued') return new Promise((resolve, reject) => {
      const waiting = this.waiters.get(id) || []; waiting.push({ resolve, reject }); this.waiters.set(id, waiting);
    });
    if (existing && !['running', 'queued'].includes(existing.status)) return Promise.reject(new JobCancelledError(`工作不可执行:${existing.status}`));
    const status = this.activeCount() < this.concurrency ? 'running' : 'queued';
    const job = { id, status, queuedAt: new Date().toISOString(), startedAt: status === 'running' ? new Date().toISOString() : null, controller: new AbortController(), cleanups: new Set(), ...meta };
    this.jobs.set(id, job); this.prune(); this.persist(); this.emit('changed', this.snapshot(job));
    if (status === 'running') return Promise.resolve(this.context(job));
    return new Promise((resolve, reject) => this.waiters.set(id, [{ resolve, reject }]));
  }

  drain() {
    while (this.activeCount() < this.concurrency) {
      const job = [...this.jobs.values()].find((item) => item.status === 'queued');
      if (!job) break;
      job.status = 'running'; job.startedAt = new Date().toISOString();
      const waiting = this.waiters.get(job.id) || []; this.waiters.delete(job.id);
      this.persist(); this.emit('changed', this.snapshot(job));
      for (const item of waiting) item.resolve(this.context(job));
    }
  }

  prune() {
    if (this.jobs.size <= this.maxJobs) return;
    for (const [id, job] of this.jobs) {
      if (this.jobs.size <= this.maxJobs) break;
      if (job.status !== 'running') this.jobs.delete(id);
    }
  }

  ensure(id, meta = {}) {
    if (!id) throw new Error('缺少 jobId');
    let job = this.jobs.get(id);
    if (!job) {
      job = { id, status: 'running', startedAt: new Date().toISOString(), controller: new AbortController(), cleanups: new Set(), ...meta };
      this.jobs.set(id, job);
      this.prune();
      this.emit('changed', this.snapshot(job));
      this.persist();
    }
    if (job.status !== 'running') throw new JobCancelledError(`工作不可執行:${job.status}`);
    return this.context(job);
  }

  cancel(id) {
    const job = this.jobs.get(id);
    if (!job || !['running', 'queued'].includes(job.status)) return false;
    job.status = 'cancelled';
    job.finishedAt = new Date().toISOString();
    job.controller.abort(new JobCancelledError());
    for (const cleanup of job.cleanups) { try { cleanup(); } catch {} }
    job.cleanups.clear();
    const waiting = this.waiters.get(id) || []; this.waiters.delete(id);
    for (const item of waiting) item.reject(new JobCancelledError());
    this.emit('changed', this.snapshot(job));
    this.prune();
    this.persist(); this.drain();
    return true;
  }

  finish(id, status = 'passed') {
    const job = this.jobs.get(id);
    if (!job || job.status !== 'running') return false;
    job.status = status;
    job.finishedAt = new Date().toISOString();
    job.cleanups.clear();
    this.emit('changed', this.snapshot(job));
    this.prune();
    this.persist(); this.drain();
    return true;
  }

  get(id) { return this.snapshot(this.jobs.get(id)); }
  list() { return [...this.jobs.values()].map((job) => this.snapshot(job)); }
  snapshot(job) {
    if (!job) return null;
    const { controller, cleanups, ...data } = job;
    return { ...data };
  }
}

module.exports = { JobManager, JobCancelledError };
