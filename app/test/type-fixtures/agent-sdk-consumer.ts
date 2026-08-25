import {
  VERSION, createAgent, createSessionAdapter, MemoryRunStore, ToolRegistry,
  type AgentContext, type AgentEvent, type AgentPolicy,
} from '../../packages/agent-sdk';

const tools = new ToolRegistry([{
  name: 'example.double',
  inputSchema: { type: 'object', required: ['value'] },
  execute: (input: unknown) => Number((input as { value: number }).value) * 2,
}]);

const events: AgentEvent[] = [];
const policy: AgentPolicy = ({ tool }) => ({ allowed: tool.name === 'example.double' });
const sessionAdapter = createSessionAdapter(() => ({
  prompt: async (prompt: string) => ({ text: prompt }),
  dispose: () => undefined,
}));
const agent = createAgent<{ value: number }, { value: number }>({
  agentId: `consumer-${VERSION}`,
  store: new MemoryRunStore(),
  tools,
  policy,
  onEvent: (event) => events.push(event),
  executor: async (input, context: AgentContext) => {
    context.setState('running');
    return { value: await context.executeTool<number>('example.double', input) };
  },
});

void agent.run({ value: 21 }).result;
void sessionAdapter.open().dispose();
void events;
