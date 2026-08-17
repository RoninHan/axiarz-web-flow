const test = require('node:test');
const assert = require('node:assert/strict');
const { JobManager, JobCancelledError } = require('../packages/application/job-manager');

test('JobManager 建立、完成並輸出可序列化快照', () => {
  const jobs = new JobManager();
  const ctx = jobs.ensure('job-1', { stageId: 4 });
  assert.equal(ctx.signal.aborted, false);
  jobs.finish('job-1');
  assert.deepEqual(jobs.get('job-1').status, 'passed');
  assert.equal('controller' in jobs.get('job-1'), false);
});

test('取消 Job 會觸發 signal 與清理函數', () => {
  const jobs = new JobManager();
  const ctx = jobs.ensure('job-2');
  let cleaned = 0;
  ctx.registerCleanup(() => cleaned++);
  assert.equal(jobs.cancel('job-2'), true);
  assert.equal(ctx.signal.aborted, true);
  assert.equal(cleaned, 1);
  assert.throws(() => jobs.ensure('job-2'), JobCancelledError);
});

test('JobManager 清理已结束历史且不删除运行中工作', () => {
  const jobs = new JobManager({ maxJobs: 10 });
  jobs.ensure('running');
  for (let index = 0; index < 15; index++) {
    jobs.ensure(`done-${index}`);
    jobs.finish(`done-${index}`);
  }
  assert.ok(jobs.jobs.size <= 10);
  assert.equal(jobs.get('running').status, 'running');
});
