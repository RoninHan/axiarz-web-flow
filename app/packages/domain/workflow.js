const STAGE_IDS = Object.freeze([1, 2, 3, 4, 5, 6]);
const STAGE_STATUSES = Object.freeze(['idle', 'running', 'review', 'done', 'stale', 'failed', 'interrupted']);

class WorkflowError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'WorkflowError';
    this.code = code;
  }
}

function assertStageId(stageId) {
  if (!STAGE_IDS.includes(stageId)) throw new WorkflowError('INVALID_STAGE', `非法階段:${stageId}`);
}

function createWorkflow(projectId, now) {
  const stages = {};
  for (const id of STAGE_IDS) stages[id] = id === 1 ? 'review' : 'idle';
  return {
    schemaVersion: 1,
    projectId,
    revision: 0,
    activeStage: 1,
    stages,
    attempts: {},
    currentJob: null,
    createdAt: now,
    updatedAt: now,
  };
}

function migrateLegacyState(projectId, legacy, now) {
  const state = createWorkflow(projectId, now);
  if (!legacy || typeof legacy !== 'object') return state;
  const statuses = legacy.statuses && typeof legacy.statuses === 'object' ? legacy.statuses : null;
  if (statuses) {
    for (const id of STAGE_IDS) {
      const status = statuses[id];
      if (STAGE_STATUSES.includes(status)) state.stages[id] = status === 'running' ? 'interrupted' : status;
    }
  }
  if (STAGE_IDS.includes(legacy.activeStage)) state.activeStage = legacy.activeStage;
  state.createdAt = legacy.createdAt || now;
  state.updatedAt = now;
  return state;
}

function applyCommand(current, command, meta) {
  if (!current || current.schemaVersion !== 1) throw new WorkflowError('INVALID_STATE', 'Workflow 狀態格式無效');
  if (!command || typeof command.type !== 'string') throw new WorkflowError('INVALID_COMMAND', '缺少 Workflow 命令');
  const now = meta.now;
  const next = JSON.parse(JSON.stringify(current));
  let event;

  if (command.type === 'BEGIN_STAGE') {
    assertStageId(command.stageId);
    const id = command.stageId;
    if (id > 1 && next.stages[id - 1] !== 'done' && !command.rerun) {
      throw new WorkflowError('UPSTREAM_NOT_DONE', `階段 ${id - 1} 尚未確認`);
    }
    if (command.rerun) {
      for (const sid of STAGE_IDS) {
        if (sid > id && ['running', 'review', 'done', 'failed', 'interrupted'].includes(next.stages[sid])) next.stages[sid] = 'stale';
      }
    }
    const attempt = (next.attempts[id] || 0) + 1;
    next.attempts[id] = attempt;
    next.activeStage = id;
    next.stages[id] = 'running';
    next.currentJob = { id: meta.jobId, stageId: id, attempt, status: 'running', startedAt: now };
    event = { type: 'workflow.stageStarted', stageId: id, attempt, jobId: meta.jobId, rerun: !!command.rerun };
  } else if (command.type === 'STAGE_READY') {
    assertStageId(command.stageId);
    const id = command.stageId;
    if (next.stages[id] !== 'running') throw new WorkflowError('STAGE_NOT_RUNNING', `階段 ${id} 不在執行中`);
    if (id === 4 && command.checksPassed !== true) {
      throw new WorkflowError('QUALITY_GATE_NOT_PASSED', 'AI Coding 尚未通過契約與品質門禁');
    }
    next.stages[id] = 'review';
    next.activeStage = id;
    if (next.currentJob && next.currentJob.stageId === id) next.currentJob = { ...next.currentJob, status: 'passed', finishedAt: now };
    event = { type: 'workflow.stageReady', stageId: id, jobId: next.currentJob && next.currentJob.id };
  } else if (command.type === 'COMPLETE_TEST_STAGE') {
    assertStageId(command.stageId);
    const id = command.stageId;
    if (id !== 5) throw new WorkflowError('INVALID_AUTO_COMPLETE_STAGE', '只有 AI Test 支持自动完成');
    if (next.stages[id] !== 'running') throw new WorkflowError('STAGE_NOT_RUNNING', `階段 ${id} 不在執行中`);
    if (command.checksPassed !== true) throw new WorkflowError('TEST_GATE_NOT_PASSED', 'AI Test 尚未全部通过');
    next.stages[id] = 'done';
    next.activeStage = id;
    if (next.currentJob && next.currentJob.stageId === id) next.currentJob = { ...next.currentJob, status: 'passed', finishedAt: now };
    event = { type: 'workflow.testStageAutoCompleted', stageId: id, jobId: next.currentJob && next.currentJob.id };
  } else if (command.type === 'FAIL_STAGE') {
    assertStageId(command.stageId);
    const id = command.stageId;
    if (next.stages[id] !== 'running') throw new WorkflowError('STAGE_NOT_RUNNING', `階段 ${id} 不在執行中`);
    next.stages[id] = 'failed';
    next.activeStage = id;
    if (next.currentJob && next.currentJob.stageId === id) next.currentJob = { ...next.currentJob, status: 'failed', finishedAt: now, error: command.error || '執行失敗' };
    event = { type: 'workflow.stageFailed', stageId: id, error: command.error || '執行失敗', jobId: next.currentJob && next.currentJob.id };
  } else if (command.type === 'REJECT_STAGE') {
    assertStageId(command.stageId);
    const id = command.stageId;
    if (next.stages[id] !== 'review') throw new WorkflowError('STAGE_NOT_REVIEW', `階段 ${id} 不在確認狀態`);
    next.stages[id] = 'failed';
    next.activeStage = id;
    if (next.currentJob && next.currentJob.stageId === id) next.currentJob = { ...next.currentJob, status: 'failed', finishedAt: now, error: command.error || '品質門禁未通過' };
    event = { type: 'workflow.stageRejected', stageId: id, error: command.error || '品質門禁未通過', jobId: next.currentJob && next.currentJob.id };
  } else if (command.type === 'CONFIRM_STAGE') {
    assertStageId(command.stageId);
    const id = command.stageId;
    if (next.stages[id] !== 'review') throw new WorkflowError('STAGE_NOT_READY', `階段 ${id} 尚未進入確認狀態`);
    if (id === 1 && command.checksPassed !== true) throw new WorkflowError('REQUIREMENT_GATE_NOT_PASSED', '需求尚未通过完整度与澄清门禁');
    if (id === 2 && command.checksPassed !== true) throw new WorkflowError('SPEC_GATE_NOT_PASSED', '规格尚未通过结构、语义与覆盖率门禁');
    if (id === 6 && command.checksPassed !== true) throw new WorkflowError('REVIEW_GATE_NOT_PASSED', 'AI Review 尚未通過安全與回歸門禁');
    next.stages[id] = 'done';
    next.activeStage = id;
    event = { type: 'workflow.stageConfirmed', stageId: id };
  } else if (command.type === 'REVERT_TO_STAGE') {
    assertStageId(command.stageId);
    const id = command.stageId;
    next.activeStage = id;
    next.currentJob = null;
    next.stages[id] = 'review';
    for (const sid of STAGE_IDS) if (sid > id && next.stages[sid] !== 'idle') next.stages[sid] = 'stale';
    event = { type: 'workflow.reverted', stageId: id };
  } else if (command.type === 'INTERRUPT_RUNNING') {
    let interrupted = null;
    for (const id of STAGE_IDS) {
      if (next.stages[id] === 'running') {
        next.stages[id] = 'interrupted';
        interrupted = id;
      }
    }
    if (next.currentJob && next.currentJob.status === 'running') next.currentJob = { ...next.currentJob, status: 'interrupted', finishedAt: now };
    event = { type: 'workflow.interrupted', stageId: interrupted };
  } else if (command.type === 'CANCEL_STAGE') {
    assertStageId(command.stageId);
    const id = command.stageId;
    if (next.stages[id] !== 'running') throw new WorkflowError('STAGE_NOT_RUNNING', `階段 ${id} 不在執行中`);
    next.stages[id] = 'interrupted';
    next.activeStage = id;
    if (next.currentJob && next.currentJob.stageId === id) next.currentJob = { ...next.currentJob, status: 'cancelled', finishedAt: now };
    event = { type: 'workflow.stageCancelled', stageId: id, jobId: next.currentJob && next.currentJob.id };
  } else {
    throw new WorkflowError('UNKNOWN_COMMAND', `未知 Workflow 命令:${command.type}`);
  }

  next.revision += 1;
  next.updatedAt = now;
  return {
    state: next,
    event: {
      id: meta.eventId,
      at: now,
      revision: next.revision,
      ...event,
    },
  };
}

module.exports = {
  STAGE_IDS,
  STAGE_STATUSES,
  WorkflowError,
  createWorkflow,
  migrateLegacyState,
  applyCommand,
};
