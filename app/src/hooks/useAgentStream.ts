import { useEffect, useRef } from 'react';
import { getTaskflow } from '../bridge';
import { usePipeline } from '../store';
import { describeModelOutput, promptSavedMessage } from '../agent-messages';

interface AgentEvent {
  type?: string;
  assistantMessageEvent?: { type?: string; delta?: string };
  toolName?: string;
  operation?: string;
  provider?: string;
  model?: string;
  status?: number | string;
  durationMs?: number;
  chars?: number;
  text?: string;
  truncated?: boolean;
  message?: string;
  path?: string | null;
  preview?: string;
  finishReason?: string;
  completionTokens?: number;
  ok?: boolean;
  success?: boolean;
  steps?: Array<{ name: string; ok: boolean }>;
  contractCount?: number;
  name?: string;
  output?: string;
  runId?: string;
  resumed?: boolean;
  total?: number;
  round?: number;
  maxRounds?: number;
  issueCount?: number;
  index?: number;
  category?: string;
  issues?: string[];
  taskId?: string;
  title?: string;
  attempt?: number;
  maxAttempts?: number;
  code?: string;
  inputChars?: number;
  files?: string[];
  file?: string;
  operationCount?: number;
  written?: number | string[];
  rounds?: number;
  outcome?: 'converged' | 'partial' | 'not_converged';
  requested?: number;
  resolved?: number;
  rolledBackBatches?: number;
  baseUrl?: string;
  url?: string;
  headless?: boolean;
  error?: string | { message?: string; code?: string };
  level?: string;
  artifacts?: { root?: string; screenshot?: string };
  tool?: string;
  args?: Record<string, unknown>;
  result?: Record<string, unknown>;
  artifactRoot?: string;
  agentId?: string;
  version?: string;
  state?: string;
  previous?: string;
  summary?: string;
  taskCount?: number;
  sourceCount?: number;
  findingCount?: number;
  fileCount?: number;
  adapter?: string;
  kind?: string;
  retrying?: boolean;
  usage?: { turns?: number; toolCalls?: number; tokens?: number; durationMs?: number };
  detail?: Record<string, unknown>;
}

// 桌面模式:把 TaskFlow Harness、模型适配器和工具事件接到 chat 串流
export function useAgentStream() {
  const appendStream = usePipeline((s) => s.appendStream);
  const settleStream = usePipeline((s) => s.settleStream);
  const chatAI = usePipeline((s) => s.chatAI);
  const setAgentActivity = usePipeline((s) => s.setAgentActivity);
  const setRepairActivity = usePipeline((s) => s.setRepairActivity);
  const activityRef = useRef({ startedAt: 0, operationCount: 0, lastTool: '' });
  const agentLabel = (id?: string) => id?.includes('test-repair') ? 'Test 回修 Agent'
    : id?.includes('review-repair') ? 'Review 回修 Agent'
      : id?.includes('test-agent') ? 'AI Test Agent'
        : id?.includes('review-agent') ? 'AI Review Agent'
          : 'AI Coding Agent';
  useEffect(() => {
    const tf = getTaskflow();
    if (!tf) return;
    const finishActivity = () => {
      const finishedAt = Date.now();
      const activity = activityRef.current;
      if (!activity.startedAt) return;
      setAgentActivity({ running: false, startedAt: activity.startedAt, endedAt: finishedAt, operationCount: activity.operationCount, lastTool: activity.lastTool });
      activityRef.current = { startedAt: 0, operationCount: 0, lastTool: '' };
    };
    tf.onAgentEvent((ev) => {
      const e = ev as AgentEvent;
      if (!e || !e.type) return;
      if (e.operation === '编辑器 AI 补全') return;
      if (e.type === 'message_update' && e.assistantMessageEvent?.type === 'text_delta' && e.assistantMessageEvent.delta) {
        appendStream(e.assistantMessageEvent.delta);
      } else if (e.type === 'tool_execution_start') {
        const now = Date.now();
        if (!activityRef.current.startedAt) activityRef.current.startedAt = now;
        activityRef.current.operationCount += 1;
        activityRef.current.lastTool = e.toolName || 'tool';
        setAgentActivity({ running: true, startedAt: activityRef.current.startedAt, endedAt: null, operationCount: activityRef.current.operationCount, lastTool: activityRef.current.lastTool });
      } else if (e.type === 'prompt_saved') {
        chatAI(promptSavedMessage(e.operation));
      } else if (e.type === 'llm_request_start') {
        chatAI(`▶ ${e.operation || 'LLM'} · ${e.provider}/${e.model}`);
      } else if (e.type === 'llm_response') {
        chatAI(`✓ ${e.operation || 'LLM'} 响应 · HTTP ${e.status} · ${e.durationMs}ms · ${e.chars} 字符${e.finishReason ? ` · finish=${e.finishReason}` : ''}${e.completionTokens ? ` · ${e.completionTokens} tokens` : ''}`);
        finishActivity();
      } else if (e.type === 'llm_output') {
        chatAI(describeModelOutput(e.operation, e.text, e.truncated));
      } else if (e.type === 'llm_parse_error') {
        chatAI(`⚠ ${e.operation || 'LLM'} JSON 解析失败：${e.message}${e.path ? `\n原始响应：${e.path}` : ''}${e.operation?.includes('修复') ? '\n自动修复仍未得到有效 JSON。' : '\n正在尝试自动修复…'}`);
      } else if (e.type === 'llm_error') {
        chatAI(`✗ ${e.operation || 'LLM'} 失败（${e.durationMs || 0}ms）：${e.message}`);
        finishActivity();
      } else if (e.type === 'llm_recovery') {
        const reason = e.code === 'LLM_OUTPUT_TRUNCATED' ? '输出达到上限' : e.code === 'LLM_TIMEOUT' ? '请求超时' : e.code === 'INVALID_JSON' ? 'JSON 无法解析' : '响应为空';
        chatAI(`↻ ${e.operation || 'LLM'} 自动恢复 · ${reason} · 第 ${e.attempt || 2}/${e.maxAttempts || 2} 次${e.inputChars ? ` · 上下文 ${e.inputChars} 字符` : ''}`);
      } else if (e.type === 'agent.run.started' || e.type === 'agent.run.resumed') {
        const now = Date.now();
        activityRef.current = { startedAt: now, operationCount: 0, lastTool: '初始化' };
        setAgentActivity({ running: true, startedAt: now, endedAt: null, operationCount: 0, lastTool: '初始化' });
        chatAI(`${e.type === 'agent.run.resumed' ? '↻ 恢复' : '▶ 启动'} TaskFlow ${agentLabel(e.agentId)}${e.runId ? `\n运行：${e.runId}` : ''}`);
      } else if (e.type === 'coding.plan.ready') {
        chatAI(`✓ 工程计划已就绪 · ${e.taskCount || 0} 项任务${e.summary ? `\n${e.summary}` : ''}`);
      } else if (e.type === 'coding.task.started') {
        chatAI(`▶ ${e.title || e.taskId || '工程任务'}${e.attempt ? ` · 尝试 ${e.attempt}` : ''}`);
      } else if (e.type === 'coding.task.completed') {
        chatAI(`✓ ${e.title || e.taskId || '工程任务'} 完成${e.written && Array.isArray(e.written) && e.written.length ? `\n文件：${e.written.join('、')}` : ''}`);
      } else if (e.type === 'coding.task.failed') {
        chatAI(`${e.retrying ? '↻' : '✗'} ${e.title || e.taskId || '工程任务'}失败${e.retrying ? '，准备重试' : ''}${e.error ? `\n${typeof e.error === 'string' ? e.error : (e.error as { message?: string }).message || ''}` : ''}`);
      } else if (e.type === 'coding.generation.completed') {
        chatAI(`${e.success ? '✓' : '⚠'} 编码 Agent 已完成分批生成 · ${Array.isArray(e.written) ? e.written.length : 0} 个文件`);
      } else if (e.type === 'testing.plan.ready') {
        chatAI(`✓ 测试计划已就绪 · ${e.adapter || '测试适配器'} · 已读取 ${e.sourceCount || 0} 个实现文件`);
      } else if (e.type === 'testing.generation.completed') {
        chatAI(`✓ 自动化测试已生成${Array.isArray(e.written) && e.written.length ? `\n文件：${e.written.join('、')}` : ''}`);
      } else if (e.type === 'review.analysis.completed') {
        chatAI(`✓ AI Review 分析完成 · ${e.fileCount || 0} 个文件 · ${e.findingCount || 0} 个发现`);
      } else if (e.type === 'repair.completed') {
        chatAI(`✓ ${e.kind === 'test' ? '测试' : 'Review'}回修已应用${Array.isArray(e.written) && e.written.length ? `\n文件：${e.written.join('、')}` : ''}`);
      } else if (e.type === 'agent.run.completed') {
        chatAI(`✓ TaskFlow ${agentLabel(e.agentId)} 完成 · ${e.usage?.turns || 0} 轮 · ${e.usage?.toolCalls || 0} 次工具 · ${Math.round((e.usage?.durationMs || 0) / 1000)}秒`);
        finishActivity();
      } else if (e.type === 'agent.run.failed' || e.type === 'agent.run.cancelled') {
        chatAI(`${e.type === 'agent.run.cancelled' ? `■ TaskFlow ${agentLabel(e.agentId)} 已取消` : `✗ TaskFlow ${agentLabel(e.agentId)} 失败`}${e.error ? `\n${typeof e.error === 'string' ? e.error : (e.error as { message?: string }).message || ''}` : ''}`);
        finishActivity();
      } else if (e.type === 'code_agent_plan') {
        chatAI(`${e.resumed ? '↻ 恢复' : '▶ 建立'} AI Coding Agent 计划 · ${e.total || 0} 项任务${e.runId ? `\n运行：${e.runId}` : ''}`);
      } else if (e.type === 'code_agent_round') {
        chatAI(`◆ AI Coding 第 ${e.round || 1}/${e.maxRounds || 3} 轮${e.issueCount ? ` · 待修 ${e.issueCount} 项` : ''}`);
      } else if (e.type === 'code_agent_task') {
        const prefix = e.status === 'completed' ? '✓' : e.status === 'failed' ? '✗' : e.status === 'skipped' ? '↷' : '▶';
        const action = e.status === 'completed' ? '完成' : e.status === 'failed' ? '失败' : e.status === 'skipped' ? '沿用检查点' : '开始';
        chatAI(`${prefix} ${action} · ${e.title || e.taskId || '生成任务'}${e.attempt ? ` · 尝试 ${e.attempt}` : ''}${e.files?.length ? `\n文件：${e.files.join('、')}` : ''}${e.message ? `\n${e.message}` : ''}`);
      } else if (e.type === 'code_agent_write') {
        chatAI(`✓ 已应用 ${e.operationCount || 0} 个安全文件操作${e.files?.length ? `\n${e.files.join('\n')}` : ''}`);
      } else if (e.type === 'code_agent_checkpoint') {
        chatAI(`● 第 ${e.round || 1} 轮检查点已保存${e.path ? `：${e.path}` : ''}`);
      } else if (e.type === 'code_agent_diagnosis') {
        chatAI(`${e.issueCount ? '⚠' : '✓'} 第 ${e.round || 1} 轮诊断${e.issueCount ? `：仍有 ${e.issueCount} 项\n${(e.issues || []).map((issue) => `• ${issue}`).join('\n')}` : '：契约与语法通过'}`);
      } else if (e.type === 'code_agent_complete') {
        chatAI(`${e.success ? '✓' : '✗'} AI Coding Agent ${e.success ? '完成' : '停止'} · ${e.rounds || 0} 轮 · 写入 ${e.written || 0} 个文件${e.issueCount ? ` · 未解决 ${e.issueCount} 项` : ''}${e.path ? `\n检查点：${e.path}` : ''}`);
      } else if (e.type === 'review_repair_batch') {
        const previous = usePipeline.getState().repairActivity;
        const now = Date.now();
        const base = previous || { running: true, startedAt: now, endedAt: null, current: 0, total: e.total || 1, completed: 0, failed: 0, file: '', category: '' };
        const status = String(e.status || '');
        const terminal = ['completed', 'failed', 'skipped', 'stopped'].includes(status);
        setRepairActivity({ ...base, running: true, endedAt: null, current: e.index || base.current, total: e.total || base.total, completed: terminal ? Math.max(base.completed, e.index || 0) : base.completed, failed: ['failed', 'stopped'].includes(status) ? base.failed + 1 : base.failed, file: e.file || base.file, category: e.category || base.category });
        if (e.status === 'failed') chatAI(`✗ Review 回修批次 ${e.index || 1}/${e.total || 1} 失败 · ${e.file || e.category || '工作区'}\n${e.error || '未知错误'}`);
      } else if (e.type === 'review_repair_complete') {
        const previous = usePipeline.getState().repairActivity;
        if (previous) setRepairActivity({ ...previous, running: false, endedAt: Date.now(), completed: previous.total });
        chatAI(`${e.outcome === 'converged' ? '✓' : '⚠'} Review 回修${e.outcome === 'converged' ? '已收敛' : '已停止'} · 解决 ${e.resolved || 0}/${e.requested || 0} · 回滚 ${e.rolledBackBatches || 0} 批 · ${Math.round((e.durationMs || 0) / 1000)}秒`);
      } else if (e.type === 'quality_gate_step') {
        chatAI(`${e.ok ? '✓' : '✗'} 品質門禁 · ${e.name || '檢查'}${e.output ? `\n${e.output}` : ''}`);
      } else if (e.type === 'quality_gate_summary') {
        chatAI(`${e.success ? '✓' : '✗'} AI Coding 品質門禁${e.success ? '全部通過' : `未通過（${e.contractCount || 0} 項）`}\n${(e.steps || []).map((step) => `${step.ok ? '✓' : '✗'} ${step.name}`).join(' · ')}`);
      } else if (e.type === 'browser_run_start') {
        chatAI(`▶ 浏览器测试 · ${e.headless ? '后台运行' : '可视模式'}\n${e.baseUrl || ''}`);
      } else if (e.type === 'browser_step') {
        chatAI(`${e.ok ? '✓' : '✗'} 浏览器 · ${e.name || '步骤'}${e.url ? `\n${e.url}` : ''}${e.path ? `\n证据：${e.path}` : ''}${e.error ? `\n${e.error}` : ''}`);
      } else if (e.type === 'browser_console' && e.level === 'error') {
        chatAI(`✗ 浏览器 Console：${e.text || ''}`);
      } else if (e.type === 'browser_run_complete') {
        chatAI(`${e.ok ? '✓' : '✗'} 浏览器测试${e.ok ? '通过' : '失败'}${e.runId ? ` · ${e.runId}` : ''}${e.issues?.length ? `\n${e.issues.join('\n')}` : ''}${e.artifacts?.root ? `\n证据目录：${e.artifacts.root}` : ''}`);
      } else if (e.type === 'browser_agent_started') {
        chatAI(`▶ 浏览器 Agent 已连接\n${e.baseUrl || ''}`);
      } else if (e.type === 'browser_tool_start') {
        const now = Date.now();
        if (!activityRef.current.startedAt) activityRef.current.startedAt = now;
        activityRef.current.operationCount += 1;
        activityRef.current.lastTool = `browser_${e.tool || 'tool'}`;
        setAgentActivity({ running: true, startedAt: activityRef.current.startedAt, endedAt: null, operationCount: activityRef.current.operationCount, lastTool: activityRef.current.lastTool });
      } else if (e.type === 'browser_tool_complete') {
        if (e.ok === false && e.error) chatAI(`✗ 浏览器操作失败 · browser_${e.tool || 'tool'}\n${e.error}`);
      } else if (e.type === 'browser_agent_stopped') {
        chatAI(`■ 浏览器 Agent 已结束${e.artifactRoot ? `\n证据目录：${e.artifactRoot}` : ''}`);
        finishActivity();
      } else if (e.type === 'agent_settled') {
        settleStream();
        finishActivity();
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
