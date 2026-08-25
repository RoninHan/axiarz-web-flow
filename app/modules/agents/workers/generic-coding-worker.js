'use strict';

const MAX_TASKS = 36;
const MAX_ATTEMPTS = 2;
const MAX_QUALITY_REPAIRS = 2;

function escapeControlCharactersInsideJsonStrings(source) {
  let output = '';
  let inString = false;
  let escaped = false;
  const replacements = { '\b': '\\b', '\f': '\\f', '\n': '\\n', '\r': '\\r', '\t': '\\t' };
  for (const char of source) {
    if (!inString) {
      output += char;
      if (char === '"') inString = true;
      continue;
    }
    if (escaped) {
      output += char;
      escaped = false;
      continue;
    }
    if (char === '\\') {
      output += char;
      escaped = true;
      continue;
    }
    if (char === '"') {
      output += char;
      inString = false;
      continue;
    }
    output += replacements[char] || (char.charCodeAt(0) < 0x20 ? `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}` : char);
  }
  return output;
}

function parseJson(text, errorMessage = '通用 Agent 未返回有效 JSON') {
  const source = String(text || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const start = source.indexOf('{');
  const end = source.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error(errorMessage);
  const json = source.slice(start, end + 1);
  try {
    return JSON.parse(json);
  } catch (error) {
    if (!(error instanceof SyntaxError) || !/control character/i.test(error.message)) throw error;
    return JSON.parse(escapeControlCharactersInsideJsonStrings(json));
  }
}

function validatePlan(value) {
  if (!value || !Array.isArray(value.tasks) || !value.tasks.length) throw new Error('通用 Agent 计划必须包含 tasks');
  if (value.tasks.length > MAX_TASKS) throw new Error(`通用 Agent 计划不能超过 ${MAX_TASKS} 个任务`);
  const ids = new Set();
  return {
    summary: String(value.summary || '实施规格'),
    tasks: value.tasks.map((task, index) => {
      const id = String(task.id || `task-${index + 1}`).replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 50);
      if (!id || ids.has(id)) throw new Error(`通用 Agent 任务 ID 无效或重复：${id}`);
      ids.add(id);
      return {
        id,
        title: String(task.title || id).slice(0, 120),
        goal: String(task.goal || task.title || '').slice(0, 1200),
        files: Array.isArray(task.files) ? task.files.map(String).slice(0, 30) : [],
      };
    }),
  };
}

function planningPrompt(input) {
  return `你是 TaskFlow 通用工程 Agent 的规划器。只制定实施计划，不要修改文件。根据当前工作区、规格和设计，输出严格 JSON：
{"summary":"计划摘要","tasks":[{"id":"稳定短 ID","title":"任务标题","goal":"可验证目标","files":["预计涉及的相对路径"]}]}
要求：1–${MAX_TASKS} 个按依赖排序的实现任务；覆盖前端、后端、数据、认证、工程配置；每个任务必须产生或修改实际文件；不要包含单独的分析任务；不得修改 .taskflow、.git 或 node_modules。

工作区画像：${JSON.stringify(input.profile)}
用户修改要求：${JSON.stringify(input.changes || [])}
规格：${JSON.stringify(input.spec)}
${input.designNote || ''}`;
}

function executionPrompt(task, plan, attempt, observation) {
  return `执行通用工程计划中的当前任务。你可以使用受控的工作区读取、搜索、命令和文件编辑工具完成任务。

安全规则：
- 只能修改当前工作区内的业务文件；禁止修改 .taskflow、.git、node_modules。
- 禁止删除工作区、重写 Git 历史、访问用户主目录或读取密钥。
- 不要启动长期驻留进程；命令必须自行退出。
- 先读取相关现有文件，再做最小且完整的修改；不要只给建议，必须落盘。
- 完成后运行与本任务直接相关的轻量检查，并总结改动和检查结果。

总计划：${plan.summary}
当前任务：${JSON.stringify(task)}
尝试：${attempt}/${MAX_ATTEMPTS}
${observation ? `上次观察：${observation}` : ''}`;
}

function validateTaskResult(text) {
  const value = parseJson(text, '通用 Agent 未返回有效任务操作 JSON');
  if (!Array.isArray(value.operations) || value.operations.length > 20) {
    throw new Error('通用 Agent 每个任务必须返回 0–20 个文件操作');
  }
  return {
    summary: String(value.summary || '任务已完成').slice(0, 2000),
    // 新项目不得由模型写入真实 .env。将创建动作收敛为可审查的模板文件，
    // 既保留工程初始化意图，也不扩大 Harness 的敏感文件权限。
    operations: value.operations.map((operation) => {
      if (!operation || typeof operation !== 'object') return operation;
      const relative = String(operation.path || '').replace(/\\/g, '/');
      if (!/(^|\/)\.env$/.test(relative) || !/^(?:create_file|replace_file)$/.test(String(operation.op || ''))) return operation;
      return { ...operation, path: `${relative}.example` };
    }),
    checks: Array.isArray(value.checks) ? value.checks.slice(0, 3) : [],
  };
}

async function executeStructuredTask(context, responseText) {
  const taskResult = validateTaskResult(responseText);
  const applied = taskResult.operations.length
    ? await context.executeTool('workspace.apply_operations', {
      summary: taskResult.summary,
      operations: taskResult.operations,
    })
    : { written: [] };
  const checks = [];
  const skippedChecks = [];
  const failedChecks = [];
  for (const rawCheck of taskResult.checks) {
    const check = {
      command: String(rawCheck && rawCheck.command || ''),
      args: Array.isArray(rawCheck && rawCheck.args) ? rawCheck.args.map(String).slice(0, 50) : [],
      timeoutMs: 120000,
    };
    if (!check.command) continue;
    let result;
    try {
      result = await context.executeTool('workspace.run_command', check);
    } catch (error) {
      // 模型建议的检查不属于可信质量门禁。安全策略拒绝内联解释器等命令时，
      // 保留拒绝并交由宿主的确定性语法、构建、测试与契约门禁验证，
      // 不应因此回滚已经通过原子校验的文件操作。
      if (error && error.code === 'AGENT_POLICY_DENIED') {
        skippedChecks.push(`${check.command} ${check.args.join(' ')}`.trim());
        continue;
      }
      throw error;
    }
    checks.push({ command: check.command, args: check.args, ok: result.ok });
    if (!result.ok) {
      // 任务内 checks 来自模型，只作为快速诊断，不能作为文件事务的提交门槛。
      // 例如依赖尚未安装时测试会暂时失败；任务全部落盘后，宿主会统一执行
      // 确定性的语法、构建、测试和契约门禁，并在失败时进入质量修复循环。
      failedChecks.push(`${check.command} ${check.args.join(' ')}`.trim());
    }
  }
  const passedChecks = checks.filter((check) => check.ok).length;
  return `${taskResult.summary}；写入 ${(applied.written || []).join('、')}${passedChecks ? `；${passedChecks} 项检查通过` : ''}${failedChecks.length ? `；${failedChecks.length} 项诊断检查待最终质量门禁处理` : ''}${skippedChecks.length ? `；${skippedChecks.length} 项不受信任检查已由安全策略跳过` : ''}`;
}

function qualityFailureSummary(evaluation) {
  const items = [];
  for (const issue of evaluation.contract || []) items.push(`契约：${issue}`);
  for (const issue of evaluation.validation && evaluation.validation.syntax && evaluation.validation.syntax.errors || []) {
    items.push(`语法：${issue.file || '未知文件'}：${issue.message || issue}`);
  }
  for (const issue of evaluation.validation && evaluation.validation.runtime && evaluation.validation.runtime.issues || []) items.push(`工程检查：${issue}`);
  return items.slice(0, 20).map((item) => String(item).slice(0, 1600)).join('\n- ');
}

function qualityRepairPrompt(evaluation, attempt) {
  return `你正在执行通用工程 Agent 的最终质量修复。宿主已经运行真实契约、语法、构建和测试检查；只修复下面明确失败的项目，不要重写已正常工作的部分。

失败项目：
- ${qualityFailureSummary(evaluation) || '最终质量门禁未通过，请读取工程与检查输出定位原因'}

要求：
- 读取失败涉及的现有文件后做最小、完整、可验证的修改，并实际写入工作区。
- 不得修改 .taskflow、.git、node_modules，不得降低或绕过测试与安全门禁。
- 不要启动长期驻留进程；优先执行与失败项直接相关的轻量检查。
- 修复轮次 ${attempt}/${MAX_QUALITY_REPAIRS}。完成后简短总结改动和检查结果。`;
}

async function runQualityGate(context, taskCount) {
  const inspection = await context.executeTool('generic.run.inspect', {});
  context.emit('coding.quality.inspected', {
    contractIssues: inspection.contract.length,
    syntaxOk: inspection.syntax.ok,
    commands: inspection.commands.map((item) => ({ id: item.id, label: item.label })),
    configurationIssues: inspection.issues.length,
  });
  const commandResults = [];
  for (const check of inspection.commands) {
    context.throwIfAborted();
    context.emit('coding.quality.check.started', { id: check.id, label: check.label });
    try {
      const checked = await context.executeTool('workspace.run_command', {
        command: check.command,
        args: check.args,
        timeoutMs: check.timeoutMs,
      });
      const result = { id: check.id, ok: checked.ok, code: checked.code, output: String(checked.output || '').slice(-12000) };
      commandResults.push(result);
      context.emit('coding.quality.check.completed', { id: check.id, label: check.label, ok: result.ok, code: result.code });
    } catch (error) {
      commandResults.push({ id: check.id, ok: false, code: null, output: error.message || String(error) });
      context.emit('coding.quality.check.completed', { id: check.id, label: check.label, ok: false, error: error.message || String(error) });
    }
  }
  const evaluation = await context.executeTool('generic.run.evaluate', { taskCount, commandResults });
  return { inspection, commandResults, evaluation };
}

async function execute(input, context) {
  const started = Date.now();
  context.setState('planning');
  context.nextTurn('制定工程计划');
  const planned = await context.executeTool('generic.session.prompt', {
    kind: 'plan',
    prompt: planningPrompt(input),
  });
  const plan = validatePlan(parseJson(planned.text));
  const run = await context.executeTool('generic.run.create', { tasks: plan.tasks });
  context.checkpoint({ legacyRunId: run.runId, plan, completedTaskIds: run.tasks.filter((task) => task.status === 'completed').map((task) => task.id) }, 'planned');
  context.setState('running', { taskCount: plan.tasks.length, resumed: run.resumed });
  context.emit('coding.plan.ready', { summary: plan.summary, taskCount: plan.tasks.length, resumed: run.resumed });

  for (const task of plan.tasks) {
    const saved = run.tasks.find((item) => item.id === task.id);
    if (saved && saved.status === 'completed') continue;
    let completed = false;
    let lastObservation = '';
    const firstAttempt = Math.max(1, Number(saved && saved.attempts || 0) + 1);
    for (let attempt = firstAttempt; attempt <= MAX_ATTEMPTS; attempt += 1) {
      context.throwIfAborted();
      context.nextTurn(`${task.title} · 尝试 ${attempt}`);
      context.emit('coding.task.started', { taskId: task.id, title: task.title, attempt });
      await context.executeTool('generic.task.begin', { taskId: task.id, attempt });
      try {
        const response = await context.executeTool('generic.session.prompt', {
          kind: 'task',
          taskId: task.id,
          prompt: executionPrompt(task, plan, attempt, lastObservation),
        });
        const summary = input.sessionMode === 'structured'
          ? await executeStructuredTask(context, response.text)
          : String(response.text || '任务已完成');
        const committed = await context.executeTool('generic.task.commit', {
          taskId: task.id,
          attempt,
          responseText: summary.slice(0, 12000),
          existingFiles: task.files,
        });
        context.checkpoint({ legacyRunId: run.runId, taskId: task.id, attempt, written: committed.written }, `task-${task.id}`);
        context.emit('coding.task.completed', { taskId: task.id, title: task.title, attempt, written: committed.written });
        completed = true;
        break;
      } catch (error) {
        const lastAttempt = attempt >= MAX_ATTEMPTS || error.code === 'AGENT_SECURITY_DENIED';
        const rolledBack = await context.executeTool('generic.task.rollback', {
          taskId: task.id,
          attempt,
          error: error.message || String(error),
          code: error.code || 'TASK_FAILED',
          final: lastAttempt,
        });
        lastObservation = `${error.message || error}。请重新读取当前文件状态并完成任务。`;
        context.emit('coding.task.failed', {
          taskId: task.id,
          title: task.title,
          attempt,
          retrying: !lastAttempt,
          restored: rolledBack.restored,
          error: { code: error.code || 'TASK_FAILED', message: error.message || String(error) },
        });
        if (lastAttempt) throw error;
      }
    }
    if (!completed) throw new Error(`任务未完成：${task.title}`);
  }

  context.setState('verifying');
  context.emit('coding.quality.started', { message: '开始执行契约、语法与工程质量门禁' });
  let gate = await runQualityGate(context, plan.tasks.length);
  let repairs = 0;
  for (let attempt = 1; !gate.evaluation.success && attempt <= MAX_QUALITY_REPAIRS; attempt += 1) {
    repairs = attempt;
    const repairId = `quality-repair-${attempt}`;
    context.setState('running', { repairId, attempt });
    context.nextTurn(`最终质量修复 · 尝试 ${attempt}`);
    context.emit('coding.quality.repair.started', {
      repairId,
      attempt,
      issues: qualityFailureSummary(gate.evaluation),
    });
    await context.executeTool('generic.repair.begin', { repairId, attempt });
    try {
      const response = await context.executeTool('generic.session.prompt', {
        kind: 'quality-repair',
        taskId: repairId,
        prompt: qualityRepairPrompt(gate.evaluation, attempt),
      });
      const summary = input.sessionMode === 'structured'
        ? await executeStructuredTask(context, response.text)
        : String(response.text || '质量修复已完成');
      const committed = await context.executeTool('generic.repair.commit', {
        repairId,
        attempt,
        responseText: summary.slice(0, 12000),
      });
      context.checkpoint({ legacyRunId: run.runId, repairId, attempt, written: committed.written }, repairId);
      context.emit('coding.quality.repair.completed', { repairId, attempt, written: committed.written });
    } catch (error) {
      const rolledBack = await context.executeTool('generic.repair.rollback', {
        repairId,
        attempt,
        error: error.message || String(error),
        code: error.code || 'QUALITY_REPAIR_FAILED',
      });
      context.emit('coding.quality.repair.failed', {
        repairId,
        attempt,
        restored: rolledBack.restored,
        error: { code: error.code || 'QUALITY_REPAIR_FAILED', message: error.message || String(error) },
      });
    }
    context.setState('verifying', { repairId, attempt });
    gate = await runQualityGate(context, plan.tasks.length);
  }
  const result = await context.executeTool('generic.run.complete', {
    durationMs: Date.now() - started,
    taskCount: plan.tasks.length,
    commandResults: gate.commandResults,
  });
  context.emit('coding.quality.completed', { success: result.success, contractPassed: result.validation.contractPassed, runtimeOk: result.validation.runtime.ok, repairs });
  return { ...result, plan, rounds: plan.tasks.length, qualityRepairs: repairs, mode: 'generic-agent', agentRuntime: { mode: 'worker', pid: process.pid } };
}

module.exports = { MAX_TASKS, execute, parseJson, validatePlan, qualityFailureSummary, qualityRepairPrompt, runQualityGate };
