const crypto = require('crypto');
const { AgentEventStream } = require('./event-stream');
const { ToolRegistry } = require('./tool-registry');
const { AgentError, AgentCancelledError, AgentBudgetError } = require('./errors');

const STATES = Object.freeze(['created', 'planning', 'running', 'verifying', 'paused', 'completed', 'failed', 'cancelled']);
const TERMINAL = new Set(['completed', 'failed', 'cancelled']);
const TRANSITIONS = Object.freeze({
  created: new Set(['planning', 'running', 'failed', 'cancelled']),
  planning: new Set(['running', 'verifying', 'paused', 'completed', 'failed', 'cancelled']),
  running: new Set(['planning', 'verifying', 'paused', 'completed', 'failed', 'cancelled']),
  verifying: new Set(['running', 'paused', 'completed', 'failed', 'cancelled']),
  paused: new Set(['planning', 'running', 'failed', 'cancelled']),
  completed: new Set(), failed: new Set(), cancelled: new Set(),
});

function serializeError(error) {
  return { name: error && error.name || 'Error', code: error && error.code || 'AGENT_FAILED', message: error && error.message || String(error), details: error && error.details };
}

function normalizeBudgets(value = {}) {
  return {
    maxTurns: Math.max(1, Number(value.maxTurns || 40)),
    maxToolCalls: Math.max(1, Number(value.maxToolCalls || 300)),
    maxDurationMs: Math.max(1000, Number(value.maxDurationMs || 30 * 60 * 1000)),
    maxTokens: Math.max(1, Number(value.maxTokens || 1_000_000)),
  };
}

class AgentKernel {
  constructor(options = {}) {
    if (typeof options.executor !== 'function') throw new AgentError('AGENT_EXECUTOR_INVALID', 'AgentKernel 缺少 executor');
    this.agentId = String(options.agentId || 'taskflow-agent');
    this.version = String(options.version || '0.1.0');
    this.executor = options.executor;
    this.tools = options.tools instanceof ToolRegistry ? options.tools : new ToolRegistry(options.tools || []);
    this.policy = options.policy || null;
    this.store = options.store || null;
    this.onEvent = typeof options.onEvent === 'function' ? options.onEvent : null;
    this.defaultBudgets = normalizeBudgets(options.budgets);
    this.clock = options.clock || (() => Date.now());
    this.active = new Map();
  }

  run(input, options = {}) { return this._start(input, options); }

  resume(runId, input, options = {}) {
    if (!this.store) throw new AgentError('AGENT_RESUME_UNAVAILABLE', '未配置 Agent run store');
    const snapshot = this.store.load(runId);
    if (!snapshot) throw new AgentError('AGENT_RUN_NOT_FOUND', `Agent 运行不存在：${runId}`);
    if (TERMINAL.has(snapshot.status)) throw new AgentError('AGENT_RUN_TERMINAL', `Agent 运行已结束：${snapshot.status}`);
    return this._start(input === undefined ? snapshot.input : input, { ...options, runId, resumeFrom: snapshot });
  }

  _start(input, options) {
    const runId = options.runId || crypto.randomUUID();
    if (this.active.has(runId)) throw new AgentError('AGENT_RUN_ACTIVE', `Agent 运行仍在执行：${runId}`);
    const startedAtMs = this.clock();
    const createdAt = new Date(startedAtMs).toISOString();
    const controller = new AbortController();
    const stream = new AgentEventStream();
    const instructions = [];
    const registry = this.tools;
    const policy = this.policy;
    const budgets = normalizeBudgets({ ...this.defaultBudgets, ...(options.budgets || {}) });
    const previous = options.resumeFrom;
    let snapshot = previous ? {
      ...previous, status: previous.status === 'paused' ? 'paused' : 'created', input, updatedAt: createdAt,
      resumeCount: Number(previous.resumeCount || 0) + 1, error: null,
    } : {
      schemaVersion: 1, runId, agentId: this.agentId, agentVersion: this.version, status: 'created', input,
      metadata: options.metadata || {}, budgets, usage: { turns: 0, toolCalls: 0, tokens: 0, durationMs: 0 },
      sequence: 0, createdAt, updatedAt: createdAt, resumeCount: 0, error: null,
    };
    snapshot.metadata = { ...(snapshot.metadata || {}), ...(options.metadata || {}) };
    snapshot.budgets = budgets;
    snapshot.usage = { turns: 0, toolCalls: 0, tokens: 0, durationMs: 0, ...(snapshot.usage || {}) };
    if (this.store) {
      if (previous) this.store.update(runId, snapshot);
      else this.store.create(snapshot);
    }

    const emit = (type, payload = {}) => {
      snapshot.sequence = Number(snapshot.sequence || 0) + 1;
      snapshot.updatedAt = new Date(this.clock()).toISOString();
      snapshot.usage.durationMs = Math.max(0, this.clock() - startedAtMs);
      const event = { id: `${runId}:${snapshot.sequence}`, runId, agentId: this.agentId, agentVersion: this.version, sequence: snapshot.sequence, at: snapshot.updatedAt, type, ...payload };
      if (this.store) { this.store.appendEvent(runId, event); this.store.update(runId, snapshot); }
      stream.push(event);
      if (this.onEvent) { try { this.onEvent(event); } catch {} }
      return event;
    };
    const checkBudget = () => {
      if (controller.signal.aborted) throw controller.signal.reason instanceof Error ? controller.signal.reason : new AgentCancelledError();
      const duration = this.clock() - startedAtMs;
      if (duration > budgets.maxDurationMs) throw new AgentBudgetError('运行时间', budgets.maxDurationMs, duration);
      if (snapshot.usage.turns > budgets.maxTurns) throw new AgentBudgetError('轮次', budgets.maxTurns, snapshot.usage.turns);
      if (snapshot.usage.toolCalls > budgets.maxToolCalls) throw new AgentBudgetError('工具调用', budgets.maxToolCalls, snapshot.usage.toolCalls);
      if (snapshot.usage.tokens > budgets.maxTokens) throw new AgentBudgetError('Token', budgets.maxTokens, snapshot.usage.tokens);
    };
    const transition = (next, detail = {}) => {
      if (!STATES.includes(next)) throw new AgentError('AGENT_STATE_INVALID', `未知 Agent 状态：${next}`);
      if (snapshot.status === next) return snapshot;
      if (!TRANSITIONS[snapshot.status] || !TRANSITIONS[snapshot.status].has(next)) throw new AgentError('AGENT_STATE_TRANSITION_INVALID', `Agent 状态不能从 ${snapshot.status} 转为 ${next}`);
      const previousState = snapshot.status;
      snapshot.status = next;
      emit('agent.state.changed', { previous: previousState, state: next, detail });
      return snapshot;
    };
    const context = {
      runId,
      signal: controller.signal,
      metadata: snapshot.metadata,
      tools: this.tools.list(),
      emit,
      setState: transition,
      throwIfAborted: checkBudget,
      nextTurn(label) {
        snapshot.usage.turns += 1; checkBudget();
        emit('agent.turn.started', { turn: snapshot.usage.turns, label: label || null });
        return snapshot.usage.turns;
      },
      recordTool(name, details = {}) {
        snapshot.usage.toolCalls += 1; checkBudget();
        emit('agent.tool.observed', { tool: String(name || 'tool'), toolCall: snapshot.usage.toolCalls, details });
      },
      executeTool: async (name, toolInput) => {
        snapshot.usage.toolCalls += 1; checkBudget();
        const call = snapshot.usage.toolCalls;
        emit('agent.tool.started', { tool: name, toolCall: call });
        try {
          const result = await registry.execute(name, toolInput, { runId, signal: controller.signal, policy, metadata: snapshot.metadata });
          emit('agent.tool.completed', { tool: name, toolCall: call });
          return result;
        } catch (error) {
          emit('agent.tool.failed', { tool: name, toolCall: call, error: serializeError(error) });
          throw error;
        }
      },
      consumeUsage(usage = {}) {
        snapshot.usage.tokens += Math.max(0, Number(usage.tokens || Number(usage.promptTokens || 0) + Number(usage.completionTokens || 0)));
        checkBudget(); emit('agent.usage.updated', { usage: { ...snapshot.usage } });
      },
      checkpoint: (data, label = 'latest') => {
        const saved = this.store ? this.store.checkpoint(runId, label, data) : { runId, label, data };
        emit('agent.checkpoint.saved', { label: saved.label }); return saved;
      },
      loadCheckpoint: (label) => this.store ? this.store.loadCheckpoint(runId, label) : null,
      takeInstructions() { return instructions.splice(0); },
      registry,
      policy,
    };

    const externalAbort = () => controller.abort(options.signal.reason instanceof Error ? options.signal.reason : new AgentCancelledError());
    if (options.signal) {
      if (options.signal.aborted) externalAbort();
      else options.signal.addEventListener('abort', externalAbort, { once: true });
    }
    const cancel = (reason) => {
      if (controller.signal.aborted || TERMINAL.has(snapshot.status)) return false;
      controller.abort(reason instanceof Error ? reason : new AgentCancelledError(reason));
      return true;
    };
    const send = (message) => {
      if (TERMINAL.has(snapshot.status)) return false;
      instructions.push(message); emit('agent.instruction.received', { message }); return true;
    };
    const handle = { id: runId, events: stream, cancel, send, snapshot: () => ({ ...snapshot, usage: { ...snapshot.usage } }) };
    this.active.set(runId, handle);
    emit(previous ? 'agent.run.resumed' : 'agent.run.started', { agentId: this.agentId, version: this.version });

    handle.result = Promise.resolve().then(async () => {
      try {
        checkBudget();
        const result = await this.executor(input, context);
        checkBudget();
        if (!TERMINAL.has(snapshot.status)) transition('completed');
        snapshot.result = result; snapshot.error = null;
        emit('agent.run.completed', { usage: { ...snapshot.usage } });
        return result;
      } catch (error) {
        const cancelled = controller.signal.aborted || error && (error.code === 'AGENT_CANCELLED' || error.name === 'AbortError' || error.code === 'JOB_CANCELLED');
        const finalError = cancelled && !(error instanceof Error) ? new AgentCancelledError() : error;
        if (!TERMINAL.has(snapshot.status)) transition(cancelled ? 'cancelled' : 'failed', { error: serializeError(finalError) });
        snapshot.error = serializeError(finalError);
        emit(cancelled ? 'agent.run.cancelled' : 'agent.run.failed', { error: snapshot.error, usage: { ...snapshot.usage } });
        throw finalError;
      } finally {
        snapshot.usage.durationMs = Math.max(0, this.clock() - startedAtMs);
        snapshot.updatedAt = new Date(this.clock()).toISOString();
        if (this.store) this.store.update(runId, snapshot);
        if (options.signal) options.signal.removeEventListener('abort', externalAbort);
        this.active.delete(runId); stream.close();
      }
    });
    // Prevent a cancelled UI job from becoming an unhandled rejection before its caller awaits result.
    handle.result.catch(() => {});
    return handle;
  }
}

function createAgent(options) { return new AgentKernel(options); }

module.exports = { STATES, TERMINAL, TRANSITIONS, AgentKernel, createAgent, normalizeBudgets, serializeError };
