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
  generateSpec: (dir: string, requirement: string) => Promise<unknown>;
  assessComplexity: (spec: unknown) => Promise<{ tier: string; gatePlan: Record<string, string>; reasons?: string[] }>;
  generateCode: (dir: string) => Promise<{ written: string[]; contract: string[]; rounds: number }>;
  generateUI: (dir: string) => Promise<{ written: string[] }>;
  serveUI: (dir: string) => Promise<{ url: string }>;
  saveTweaks: (dir: string, tweaks: unknown[]) => Promise<void>;
  saveChanges: (dir: string, list: string[]) => Promise<void>;
  readChanges: (dir: string) => Promise<string[]>;
  saveJson: (dir: string, name: string, data: unknown) => Promise<void>;
  readJson: (dir: string, name: string) => Promise<unknown>;
  getWebviewPreload: () => Promise<string>;
  generateTests: (dir: string) => Promise<{ written: string[] }>;
  runTests: (dir: string) => Promise<{ pass: number; fail: number; code: number | null; output: string }>;
  fixWithOutput: (dir: string, output: string) => Promise<unknown>;
  reviewCode: (dir: string) => Promise<{ findings: unknown[]; static?: unknown }>;
  fixFindings: (dir: string, findings: unknown[]) => Promise<{ written: string[]; resolved: number; stillOpen: unknown[]; findings: unknown[] }>;
  writeDocs: (dir: string, name: string, md: string) => Promise<void>;
  openExternal: (dir: string, rel: string) => Promise<string>;
  previewStart: (dir: string) => Promise<{ url: string }>;
  previewStop: () => Promise<void>;
  onPreviewLog: (cb: (s: string) => void) => void;
  onAgentEvent: (cb: (ev: unknown) => void) => void;
  onOpenSettings: (cb: () => void) => void;
  getSettings: () => Promise<Record<string, unknown>>;
  setSettings: (s: Record<string, unknown>) => Promise<void>;
  openDemo: () => Promise<void>;
  getUsage: () => Promise<{ promptTokens: number; completionTokens: number; calls: number }>;
  resetUsage: () => Promise<void>;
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
