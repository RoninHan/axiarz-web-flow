const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadWorkflow, dispatchWorkflow, readEvents } = require('../packages/application/workflow-store');

function projectDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-workflow-'));
  fs.mkdirSync(path.join(dir, '.taskflow'), { recursive: true });
  return dir;
}

test('Workflow Store 從舊 state.json 遷移並原子落盤', () => {
  const dir = projectDir();
  fs.writeFileSync(path.join(dir, '.taskflow', 'state.json'), JSON.stringify({ activeStage: 2, statuses: { 1: 'done', 2: 'review' } }));
  const state = loadWorkflow(dir);
  assert.equal(state.activeStage, 2);
  assert.equal(state.stages[1], 'done');
  assert.ok(fs.existsSync(path.join(dir, '.taskflow', 'workflow.json')));
});

test('Workflow Store 持久化命令並追加事件', () => {
  const dir = projectDir();
  let result = dispatchWorkflow(dir, { type: 'CONFIRM_STAGE', stageId: 1, checksPassed: true }, { now: 't1', id: 'e1', jobId: 'j1' });
  assert.equal(result.state.stages[1], 'done');
  result = dispatchWorkflow(dir, { type: 'BEGIN_STAGE', stageId: 2 }, { now: 't2', id: 'e2', jobId: 'j2' });
  assert.equal(result.state.stages[2], 'running');
  const events = readEvents(dir);
  assert.deepEqual(events.map((e) => e.type), ['workflow.stageConfirmed', 'workflow.stageStarted']);
  assert.deepEqual(events.map((e) => e.revision), [1, 2]);
});
