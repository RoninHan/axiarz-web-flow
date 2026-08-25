const { AgentError, AgentPolicyError } = require('./errors');
const { validateSchema } = require('./schema');

class ToolRegistry {
  constructor(tools = []) {
    this.tools = new Map();
    for (const tool of tools) this.register(tool);
  }

  register(definition) {
    const name = String(definition && definition.name || '').trim();
    if (!/^[a-zA-Z][a-zA-Z0-9_.-]{1,79}$/.test(name)) throw new AgentError('AGENT_TOOL_INVALID', `工具名称无效：${name || '(空)'}`);
    if (typeof definition.execute !== 'function') throw new AgentError('AGENT_TOOL_INVALID', `工具 ${name} 缺少 execute`);
    if (this.tools.has(name)) throw new AgentError('AGENT_TOOL_DUPLICATE', `工具已注册：${name}`);
    this.tools.set(name, Object.freeze({
      name,
      description: String(definition.description || ''),
      inputSchema: definition.inputSchema || { type: 'object' },
      execute: definition.execute,
      risk: definition.risk || 'low',
      tags: Array.isArray(definition.tags) ? [...definition.tags] : [],
    }));
    return this;
  }

  has(name) { return this.tools.has(name); }
  get(name) { return this.tools.get(name) || null; }
  list() {
    return [...this.tools.values()].map(({ execute, ...definition }) => ({ ...definition }));
  }

  async execute(name, input, context = {}) {
    const tool = this.tools.get(name);
    if (!tool) throw new AgentError('AGENT_TOOL_NOT_FOUND', `未知工具：${name}`);
    const errors = validateSchema(tool.inputSchema, input);
    if (errors.length) throw new AgentError('AGENT_TOOL_INPUT_INVALID', `工具 ${name} 输入无效：${errors.join('；')}`, { errors });
    const policy = context.policy;
    const decision = policy
      ? await (typeof policy === 'function' ? policy({ tool: this.list().find((item) => item.name === name), input, context }) : policy.authorize({ tool, input, context }))
      : { allowed: true };
    if (decision === false || (decision && decision.allowed === false)) throw new AgentPolicyError(name, decision && decision.reason);
    return tool.execute(input, context);
  }
}

module.exports = { ToolRegistry };
