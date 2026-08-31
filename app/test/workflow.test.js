const { test } = require('node:test');
const assert = require('node:assert');
const { createWorkflow, migrateLegacyState, applyCommand, WorkflowError } = require('../packages/domain/workflow');

const meta = (n) => ({ now: `2026-08-17T00:00:0${n}.000Z`, eventId: `event-${n}`, jobId: `job-${n}` });

test('Workflow 新建後從需求確認開始', () => {
  const state = createWorkflow('demo', 'now');
  assert.equal(state.activeStage, 1);
  assert.equal(state.stages[1], 'review');
  assert.equal(state.stages[2], 'idle');
});

test('Workflow 按 begin → ready → confirm 推進', () => {
  let state = createWorkflow('demo', 'now');
  ({ state } = applyCommand(state, { type: 'CONFIRM_STAGE', stageId: 1, checksPassed: true }, meta(1)));
  ({ state } = applyCommand(state, { type: 'BEGIN_STAGE', stageId: 2 }, meta(2)));
  assert.equal(state.stages[2], 'running');
  assert.equal(state.attempts[2], 1);
  ({ state } = applyCommand(state, { type: 'STAGE_READY', stageId: 2 }, meta(3)));
  assert.equal(state.stages[2], 'review');
  ({ state } = applyCommand(state, { type: 'CONFIRM_STAGE', stageId: 2, checksPassed: true }, meta(4)));
  assert.equal(state.stages[2], 'done');
  assert.equal(state.revision, 4);
});

test('上游未確認時禁止開始下游', () => {
  const state = createWorkflow('demo', 'now');
  assert.throws(
    () => applyCommand(state, { type: 'BEGIN_STAGE', stageId: 2 }, meta(1)),
    (e) => e instanceof WorkflowError && e.code === 'UPSTREAM_NOT_DONE',
  );
});

test('失敗只能發生在 running 階段', () => {
  const state = createWorkflow('demo', 'now');
  assert.throws(() => applyCommand(state, { type: 'FAIL_STAGE', stageId: 1 }, meta(1)), /不在執行中/);
});

test('AI Coding 未聲明品質門禁通過時不能進入 review', () => {
  let state = createWorkflow('demo', 'now');
  state.stages = { 1: 'done', 2: 'done', 3: 'done', 4: 'running', 5: 'idle', 6: 'idle' };
  assert.throws(
    () => applyCommand(state, { type: 'STAGE_READY', stageId: 4 }, meta(1)),
    (error) => error instanceof WorkflowError && error.code === 'QUALITY_GATE_NOT_PASSED',
  );
  const result = applyCommand(state, { type: 'STAGE_READY', stageId: 4, checksPassed: true }, meta(2));
  assert.equal(result.state.stages[4], 'review');
});

test('AI Test 全部通过后原子完成并允许自动启动 AI Review', () => {
  let state = createWorkflow('demo', 'now');
  state.stages = { 1: 'done', 2: 'done', 3: 'done', 4: 'done', 5: 'running', 6: 'idle' };
  state.currentJob = { id: 'test-job', stageId: 5, attempt: 1, status: 'running' };

  assert.throws(
    () => applyCommand(state, { type: 'COMPLETE_TEST_STAGE', stageId: 5, checksPassed: false }, meta(1)),
    (error) => error instanceof WorkflowError && error.code === 'TEST_GATE_NOT_PASSED',
  );

  const completed = applyCommand(state, { type: 'COMPLETE_TEST_STAGE', stageId: 5, checksPassed: true }, meta(2));
  assert.equal(completed.state.stages[5], 'done');
  assert.equal(completed.state.currentJob.status, 'passed');
  assert.equal(completed.event.type, 'workflow.testStageAutoCompleted');

  const review = applyCommand(completed.state, { type: 'BEGIN_STAGE', stageId: 6 }, meta(3));
  assert.equal(review.state.stages[6], 'running');
  assert.equal(review.state.activeStage, 6);
});

test('AI Review 门禁未通过时不能确认完成', () => {
  const state = createWorkflow('demo', 'now');
  state.stages = { 1: 'done', 2: 'done', 3: 'done', 4: 'done', 5: 'done', 6: 'review' };
  assert.throws(() => applyCommand(state, { type: 'CONFIRM_STAGE', stageId: 6 }, meta(1)), (error) => error instanceof WorkflowError && error.code === 'REVIEW_GATE_NOT_PASSED');
  assert.equal(applyCommand(state, { type: 'CONFIRM_STAGE', stageId: 6, checksPassed: true }, meta(2)).state.stages[6], 'done');
});

test('需求与规格未通过上游质量门禁时不能确认', () => {
  let state = createWorkflow('p', 't0');
  assert.throws(() => applyCommand(state, { type: 'CONFIRM_STAGE', stageId: 1 }, meta(1)), (error) => error instanceof WorkflowError && error.code === 'REQUIREMENT_GATE_NOT_PASSED');
  state = applyCommand(state, { type: 'CONFIRM_STAGE', stageId: 1, checksPassed: true }, meta(2)).state;
  state = applyCommand(state, { type: 'BEGIN_STAGE', stageId: 2 }, meta(3)).state;
  state = applyCommand(state, { type: 'STAGE_READY', stageId: 2 }, meta(4)).state;
  assert.throws(() => applyCommand(state, { type: 'CONFIRM_STAGE', stageId: 2 }, meta(5)), (error) => error instanceof WorkflowError && error.code === 'SPEC_GATE_NOT_PASSED');
  assert.equal(applyCommand(state, { type: 'CONFIRM_STAGE', stageId: 2, checksPassed: true }, meta(6)).state.stages[2], 'done');
});

test('历史 review 被质量诊断否决后降级为 failed', () => {
  let state = createWorkflow('demo', 'now');
  state.stages = { 1: 'done', 2: 'done', 3: 'done', 4: 'review', 5: 'idle', 6: 'idle' };
  state.currentJob = { id: 'old-job', stageId: 4, status: 'passed' };
  const result = applyCommand(state, { type: 'REJECT_STAGE', stageId: 4, error: '契约缺失' }, meta(1));
  assert.equal(result.state.stages[4], 'failed');
  assert.equal(result.state.currentJob.status, 'failed');
  assert.equal(result.event.type, 'workflow.stageRejected');
});

test('重跑遞增 attempt 並級聯失效下游', () => {
  let state = createWorkflow('demo', 'now');
  state.stages = { 1: 'done', 2: 'done', 3: 'done', 4: 'review', 5: 'idle', 6: 'idle' };
  state.attempts = { 2: 1 };
  ({ state } = applyCommand(state, { type: 'BEGIN_STAGE', stageId: 2, rerun: true }, meta(1)));
  assert.equal(state.stages[2], 'running');
  assert.equal(state.stages[3], 'stale');
  assert.equal(state.stages[4], 'stale');
  assert.equal(state.attempts[2], 2);
});

test('退回指定階段並使下游失效', () => {
  let state = createWorkflow('demo', 'now');
  state.stages = { 1: 'done', 2: 'done', 3: 'done', 4: 'review', 5: 'idle', 6: 'idle' };
  ({ state } = applyCommand(state, { type: 'REVERT_TO_STAGE', stageId: 2 }, meta(1)));
  assert.equal(state.activeStage, 2);
  assert.equal(state.stages[2], 'review');
  assert.equal(state.stages[3], 'stale');
  assert.equal(state.stages[4], 'stale');
});

test('恢复时 running 转 interrupted', () => {
  const state = migrateLegacyState('demo', { activeStage: 4, statuses: { 1: 'done', 2: 'done', 3: 'done', 4: 'running' } }, 'now');
  assert.equal(state.stages[4], 'interrupted');
});

test('取消运行中阶段会保留为可重跑的 interrupted', () => {
  let state = createWorkflow('p1', '2026-01-01T00:00:00.000Z');
  state = applyCommand(state, { type: 'CONFIRM_STAGE', stageId: 1, checksPassed: true }, meta(1)).state;
  state = applyCommand(state, { type: 'BEGIN_STAGE', stageId: 2 }, meta(2)).state;
  const result = applyCommand(state, { type: 'CANCEL_STAGE', stageId: 2 }, meta(3));
  assert.equal(result.state.stages[2], 'interrupted');
  assert.equal(result.state.currentJob.status, 'cancelled');
  assert.equal(result.event.type, 'workflow.stageCancelled');
});
