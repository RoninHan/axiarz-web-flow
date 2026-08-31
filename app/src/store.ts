import { create } from 'zustand';
import { getTaskflow, tfCall, type DesignQuality, type ProjectProfile, type WorkflowCommand, type WorkflowSnapshot } from './bridge';
import {
  MOCK_APIS, MOCK_DEPLOYS, MOCK_FEATURES, MOCK_FILES, MOCK_FINDINGS, MOCK_MODELS, MOCK_STACKS, MOCK_TESTS,
  type SpecApi, type SpecFeature, type SpecModel, type StackOpt, type DeployOpt,
} from './mock-data';

export type StageStatus = 'idle' | 'running' | 'review' | 'done' | 'stale' | 'failed' | 'interrupted';
export type GateMode = 'gate' | 'auto' | 'report';

export interface Stage { id: number; name: string; status: StageStatus; }
export interface ComplexityInfo { tier: string; score: number; reasons?: string[]; gatePlan: Record<number, GateMode>; override?: boolean; }
export interface Tweak { sel: string; text?: string; fontSize?: string; color?: string; bg?: string; oldText: string; oldFontSize?: string; oldColor?: string; oldBg?: string; }
export interface UiElem { sel: string; text: string; fontSize?: string; color?: string; bg?: string; }
export interface Finding { id?: string; severity: string; file: string; line?: string; desc: string; source?: string; category?: string; evidence?: string; status?: string; ruleId?: string; fingerprint?: string; confidence?: number; rationale?: string; remediation?: string; occurrences?: number; }
export interface TestResult { ok?: boolean; pass: number; fail: number; code: number | null; rounds: number; output: string; issues?: string[]; adapter?: { id: string; label: string; command: string }; quality?: { ok: boolean; files: string[]; tests: number; assertions: number; skipped: number; focused: number; tautologies: number; issues: string[] }; }
export interface ContractTestResult { pass: number; fail: number; flaky?: number; attempts?: number; history?: { at: string; pass: number; fail: number; flaky: number; attempts: number; durationMs: number }[]; sandbox?: { enabled: boolean; runtime: string | null; image: string | null; warning: string | null }; auth?: { tokenCaptured: boolean; actors?: { role: string; tenantId: string | null; authenticated: boolean }[] }; resources?: Record<string, string>; results: { scenario: string; actor: string | null; tenantId: string | null; method: string; path: string; endpoint: string; status: number | null; expected: number[]; durationMs: number; ok: boolean; flaky?: boolean; issues: string[] }[]; }
export interface BrowserTestResult { runId: string; ok: boolean; total: number; pass: number; fail: number; consoleErrors: number; serverErrors: number; results: { id: string; title: string; ok: boolean; durationMs: number; failure?: { message: string; category: string } | null; screenshot?: string | null }[]; quality: { ok: boolean; p0Total: number; p0Covered: number; missingP0: string[]; issues: string[] }; artifacts: { root: string }; }

export function normalizeBrowserTestResult(value: unknown): BrowserTestResult | null {
  if (!value || typeof value !== 'object') return null;
  const report = value as Partial<BrowserTestResult>;
  const results = Array.isArray(report.results) ? report.results : [];
  const quality = report.quality && typeof report.quality === 'object' ? report.quality : {} as Partial<BrowserTestResult['quality']>;
  const artifacts = report.artifacts && typeof report.artifacts === 'object' ? report.artifacts : {} as Partial<BrowserTestResult['artifacts']>;
  return {
    runId: typeof report.runId === 'string' ? report.runId : 'legacy-browser-run',
    ok: report.ok === true,
    total: Number.isFinite(report.total) ? Number(report.total) : results.length,
    pass: Number.isFinite(report.pass) ? Number(report.pass) : results.filter((item) => item?.ok === true).length,
    fail: Number.isFinite(report.fail) ? Number(report.fail) : results.filter((item) => item?.ok !== true).length,
    consoleErrors: Number.isFinite(report.consoleErrors) ? Number(report.consoleErrors) : 0,
    serverErrors: Number.isFinite(report.serverErrors) ? Number(report.serverErrors) : 0,
    results,
    quality: {
      ok: quality.ok === true,
      p0Total: Number.isFinite(quality.p0Total) ? Number(quality.p0Total) : 0,
      p0Covered: Number.isFinite(quality.p0Covered) ? Number(quality.p0Covered) : 0,
      missingP0: Array.isArray(quality.missingP0) ? quality.missingP0 : [],
      issues: Array.isArray(quality.issues) ? quality.issues : [],
    },
    artifacts: { root: typeof artifacts.root === 'string' ? artifacts.root : '' },
  };
}
export interface StaticResult { ok: boolean; checked: number; errors: { file: string; message: string }[]; }
export interface ReviewReport { schemaVersion: number; policy?: { version: number; aiConfidenceThreshold: number; maxAIFindings: number; requireGroundedEvidenceForHigh: boolean; rulesets: string[] }; startedAt: string; completedAt: string; durationMs: number; findings: Finding[]; counts: { high: number; mid: number; low: number }; static: StaticResult; regression: { ok: boolean; checks: Record<string, boolean> }; gate: { ok: boolean; issues: string[] }; verificationReports?: { test: TestResult; contract: ContractTestResult; browser: BrowserTestResult }; }
export interface ReviewRepairBatch { id: string; file: string; category: string; issueCount: number; ok: boolean; status: 'resolved' | 'skipped' | 'rolled_back' | 'stopped'; reason?: string; error?: string; remaining?: number; changedLines?: number; changedFiles?: string[]; restored?: string[]; }
export interface ReviewRepairRun { running: boolean; total: number; resolved: number; batches: number; completedBatches: number; errors: string[]; batchResults: ReviewRepairBatch[]; limited: boolean; plannedBatches: number; maxBatches: number; outcome?: 'converged' | 'partial' | 'not_converged'; startedAt?: string; completedAt?: string; durationMs?: number; changedFiles?: string[]; }
type RepairResponse = { resolved: number; findings?: unknown[]; report?: ReviewReport; batches?: ReviewRepairBatch[]; errors?: ReviewRepairBatch[]; limited?: boolean; plannedBatches?: number; maxBatches?: number; written?: string[]; audit?: { outcome?: ReviewRepairRun['outcome']; startedAt?: string; completedAt?: string; durationMs?: number; summary?: { changedFiles?: string[] } } };

function repairRunFromResponse(response: RepairResponse, total: number): ReviewRepairRun {
  const batches = response.batches || [];
  const errors = (response.errors || batches.filter((batch) => !batch.ok)).map((batch) => batch.error || '回修批次失败');
  return {
    running: false,
    total,
    resolved: Number(response.resolved) || 0,
    batches: batches.length,
    completedBatches: batches.filter((batch) => batch.status === 'resolved' || batch.status === 'skipped').length,
    errors,
    batchResults: batches,
    limited: response.limited === true,
    plannedBatches: Number(response.plannedBatches) || batches.length,
    maxBatches: Number(response.maxBatches) || 12,
    outcome: response.audit?.outcome,
    startedAt: response.audit?.startedAt,
    completedAt: response.audit?.completedAt,
    durationMs: response.audit?.durationMs,
    changedFiles: response.audit?.summary?.changedFiles || response.written || [],
  };
}

function repairRunFromAudit(value: unknown): ReviewRepairRun | null {
  const audit = value as { outcome?: ReviewRepairRun['outcome']; startedAt?: string; completedAt?: string; durationMs?: number; summary?: { requested?: number; resolved?: number; resolvedBatches?: number; skippedBatches?: number; changedFiles?: string[]; limited?: boolean; plannedBatches?: number; maxBatches?: number }; batches?: ReviewRepairBatch[] } | null;
  if (!audit?.summary || !Array.isArray(audit.batches)) return null;
  const failed = audit.batches.filter((batch) => !batch.ok);
  return { running: false, total: audit.summary.requested || 0, resolved: audit.summary.resolved || 0, batches: audit.batches.length, completedBatches: (audit.summary.resolvedBatches || 0) + (audit.summary.skippedBatches || 0), errors: failed.map((batch) => batch.error || '回修批次失败'), batchResults: audit.batches, limited: audit.summary.limited === true, plannedBatches: audit.summary.plannedBatches || audit.batches.length, maxBatches: audit.summary.maxBatches || 12, outcome: audit.outcome, startedAt: audit.startedAt, completedAt: audit.completedAt, durationMs: audit.durationMs, changedFiles: audit.summary.changedFiles || [] };
}
export interface Clarification { id: string; topic: string; question: string; answer: string; options?: string[]; severity: 'blocker' | 'warning' | 'info'; status: 'open' | 'answered' | 'ignored'; }
export interface RequirementAsset { schemaVersion: number; revision: number; title: string; summary: string; goals: string[]; roles: string[]; workflows: string[]; permissions: string[]; acceptanceCriteria: { id: string; text: string; priority: string }[]; nonFunctional: string[]; constraints: string[]; outOfScope: string[]; clarifications: Clarification[]; createdAt?: string; updatedAt?: string; }
export interface RequirementAnalysis { completeness: number; issues: { id: string; field: string; severity: string; message: string; question?: string }[]; unresolvedBlockers: number; gate: { ok: boolean; issues: string[] }; }
export interface ClarificationRun { mode: 'ai+rules' | 'rules-fallback'; aiOk: boolean; model: string | null; provider: string | null; durationMs: number; error: string | null; aiItems: number; ruleItems: number; }
export interface MigrationPreview { version: number; generatedAt: string; requirement: RequirementAsset; spec: Record<string, unknown>; requirementQuality: RequirementAnalysis; specQuality: SpecQuality; changes: { requirement: { sections: string[] }; spec: { sections: string[] } }; warnings: string[]; }
export interface SpecQuality { version: number; score: number; errors: { id: string; code: string; severity: string; path: string; message: string }[]; warnings: { id: string; code: string; severity: string; path: string; message: string }[]; traceability: { rows: { featureId: string; featureIndex?: number; priority: string; name: string; modelCount: number; apiCount: number; acceptanceCount: number; permissionCovered: boolean; requiresBackend?: boolean; missing?: string[]; covered: boolean }[]; p0Coverage: number; uncoveredP0: string[] }; stack: { supported: boolean; reason?: string; label?: string }; gate: { ok: boolean; issues: string[] }; }

type ClarificationField = 'summary' | 'goals' | 'roles' | 'workflows' | 'permissions' | 'acceptanceCriteria' | 'nonFunctional' | 'constraints' | 'outOfScope';

const CLARIFICATION_FIELD_LABELS: Record<ClarificationField, string> = {
  summary: '需求摘要', goals: '业务目标', roles: '用户角色', workflows: '核心流程', permissions: '权限规则',
  acceptanceCriteria: 'P0 验收标准', nonFunctional: '非功能要求', constraints: '约束', outOfScope: '排除范围',
};

function clarificationField(item: Clarification): ClarificationField {
  const exact = String(item.topic || '') as ClarificationField;
  if (exact in CLARIFICATION_FIELD_LABELS) return exact;
  const text = `${item.topic} ${item.question}`.toLowerCase();
  if (/验收|acceptance|成功标准|完成标准/.test(text)) return 'acceptanceCriteria';
  if (/性能|安全|兼容|审计|可用性|响应式|多语言|语言支持/.test(text)) return 'nonFunctional';
  if (/技术栈|部署|交付|周期|内容来源|素材|数据来源/.test(text)) return 'constraints';
  if (/权限|授权|角色权限/.test(text)) return 'permissions';
  if (/用户角色|使用者|参与角色/.test(text)) return 'roles';
  if (/业务目标|指标|预期结果/.test(text)) return 'goals';
  if (/排除|不包含|不实现|范围外/.test(text)) return 'outOfScope';
  if (/流程|页面|模块|交互|功能|后台|cms/.test(text)) return 'workflows';
  return 'summary';
}

function mergeClarification(requirement: RequirementAsset, item: Clarification): { requirement: RequirementAsset; field: ClarificationField } {
  const answer = item.answer.trim();
  const field = clarificationField(item);
  const clarifications = requirement.clarifications.map((entry) => entry.id === item.id ? { ...entry, answer, status: 'answered' as const } : entry);
  const next: RequirementAsset = { ...requirement, clarifications, updatedAt: new Date().toISOString() };
  if (field === 'summary') {
    const addition = `${item.topic}：${answer}`;
    next.summary = next.summary.includes(addition) ? next.summary : [next.summary.trim(), addition].filter(Boolean).join('\n');
    return { requirement: next, field };
  }
  if (field === 'acceptanceCriteria') {
    const additions = answer.split(/\r?\n/).map((text) => text.trim()).filter(Boolean);
    const existing = new Set(next.acceptanceCriteria.map((entry) => entry.text));
    const merged = [...next.acceptanceCriteria];
    for (const text of additions) if (!existing.has(text)) {
      merged.push({ id: `AC-${String(merged.length + 1).padStart(2, '0')}`, text, priority: 'P0' });
      existing.add(text);
    }
    next.acceptanceCriteria = merged;
    return { requirement: next, field };
  }
  const values = answer.split(/\r?\n/).map((text) => text.trim()).filter(Boolean);
  const current = next[field] as string[];
  next[field] = [...current, ...values.filter((value) => !current.includes(value))] as never;
  return { requirement: next, field };
}

const EMPTY_REQUIREMENT: RequirementAsset = { schemaVersion: 2, revision: 0, title: '', summary: '', goals: [], roles: [], workflows: [], permissions: [], acceptanceCriteria: [], nonFunctional: [], constraints: [], outOfScope: [], clarifications: [] };

const STAGE_DEFS: Stage[] = [
  { id: 1, name: '需求輸入', status: 'idle' },
  { id: 2, name: '規格確認', status: 'idle' },
  { id: 3, name: 'UI 確認', status: 'idle' },
  { id: 4, name: 'AI Coding', status: 'idle' },
  { id: 5, name: 'AI Test', status: 'idle' },
  { id: 6, name: 'AI Review', status: 'idle' },
];

function patchStage(stages: Stage[], id: number, status: StageStatus): Stage[] {
  return stages.map((s) => (s.id === id ? { ...s, status } : s));
}

function stagesFromWorkflow(stages: Stage[], workflow: WorkflowSnapshot): Stage[] {
  return stages.map((stage) => ({
    ...stage,
    status: (workflow.stages[String(stage.id)] || 'idle') as StageStatus,
  }));
}

// 約束名正規化:LLM 輸出(pk/not null/unique/default)→ UI chips(pk/nn/uq/def)
function normCons(c: string): string {
  const s = String(c || '').toLowerCase();
  if (s.includes('primary') || s === 'pk') return 'pk';
  if (s.includes('not null') || s === 'nn') return 'nn';
  if (s.includes('unique') || s === 'uq') return 'uq';
  if (s.includes('default') || s === 'def') return 'def';
  return '';
}

// docs 檔名(每階段一份)
const DOC_NAMES: Record<number, string> = {
  1: '01-requirements.md', 2: '02-spec.md', 3: '03-ui-design.md', 4: '04-implementation.md', 5: '05-test-report.md', 6: '06-review-report.md',
};

// 由 store 狀態生成階段 markdown(簡化版,供 docs 落盤)
function buildStageDoc(id: number, st: PipelineStore): string {
  const lines: string[] = [`# 階段 ${id}`, '', `- 專案:${st.currentProject || ''}`, `- 時間:${new Date().toISOString()}`];
  if (id === 1) {
    const r = st.requirement;
    lines.push('', `## ${r.title || '需求摘要'}`, '', r.summary, '', '## 业务目标', ...r.goals.map((item) => `- ${item}`), '', '## 用户角色', ...r.roles.map((item) => `- ${item}`), '', '## 核心流程', ...r.workflows.map((item) => `- ${item}`), '', '## 权限规则', ...r.permissions.map((item) => `- ${item}`), '', '## 验收标准', ...r.acceptanceCriteria.map((item) => `- [${item.priority}] ${item.id} ${item.text}`), '', '## 非功能要求', ...r.nonFunctional.map((item) => `- ${item}`), '', '## 约束', ...r.constraints.map((item) => `- ${item}`), '', '## 排除范围', ...r.outOfScope.map((item) => `- ${item}`), '', `- 完整度:${st.requirementAnalysis?.completeness ?? 0}%`, `- 门禁:${st.requirementAnalysis?.gate.ok ? 'PASS' : 'FAIL'}`);
  }
  if (id === 2) {
    lines.push('', '## 功能列表', ...st.features.map((f) => `- ${f.id} ${f.name}(${f.priority})${f.desc ? ' — ' + f.desc : ''}`));
    lines.push('', '## 數據模型', ...st.models.map((m) => `- ${m.name}`));
    lines.push('', '## API 契約', ...st.apis.map((a) => `- ${a.method} ${a.path}`));
    if (st.specQuality) lines.push('', '## 规格质量', `- 分数:${st.specQuality.score}`, `- P0 覆盖率:${st.specQuality.traceability.p0Coverage}%`, `- 门禁:${st.specQuality.gate.ok ? 'PASS' : 'FAIL'}`, ...st.specQuality.errors.map((entry) => `- ERROR ${entry.path} ${entry.message}`), ...st.specQuality.warnings.map((entry) => `- WARN ${entry.path} ${entry.message}`));
  }
  if (id === 3) {
    lines.push('', '## UI 預覽', '- 預覽文件:.taskflow/ui-preview/');
    if (st.uiTweaks.length) lines.push('', '## 微調清單', ...st.uiTweaks.map((t) => `- ${t.sel}「${t.oldText}」→「${t.text}」`));
  }
  if (id === 5 && st.testReal) {
    lines.push('', '## 單元／整合測試', `- 結果:${st.testReal.pass} pass / ${st.testReal.fail} fail`);
    if (st.contractTest) {
      lines.push('', '## HTTP 契約測試', `- 結果:${st.contractTest.pass} pass / ${st.contractTest.fail} fail`);
      lines.push(...st.contractTest.results.map((r) => `- ${r.ok ? 'PASS' : 'FAIL'} [${r.scenario}${r.actor ? `:${r.actor}` : ''}${r.tenantId ? `@${r.tenantId}` : ''}] ${r.method} ${r.endpoint || r.path} → ${r.status ?? 'ERR'}${r.issues.length ? ` (${r.issues.join('；')})` : ''}`));
    }
  }
  if (id === 6 && st.reviewReport) {
    const report = st.reviewReport;
    lines.push('', '## Review 門禁', `- 結果:${report.gate.ok ? 'PASS' : 'FAIL'}`, `- 耗時:${report.durationMs}ms`, `- 高／中／低風險:${report.counts.high} / ${report.counts.mid} / ${report.counts.low}`);
    if (report.gate.issues.length) lines.push(...report.gate.issues.map((issue) => `- 門禁問題:${issue}`));
    lines.push('', '## 回歸驗證', ...Object.entries(report.regression.checks).map(([name, ok]) => `- ${ok ? 'PASS' : 'FAIL'} ${name}`));
    lines.push('', '## 審查發現', ...(report.findings.length
      ? report.findings.map((f) => `- [${f.severity}] [${f.category || 'general'}] ${f.file}${f.line ? ':' + f.line : ''} ${f.desc}`)
      : ['- 無未解決問題']));
  }
  return lines.join('\n');
}

export interface WorkspaceSummary {
  dir: string;
  name: string;
  lastOpenedAt: string | null;
  available: boolean;
  pinned?: boolean;
}

interface PipelineStore {
  // pipeline
  stages: Stage[];
  activeStage: number;
  currentProject: string | null;
  projects: WorkspaceSummary[];
  reqText: string;
  requirement: RequirementAsset;
  requirementAnalysis: RequirementAnalysis | null;
  clarificationRun: ClarificationRun | null;
  migrationPreview: MigrationPreview | null;
  flowVersion: number;
  gatePlan: Record<number, GateMode>;
  complexityInfo: ComplexityInfo | null;
  rawSpec: Record<string, unknown> | null;
  specQuality: SpecQuality | null;
  projectProfile: ProjectProfile | null;
  // spec
  specTab: string;
  features: SpecFeature[];
  models: SpecModel[];
  apis: SpecApi[];
  stacks: StackOpt[];
  stackSel: string;
  stackExtra: string;
  stackCustom: Record<string, string>;
  deploys: DeployOpt[];
  deploySel: string;
  deployEnv: string;
  deployCi: boolean;
  // ui confirm
  uiPreviewUrl: string | null;
  uiTweaks: Tweak[];
  uiElem: UiElem | null;
  designQuality: DesignQuality | null;
  // code
  curFile: string;
  fileContents: Record<string, string>;
  // test / review
  testReal: TestResult | null;
  contractTest: ContractTestResult | null;
  browserTest: BrowserTestResult | null;
  realFindings: Finding[] | null;
  realStatic: StaticResult | null;
  reviewReport: ReviewReport | null;
  reviewRepair: ReviewRepairRun | null;
  contractIssues: string[];
  codeBatchErrors: { batch: string; code: string; message: string; round: number }[];
  codeValidation: { contractPassed: boolean; syntax: { ok: boolean; checked: number; errors: { file: string; message: string }[] }; runtime?: { ok: boolean; steps: { name: string; ok: boolean; output: string }[]; issues: string[]; logs: string } } | null;
  changeRequests: string[];
  // chat
  chatLog: { who: 'ai' | 'me'; text: string }[];
  chatInput: string;
  streamText: string;
  agentActivity: { running: boolean; startedAt: number; endedAt: number | null; operationCount: number; lastTool: string } | null;
  repairActivity: { running: boolean; startedAt: number; endedAt: number | null; current: number; total: number; completed: number; failed: number; file: string; category: string } | null;
  toastMsg: string;
  // preview / usage
  previewing: boolean;
  usage: { promptTokens: number; completionTokens: number; calls: number } | null;

  // actions
  selectStage: (id: number) => void;
  openProject: (path: string) => void;
  loadWorkspaces: () => Promise<void>;
  resetPipeline: () => void;
  invalidate: () => void;
  persist: () => void;
  restoreState: () => Promise<void>;
  applyWorkflow: (workflow: WorkflowSnapshot) => void;
  dispatchWorkflow: (command: WorkflowCommand) => Promise<WorkflowSnapshot | null>;
  confirmStage: (id: number) => void;
  runStage: (id: number, rerun?: boolean) => void;
  mockTransition: (id: number) => void;
  reanalyze: () => Promise<void>;
  hydrateSpec: (spec: unknown) => void;
  collectSpec: () => Record<string, unknown>;
  rerunStage: (id: number) => void;
  cancelStage: (id: number) => void;
  revertTo: (id: number) => void;
  setGatePlan: (gp: Record<number, GateMode>) => void;
  setComplexity: (c: ComplexityInfo | null) => void;
  setReqText: (t: string) => void;
  updateRequirement: (field: keyof RequirementAsset, value: unknown) => void;
  saveRequirement: () => Promise<boolean>;
  clarifyRequirement: () => Promise<void>;
  clearClarifications: () => Promise<void>;
  resetRequirement: () => Promise<void>;
  answerClarification: (id: string, answer: string, status?: 'open' | 'answered' | 'ignored') => void;
  adoptClarification: (id: string) => Promise<boolean>;
  adoptAllClarifications: () => Promise<boolean>;
  previewMigration: () => Promise<void>;
  applyMigration: () => Promise<void>;
  fillExample: (idx: number) => void;
  setSpecTab: (t: string) => void;
  updateFeature: (i: number, col: keyof SpecFeature, v: string) => void;
  addFeature: () => void;
  removeFeature: (i: number) => void;
  moveFeature: (i: number, delta: number) => void;
  updateModel: (ti: number, field: string, fi?: number, v?: string) => void;
  addModel: () => void;
  removeModel: (i: number) => void;
  moveModel: (i: number, delta: number) => void;
  addField: (i: number) => void;
  removeField: (ti: number, fi: number) => void;
  updateApi: (i: number, field: keyof SpecApi, v: string) => void;
  addApi: () => void;
  removeApi: (i: number) => void;
  moveApi: (i: number, delta: number) => void;
  replaceSpecFromJson: (json: string) => Promise<boolean>;
  validateSpec: () => Promise<SpecQuality | null>;
  selectStack: (id: string) => void;
  syncStackAdapters: (adapters: Array<{ id: string; label: string; family: 'fullstack-js' | 'python'; builtin: boolean; frontend?: string; backend?: string; database?: string; auth?: string }>) => void;
  setStackExtra: (v: string) => void;
  selectDeploy: (id: string) => void;
  setDeployEnv: (v: string) => void;
  setDeployCi: (b: boolean) => void;
  setUiPreviewUrl: (u: string | null) => void;
  setUiElem: (e: UiElem | null) => void;
  applyTweak: (t: Tweak) => void;
  resetTweak: () => void;
  setDesignQuality: (quality: DesignQuality | null) => void;
  selectFile: (f: string) => void;
  setTestReal: (t: TestResult | null) => void;
  setFindings: (f: Finding[] | null) => void;
  setStatic: (s: StaticResult | null) => void;
  chatAI: (text: string) => void;
  sendChat: (text: string) => void;
  setChatInput: (t: string) => void;
  appendStream: (delta: string) => void;
  settleStream: () => void;
  setAgentActivity: (activity: PipelineStore['agentActivity']) => void;
  setRepairActivity: (activity: PipelineStore['repairActivity']) => void;
  showToast: (msg: string) => void;
  fixFinding: (i: number) => void;
  fixAllFindings: () => void;
  togglePreview: () => void;
  refreshUsage: () => void;
  overrideComplexity: (tier: 'S' | 'M' | 'L') => void;
  resetComplexity: () => void;
}

export const usePipeline = create<PipelineStore>((set, get) => ({
  stages: STAGE_DEFS.map((s) => ({ ...s })),
  activeStage: 1,
  currentProject: null,
  projects: [],
  reqText: '',
  requirement: { ...EMPTY_REQUIREMENT },
  requirementAnalysis: null,
  clarificationRun: null,
  migrationPreview: null,
  flowVersion: 0,
  gatePlan: {},
  complexityInfo: null,
  rawSpec: null,
  specQuality: null,
  projectProfile: null,

  specTab: 'features',
  features: [],
  models: [],
  apis: [],
  stacks: MOCK_STACKS.map((s) => ({ ...s })),
  stackSel: 'fullstack-js',
  stackExtra: '',
  stackCustom: { frontend: '', backend: '', db: '', auth: '' },
  deploys: MOCK_DEPLOYS.map((d) => ({ ...d })),
  deploySel: 'local',
  deployEnv: 'DATABASE_URL=sqlite://./data.db\nJWT_SECRET=${JWT_SECRET}',
  deployCi: false,

  uiPreviewUrl: null,
  uiTweaks: [],
  uiElem: null,
  designQuality: null,
  curFile: 'server.js',
  fileContents: {},
  testReal: null,
  contractTest: null,
  browserTest: null,
  realFindings: null,
  realStatic: null,
  reviewReport: null,
  reviewRepair: null,
  contractIssues: [],
  codeBatchErrors: [],
  codeValidation: null,
  changeRequests: [],
  chatLog: [],
  chatInput: '',
  streamText: '',
  agentActivity: null,
  repairActivity: null,
  toastMsg: '',
  previewing: false,
  usage: null,

  selectStage: (id) => set({ activeStage: id }),

  openProject: (path) => {
    const demoMode = !getTaskflow();
    get().resetPipeline();
    get().invalidate();
    set({
      currentProject: path,
      projects: [{ dir: path, name: path.split('/').pop() || path, lastOpenedAt: new Date().toISOString(), available: true }, ...get().projects.filter((p) => p.dir !== path)].slice(0, 8),
      stages: get().stages.map((s) => ({ ...s, status: s.id === 1 ? 'review' : 'idle' })),
      ...(demoMode ? {
        features: MOCK_FEATURES.map((f) => ({ ...f })),
        models: MOCK_MODELS.map((m) => ({ ...m, fields: m.fields.map((f) => ({ ...f })) })),
        apis: MOCK_APIS.map((a) => ({ ...a })),
        fileContents: { ...MOCK_FILES },
      } : {}),
    });
    // 桌面:嘗試恢復續跑狀態
    if (getTaskflow()) setTimeout(() => get().restoreState(), 150);
    else get().persist();
  },

  loadWorkspaces: async () => {
    const tf = getTaskflow();
    if (!tf) return;
    try { set({ projects: await tfCall(() => tf.listProjects()) }); }
    catch { set({ projects: [] }); }
  },

  // 世代遞增:使在跑的異步生成失效(防競態)
  invalidate: () => set({ flowVersion: get().flowVersion + 1 }),

  // 持久化狀態到 .taskflow/state.json(桌面)
  persist: () => {
    const tf = getTaskflow();
    const dir = get().currentProject;
    if (!tf || !dir) return;
    const st = get();
    const statuses: Record<number, string> = {};
    st.stages.forEach((s) => { statuses[s.id] = s.status; });
    tfCall(() => tf.saveState(dir, {
      activeStage: st.activeStage,
      statuses,
      reqText: st.reqText,
      requirementAnalysis: st.requirementAnalysis,
      clarificationRun: st.clarificationRun,
      specQuality: st.specQuality,
      chat: st.chatLog,
      contractIssues: st.contractIssues,
      codeBatchErrors: st.codeBatchErrors,
      codeValidation: st.codeValidation,
      testReal: st.testReal,
      contractTest: st.contractTest,
      browserTest: st.browserTest,
      reviewReport: st.reviewReport,
      reviewRepair: st.reviewRepair,
    })).catch(() => {});
  },

  applyWorkflow: (workflow) => set({
    activeStage: workflow.activeStage,
    stages: stagesFromWorkflow(get().stages, workflow),
  }),

  dispatchWorkflow: async (command) => {
    const tf = getTaskflow();
    const dir = get().currentProject;
    if (!tf || !dir) return null;
    const result = await tfCall(() => tf.workflowCommand(dir, command));
    get().applyWorkflow(result.state);
    return result.state;
  },

  // 恢復續跑狀態(桌面,啟動/開專案時)
  restoreState: async () => {
    const tf = getTaskflow();
    const dir = get().currentProject;
    if (!tf || !dir) return;
    try {
      const [r, spec, requirement, requirementQuality, specQuality, changes, loadedWorkflow, designState, savedTestReport, savedContractReport, savedReviewReport, savedRepairReport, projectProfile] = await Promise.all([
        tfCall(() => tf.readState(dir)),
        tfCall(() => tf.readSpec(dir)),
        tfCall(() => tf.readRequirement(dir)),
        tfCall(() => tf.readJson(dir, 'requirement-quality')),
        tfCall(() => tf.readJson(dir, 'spec-quality')),
        tfCall(() => tf.readChanges(dir)),
        tfCall(() => tf.getWorkflow(dir, true)),
        tfCall(() => tf.readOpenPencilDesignState(dir)),
        tfCall(() => tf.readJson(dir, 'test-report')),
        tfCall(() => tf.readJson(dir, 'http-contract-report')),
        tfCall(() => tf.readJson(dir, 'review')),
        tfCall(() => tf.readJson(dir, 'review-repair-report')),
        tfCall(() => tf.getProjectProfile(dir)),
      ]);
      if (dir !== get().currentProject) return;
      const st = r as { activeStage?: number; statuses?: Record<string, string>; reqText?: string; requirementAnalysis?: RequirementAnalysis; clarificationRun?: ClarificationRun; specQuality?: SpecQuality; chat?: { who: string; text: string }[]; contractIssues?: string[]; codeBatchErrors?: { batch: string; code: string; message: string; round: number }[]; codeValidation?: PipelineStore['codeValidation']; testReal?: TestResult; contractTest?: ContractTestResult; browserTest?: BrowserTestResult; reviewReport?: ReviewReport; reviewRepair?: ReviewRepairRun };
      const diskReview = savedReviewReport as Partial<ReviewReport> | null;
      const restoredReview = st?.reviewReport?.gate ? st.reviewReport : diskReview?.gate ? diskReview as ReviewReport : null;
      let workflow = loadedWorkflow;
      if (workflow.stages['4'] === 'review' && (st?.contractIssues?.length || 0) > 0) {
        const rejected = await tfCall(() => tf.workflowCommand(dir, { type: 'REJECT_STAGE', stageId: 4, error: `恢復時發現 ${st.contractIssues!.length} 項契約缺失` }));
        workflow = rejected.state;
      }
      if (spec) get().hydrateSpec(spec);
      set({
        stages: stagesFromWorkflow(get().stages, workflow),
        activeStage: workflow.activeStage,
        reqText: (requirement as RequirementAsset | null)?.summary || st?.reqText || '',
        requirement: (requirement as RequirementAsset | null) || { ...EMPTY_REQUIREMENT, summary: st?.reqText || '' },
        requirementAnalysis: (requirementQuality as RequirementAnalysis | null) || st?.requirementAnalysis || null,
        clarificationRun: st?.clarificationRun || null,
        specQuality: (specQuality as SpecQuality | null) || st?.specQuality || null,
        projectProfile: projectProfile as ProjectProfile,
        chatLog: (st?.chat || []).filter((c) => !String(c.text || '').includes('编辑器 AI 补全')).map((c) => ({ who: (c.who === 'me' ? 'me' : 'ai') as 'ai' | 'me', text: c.text })),
        contractIssues: st?.contractIssues || [],
        codeBatchErrors: st?.codeBatchErrors || [],
        codeValidation: st?.codeValidation || null,
        testReal: st?.testReal || (savedTestReport as TestResult | null) || null,
        contractTest: st?.contractTest || (savedContractReport as ContractTestResult | null) || null,
        browserTest: normalizeBrowserTestResult(st?.browserTest),
        reviewReport: restoredReview,
        reviewRepair: st?.reviewRepair || repairRunFromAudit(savedRepairReport),
        realFindings: restoredReview?.findings || (diskReview?.findings as Finding[] | undefined) || null,
        realStatic: restoredReview?.static || (diskReview?.static as StaticResult | undefined) || null,
        changeRequests: Array.isArray(changes) ? changes : [],
        designQuality: designState?.quality || null,
      });
      const interruptedStage = Object.entries(workflow.stages).find(([, status]) => status === 'interrupted');
      if (interruptedStage) {
        get().chatAI(`检测到上次异常退出：阶段 ${interruptedStage[0]} 已安全标记为“已中断”，现有产物保持不变，可点击重跑继续。`);
        get().showToast(`已恢复异常退出现场：阶段 ${interruptedStage[0]} 可重跑`);
      }
    } catch { /* 無續跑狀態 */ }
  },

  resetPipeline: () => {
    set({
      stages: STAGE_DEFS.map((s) => ({ ...s })),
      activeStage: 1,
      reqText: '',
      requirement: { ...EMPTY_REQUIREMENT },
      requirementAnalysis: null,
      clarificationRun: null,
      migrationPreview: null,
      gatePlan: {},
      complexityInfo: null,
      rawSpec: null,
      specQuality: null,
      projectProfile: null,
      specTab: 'features',
      features: [],
      models: [],
      apis: [],
      stacks: MOCK_STACKS.map((s) => ({ ...s })),
      stackSel: 'fullstack-js',
      stackExtra: '',
      stackCustom: { frontend: '', backend: '', db: '', auth: '' },
      deploys: MOCK_DEPLOYS.map((d) => ({ ...d })),
      deploySel: 'local',
      deployEnv: '',
      deployCi: false,
      uiTweaks: [],
      uiElem: null,
      designQuality: null,
      uiPreviewUrl: null,
      curFile: 'server.js',
      fileContents: {},
      testReal: null,
      contractTest: null,
      browserTest: null,
      realFindings: null,
      realStatic: null,
      reviewReport: null,
      reviewRepair: null,
      contractIssues: [],
      codeBatchErrors: [],
      codeValidation: null,
      changeRequests: [],
      chatLog: [],
      agentActivity: null,
      repairActivity: null,
    });
  },

  confirmStage: async (id) => {
    const cur = get().stages.find((s) => s.id === id);
    if (!cur || cur.status !== 'review') return;
    const tf = getTaskflow();
    const dir = get().currentProject;
    if (id === 1 && !get().requirementAnalysis?.gate.ok) {
      get().showToast(`需求门禁未通过：${get().requirementAnalysis?.gate.issues.join('；') || '请先保存并完善需求'}`);
      return;
    }
    if (id === 2) {
      const quality = await get().validateSpec();
      if (!quality?.gate.ok) {
        get().showToast(`规格门禁未通过：${quality?.gate.issues.slice(0, 3).join('；') || '请修复规格问题'}`);
        return;
      }
    }
    if (id === 4 && get().contractIssues.length) {
      get().showToast(`契約檢查尚有 ${get().contractIssues.length} 項缺失，請先重跑修復`);
      return;
    }
    if (id === 5 && (get().testReal?.fail || get().contractTest?.fail || !get().browserTest?.ok)) {
      get().showToast('測試仍有失敗項目，請先重跑修復');
      return;
    }
    if (id === 6 && !get().reviewReport?.gate.ok) {
      get().showToast(`AI Review 门禁未通过：${get().reviewReport?.gate.issues.join('；') || '尚未执行完整审查'}`);
      return;
    }
    // 先完成關鍵產物落盤，才允許下一階段讀取，避免讀到舊規格/舊微調。
    if (tf && dir) {
      try {
        if (id === 2) await tfCall(() => tf.saveSpec(dir, get().collectSpec()));
        const md = buildStageDoc(id, get());
        const name = DOC_NAMES[id];
        if (name && md) await tfCall(() => tf.writeDocs(dir, name, md));
        get().refreshUsage();
      } catch (e) {
        get().showToast('確認失敗:' + ((e as Error).message || e));
        return;
      }
    }
    if (tf && dir) {
      try {
        await get().dispatchWorkflow({ type: 'CONFIRM_STAGE', stageId: id, ...([1, 2, 6].includes(id) ? { checksPassed: id === 1 ? get().requirementAnalysis?.gate.ok === true : id === 2 ? get().specQuality?.gate.ok === true : get().reviewReport?.gate.ok === true } : {}) });
      } catch (e) {
        get().showToast('確認失敗:' + ((e as Error).message || e));
        return;
      }
    } else {
      set({ stages: patchStage(get().stages, id, 'done') });
    }
    const next = get().stages.find((s) => s.id === id + 1);
    if (next) {
      if (!tf || !dir) set({ activeStage: id + 1, stages: patchStage(get().stages, id + 1, 'running') });
      get().runStage(id + 1);
    }
  },

  // 執行階段工作:桌面走真實 IPC;mock 走演示轉換
  runStage: (id, rerun = false) => {
    const tf = getTaskflow();
    const dir = get().currentProject;
    if (!tf || !dir) {
      set({
        activeStage: id,
        stages: get().stages.map((stage) => {
          if (stage.id === id) return { ...stage, status: 'running' };
          if (rerun && stage.id > id && ['done', 'review', 'running', 'failed', 'interrupted'].includes(stage.status)) {
            return { ...stage, status: 'stale' };
          }
          return stage;
        }),
      });
      get().mockTransition(id);
      return;
    }
    if (id === 4) set({ contractIssues: [], codeBatchErrors: [], codeValidation: null });
    // 重跑测试时保留上一份有效报告，直到新报告完成后再原子替换。
    // 否则自动回修期间主面板会长期显示“尚无测试结果”，用户无法判断当前进度。
    const ver = get().flowVersion;
    const isCurrent = () => ver === get().flowVersion;
    (async () => {
      let jobId: string | undefined;
      try {
        const modelSettings = await tfCall(() => tf.getSettings());
        if (modelSettings.modelReady !== true) {
          get().showToast('运行 AI 阶段前，必须先配置模型并成功完成连接测试');
          window.dispatchEvent(new CustomEvent('taskflow:model-setup-required'));
          return;
        }
        // 需求輸入是本地編輯階段；首次分析時先把它正式確認，再啟動規格生成。
        if (id === 2 && get().stages.find((s) => s.id === 1)?.status === 'review') {
          await tfCall(() => tf.writeDocs(dir, DOC_NAMES[1], buildStageDoc(1, get())));
          await get().dispatchWorkflow({ type: 'CONFIRM_STAGE', stageId: 1, checksPassed: get().requirementAnalysis?.gate.ok === true });
        }
        const started = await get().dispatchWorkflow({ type: 'BEGIN_STAGE', stageId: id, rerun });
        jobId = started?.currentJob?.id;
        if (id === 2) {
          const spec = await tfCall(() => tf.generateSpec(dir, JSON.stringify(get().requirement, null, 2), jobId));
          if (!isCurrent()) return;
          get().hydrateSpec(spec);
          const quality = await get().validateSpec();
          const cx = await tfCall(() => tf.assessComplexity(get().collectSpec()));
          if (!isCurrent()) return;
          if (cx && cx.gatePlan) set({ complexityInfo: cx as unknown as ComplexityInfo, gatePlan: cx.gatePlan as Record<number, GateMode> });
          await get().dispatchWorkflow({ type: 'STAGE_READY', stageId: 2 });
          get().chatAI(`规格生成完成：质量分 ${quality?.score ?? 0}，错误 ${quality?.errors.length ?? 0}，P0 覆盖率 ${quality?.traceability.p0Coverage ?? 0}%。`);
          get().persist();
        } else if (id === 3) {
          const result = await tfCall(() => tf.generateOpenPencilDesign(dir, jobId));
          if (!isCurrent()) return;
          set({ designQuality: result.quality, uiPreviewUrl: null });
          const designIssues = [
            ...((result.quality.lint?.errorCount || 0) > 0 ? [`OpenPencil lint 存在 ${result.quality.lint?.errorCount || 0} 个错误`] : []),
            ...(result.quality.previewValid === false ? [result.quality.previewError || '设计画布尺寸无效'] : []),
          ];
          if (designIssues.length) {
            const reason = `UI 设计门禁未通过：${designIssues.join('；')}`;
            get().chatAI(`${reason}。已保留设计、交接文件与质量报告，请重跑修复。`);
            await get().dispatchWorkflow({ type: 'FAIL_STAGE', stageId: 3, error: reason });
            get().persist();
            return;
          }
          await get().dispatchWorkflow({ type: 'STAGE_READY', stageId: 3 });
          get().chatAI('OpenPencil 原生设计已生成，内置 Design Skill 与质量门禁已通过 — 请检查页面、布局与视觉规范后确认。');
          get().persist();
        } else if (id === 4) {
          const r = await tfCall(() => tf.generateCode(dir, jobId));
          if (!isCurrent()) return;
          const tree = await tfCall(() => tf.tree(dir));
          const contents: Record<string, string> = {};
          for (const f of tree.slice(0, 20)) { try { contents[f] = await tf.readFile(dir, f); } catch { /* 跳過 */ } }
          set({ fileContents: contents, curFile: tree[0] || 'server.js', contractIssues: r.contract || [], codeBatchErrors: r.batchErrors || [], codeValidation: r.validation || null });
          if (!r.success || r.contract.length) {
            const reason = `代碼生成未通過門禁：${r.contract.length} 項契約缺失${r.batchErrors?.length ? `，${r.batchErrors.length} 次批次異常` : ''}`;
            get().chatAI(`${reason}。已保留有效文件，請重跑以補齊缺失項。`);
            await get().dispatchWorkflow({ type: 'FAIL_STAGE', stageId: 4, error: reason });
            get().persist();
            return;
          }
          await get().dispatchWorkflow({ type: 'STAGE_READY', stageId: 4, checksPassed: true });
          get().chatAI(`已生成 ${r.written.length} 個文件 — 契約檢查通過 ✓`);
          get().persist();
        } else if (id === 5) {
          await tfCall(() => tf.generateTests(dir, jobId));
          const e2ePlan = await tfCall(() => tf.generateE2EPlan(dir));
          const runAllTests = async () => {
            let tr: TestResult;
            let contract: ContractTestResult;
            let browser: BrowserTestResult;
            try {
              tr = await tfCall(() => tf.runTests(dir, jobId)) as TestResult;
            } catch (error) {
              const message = (error as Error).message || String(error);
              tr = { ok: false, pass: 0, fail: 1, code: null, rounds: 1, output: message, issues: [`单元测试执行失败：${message}`] };
            }
            try {
              contract = await tfCall(() => tf.runHttpContract(dir, jobId)) as ContractTestResult;
            } catch (error) {
              const message = (error as Error).message || String(error);
              contract = { pass: 0, fail: 1, results: [{ scenario: 'runtime_startup', actor: null, tenantId: null, method: 'START', path: '/', endpoint: '/', status: null, expected: [200], durationMs: 0, ok: false, issues: [message] }] };
            }
            try {
              browser = await tfCall(() => tf.runE2E(dir, jobId, e2ePlan, undefined, true)) as BrowserTestResult;
            } catch (error) {
              const message = (error as Error).message || String(error);
              browser = { runId: `startup-${Date.now()}`, ok: false, total: 1, pass: 0, fail: 1, consoleErrors: 0, serverErrors: 1, results: [{ id: 'runtime-startup', title: '应用启动与浏览器初始化', ok: false, durationMs: 0, failure: { message, category: 'runtime' }, screenshot: null }], quality: { ok: false, p0Total: 0, p0Covered: 0, missingP0: [], issues: [message] }, artifacts: { root: '' } };
            }
            return { tr, contract, browser };
          };
          let { tr, contract, browser } = await runAllTests();
          let rounds = 1;
          let repairRounds = 0;
          const maxRepairRounds = 4;
          while ((!tr.ok || contract.fail > 0 || !browser.ok) && repairRounds < maxRepairRounds) {
            if (!isCurrent()) return;
            const contractOutput = contract.results.filter((r) => !r.ok).map((r) => `${r.method} ${r.path}: ${r.issues.join('；')}`).join('\n');
            const browserFailures = browser.results.filter((result) => !result.ok);
            const browserOutput = browserFailures.map((result) => `${result.title} [${result.failure?.category || 'unknown'}]: ${result.failure?.message || '失败'}`).join('\n');
            repairRounds++;
            get().chatAI(`測試失敗 ${tr.fail + contract.fail + browser.fail} 項 — 自動修復(第 ${repairRounds}/${maxRepairRounds} 輪)…`);
            await tfCall(() => tf.fixWithOutput(dir, `${tr.output}\n\nHTTP 契約失敗:\n${contractOutput}\n\n浏览器 E2E 失败:\n${browserOutput}`, jobId));
            ({ tr, contract, browser } = await runAllTests());
            rounds++;
          }
          if (!isCurrent()) return;
          set({ testReal: { ...tr, rounds } as TestResult, contractTest: contract as ContractTestResult, browserTest: browser as BrowserTestResult });
          const unitOk = tr.ok === true && tr.fail === 0;
          const contractOk = contract.fail === 0 && Array.isArray(contract.results) && contract.results.length > 0;
          const browserOk = browser.ok === true && browser.fail === 0 && browser.total > 0;
          if (!unitOk || !contractOk || !browserOk) {
            const details = [...(tr.issues || []), ...(contractOk ? [] : [`HTTP 契約 ${contract.fail} fail${contract.results?.length ? '' : '（未执行任何契约）'}`]), ...(browserOk ? [] : browser.quality.issues)];
            const reason = `AI Test 门禁未通过：${details.join('；') || `${tr.fail + contract.fail} 项失败`}`;
            await get().dispatchWorkflow({ type: 'FAIL_STAGE', stageId: 5, error: reason });
            get().chatAI(`${reason}。已保留测试与报告，请重跑补齐。`);
            get().persist();
            return;
          }
          await tfCall(() => tf.writeDocs(dir, DOC_NAMES[5], buildStageDoc(5, get())));
          get().refreshUsage();
          await get().dispatchWorkflow({ type: 'COMPLETE_TEST_STAGE', stageId: 5, checksPassed: true });
          get().chatAI(`測試完成并通过门禁:單元 ${tr.pass}/${tr.fail}；HTTP ${contract.pass}/${contract.fail}；浏览器 ${browser.pass}/${browser.fail}${repairRounds > 0 ? `(自動修復 ${repairRounds} 輪)` : ''}。已自动进入 AI Review。`);
          get().persist();
          get().runStage(6);
        } else if (id === 6) {
          const r = await tfCall(() => tf.reviewCode(dir, jobId));
          if (!isCurrent()) return;
          const rr = r as unknown as ReviewReport;
          set({ reviewReport: rr, realFindings: rr.findings || [], realStatic: rr.static || null });
          await get().dispatchWorkflow({ type: 'STAGE_READY', stageId: 6, checksPassed: rr.gate?.ok === true });
          get().chatAI(`AI Review 完成：高 ${rr.counts?.high || 0} / 中 ${rr.counts?.mid || 0} / 低 ${rr.counts?.low || 0}；门禁${rr.gate?.ok ? '通过' : '未通过'}；处理时间 ${Math.round((rr.durationMs || 0) / 1000)} 秒。`);
          get().persist();
        }
      } catch (e) {
        if (!isCurrent()) return;
        if ((e as { code?: string }).code === 'JOB_CANCELLED' || get().stages.find((s) => s.id === id)?.status === 'interrupted') return;
        get().showToast('執行失敗:' + ((e as Error).message || e));
        try {
          await get().dispatchWorkflow({ type: 'FAIL_STAGE', stageId: id, error: (e as Error).message || String(e) });
        } catch {
          set({ stages: patchStage(get().stages, id, 'failed') });
        }
        get().persist();
      }
    })();
  },

  // mock 演示轉換:300ms 後轉 review + 填入演示資料
  mockTransition: (id) => {
    setTimeout(() => {
      const patch: Partial<PipelineStore> = { stages: patchStage(get().stages, id, 'review') };
      const chat: string[] = [];
      if (id === 2) { patch.complexityInfo = { tier: 'M', score: 49, reasons: ['有認證(需登入/權限)', '多表關聯(外鍵)'], gatePlan: { 3: 'gate', 4: 'gate', 5: 'gate', 6: 'report' } }; patch.stages = patchStage(get().stages, 1, 'done').map((s) => (s.id === 2 ? { ...s, status: 'review' } : s)); chat.push('規格生成完成 — 請確認五塊內容(演示數據)。'); }
      if (id === 3) { patch.uiPreviewUrl = 'mock://ui-preview'; chat.push('UI 預覽已生成 — 點擊元素可微調文字。'); }
      if (id === 4) { chat.push('已生成全棧代碼 — 契約檢查通過 ✓'); }
      if (id === 5) { patch.testReal = { ...MOCK_TESTS }; chat.push(`測試完成:${MOCK_TESTS.pass} pass / ${MOCK_TESTS.fail} fail(演示)。`); }
      if (id === 6) { patch.realFindings = MOCK_FINDINGS.map((f) => ({ ...f })); patch.realStatic = { ok: true, checked: 12, errors: [] }; chat.push(`審查完成:靜態檢查 ✓、${MOCK_FINDINGS.length} 個 AI 審查問題(演示)。`); }
      if (chat.length) patch.chatLog = [...get().chatLog, ...chat.map((text) => ({ who: 'ai' as const, text }))];
      set(patch as PipelineStore);
    }, 300);
  },

  // 重新分析(需求 → 規格)
  reanalyze: async () => {
    if (!(await get().saveRequirement())) return;
    if (!get().requirementAnalysis?.gate.ok) {
      get().showToast(`需求门禁未通过：${get().requirementAnalysis?.gate.issues.join('；') || '请补充必要信息'}`);
      return;
    }
    get().invalidate();
    const rerun = get().stages.find((s) => s.id === 2)?.status !== 'idle';
    get().runStage(2, rerun);
  },

  // 把 generateSpec 結果灌入 store
  hydrateSpec: (spec) => {
    const s = spec as {
      features?: { id: string; name: string; description: string; priority: string }[];
      dataModels?: { table: string; fields: { name: string; type: string; constraints: string[]; fk: string; enumValues: string }[] }[];
      apiContracts?: { method: string; path: string; request: unknown; response: Record<string, unknown>; auth: string }[];
      techStack?: { selected: string; extraRequirement: string; options: { id: string; label: string; frontend: string; backend: string; db: string; auth: string }[] };
      deployment?: { target: string; envVars: string[]; ciCd: boolean; options: { id: string; label: string; desc: string }[] };
    };
    const rawSpec = spec && typeof spec === 'object'
      ? JSON.parse(JSON.stringify(spec)) as Record<string, unknown>
      : null;
    set({
      rawSpec,
      features: (s.features || []).map((f) => ({ id: f.id || '', name: f.name || '', desc: f.description || '', priority: f.priority || 'P1', dependsOn: (f as unknown as { dependsOn?: string[] }).dependsOn || [], acceptanceCriteria: (f as unknown as { acceptanceCriteria?: string[] }).acceptanceCriteria || [] })),
      models: (s.dataModels || []).map((t) => ({ name: t.table || '', featureIds: (t as unknown as { featureIds?: string[] }).featureIds || [], fields: (t.fields || []).map((f) => ({ name: f.name || '', type: f.type || 'string', cons: (f.constraints || []).map(normCons).filter(Boolean), fk: f.fk || '', enumVals: f.enumValues || '' })) })),
      apis: (s.apiContracts || []).map((a) => ({ method: a.method || 'GET', path: a.path || '', req: JSON.stringify(a.request || {}), resp: JSON.stringify(a.response || {}), auth: a.auth || '—', featureIds: (a as unknown as { featureIds?: string[] }).featureIds || [] })),
      stacks: (s.techStack?.options || []).map((o) => ({ id: o.id, label: o.label || o.id, frontend: o.frontend || '', backend: o.backend || '', db: o.db || '', auth: o.auth || '' })),
      stackSel: s.techStack?.selected || s.techStack?.options?.[0]?.id || 'fullstack-js',
      stackExtra: s.techStack?.extraRequirement || '',
      deploys: (s.deployment?.options || []).map((d) => ({ id: d.id, label: d.label || d.id, desc: d.desc || '' })),
      deploySel: 'local',
      deployEnv: (s.deployment?.envVars || []).join('\n'),
      deployCi: !!s.deployment?.ciCd,
    });
  },

  // 重建 spec.json 形狀(供 saveSpec / assessComplexity)
  collectSpec: () => {
    const st = get();
    const CONS_FULL: Record<string, string> = { pk: 'pk', nn: 'not null', uq: 'unique', def: 'default' };
    const raw = st.rawSpec || {};
    const rawFeatures = Array.isArray(raw.features) ? raw.features as Record<string, unknown>[] : [];
    const rawModels = Array.isArray(raw.dataModels) ? raw.dataModels as Record<string, unknown>[] : [];
    const rawApis = Array.isArray(raw.apiContracts) ? raw.apiContracts as Record<string, unknown>[] : [];
    const rawStack = raw.techStack && typeof raw.techStack === 'object' ? raw.techStack as Record<string, unknown> : {};
    const rawDeploy = raw.deployment && typeof raw.deployment === 'object' ? raw.deployment as Record<string, unknown> : {};
    return {
      ...raw,
      features: st.features.map((f, i) => ({ ...rawFeatures[i], id: f.id, name: f.name, description: f.desc, priority: f.priority, dependsOn: f.dependsOn || [], acceptanceCriteria: f.acceptanceCriteria || [] })),
      dataModels: st.models.map((m, i) => {
        const old = rawModels[i] || {};
        const oldFields = Array.isArray(old.fields) ? old.fields as Record<string, unknown>[] : [];
        return {
          ...old,
          table: m.name,
          featureIds: m.featureIds || [],
          fields: m.fields.map((f, fi) => ({ ...oldFields[fi], name: f.name, type: f.type, constraints: f.cons.map((c) => CONS_FULL[c] || c), fk: f.fk, enumValues: f.enumVals })),
        };
      }),
      // request/response 等唯讀欄位沿用 raw spec，只覆蓋 UI 允許編輯的欄位。
      apiContracts: st.apis.map((a, i) => {
        let request: unknown = {}; let response: unknown = {};
        try { request = JSON.parse(a.req || '{}'); } catch { request = a.req; }
        try { response = JSON.parse(a.resp || '{}'); } catch { response = a.resp; }
        return { ...rawApis[i], method: a.method, path: a.path, request, response, auth: a.auth === '—' ? 'none' : a.auth, featureIds: a.featureIds || [] };
      }),
      techStack: { ...rawStack, selected: st.stackSel || 'fullstack-js', extraRequirement: st.stackExtra, options: st.stacks.map((x) => ({ id: x.id, label: x.label, frontend: x.frontend, backend: x.backend, db: x.db, auth: x.auth })), customStack: st.stackCustom },
      deployment: { ...rawDeploy, target: 'local', options: st.deploys.map((d) => ({ id: d.id, label: d.label, desc: d.desc })), envVars: st.deployEnv.split('\n').map((x) => x.trim()).filter(Boolean), ciCd: false },
    };
  },

  rerunStage: (id) => {
    get().invalidate();
    get().runStage(id, true);
  },

  cancelStage: (id) => {
    const tf = getTaskflow();
    const dir = get().currentProject;
    const stage = get().stages.find((s) => s.id === id);
    if (!tf || !dir || stage?.status !== 'running') return;
    tfCall(() => tf.getWorkflow(dir)).then((workflow) => {
      const jobId = workflow.currentJob?.id;
      if (!jobId) throw new Error('找不到執行中的工作');
      return tfCall(() => tf.cancelJob(dir, jobId, id));
    }).then((result) => {
      get().invalidate();
      get().applyWorkflow(result.state);
      get().showToast('工作已停止，可稍後重跑');
    }).catch((e) => get().showToast('停止失敗:' + ((e as Error).message || e)));
  },

  revertTo: (id) => {
    get().invalidate();
    if (!getTaskflow()) {
      set({
        activeStage: id,
        stages: get().stages.map((s) => {
          if (s.id === id) return { ...s, status: 'review' };
          if (s.id > id && ['done', 'review', 'running'].includes(s.status)) return { ...s, status: 'stale' };
          return s;
        }),
      });
      return;
    }
    get().dispatchWorkflow({ type: 'REVERT_TO_STAGE', stageId: id })
      .catch((e) => get().showToast('回退失敗:' + ((e as Error).message || e)));
  },

  setGatePlan: (gp) => set({ gatePlan: gp }),
  setComplexity: (c) => set({ complexityInfo: c }),
  setReqText: (t) => set({ reqText: t, requirement: { ...get().requirement, summary: t } }),
  updateRequirement: (field, value) => {
    const requirement = { ...get().requirement, [field]: value, updatedAt: new Date().toISOString() };
    set({ requirement, reqText: field === 'summary' ? String(value || '') : get().reqText, requirementAnalysis: null });
  },
  saveRequirement: async () => {
    const tf = getTaskflow(); const dir = get().currentProject;
    if (!tf || !dir) return false;
    try {
      const result = await tfCall(() => tf.saveRequirement(dir, { ...get().requirement, summary: get().reqText })) as { asset: RequirementAsset; analysis: RequirementAnalysis; impact?: { changed: boolean; sections: string[]; invalidateStages: number[] } };
      set({ requirement: result.asset, requirementAnalysis: result.analysis, reqText: result.asset.summary });
      if (result.impact?.changed && get().stages.some((stage) => stage.id > 1 && !['idle', 'stale'].includes(stage.status))) {
        try { await get().dispatchWorkflow({ type: 'REVERT_TO_STAGE', stageId: 1 }); }
        catch { /* 初始需求尚未产生下游时无需回退 */ }
        get().chatAI(`需求发生变更（${result.impact.sections.join('、')}），规格、设计、代码、测试和 Review 已标记为需重新生成。`);
      }
      get().persist();
      get().showToast(result.analysis.gate.ok ? '需求已保存并通过完整度门禁' : `需求已保存，完整度 ${result.analysis.completeness}%`);
      return true;
    } catch (e) { get().showToast('需求保存失败：' + ((e as Error).message || e)); return false; }
  },
  clarifyRequirement: async () => {
    const tf = getTaskflow(); const dir = get().currentProject; if (!tf || !dir) return;
    try {
      const result = await tfCall(() => tf.clarifyRequirement(dir, get().requirement)) as { asset: RequirementAsset; analysis: RequirementAnalysis; added: number; diagnostics: ClarificationRun };
      set({ requirement: result.asset, requirementAnalysis: result.analysis, clarificationRun: result.diagnostics });
      get().chatAI(result.diagnostics.aiOk
        ? `需求澄清完成：AI + 规则新增 ${result.added} 个问题，完整度 ${result.analysis.completeness}%，耗时 ${Math.round(result.diagnostics.durationMs / 1000)} 秒。`
        : `AI 需求澄清失败，已明确降级为本地规则：${result.diagnostics.error}。新增 ${result.added} 个规则问题，可点击重新运行。`);
    } catch (e) { get().showToast('需求澄清失败：' + ((e as Error).message || e)); }
  },
  clearClarifications: async () => {
    if (!get().requirement.clarifications.length) { get().showToast('当前没有需要清除的澄清记录'); return; }
    set({ requirement: { ...get().requirement, clarifications: [] }, requirementAnalysis: null, clarificationRun: null });
    const saved = await get().saveRequirement();
    if (saved) get().showToast('澄清问题与回答状态已清除，需求内容已保留');
  },
  resetRequirement: async () => {
    const tf = getTaskflow(); const dir = get().currentProject;
    if (!tf || !dir) return;
    try {
      // Git 工作区可用时额外建立补丁检查点；无 Git 时 requirement-history 仍会保留重置前版本。
      try { await tfCall(() => tf.createGitCheckpoint(dir)); } catch { /* 非 Git 工作区由需求历史提供恢复 */ }
      const result = await tfCall(() => tf.saveRequirement(dir, { ...EMPTY_REQUIREMENT, createdAt: get().requirement.createdAt })) as { asset: RequirementAsset; analysis: RequirementAnalysis };
      try { await get().dispatchWorkflow({ type: 'REVERT_TO_STAGE', stageId: 1 }); } catch { /* 初始工作流已在第一阶段 */ }
      set({
        activeStage: 1, requirement: result.asset, reqText: '', requirementAnalysis: result.analysis,
        clarificationRun: null, migrationPreview: null, rawSpec: null, specQuality: null,
        features: [], models: [], apis: [], designQuality: null, uiPreviewUrl: null, uiTweaks: [], uiElem: null,
        fileContents: {}, testReal: null, contractTest: null, browserTest: null,
        realFindings: null, realStatic: null, reviewReport: null, reviewRepair: null,
        contractIssues: [], codeBatchErrors: [], codeValidation: null,
      });
      get().persist();
      get().chatAI('需求已重置。后续阶段已失效，磁盘中的代码与测试文件未被删除；重置前需求可在版本时间线恢复。');
      get().showToast('需求已重置，后续阶段已标记为需重新生成');
    } catch (e) { get().showToast('重置需求失败：' + ((e as Error).message || e)); }
  },
  answerClarification: (id, answer, status = 'open') => set({ requirement: { ...get().requirement, clarifications: get().requirement.clarifications.map((item) => item.id === id ? { ...item, answer, status } : item) }, requirementAnalysis: null }),
  adoptClarification: async (id) => {
    const item = get().requirement.clarifications.find((entry) => entry.id === id);
    if (!item || !item.answer.trim()) { get().showToast('请先输入答案'); return false; }
    const merged = mergeClarification(get().requirement, item);
    set({ requirement: merged.requirement, reqText: merged.requirement.summary, requirementAnalysis: null });
    const saved = await get().saveRequirement();
    if (saved) get().showToast(`答案已采纳并写入“${CLARIFICATION_FIELD_LABELS[merged.field]}”`);
    return saved;
  },
  adoptAllClarifications: async () => {
    const candidates = get().requirement.clarifications.filter((item) => item.status === 'open' && item.answer.trim());
    if (!candidates.length) { get().showToast('没有待采纳的已选答案'); return false; }
    let requirement = get().requirement;
    const fields = new Set<ClarificationField>();
    for (const item of candidates) {
      const merged = mergeClarification(requirement, item);
      requirement = merged.requirement;
      fields.add(merged.field);
    }
    set({ requirement, reqText: requirement.summary, requirementAnalysis: null });
    const saved = await get().saveRequirement();
    if (saved) get().showToast(`已采纳 ${candidates.length} 个答案，并更新 ${[...fields].map((field) => CLARIFICATION_FIELD_LABELS[field]).join('、')}`);
    return saved;
  },
  previewMigration: async () => {
    const tf = getTaskflow(); const dir = get().currentProject; if (!tf || !dir) return;
    try { const preview = await tfCall(() => tf.previewMigration(dir)) as MigrationPreview; set({ migrationPreview: preview }); }
    catch (e) { get().showToast('迁移分析失败：' + ((e as Error).message || e)); }
  },
  applyMigration: async () => {
    const tf = getTaskflow(); const dir = get().currentProject; const preview = get().migrationPreview; if (!tf || !dir || !preview) return;
    try {
      const result = await tfCall(() => tf.applyMigration(dir, preview)) as { requirement: RequirementAsset; spec: Record<string, unknown>; requirementQuality: RequirementAnalysis; specQuality: SpecQuality };
      get().hydrateSpec(result.spec); set({ requirement: result.requirement, reqText: result.requirement.summary, requirementAnalysis: result.requirementQuality, specQuality: result.specQuality, migrationPreview: null });
      try { await get().dispatchWorkflow({ type: 'REVERT_TO_STAGE', stageId: 1 }); } catch { /* 新工作区无需回退 */ }
      get().chatAI(`历史工作区迁移完成：需求完整度 ${result.requirementQuality.completeness}%，规格质量 ${result.specQuality.score}，请检查后重新确认。`);
      get().persist();
    } catch (e) { get().showToast('迁移应用失败：' + ((e as Error).message || e)); }
  },
  fillExample: (idx) => {
    const text = ['待辦事項 API', '內部工單系統'][idx]
      ? idx === 0
        ? '一個極簡待辦事項 API:列出 / 新增 / 勾選完成待辦。單一資料表 todos…'
        : '一個內部工單系統:員工登入、提交工單、主管分派…'
      : '';
    set({ reqText: text, requirement: { ...get().requirement, summary: text, title: idx === 0 ? '待办事项 API' : '内部工单系统' } });
  },
  setSpecTab: (t) => set({ specTab: t }),
  updateFeature: (i, col, v) => set({ features: get().features.map((f, idx) => (idx === i ? { ...f, [col]: col === 'dependsOn' || col === 'acceptanceCriteria' ? v.split(',').map((x) => x.trim()).filter(Boolean) : v } : f)), specQuality: null }),
  addFeature: () => set({ features: [...get().features, { id: `F-${String(get().features.length + 1).padStart(2, '0')}`, name: '', desc: '', priority: 'P1', dependsOn: [], acceptanceCriteria: [] }], specQuality: null }),
  removeFeature: (i) => set({ features: get().features.filter((_, index) => index !== i), specQuality: null }),
  moveFeature: (i, delta) => { const items = [...get().features]; const to = i + delta; if (to < 0 || to >= items.length) return; [items[i], items[to]] = [items[to], items[i]]; set({ features: items, specQuality: null }); },
  updateModel: (ti, field, fi, v) => set({ specQuality: null,
    models: get().models.map((m, mi) => {
      if (mi !== ti) return m;
      if (field === 'name' && fi == null && v != null) return { ...m, name: v };
      if (field === 'featureIds' && fi == null && v != null) return { ...m, featureIds: v.split(',').map((x) => x.trim()).filter(Boolean) };
      if (fi != null && v != null) {
        const value = field === 'cons' ? v.split(',').filter(Boolean) : v;
        return { ...m, fields: m.fields.map((f, x) => (x === fi ? { ...f, [field]: value } : f)) };
      }
      return m;
    }),
  }),
  addModel: () => set({ models: [...get().models, { name: `table_${get().models.length + 1}`, featureIds: [], fields: [{ name: 'id', type: 'uuid', cons: ['pk'], fk: '', enumVals: '' }] }], specQuality: null }),
  removeModel: (i) => set({ models: get().models.filter((_, index) => index !== i), specQuality: null }),
  moveModel: (i, delta) => { const items = [...get().models]; const to = i + delta; if (to < 0 || to >= items.length) return; [items[i], items[to]] = [items[to], items[i]]; set({ models: items, specQuality: null }); },
  addField: (i) => set({ models: get().models.map((model, index) => index === i ? { ...model, fields: [...model.fields, { name: '', type: 'string', cons: [], fk: '', enumVals: '' }] } : model), specQuality: null }),
  removeField: (ti, fi) => set({ models: get().models.map((model, index) => index === ti ? { ...model, fields: model.fields.filter((_, fieldIndex) => fieldIndex !== fi) } : model), specQuality: null }),
  updateApi: (i, field, v) => set({ apis: get().apis.map((api, index) => index === i ? { ...api, [field]: field === 'featureIds' ? v.split(',').map((x) => x.trim()).filter(Boolean) : v } : api), specQuality: null }),
  addApi: () => set({ apis: [...get().apis, { method: 'GET', path: '/api/resources', req: '{}', resp: '{"items":[]}', auth: 'none', featureIds: [] }], specQuality: null }),
  removeApi: (i) => set({ apis: get().apis.filter((_, index) => index !== i), specQuality: null }),
  moveApi: (i, delta) => { const items = [...get().apis]; const to = i + delta; if (to < 0 || to >= items.length) return; [items[i], items[to]] = [items[to], items[i]]; set({ apis: items, specQuality: null }); },
  replaceSpecFromJson: async (json) => {
    try {
      const parsed = JSON.parse(json) as Record<string, unknown>;
      const tf = getTaskflow(); if (!tf) return false;
      const quality = await tfCall(() => tf.validateSpec(parsed)) as SpecQuality;
      get().hydrateSpec(parsed); set({ specQuality: quality });
      get().showToast(quality.gate.ok ? 'JSON 规格已载入并通过门禁' : `JSON 已载入，发现 ${quality.errors.length} 个错误`);
      return true;
    } catch (e) { get().showToast('JSON 规格无效：' + ((e as Error).message || e)); return false; }
  },
  validateSpec: async () => {
    const tf = getTaskflow(); if (!tf) return null;
    try { const quality = await tfCall(() => tf.validateSpec(get().collectSpec())) as SpecQuality; set({ specQuality: quality }); return quality; }
    catch (e) { get().showToast('规格校验失败：' + ((e as Error).message || e)); return null; }
  },
  selectStack: (id) => set({ stackSel: id, specQuality: null }),
  syncStackAdapters: (adapters) => set((state) => {
    const custom = adapters.filter((item) => !item.builtin).map((item) => ({
      id: item.id, label: item.label,
      frontend: item.frontend || (item.family === 'python' ? 'HTML / JavaScript' : 'React / Vue / HTML'),
      backend: item.backend || (item.family === 'python' ? 'FastAPI' : 'Node.js / Express'),
      db: item.database || 'SQLite', auth: item.auth || 'JWT', custom: true,
    }));
    const retained = state.stacks.filter((item) => !item.id.startsWith('custom-'));
    return { stacks: [...retained, ...custom] };
  }),
  setStackExtra: (v) => set({ stackExtra: v }),
  selectDeploy: (id) => set({ deploySel: id }),
  setDeployEnv: (v) => set({ deployEnv: v }),
  setDeployCi: (b) => set({ deployCi: b }),
  setUiPreviewUrl: (u) => set({ uiPreviewUrl: u }),
  setUiElem: (e) => set({ uiElem: e }),
  applyTweak: (t) => set({ uiTweaks: [...get().uiTweaks.filter((x) => x.sel !== t.sel), t] }),
  resetTweak: () => { const e = get().uiElem; if (e) set({ uiTweaks: get().uiTweaks.filter((x) => x.sel !== e.sel) }); },
  setDesignQuality: (quality) => set({ designQuality: quality }),
  selectFile: (f) => set({ curFile: f }),
  setTestReal: (t) => set({ testReal: t }),
  setFindings: (f) => set({ realFindings: f }),
  setStatic: (s) => set({ realStatic: s }),
  chatAI: (text) => { set({ chatLog: [...get().chatLog, { who: 'ai' as const, text }] }); get().persist(); },
  sendChat: (text) => {
    if (!text.trim()) return;
    set({ chatLog: [...get().chatLog, { who: 'me' as const, text }] });
    const tf = getTaskflow();
    const dir = get().currentProject;
    if (!tf || !dir) {
      setTimeout(() => get().chatAI('已收到:「' + text + '」— 目前為演示模式，不會修改真實文件。'), 400);
      return;
    }
    if (get().activeStage === 3) {
      get().chatAI('正在由 OpenPencil Design Agent 分析节点并执行安全修改…');
      tfCall(() => tf.modifyOpenPencilDesign(dir, text.trim()))
        .then((result) => {
          set({ designQuality: result.quality });
          get().chatAI(`${result.summary}（已执行 ${result.operations.length} 个白名单操作，并重新完成设计质量检查）`);
        })
        .catch((e) => get().chatAI('设计修改失败：' + ((e as Error).message || e)));
      return;
    }
    const next = [...get().changeRequests, text.trim()];
    set({ changeRequests: next });
    tfCall(() => tf.saveChanges(dir, next))
      .then(() => get().chatAI('修改要求已保存；重跑「AI Coding」時會加入生成上下文。'))
      .catch((e) => get().showToast('修改要求保存失敗:' + ((e as Error).message || e)));
  },
  setChatInput: (t) => set({ chatInput: t }),
  appendStream: (delta) => set({ streamText: get().streamText + delta }),
  settleStream: () => {
    const t = get().streamText;
    if (t.trim()) set({ chatLog: [...get().chatLog, { who: 'ai' as const, text: t.trim() }] });
    set({ streamText: '' });
  },
  setAgentActivity: (agentActivity) => set({ agentActivity }),
  setRepairActivity: (repairActivity) => set({ repairActivity }),
  showToast: (msg) => {
    const compact = String(msg || '').replace(/\s+/g, ' ').trim();
    set({ toastMsg: compact.length > 220 ? `${compact.slice(0, 217)}…` : compact });
    setTimeout(() => set({ toastMsg: '' }), 3000);
  },

  // 審查一鍵回修:修單條 finding 並重審
  fixFinding: (i) => {
    const tf = getTaskflow();
    const dir = get().currentProject;
    const findings = get().realFindings;
    const f = findings ? findings[i] : undefined;
    if (!tf || !dir || !f || get().reviewRepair?.running) return;
    (async () => {
      try {
        set({ reviewRepair: { running: true, total: 1, resolved: 0, batches: 1, completedBatches: 0, errors: [], batchResults: [], limited: false, plannedBatches: 1, maxBatches: 12, startedAt: new Date().toISOString() }, repairActivity: { running: true, startedAt: Date.now(), endedAt: null, current: 0, total: 0, completed: 0, failed: 0, file: f.file, category: f.category || 'general' } });
        get().showToast('修復中…');
        const r = await tfCall(() => tf.fixFindings(dir, [f]));
        const rr = r as RepairResponse;
        const nextReport = rr.report || get().reviewReport;
        const repairActivity = get().repairActivity;
        set({ repairActivity: repairActivity ? { ...repairActivity, running: false, endedAt: Date.now() } : null, reviewRepair: repairRunFromResponse(rr, 1), reviewReport: nextReport, realFindings: (nextReport?.findings || rr.findings || get().realFindings) as Finding[], realStatic: nextReport?.static || get().realStatic, ...(nextReport?.verificationReports ? { testReal: nextReport.verificationReports.test, contractTest: nextReport.verificationReports.contract, browserTest: nextReport.verificationReports.browser } : {}) });
        get().persist();
        get().chatAI(`${rr.resolved > 0 ? '已完成回修' : '回修未完全解决'}；静态、单元、HTTP 契约与浏览器 E2E 已重新验证，Review 门禁${nextReport?.gate.ok ? '通过' : '仍未通过'}。`);
      } catch (e) {
        const repairActivity = get().repairActivity;
        set({ repairActivity: repairActivity ? { ...repairActivity, running: false, endedAt: Date.now(), failed: Math.max(1, repairActivity.failed) } : null, reviewRepair: { running: false, total: 1, resolved: 0, batches: 1, completedBatches: 0, errors: [((e as Error).message || String(e))], batchResults: [], limited: false, plannedBatches: 1, maxBatches: 12, outcome: 'not_converged' } });
        get().showToast('回修失敗:' + ((e as Error).message || e));
      }
    })();
  },
  fixAllFindings: () => {
    const tf = getTaskflow();
    const dir = get().currentProject;
    const findings = (get().realFindings || []).filter((finding) => finding.status !== 'resolved');
    if (!tf || !dir || !findings.length || get().reviewRepair?.running) return;
    (async () => {
      try {
        set({ reviewRepair: { running: true, total: findings.length, resolved: 0, batches: 0, completedBatches: 0, errors: [], batchResults: [], limited: false, plannedBatches: 0, maxBatches: 12, startedAt: new Date().toISOString() }, repairActivity: { running: true, startedAt: Date.now(), endedAt: null, current: 0, total: 0, completed: 0, failed: 0, file: '', category: '' } });
        get().showToast(`正在批量修复 ${findings.length} 个问题并执行完整回归…`);
        const result = await tfCall(() => tf.fixFindings(dir, findings));
        const report = result.report as ReviewReport | undefined;
        const batches = result.batches || [];
        const errors = (result.errors || batches.filter((batch) => !batch.ok)).map((batch) => batch.error || '回修批次失败');
        const repairActivity = get().repairActivity;
        set({ repairActivity: repairActivity ? { ...repairActivity, running: false, endedAt: Date.now(), total: batches.length || repairActivity.total, completed: batches.filter((batch) => batch.ok).length, failed: errors.length } : null, reviewRepair: repairRunFromResponse(result as RepairResponse, findings.length), reviewReport: report || get().reviewReport, realFindings: (report?.findings || result.findings || []) as Finding[], realStatic: report?.static || get().realStatic, ...(report?.verificationReports ? { testReal: report.verificationReports.test, contractTest: report.verificationReports.contract, browserTest: report.verificationReports.browser } : {}) });
        get().persist();
        get().chatAI(`批量回修完成：解决 ${result.resolved}/${findings.length}；${errors.length ? `${errors.length} 个修复批次失败；` : ''}Review 门禁${report?.gate.ok ? '通过' : '仍未通过'}。`);
      } catch (error) {
        const message = (error as Error).message || String(error);
        const repairActivity = get().repairActivity;
        set({ repairActivity: repairActivity ? { ...repairActivity, running: false, endedAt: Date.now(), failed: Math.max(1, repairActivity.failed) } : null, reviewRepair: { running: false, total: findings.length, resolved: 0, batches: 0, completedBatches: 0, errors: [message], batchResults: [], limited: false, plannedBatches: 0, maxBatches: 12, outcome: 'not_converged' } });
        get().showToast('批量回修失败：' + message);
      }
    })();
  },

  // 本機預覽:啟動/停止生成的 app
  togglePreview: () => {
    const tf = getTaskflow();
    const dir = get().currentProject;
    if (!tf || !dir) { get().showToast('預覽僅在桌面版可用'); return; }
    if (get().previewing) {
      tfCall(() => tf.previewStop()).catch(() => {});
      set({ previewing: false });
      get().showToast('已停止預覽');
      return;
    }
    (async () => {
      try {
        const r = await tfCall(() => tf.previewStart(dir));
        set({ previewing: true });
        get().showToast(`預覽已啟動:${r.url}${r.sandbox?.enabled ? `（${r.sandbox.runtime} 沙箱）` : r.sandbox?.warning ? '（沙箱已降級）' : ''}`);
      } catch (e) {
        get().showToast('預覽失敗:' + ((e as Error).message || e));
      }
    })();
  },

  refreshUsage: () => {
    const tf = getTaskflow();
    if (!tf) return;
    tfCall(() => tf.getUsage()).then((u) => set({ usage: u })).catch(() => {});
  },

  // 複雜度覆寫(輕量模式)
  overrideComplexity: (tier) => {
    const plans: Record<string, Record<number, GateMode>> = {
      S: { 3: 'auto', 4: 'auto', 5: 'report', 6: 'report' },
      M: { 3: 'gate', 4: 'gate', 5: 'gate', 6: 'report' },
      L: { 3: 'gate', 4: 'gate', 5: 'gate', 6: 'gate' },
    };
    const ci = get().complexityInfo;
    const next: ComplexityInfo = ci
      ? { ...ci, tier, override: true, gatePlan: plans[tier] }
      : { tier, score: 0, gatePlan: plans[tier], override: true };
    set({ complexityInfo: next, gatePlan: plans[tier] });
    get().persist();
  },
  resetComplexity: () => {
    const tf = getTaskflow();
    if (tf && get().currentProject) {
      tfCall(() => tf.assessComplexity(get().collectSpec())).then((cx) => {
        if (cx && cx.gatePlan) set({ complexityInfo: cx as unknown as ComplexityInfo, gatePlan: cx.gatePlan as Record<number, GateMode> });
      }).catch(() => {});
    } else {
      set({ complexityInfo: null, gatePlan: {} });
    }
  },
}));

// 供各階段用:桌面模式選資料夾
export async function pickProjectFolder(): Promise<string | null> {
  const tf = getTaskflow();
  if (tf) {
    const r = await tfCall(() => tf.openProject());
    return r ? r.dir : null;
  }
  return window.prompt('輸入專案資料夾路徑(演示)', '~/dev/projects/demo-app');
}
