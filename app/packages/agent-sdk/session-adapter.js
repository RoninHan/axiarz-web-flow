const { AgentError } = require('./errors');

class SessionAdapter {
  constructor(factory) {
    if (typeof factory !== 'function') throw new AgentError('AGENT_SESSION_INVALID', '会话适配器需要 factory');
    this.factory = factory;
  }

  open(context = {}) {
    const session = this.factory(context);
    if (!session || typeof session.prompt !== 'function' || typeof session.dispose !== 'function') {
      throw new AgentError('AGENT_SESSION_INVALID', '会话必须实现 prompt() 与 dispose()');
    }
    return session;
  }
}

function createSessionAdapter(factory) { return new SessionAdapter(factory); }

module.exports = { SessionAdapter, createSessionAdapter };
