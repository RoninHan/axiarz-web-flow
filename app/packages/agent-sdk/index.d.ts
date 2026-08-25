export const VERSION: string;
export const STATES: readonly AgentStatus[];
export const TERMINAL: ReadonlySet<AgentStatus>;

export type AgentStatus = 'created' | 'planning' | 'running' | 'verifying' | 'paused' | 'completed' | 'failed' | 'cancelled';
export type JsonSchema = Record<string, unknown>;

export interface AgentBudgets {
  maxTurns?: number;
  maxToolCalls?: number;
  maxDurationMs?: number;
  maxTokens?: number;
}

export interface AgentUsage {
  turns: number;
  toolCalls: number;
  tokens: number;
  durationMs: number;
}

export interface AgentEvent {
  id: string;
  runId: string;
  agentId: string;
  agentVersion: string;
  sequence: number;
  at: string;
  type: string;
  [key: string]: unknown;
}

export interface AgentSnapshot<Input = unknown, Result = unknown> {
  schemaVersion: number;
  runId: string;
  agentId: string;
  agentVersion: string;
  status: AgentStatus;
  input: Input;
  metadata: Record<string, unknown>;
  budgets: Required<AgentBudgets>;
  usage: AgentUsage;
  sequence: number;
  createdAt: string;
  updatedAt: string;
  resumeCount: number;
  result?: Result;
  error: SerializedAgentError | null;
}

export interface SerializedAgentError {
  name: string;
  code: string;
  message: string;
  details?: unknown;
}

export interface Checkpoint<Data = unknown> {
  runId: string;
  label: string;
  at?: string;
  data: Data;
}

export interface RunStore {
  create(snapshot: AgentSnapshot): AgentSnapshot;
  load(runId: string): AgentSnapshot | null;
  update(runId: string, patch: Partial<AgentSnapshot>): AgentSnapshot;
  appendEvent(runId: string, event: AgentEvent): void;
  events(runId: string): AgentEvent[];
  checkpoint(runId: string, label: string, data: unknown): Checkpoint;
  loadCheckpoint(runId: string, label?: string): Checkpoint | null;
  list(): AgentSnapshot[];
  findLatest(predicate?: (run: AgentSnapshot) => boolean): AgentSnapshot | null;
}

export interface ToolDefinition<Input = unknown, Output = unknown> {
  name: string;
  description?: string;
  inputSchema?: JsonSchema;
  risk?: string;
  tags?: string[];
  execute(input: Input, context: ToolExecutionContext): Output | Promise<Output>;
}

export interface ToolExecutionContext {
  runId: string;
  signal: AbortSignal;
  policy?: AgentPolicy | null;
  metadata: Record<string, unknown>;
}

export interface PolicyDecision { allowed: boolean; reason?: string; [key: string]: unknown }
export type AgentPolicy = ((request: { tool: Omit<ToolDefinition, 'execute'>; input: unknown; context: ToolExecutionContext }) => boolean | PolicyDecision | Promise<boolean | PolicyDecision>)
  | { authorize(request: { tool: ToolDefinition; input: unknown; context: ToolExecutionContext }): boolean | PolicyDecision | Promise<boolean | PolicyDecision> };

export interface AgentContext {
  readonly runId: string;
  readonly signal: AbortSignal;
  readonly metadata: Record<string, unknown>;
  readonly tools: Array<Omit<ToolDefinition, 'execute'>>;
  emit(type: string, payload?: Record<string, unknown>): AgentEvent;
  setState(state: AgentStatus, detail?: Record<string, unknown>): AgentSnapshot;
  throwIfAborted(): void;
  nextTurn(label?: string): number;
  recordTool(name: string, details?: Record<string, unknown>): void;
  executeTool<Output = unknown>(name: string, input: unknown): Promise<Output>;
  consumeUsage(usage: { tokens?: number; promptTokens?: number; completionTokens?: number }): void;
  checkpoint<Data = unknown>(data: Data, label?: string): Checkpoint<Data>;
  loadCheckpoint<Data = unknown>(label?: string): Checkpoint<Data> | null;
  takeInstructions(): unknown[];
  readonly registry: ToolRegistry;
  readonly policy: AgentPolicy | null;
}

export interface AgentRunOptions {
  runId?: string;
  signal?: AbortSignal;
  metadata?: Record<string, unknown>;
  budgets?: AgentBudgets;
}

export interface AgentHandle<Result = unknown> {
  id: string;
  events: AgentEventStream<AgentEvent>;
  result: Promise<Result>;
  cancel(reason?: string | Error): boolean;
  send(message: unknown): boolean;
  snapshot(): AgentSnapshot<unknown, Result>;
}

export interface AgentOptions<Input = unknown, Result = unknown> {
  agentId?: string;
  version?: string;
  executor(input: Input, context: AgentContext): Result | Promise<Result>;
  tools?: ToolRegistry | ToolDefinition[];
  policy?: AgentPolicy | null;
  store?: RunStore | null;
  budgets?: AgentBudgets;
  onEvent?(event: AgentEvent): void;
  clock?: () => number;
}

export class AgentKernel<Input = unknown, Result = unknown> {
  constructor(options: AgentOptions<Input, Result>);
  run(input: Input, options?: AgentRunOptions): AgentHandle<Result>;
  resume(runId: string, input?: Input, options?: AgentRunOptions): AgentHandle<Result>;
}

export function createAgent<Input = unknown, Result = unknown>(options: AgentOptions<Input, Result>): AgentKernel<Input, Result>;

export class ToolRegistry {
  constructor(tools?: ToolDefinition[]);
  register(definition: ToolDefinition): this;
  has(name: string): boolean;
  get(name: string): ToolDefinition | null;
  list(): Array<Omit<ToolDefinition, 'execute'>>;
  execute<Output = unknown>(name: string, input: unknown, context?: Partial<ToolExecutionContext>): Promise<Output>;
}

export class AgentEventStream<Event = AgentEvent> implements AsyncIterableIterator<Event> {
  push(event: Event): boolean;
  close(): void;
  fail(error: Error): void;
  next(): Promise<IteratorResult<Event>>;
  [Symbol.asyncIterator](): AsyncIterableIterator<Event>;
}

export class FileRunStore implements RunStore {
  constructor(root: string);
  create(snapshot: AgentSnapshot): AgentSnapshot;
  load(runId: string): AgentSnapshot | null;
  update(runId: string, patch: Partial<AgentSnapshot>): AgentSnapshot;
  appendEvent(runId: string, event: AgentEvent): void;
  events(runId: string): AgentEvent[];
  checkpoint(runId: string, label: string, data: unknown): Checkpoint;
  loadCheckpoint(runId: string, label?: string): Checkpoint | null;
  list(): AgentSnapshot[];
  findLatest(predicate?: (run: AgentSnapshot) => boolean): AgentSnapshot | null;
}

export class MemoryRunStore implements RunStore {
  constructor();
  create(snapshot: AgentSnapshot): AgentSnapshot;
  load(runId: string): AgentSnapshot | null;
  update(runId: string, patch: Partial<AgentSnapshot>): AgentSnapshot;
  appendEvent(runId: string, event: AgentEvent): void;
  events(runId: string): AgentEvent[];
  checkpoint(runId: string, label: string, data: unknown): Checkpoint;
  loadCheckpoint(runId: string, label?: string): Checkpoint | null;
  list(): AgentSnapshot[];
  findLatest(predicate?: (run: AgentSnapshot) => boolean): AgentSnapshot | null;
}

export interface AgentSession {
  prompt(prompt: string): Promise<{ text: string; [key: string]: unknown }>;
  dispose(): void;
}

export class SessionAdapter {
  constructor(factory: (context?: Record<string, unknown>) => AgentSession);
  open(context?: Record<string, unknown>): AgentSession;
}

export function createSessionAdapter(factory: (context?: Record<string, unknown>) => AgentSession): SessionAdapter;

export interface WorkerExecutorOptions {
  modulePath: string;
  trustedRoots: string[];
  moduleSha256?: string;
  killTimeoutMs?: number;
  startupTimeoutMs?: number;
  executionTimeoutMs?: number;
}

export class WorkerExecutor {
  constructor(options: WorkerExecutorOptions);
  execute(input: unknown, context: AgentContext): Promise<unknown>;
}

export function createWorkerExecutor(options: WorkerExecutorOptions): (input: unknown, context: AgentContext) => Promise<unknown>;
export function workerEnvironment(source?: NodeJS.ProcessEnv): NodeJS.ProcessEnv;

export class AgentError extends Error { code: string; details?: unknown; constructor(code: string, message: string, details?: unknown) }
export class AgentCancelledError extends AgentError { constructor(message?: string) }
export class AgentBudgetError extends AgentError { constructor(kind: string, limit: number, actual: number) }
export class AgentPolicyError extends AgentError { constructor(tool: string, reason?: string) }
