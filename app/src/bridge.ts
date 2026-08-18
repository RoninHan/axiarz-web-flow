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
  | { type: 'STAGE_READY'; stageId: number }
  | { type: 'FAIL_STAGE'; stageId: number; error?: string }
  | { type: 'CONFIRM_STAGE'; stageId: number }
  | { type: 'REVERT_TO_STAGE'; stageId: number }
  | { type: 'CANCEL_STAGE'; stageId: number }
  | { type: 'INTERRUPT_RUNNING' };

// window.taskflow 橋接:Electron preload 暴露;瀏覽器(mock)模式為 null
export interface TaskflowBridge {
  openProject: () => Promise<{ dir: string; name: string; state: unknown } | null>;
  listProjects: () => Promise<string[]>;
  tree: (dir: string) => Promise<string[]>;
  readFile: (dir: string, rel: string) => Promise<string>;
  readSpec: (dir: string) => Promise<unknown>;
  saveSpec: (dir: string, spec: unknown) => Promise<unknown>;
  saveState: (dir: string, state: unknown) => Promise<void>;
  readState: (dir: string) => Promise<unknown>;
  getWorkflow: (dir: string, recover?: boolean) => Promise<WorkflowSnapshot>;
  workflowCommand: (dir: string, command: WorkflowCommand) => Promise<{ state: WorkflowSnapshot; event: Record<string, unknown> }>;
  cancelJob: (dir: string, jobId: string, stageId: number) => Promise<{ cancelled: boolean; state: WorkflowSnapshot }>;
  getJob: (jobId: string) => Promise<Record<string, unknown> | null>;
  generateSpec: (dir: string, requirement: string, jobId?: string) => Promise<unknown>;
  assessComplexity: (spec: unknown) => Promise<{ tier: string; gatePlan: Record<string, string>; reasons?: string[] }>;
  generateCode: (dir: string, jobId?: string) => Promise<{ written: string[]; contract: string[]; rounds: number }>;
  generateOpenPencilDesign: (dir: string, jobId?: string) => Promise<{ path: string; bytes: number; manifest: Record<string, unknown>; quality: DesignQuality }>;
  serveUI: (dir: string) => Promise<{ url: string }>;
  saveTweaks: (dir: string, tweaks: unknown[]) => Promise<void>;
  getOpenPencilStatus: () => Promise<{ available: boolean; version: string | null; source: string | null; error: string | null }>;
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
  runTests: (dir: string, jobId?: string) => Promise<{ pass: number; fail: number; code: number | null; output: string }>;
  runHttpContract: (dir: string, jobId?: string) => Promise<{ pass: number; fail: number; flaky: number; attempts: number; baseUrl: string; logs: string; sandbox?: { enabled: boolean; runtime: string | null; image: string | null; warning: string | null }; history: Array<{ at: string; pass: number; fail: number; flaky: number; attempts: number; durationMs: number }>; auth: { tokenCaptured: boolean; actors: Array<{ role: string; tenantId: string | null; authenticated: boolean }> }; resources: Record<string, string>; results: Array<{ scenario: string; actor: string | null; tenantId: string | null; method: string; path: string; endpoint: string; status: number | null; expected: number[]; durationMs: number; ok: boolean; flaky?: boolean; issues: string[] }> }>;
  fixWithOutput: (dir: string, output: string, jobId?: string) => Promise<unknown>;
  reviewCode: (dir: string, jobId?: string) => Promise<{ findings: unknown[]; static?: unknown }>;
  fixFindings: (dir: string, findings: unknown[]) => Promise<{ written: string[]; resolved: number; stillOpen: unknown[]; findings: unknown[] }>;
  writeDocs: (dir: string, name: string, md: string) => Promise<void>;
  openExternal: (dir: string, rel: string) => Promise<string>;
  previewStart: (dir: string) => Promise<{ url: string; sandbox?: { enabled: boolean; runtime: string | null; image: string | null; warning: string | null } }>;
  previewStop: () => Promise<void>;
  onPreviewLog: (cb: (s: string) => void) => void;
  onAgentEvent: (cb: (ev: unknown) => void) => void;
  onJobEvent: (cb: (job: Record<string, unknown>) => void) => void;
  onOpenSettings: (cb: () => void) => void;
  getSettings: () => Promise<Record<string, unknown>>;
  setSettings: (s: Record<string, unknown>) => Promise<void>;
  openDemo: () => Promise<void>;
  getUsage: () => Promise<{ promptTokens: number; completionTokens: number; calls: number }>;
  resetUsage: () => Promise<void>;
}

export interface DesignQuality {
  previewDataUrl: string;
  previewValid?: boolean;
  previewError?: string | null;
  previewRoot?: { id: string; name: string; width: number; height: number } | null;
  info: { pages?: number; totalNodes?: number; fonts?: string[] } | null;
  lint: { errorCount?: number; warningCount?: number; infoCount?: number; messages?: unknown[] } | null;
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
