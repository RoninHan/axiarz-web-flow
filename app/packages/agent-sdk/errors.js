class AgentError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'AgentError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

class AgentCancelledError extends AgentError {
  constructor(message = 'Agent 运行已取消') {
    super('AGENT_CANCELLED', message);
    this.name = 'AgentCancelledError';
  }
}

class AgentBudgetError extends AgentError {
  constructor(kind, limit, actual) {
    super('AGENT_BUDGET_EXCEEDED', `Agent ${kind} 超出预算：${actual}/${limit}`, { kind, limit, actual });
    this.name = 'AgentBudgetError';
  }
}

class AgentPolicyError extends AgentError {
  constructor(tool, reason) {
    super('AGENT_POLICY_DENIED', `工具 ${tool} 未获授权：${reason || '策略拒绝'}`, { tool, reason });
    this.name = 'AgentPolicyError';
  }
}

module.exports = { AgentError, AgentCancelledError, AgentBudgetError, AgentPolicyError };
