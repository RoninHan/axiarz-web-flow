export interface WorkflowSnapshot {
  schemaVersion: number;
  projectId: string;
  revision: number;
  activeStage: number;
  stages: Record<string, string>;
  attempts: Record<string, number>;
  currentJob: { id: string; stageId: number; attempt: number; status: string } | null;
}

export type WorkflowCommand =
  | { type: 'BEGIN_STAGE'; stageId: number; rerun?: boolean }
  | { type: 'STAGE_READY'; stageId: number; checksPassed?: boolean }
  | { type: 'COMPLETE_TEST_STAGE'; stageId: 5; checksPassed: boolean }
  | { type: 'FAIL_STAGE'; stageId: number; error?: string }
  | { type: 'REJECT_STAGE'; stageId: number; error?: string }
  | { type: 'CONFIRM_STAGE'; stageId: number; checksPassed?: boolean }
  | { type: 'REVERT_TO_STAGE'; stageId: number }
  | { type: 'CANCEL_STAGE'; stageId: number }
  | { type: 'INTERRUPT_RUNNING' };

// window.taskflow 橋接:Electron preload 暴露;瀏覽器(mock)模式為 null
export interface TaskflowBridge {
  openProject: () => Promise<{ dir: string; name: string; state: unknown } | null>;
  openWorkspace: (dir: string) => Promise<{ dir: string; name: string; state: unknown }>;
  listProjects: () => Promise<Array<{ dir: string; name: string; lastOpenedAt: string | null; available: boolean; pinned?: boolean }>>;
  updateRecentProject: (dir: string, action: 'pin' | 'unpin' | 'remove') => Promise<unknown>;
  tree: (dir: string) => Promise<string[]>;
  getProjectIndexInfo: (dir: string) => Promise<{ files: number; truncated: boolean; durationMs: number; cached: boolean }>;
  getProjectProfile: (dir: string) => Promise<ProjectProfile>;
  readFile: (dir: string, rel: string) => Promise<string>;
  writeFile: (dir: string, rel: string, content: string) => Promise<{ path: string; bytes: number }>;
  getInlineCompletion: (dir: string, rel: string, before: string, after: string, language: string) => Promise<{ text: string }>;
  askAgent: (dir: string, payload: { mode: 'plan' | 'ask'; message: string; context?: string; history?: Array<{ role: 'user' | 'assistant'; content: string }> }) => Promise<{ text: string; model: string }>;
  readSpec: (dir: string) => Promise<unknown>;
  readRequirement: (dir: string) => Promise<unknown>;
  saveRequirement: (dir: string, requirement: unknown) => Promise<unknown>;
  clarifyRequirement: (dir: string, requirement: unknown) => Promise<unknown>;
  validateSpec: (spec: unknown) => Promise<unknown>;
  previewMigration: (dir: string) => Promise<unknown>;
  applyMigration: (dir: string, preview: unknown) => Promise<unknown>;
  saveSpec: (dir: string, spec: unknown) => Promise<unknown>;
  saveState: (dir: string, state: unknown) => Promise<void>;
  readState: (dir: string) => Promise<unknown>;
  getWorkflow: (dir: string, recover?: boolean) => Promise<WorkflowSnapshot>;
  workflowCommand: (dir: string, command: WorkflowCommand) => Promise<{ state: WorkflowSnapshot; event: Record<string, unknown> }>;
  cancelJob: (dir: string, jobId: string, stageId: number) => Promise<{ cancelled: boolean; state: WorkflowSnapshot }>;
  getJob: (jobId: string) => Promise<Record<string, unknown> | null>;
  listJobs: () => Promise<Array<Record<string, unknown>>>;
  generateSpec: (dir: string, requirement: string, jobId?: string) => Promise<unknown>;
  assessComplexity: (spec: unknown) => Promise<{ tier: string; gatePlan: Record<string, string>; reasons?: string[] }>;
  generateCode: (dir: string, jobId?: string) => Promise<{ success: boolean; written: string[]; contract: string[]; rounds: number; batchErrors: Array<{ batch: string; code: string; message: string; round: number }>; validation?: { contractPassed: boolean; syntax: { ok: boolean; checked: number; errors: Array<{ file: string; message: string }> }; runtime?: { ok: boolean; steps: Array<{ name: string; ok: boolean; output: string }>; issues: string[]; logs: string } } }>;
  generateOpenPencilDesign: (dir: string, jobId?: string) => Promise<{ path: string; bytes: number; manifest: Record<string, unknown>; quality: DesignQuality }>;
  serveUI: (dir: string) => Promise<{ url: string }>;
  saveTweaks: (dir: string, tweaks: unknown[]) => Promise<void>;
  getOpenPencilStatus: () => Promise<{ available: boolean; version: string | null; source: string | null; error: string | null; skill?: { available: boolean; name?: string; version?: string; hash?: string; source?: string; error?: string } }>;
  importOpenPencilDesign: (dir: string) => Promise<{ path: string; bytes: number; manifest: Record<string, unknown> }>;
  analyzeOpenPencilDesign: (dir: string) => Promise<DesignQuality>;
  readOpenPencilDesignState: (dir: string) => Promise<{ path: string; manifest: Record<string, unknown>; quality: DesignQuality } | null>;
  modifyOpenPencilDesign: (dir: string, instruction: string) => Promise<{ summary: string; operations: Array<{ op: string; nodeId: string; value: unknown }>; quality: DesignQuality }>;
  saveChanges: (dir: string, list: string[]) => Promise<void>;
  readChanges: (dir: string) => Promise<string[]>;
  saveJson: (dir: string, name: string, data: unknown) => Promise<void>;
  readJson: (dir: string, name: string) => Promise<unknown>;
  getWebviewPreload: () => Promise<string>;
  generateTests: (dir: string, jobId?: string) => Promise<{ written: string[] }>;
  runTests: (dir: string, jobId?: string) => Promise<{ ok: boolean; pass: number; fail: number; code: number | null; output: string; issues: string[]; adapter?: { id: string; label: string; command: string }; quality: { ok: boolean; files: string[]; tests: number; assertions: number; skipped: number; focused: number; tautologies: number; issues: string[] } }>;
  runBrowserSmoke: (dir: string, jobId?: string, headless?: boolean) => Promise<{ runId: string; ok: boolean; baseUrl: string; headless: boolean; steps: Array<{ at: string; name: string; ok: boolean; url?: string; status?: number; path?: string; error?: string }>; issues: string[]; artifacts: { root: string; screenshot?: string } }>;
  startBrowserAgent: (dir: string, jobId?: string, headless?: boolean) => Promise<{ sessionId: string; baseUrl: string; headless: boolean; artifactRoot: string }>;
  connectUserChrome: (dir: string, endpoint: string, baseUrl: string) => Promise<{ sessionId: string; baseUrl: string; headless: false; externalChrome: true; paused: true; artifactRoot: string }>;
  runBrowserTool: (sessionId: string, tool: 'open' | 'click' | 'fill' | 'select' | 'press' | 'wait' | 'assert' | 'screenshot' | 'console' | 'network', args?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  stopBrowserAgent: (sessionId: string) => Promise<{ stopped: boolean; artifactRoot?: string }>;
  controlBrowserAgent: (sessionId: string, action: 'pause' | 'resume' | 'step' | 'takeover') => Promise<{ sessionId: string; paused: boolean }>;
  generateE2EPlan: (dir: string) => Promise<{ version: number; generatedAt: string; scenarios: Array<{ id: string; title: string; featureIds: string[]; priority: string; steps: Array<{ tool: string; args: Record<string, unknown> }> }> }>;
  runE2E: (dir: string, jobId: string | undefined, plan: unknown, onlyScenarioIds?: string[], headless?: boolean) => Promise<{ runId: string; ok: boolean; total: number; pass: number; fail: number; consoleErrors: number; serverErrors: number; results: Array<{ id: string; title: string; ok: boolean; durationMs: number; failure?: { message: string; category: string } | null; screenshot?: string | null }>; quality: { ok: boolean; p0Total: number; p0Covered: number; missingP0: string[]; issues: string[] }; artifacts: { root: string } }>;
  runHttpContract: (dir: string, jobId?: string) => Promise<{ pass: number; fail: number; flaky: number; attempts: number; baseUrl: string; logs: string; sandbox?: { enabled: boolean; runtime: string | null; image: string | null; warning: string | null }; history: Array<{ at: string; pass: number; fail: number; flaky: number; attempts: number; durationMs: number }>; auth: { tokenCaptured: boolean; actors: Array<{ role: string; tenantId: string | null; authenticated: boolean }> }; resources: Record<string, string>; results: Array<{ scenario: string; actor: string | null; tenantId: string | null; method: string; path: string; endpoint: string; status: number | null; expected: number[]; durationMs: number; ok: boolean; flaky?: boolean; issues: string[] }> }>;
  fixWithOutput: (dir: string, output: string, jobId?: string) => Promise<unknown>;
  reviewCode: (dir: string, jobId?: string) => Promise<{ schemaVersion: number; startedAt: string; completedAt: string; durationMs: number; findings: unknown[]; counts: { high: number; mid: number; low: number }; static: unknown; regression: { ok: boolean; checks: Record<string, boolean> }; gate: { ok: boolean; issues: string[] } }>;
  fixFindings: (dir: string, findings: unknown[]) => Promise<{ written: string[]; resolved: number; stillOpen: unknown[]; findings: unknown[]; report?: unknown; batches?: Array<{ id: string; file: string; category: string; issueCount: number; ok: boolean; error?: string }>; errors?: Array<{ id: string; file: string; category: string; issueCount: number; ok: boolean; error?: string }> }>;
  writeDocs: (dir: string, name: string, md: string) => Promise<void>;
  openExternal: (dir: string, rel: string) => Promise<string>;
  previewStart: (dir: string) => Promise<{ url: string; sandbox?: { enabled: boolean; runtime: string | null; image: string | null; warning: string | null } }>;
  previewStop: () => Promise<void>;
  onPreviewLog: (cb: (s: string) => void) => void;
  onAgentEvent: (cb: (ev: unknown) => void) => void;
  onJobEvent: (cb: (job: Record<string, unknown>) => void) => void;
  onOpenSettings: (cb: () => void) => void;
  onOpenTool: (cb: (tool: 'prompts' | 'templates' | 'adapters') => void) => void;
  onMenuCommand: (cb: (command: string) => void) => void;
  getSettings: () => Promise<Record<string, unknown>>;
  getProviderApiKey: (provider: string) => Promise<{ apiKey: string }>;
  setSettings: (s: Record<string, unknown>) => Promise<void>;
  testSettings: (s: Record<string, unknown>) => Promise<{ ok: boolean; durationMs: number; model: string; output?: string; error?: string }>;
  openDemo: () => Promise<void>;
  getUsage: () => Promise<{ promptTokens: number; completionTokens: number; calls: number }>;
  resetUsage: () => Promise<void>;
  getDiagnostics: (dir: string) => Promise<{ recent: unknown[]; interrupted: boolean }>;
  exportDiagnostics: (dir: string) => Promise<{ canceled: boolean; path?: string }>;
  listPrompts: (dir: string) => Promise<Array<{ id: string; operation: string; at: string | null; model: string | null; provider: string | null; promptVersion: string | null }>>;
  readPrompt: (dir: string, id: string) => Promise<{ operation: string; at: string; model: string | null; provider: string | null; promptVersion: string | null; system: string; user: string }>;
  listVersions: (dir: string) => Promise<Array<{ id: string; type: string; current: boolean; at: string | null; summary: string }>>;
  readVersion: (dir: string, id: string) => Promise<{ id: string; type: string; content: string; diff: { changedLines: number; currentLines: number; selectedLines: number } }>;
  rollbackVersion: (dir: string, id: string) => Promise<{ ok: boolean; type: string }>;
  getTrends: (dir: string) => Promise<{ contract: Array<Record<string, unknown>>; e2e: Array<Record<string, unknown>>; review: Array<Record<string, unknown>>; llm: Array<Record<string, unknown>> }>;
  getGitSummary: (dir: string) => Promise<{ available: boolean; branch: string | null; head: string | null; files: Array<{ code: string; path: string; staged: boolean; working: boolean; untracked: boolean }>; staged: number; working: number; untracked: number }>;
  initializeGit: (dir: string, branch?: string) => Promise<{ initialized: boolean; available: boolean; branch: string | null; head: string | null; files: Array<{ code: string; path: string; staged: boolean; working: boolean; untracked: boolean }>; staged: number; working: number; untracked: number }>;
  getGitDiff: (dir: string, rel: string, staged: boolean) => Promise<{ content: string; truncated: boolean }>;
  createGitCheckpoint: (dir: string) => Promise<{ id: string; path: string; files: number; patchBytes: number }>;
  mutateGit: (dir: string, action: 'stage' | 'unstage' | 'stage-all' | 'unstage-all' | 'commit', rel?: string, message?: string) => Promise<{ available: boolean; branch: string | null; head: string | null; files: Array<{ code: string; path: string; staged: boolean; working: boolean; untracked: boolean }>; staged: number; working: number; untracked: number }>;
  getDelivery: (dir: string) => Promise<{ policy: Record<string, unknown>; evaluation: { ok: boolean; checks: Array<{ id: string; label: string; ok: boolean; detail: string }> } }>;
  setQualityPolicy: (dir: string, id: 'fast' | 'balanced' | 'strict') => Promise<{ policy: Record<string, unknown>; evaluation: { ok: boolean; checks: Array<{ id: string; label: string; ok: boolean; detail: string }> } }>;
  previewCI: (dir: string) => Promise<{ path: string; content: string; sha256: string; policy: Record<string, unknown> }>;
  applyCI: (dir: string, sha256: string) => Promise<{ path: string; sha256: string }>;
  exportWorkspaceBackup: (dir: string) => Promise<{ canceled: boolean; path?: string; manifest?: { files: number; bytes: number } }>;
  inspectWorkspaceBackup: () => Promise<{ canceled: boolean; id?: string; preview?: { workspaceName: string; createdAt: string; files: number; bytes: number; paths: string[]; truncated: boolean } }>;
  restoreWorkspaceBackup: (dir: string, id: string) => Promise<{ restored: number; overwritten: number; backupRoot: string }>;
  listTemplates: () => Promise<Array<{ id: string; name: string; description: string; createdAt: string; sourceName: string; hasRequirement: boolean; hasSpec: boolean; stack: string | null }>>;
  createTemplate: (dir: string, name: string, description: string) => Promise<{ id: string; name: string }>;
  chooseTemplateTarget: (id: string) => Promise<{ canceled: boolean; dir?: string; preview?: { template: { name: string }; conflicts: string[]; writes: string[]; token: string } }>;
  applyTemplate: (id: string, dir: string, token: string) => Promise<{ dir: string; applied: string[] }>;
  removeTemplate: (id: string) => Promise<{ removed: boolean }>;
  listStackAdapters: () => Promise<StackAdapter[]>;
  saveStackAdapter: (adapter: Pick<StackAdapter, 'id' | 'label' | 'family' | 'entry' | 'depFile' | 'frontend' | 'backend' | 'database' | 'auth' | 'packageManager' | 'agentInstructions'>) => Promise<StackAdapter>;
  removeStackAdapter: (id: string) => Promise<{ removed: boolean }>;
  previewAuditBundle: (dir: string) => Promise<{ files: Array<{ path: string; bytes: number; sha256: string }>; totalBytes: number; token: string; excluded: string[] }>;
  createAuditBundle: (dir: string, token: string) => Promise<{ id: string; path: string; files: number; totalBytes: number }>;
  listExtensions: () => Promise<ExtensionManifest[]>;
  registerExtension: (manifest: ExtensionManifest) => Promise<ExtensionManifest>;
  removeExtension: (id: string) => Promise<{ removed: boolean }>;
  listMarketplaceExtensions: () => Promise<MarketplaceExtension[]>;
  searchMarketplaceExtensions: (options: { query: string; offset: number; size: number }) => Promise<{ entries: MarketplaceExtension[]; offset: number; total: number }>;
  getMarketplaceExtension: (options: { namespace: string; name: string; version?: string }) => Promise<MarketplaceExtension>;
  installMarketplaceExtension: (options: { namespace: string; name: string; version?: string }) => Promise<MarketplaceExtension>;
  removeMarketplaceExtension: (options: { namespace: string; name: string }) => Promise<{ removed: boolean }>;
  setMarketplaceExtensionEnabled: (options: { namespace: string; name: string; enabled: boolean }) => Promise<MarketplaceExtension>;
  getExtensionRuntimeCatalog: () => Promise<{ themes: Array<{ extensionId: string; id: string; label: string; uiTheme: string; content: string }>; languages: Array<{ extensionId: string; id: string; aliases: string[]; extensions: string[] }>; snippets: Array<{ extensionId: string; language: string; content: string }> }>;
  installExtensionFromFile: () => Promise<{ canceled: boolean; manifest?: ExtensionManifest }>;
  getHealth: (dir: string) => Promise<{ checkedAt: string; status: 'healthy' | 'degraded' | 'unhealthy'; runtime: Record<string, string>; checks: Array<{ id: string; label: string; ok: boolean; detail: string; required: boolean }> }>;
  previewRetention: (dir: string, policy: RetentionPolicy) => Promise<RetentionPreview>;
  applyRetention: (dir: string, policy: RetentionPolicy, token: string) => Promise<{ moved: number; bytes: number; runId: string | null }>;
  listRetentionTrash: (dir: string) => Promise<Array<{ runId: string; createdAt: string; totalBytes: number; items: unknown[] }>>;
  restoreRetention: (dir: string, runId: string) => Promise<{ restored: number }>;
}

export interface RetentionPolicy { days: number; categories: Array<'llm' | 'tests' | 'bundles' | 'checkpoints'>; }
export interface RetentionPreview { policy: RetentionPolicy; items: Array<{ category: string; label: string; path: string; bytes: number; mtimeMs: number }>; totalBytes: number; token: string; recoverable: boolean; }

export interface ExtensionManifest { taskflowExtension: 1; id: string; name: string; version: string; description: string; capabilities: Array<'read:spec' | 'read:reports' | 'write:artifacts'>; }
export interface MarketplaceExtension {
  kind: 'open-vsx'; id: string; namespace: string; name: string; displayName: string; version: string; description: string;
  verified: boolean; deprecated: boolean; downloadCount: number; averageRating: number; reviewCount: number; timestamp: string;
  categories: string[]; tags: string[]; license: string; homepage: string; repository: string; iconUrl: string;
  installedAt?: string; enabled?: boolean; packageSha256?: string; packageBytes?: number; readme?: string; changelog?: string;
  contributions?: { themes: number; iconThemes: number; languages: number; grammars: number; snippets: number; commands: number; declarative: number; requiresRuntime: boolean };
  runtimeStatus?: 'declarative-active' | 'api-compatibility-required';
}

export interface StackAdapter {
  id: string;
  label: string;
  family: 'fullstack-js' | 'python';
  builtin: boolean;
  lang: 'node' | 'python';
  entry: string;
  depFile: string;
  mode?: 'native-adapter' | 'generic-agent';
  frontend?: string;
  backend?: string;
  database?: string;
  auth?: string;
  packageManager?: string;
  agentInstructions?: string;
  routeStyle: 'express' | 'fastapi';
  capabilities: { codegen: boolean; test: boolean; preview: boolean; contract: boolean; browser: boolean };
}

export interface ProjectProfile {
  version: number; detectedAt: string; primary: string; confidence: number;
  workspaceKind: 'empty' | 'existing-project'; mode: 'native-adapter' | 'generic-agent'; adapterId: string | null;
  languages: string[]; frameworks: string[]; packageManagers: string[]; databases: string[]; testFrameworks: string[]; manifests: string[];
  runtimes: Array<{ id: string; label: string; available: boolean; path: string | null }>;
  issues: string[];
}

export interface DesignQuality {
  previewDataUrl: string;
  previewValid?: boolean;
  previewError?: string | null;
  previewRoot?: { id: string; name: string; width: number; height: number } | null;
  info: { pages?: number; totalNodes?: number; fonts?: string[] } | null;
  lint: { errorCount?: number; warningCount?: number; infoCount?: number; messages?: unknown[] } | null;
  screens?: Array<{ id: string; name: string; type: string; surface?: 'client' | 'admin'; layoutMode?: 'long-page' | 'viewport' | 'content' }>;
}

export function getTaskflow(): TaskflowBridge | null {
  return (window as unknown as { taskflow?: TaskflowBridge }).taskflow || null;
}

// 統一調用:IPC 失敗回傳 { error } 轉 throw
export async function tfCall<T>(fn: (() => Promise<T>) | null | undefined): Promise<T> {
  if (!fn) throw new Error('橋接不可用(演示模式)');
  const r = await fn();
  if (r && typeof r === 'object' && 'error' in (r as Record<string, unknown>)) {
    throw new Error(String((r as Record<string, unknown>).error));
  }
  return r;
}
