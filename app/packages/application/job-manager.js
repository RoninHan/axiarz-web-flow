const { EventEmitter } = require('events');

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
    }
    if (job.status !== 'running') throw new JobCancelledError(`工作不可執行:${job.status}`);
    return {
      id,
      signal: job.controller.signal,
      registerCleanup: (fn) => {
        job.cleanups.add(fn);
        return () => job.cleanups.delete(fn);
      },
      throwIfCancelled: () => {
        if (job.controller.signal.aborted) throw new JobCancelledError();
      },
    };
  }

  cancel(id) {
    const job = this.jobs.get(id);
    if (!job || job.status !== 'running') return false;
    job.status = 'cancelled';
    job.finishedAt = new Date().toISOString();
    job.controller.abort(new JobCancelledError());
    for (const cleanup of job.cleanups) { try { cleanup(); } catch {} }
    job.cleanups.clear();
    this.emit('changed', this.snapshot(job));
    this.prune();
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
    return true;
  }

  get(id) { return this.snapshot(this.jobs.get(id)); }
  snapshot(job) {
    if (!job) return null;
    const { controller, cleanups, ...data } = job;
    return { ...data };
  }
}

module.exports = { JobManager, JobCancelledError };
