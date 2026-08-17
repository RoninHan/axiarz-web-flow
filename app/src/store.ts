import { create } from 'zustand';
import { getTaskflow, tfCall } from './bridge';
import {
  MOCK_APIS, MOCK_DEPLOYS, MOCK_FEATURES, MOCK_FILES, MOCK_FINDINGS, MOCK_MODELS, MOCK_STACKS, MOCK_TESTS,
  type SpecApi, type SpecFeature, type SpecModel, type StackOpt, type DeployOpt,
} from './mock-data';

export type StageStatus = 'idle' | 'running' | 'review' | 'done' | 'stale';
export type GateMode = 'gate' | 'auto' | 'report';

export interface Stage { id: number; name: string; status: StageStatus; }
export interface ComplexityInfo { tier: string; score: number; reasons?: string[]; gatePlan: Record<number, GateMode>; override?: boolean; }
export interface Tweak { sel: string; text?: string; fontSize?: string; color?: string; bg?: string; oldText: string; oldFontSize?: string; oldColor?: string; oldBg?: string; }
export interface UiElem { sel: string; text: string; fontSize?: string; color?: string; bg?: string; }
export interface Finding { severity: string; file: string; line?: string; desc: string; }
export interface TestResult { pass: number; fail: number; code: number | null; rounds: number; output: string; }
export interface StaticResult { ok: boolean; checked: number; errors: { file: string; message: string }[]; }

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

interface PipelineStore {
  // pipeline
  stages: Stage[];
  activeStage: number;
  currentProject: string | null;
  projects: string[];
  reqText: string;
  gatePlan: Record<number, GateMode>;
  complexityInfo: ComplexityInfo | null;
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
  // code
  curFile: string;
  fileContents: Record<string, string>;
  // test / review
  testReal: TestResult | null;
  realFindings: Finding[] | null;
  realStatic: StaticResult | null;
  // chat
  chatLog: { who: 'ai' | 'me'; text: string }[];
  chatInput: string;
  streamText: string;
  toastMsg: string;

  // actions
  selectStage: (id: number) => void;
  openProject: (path: string) => void;
  resetPipeline: () => void;
  confirmStage: (id: number) => void;
  rerunStage: (id: number) => void;
  revertTo: (id: number) => void;
  setGatePlan: (gp: Record<number, GateMode>) => void;
  setComplexity: (c: ComplexityInfo | null) => void;
  setReqText: (t: string) => void;
  fillExample: (idx: number) => void;
  setSpecTab: (t: string) => void;
  updateFeature: (i: number, col: 'name' | 'desc', v: string) => void;
  updateModel: (ti: number, field: string, fi?: number, v?: string) => void;
  updateApiPath: (i: number, v: string) => void;
  selectStack: (id: string) => void;
  setStackExtra: (v: string) => void;
  selectDeploy: (id: string) => void;
  setDeployEnv: (v: string) => void;
  setDeployCi: (b: boolean) => void;
  setUiPreviewUrl: (u: string | null) => void;
  setUiElem: (e: UiElem | null) => void;
  applyTweak: (t: Tweak) => void;
  resetTweak: () => void;
  selectFile: (f: string) => void;
  setTestReal: (t: TestResult | null) => void;
  setFindings: (f: Finding[] | null) => void;
  setStatic: (s: StaticResult | null) => void;
  chatAI: (text: string) => void;
  sendChat: (text: string) => void;
  setChatInput: (t: string) => void;
  appendStream: (delta: string) => void;
  settleStream: () => void;
  showToast: (msg: string) => void;
}

export const usePipeline = create<PipelineStore>((set, get) => ({
  stages: STAGE_DEFS.map((s) => ({ ...s })),
  activeStage: 1,
  currentProject: null,
  projects: [],
  reqText: '',
  gatePlan: {},
  complexityInfo: null,

  specTab: 'features',
  features: MOCK_FEATURES.map((f) => ({ ...f })),
  models: MOCK_MODELS.map((m) => ({ ...m, fields: m.fields.map((f) => ({ ...f })) })),
  apis: MOCK_APIS.map((a) => ({ ...a })),
  stacks: MOCK_STACKS.map((s) => ({ ...s })),
  stackSel: 'fullstack-js',
  stackExtra: '',
  stackCustom: { frontend: '', backend: '', db: '', auth: '' },
  deploys: MOCK_DEPLOYS.map((d) => ({ ...d })),
  deploySel: 'local',
  deployEnv: 'DATABASE_URL=sqlite://./data.db\nJWT_SECRET=change-me',
  deployCi: true,

  uiPreviewUrl: null,
  uiTweaks: [],
  uiElem: null,
  curFile: 'server.js',
  fileContents: { ...MOCK_FILES },
  testReal: null,
  realFindings: null,
  realStatic: null,
  chatLog: [],
  chatInput: '',
  streamText: '',
  toastMsg: '',

  selectStage: (id) => set({ activeStage: id }),

  openProject: (path) => {
    get().resetPipeline();
    set({
      currentProject: path,
      projects: [path, ...get().projects.filter((p) => p !== path)].slice(0, 5),
      stages: get().stages.map((s) => ({ ...s, status: s.id === 1 ? 'review' : 'idle' })),
    });
  },

  resetPipeline: () => {
    set({
      stages: STAGE_DEFS.map((s) => ({ ...s })),
      activeStage: 1,
      reqText: '',
      gatePlan: {},
      complexityInfo: null,
      specTab: 'features',
      features: MOCK_FEATURES.map((f) => ({ ...f })),
      models: MOCK_MODELS.map((m) => ({ ...m, fields: m.fields.map((f) => ({ ...f })) })),
      apis: MOCK_APIS.map((a) => ({ ...a })),
      stackSel: 'fullstack-js',
      deploySel: 'local',
      uiTweaks: [],
      uiElem: null,
      uiPreviewUrl: null,
      curFile: 'server.js',
      fileContents: { ...MOCK_FILES },
      testReal: null,
      realFindings: null,
      realStatic: null,
      chatLog: [],
    });
  },

  confirmStage: (id) => {
    const cur = get().stages.find((s) => s.id === id);
    if (!cur || cur.status !== 'review') return;
    set({ stages: patchStage(get().stages, id, 'done') });
    const next = get().stages.find((s) => s.id === id + 1);
    if (next) {
      set({ activeStage: id + 1, stages: patchStage(get().stages, id + 1, 'running') });
      // mock:300ms 後轉 review,並填入階段 mock 資料 + 對話
      setTimeout(() => {
        const patch: Partial<PipelineStore> = { stages: patchStage(get().stages, id + 1, 'review') };
        const chat: string[] = [];
        if (id + 1 === 2) { patch.complexityInfo = { tier: 'M', score: 49, reasons: ['有認證(需登入/權限)', '多表關聯(外鍵)'], gatePlan: { 3: 'gate', 4: 'gate', 5: 'gate', 6: 'report' } }; chat.push('規格生成完成 — 請確認五塊內容(演示數據)。'); }
        if (id + 1 === 3) { patch.uiPreviewUrl = 'mock://ui-preview'; chat.push('UI 預覽已生成 — 點擊元素可微調文字。'); }
        if (id + 1 === 4) { chat.push('已生成全棧代碼 — 契約檢查通過 ✓'); }
        if (id + 1 === 5) { patch.testReal = { ...MOCK_TESTS }; chat.push(`測試完成:${MOCK_TESTS.pass} pass / ${MOCK_TESTS.fail} fail(演示)。`); }
        if (id + 1 === 6) { patch.realFindings = MOCK_FINDINGS.map((f) => ({ ...f })); patch.realStatic = { ok: true, checked: 12, errors: [] }; chat.push(`審查完成:靜態檢查 ✓、${MOCK_FINDINGS.length} 個 AI 審查問題(演示)。`); }
        if (chat.length) patch.chatLog = [...get().chatLog, ...chat.map((text) => ({ who: 'ai' as const, text }))];
        set(patch as PipelineStore);
      }, 300);
    }
  },

  rerunStage: (id) => {
    set({
      activeStage: id,
      stages: get().stages.map((s) => {
        if (s.id === id) return { ...s, status: 'running' };
        if (s.id > id && ['done', 'review', 'running'].includes(s.status)) return { ...s, status: 'stale' };
        return s;
      }),
    });
    setTimeout(() => set({ stages: patchStage(get().stages, id, 'review') }), 300);
  },

  revertTo: (id) => {
    set({
      activeStage: id,
      stages: get().stages.map((s) => {
        if (s.id === id) return { ...s, status: 'review' };
        if (s.id > id && ['done', 'review', 'running'].includes(s.status)) return { ...s, status: 'stale' };
        return s;
      }),
    });
  },

  setGatePlan: (gp) => set({ gatePlan: gp }),
  setComplexity: (c) => set({ complexityInfo: c }),
  setReqText: (t) => set({ reqText: t }),
  fillExample: (idx) => {
    const text = ['待辦事項 API', '內部工單系統'][idx]
      ? idx === 0
        ? '一個極簡待辦事項 API:列出 / 新增 / 勾選完成待辦。單一資料表 todos…'
        : '一個內部工單系統:員工登入、提交工單、主管分派…'
      : '';
    set({ reqText: text });
  },
  setSpecTab: (t) => set({ specTab: t }),
  updateFeature: (i, col, v) => set({ features: get().features.map((f, idx) => (idx === i ? { ...f, [col]: v } : f)) }),
  updateModel: (ti, field, fi, v) => set({
    models: get().models.map((m, mi) => {
      if (mi !== ti) return m;
      if (field === 'name' && v != null) return { ...m, name: v };
      if (fi != null && v != null) return { ...m, fields: m.fields.map((f, x) => (x === fi ? { ...f, [field]: v } : f)) };
      return m;
    }),
  }),
  updateApiPath: (i, v) => set({ apis: get().apis.map((a, idx) => (idx === i ? { ...a, path: v } : a)) }),
  selectStack: (id) => set({ stackSel: id }),
  setStackExtra: (v) => set({ stackExtra: v }),
  selectDeploy: (id) => set({ deploySel: id }),
  setDeployEnv: (v) => set({ deployEnv: v }),
  setDeployCi: (b) => set({ deployCi: b }),
  setUiPreviewUrl: (u) => set({ uiPreviewUrl: u }),
  setUiElem: (e) => set({ uiElem: e }),
  applyTweak: (t) => set({ uiTweaks: [...get().uiTweaks.filter((x) => x.sel !== t.sel), t] }),
  resetTweak: () => { const e = get().uiElem; if (e) set({ uiTweaks: get().uiTweaks.filter((x) => x.sel !== e.sel) }); },
  selectFile: (f) => set({ curFile: f }),
  setTestReal: (t) => set({ testReal: t }),
  setFindings: (f) => set({ realFindings: f }),
  setStatic: (s) => set({ realStatic: s }),
  chatAI: (text) => set({ chatLog: [...get().chatLog, { who: 'ai' as const, text }] }),
  sendChat: (text) => {
    if (!text.trim()) return;
    set({ chatLog: [...get().chatLog, { who: 'me' as const, text }] });
    // mock:簡單回覆
    setTimeout(() => get().chatAI('已收到:「' + text + '」— 該指令將在下次生成時套用(演示)。'), 400);
  },
  setChatInput: (t) => set({ chatInput: t }),
  appendStream: (delta) => set({ streamText: get().streamText + delta }),
  settleStream: () => {
    const t = get().streamText;
    if (t.trim()) set({ chatLog: [...get().chatLog, { who: 'ai' as const, text: t.trim() }] });
    set({ streamText: '' });
  },
  showToast: (msg) => {
    set({ toastMsg: msg });
    setTimeout(() => set({ toastMsg: '' }), 3000);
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
