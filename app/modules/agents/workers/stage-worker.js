const TOOL_BY_KIND = Object.freeze({
  code: 'stage.code.generate',
  test: 'stage.test.generate',
  review: 'stage.review.analyze',
  repair: 'stage.repair.generate',
});

async function prepare(context, label, eventType, payload) {
  await context.setState('planning');
  await context.nextTurn(label);
  if (eventType) await context.emit(eventType, payload || {});
  await context.setState('running');
}

async function executeCode(input, context) {
  await prepare(context, `准备 ${input.stack || '当前'} 技术栈生成计划`, 'coding.plan.ready', { stack: input.stack || null, mode: 'structured-worker' });
  await context.nextTurn('执行分批代码生成与原子写入');
  const result = await context.executeTool(TOOL_BY_KIND.code, { stack: input.stack || null });
  await context.setState('verifying');
  const written = Array.isArray(result && result.written) ? result.written : [];
  await context.checkpoint({ written, success: Boolean(result && result.success), validation: result && result.validation }, 'code-generated');
  await context.emit('coding.generation.completed', { stack: input.stack || null, written, success: Boolean(result && result.success) });
  return { ...result, agentRuntime: { mode: 'worker', pid: process.pid } };
}

async function executeTest(input, context) {
  await prepare(context, '分析测试生态与 P0 验收标准', 'testing.plan.ready', { adapter: input.adapter.id, sourceCount: Number(input.sourceCount || 0) });
  await context.nextTurn('生成结构化测试文件');
  const generated = await context.executeTool(TOOL_BY_KIND.test, { adapterId: input.adapter.id });
  const applied = await context.executeTool('workspace.apply_operations', { summary: '生成自动化测试', operations: generated.operations });
  await context.setState('verifying');
  await context.checkpoint({ written: applied.written, adapter: input.adapter.id }, 'tests-generated');
  await context.emit('testing.generation.completed', { adapter: input.adapter.id, written: applied.written });
  return {
    direct: true,
    written: applied.written,
    adapter: input.adapter,
    agentRuntime: { mode: 'worker', pid: process.pid },
  };
}

async function executeReview(input, context) {
  await prepare(context, `规划 ${Number(input.fileCount || 0)} 个文件的审查`);
  await context.nextTurn('执行结构化代码审查');
  const result = await context.executeTool(TOOL_BY_KIND.review, { fileCount: Number(input.fileCount || 0) });
  const findings = result && result.findings;
  if (!Array.isArray(findings)) throw new Error('Review Agent 返回格式无效');
  await context.setState('verifying');
  await context.checkpoint({ findingCount: findings.length, filePaths: input.filePaths || [] }, 'review-completed');
  await context.emit('review.analysis.completed', { findingCount: findings.length, fileCount: Number(input.fileCount || 0) });
  return { findings, agentRuntime: { mode: 'worker', pid: process.pid } };
}

async function executeRepair(input, context) {
  await prepare(context, `分析 ${input.repairKind === 'test' ? '测试失败' : 'Review 问题'}`);
  await context.nextTurn('生成最小修复操作');
  let generated = await context.executeTool(TOOL_BY_KIND.repair, { repairKind: input.repairKind });
  let applied = null;
  const maxApplyAttempts = 3;
  for (let attempt = 1; attempt <= maxApplyAttempts; attempt += 1) {
    try {
      applied = await context.executeTool('workspace.apply_operations', generated);
      break;
    } catch (error) {
      if (error && error.code === 'AGENT_POLICY_DENIED') throw error;
      if (attempt >= maxApplyAttempts) throw error;
      const reason = error && error.message || String(error);
      const observation = `第 ${attempt} 版修复操作未能原子应用：${reason}。请重新读取下方最新文件完整内容，逐字复制当前 anchor；若无法可靠定位，优先使用 replace_file。不得重复上一版失效操作。`;
      await context.nextTurn(`第 ${attempt + 1} 次刷新文件上下文并重新规划修复`);
      await context.emit('repair.replanning', { kind: input.repairKind, reason, attempt: attempt + 1, maxAttempts: maxApplyAttempts });
      generated = await context.executeTool(TOOL_BY_KIND.repair, { repairKind: input.repairKind, observation });
    }
  }
  if (!applied) throw new Error('修复操作未能应用');
  await context.setState('verifying');
  await context.checkpoint({ written: applied.written, kind: input.repairKind }, 'repair-applied');
  await context.emit('repair.completed', { kind: input.repairKind, written: applied.written });
  return {
    written: applied.written,
    contract: [],
    rounds: 1,
    agentRuntime: { mode: 'worker', pid: process.pid },
  };
}

async function execute(input, context) {
  context.throwIfAborted();
  if (!input || !TOOL_BY_KIND[input.kind]) throw new Error(`不支持的专属阶段 Worker：${input && input.kind || '(空)'}`);
  if (input.kind === 'code') return executeCode(input, context);
  if (input.kind === 'test') return executeTest(input, context);
  if (input.kind === 'review') return executeReview(input, context);
  return executeRepair(input, context);
}

module.exports = { execute };
