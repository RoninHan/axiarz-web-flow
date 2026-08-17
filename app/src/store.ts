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

// 約束名正規化:LLM 輸出(pk/not null/unique/default)→ UI chips(pk/nn/uq/def)
function normCons(c: string): string {
  const s = String(c || '').toLowerCase();
  if (s.includes('primary') || s === 'pk') return 'pk';
  if (s.includes('not null') || s === 'nn') return 'nn';
  if (s.includes('unique') || s === 'uq') return 'uq';
  if (s.includes('default') || s === 'def') return 'def';
  return '';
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
  runStage: (id: number) => void;
  mockTransition: (id: number) => void;
  reanalyze: () => void;
  hydrateSpec: (spec: unknown) => void;
  collectSpec: () => Record<string, unknown>;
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
    // 階段 2 確認:落盤編輯後的規格(桌面)
    if (id === 2) {
      const tf = getTaskflow();
      if (tf && get().currentProject) tfCall(() => tf.saveSpec(get().currentProject as string, get().collectSpec())).catch(() => {});
    }
    set({ stages: patchStage(get().stages, id, 'done') });
    const next = get().stages.find((s) => s.id === id + 1);
    if (next) {
      set({ activeStage: id + 1, stages: patchStage(get().stages, id + 1, 'running') });
      get().runStage(id + 1);
    }
  },

  // 執行階段工作:桌面走真實 IPC;mock 走演示轉換
  runStage: (id) => {
    const tf = getTaskflow();
    const dir = get().currentProject;
    if (!tf || !dir) { get().mockTransition(id); return; }
    set({ stages: patchStage(get().stages, id, 'running') });
    (async () => {
      try {
        if (id === 2) {
          const spec = await tfCall(() => tf.generateSpec(dir, get().reqText));
          get().hydrateSpec(spec);
          const cx = await tfCall(() => tf.assessComplexity(get().collectSpec()));
          if (cx && cx.gatePlan) set({ complexityInfo: cx as unknown as ComplexityInfo, gatePlan: cx.gatePlan as Record<number, GateMode> });
          set({ activeStage: 2, stages: patchStage(get().stages, 1, 'done').map((s) => (s.id === 2 ? { ...s, status: 'review' } : s)) });
          get().chatAI('規格生成完成 — 請確認五塊內容。');
        } else if (id === 3) {
          await tfCall(() => tf.generateUI(dir));
          const srv = await tfCall(() => tf.serveUI(dir));
          set({ uiPreviewUrl: srv.url, stages: patchStage(get().stages, 3, 'review') });
          get().chatAI('UI 預覽已生成 — 點擊元素微調後確認。');
        } else if (id === 4) {
          const r = await tfCall(() => tf.generateCode(dir));
          const tree = await tfCall(() => tf.tree(dir));
          const contents: Record<string, string> = {};
          for (const f of tree.slice(0, 20)) { try { contents[f] = await tf.readFile(dir, f); } catch { /* 跳過 */ } }
          set({ fileContents: contents, curFile: tree[0] || 'server.js', stages: patchStage(get().stages, 4, 'review') });
          get().chatAI(`已生成 ${r.written.length} 個文件 — ${r.contract.length ? '契約缺失:' + r.contract.join(',') : '契約檢查通過 ✓'}`);
        } else if (id === 5) {
          await tfCall(() => tf.generateTests(dir));
          const tr = await tfCall(() => tf.runTests(dir));
          set({ testReal: tr as TestResult, stages: patchStage(get().stages, 5, 'review') });
          get().chatAI(`測試完成:${tr.pass} pass / ${tr.fail} fail。`);
        } else if (id === 6) {
          const r = await tfCall(() => tf.reviewCode(dir));
          const rr = r as { findings?: unknown[]; static?: unknown };
          set({ realFindings: (rr.findings || []) as Finding[], realStatic: (rr.static || null) as StaticResult | null, stages: patchStage(get().stages, 6, 'review') });
          get().chatAI(`審查完成:${(rr.findings || []).length} 個問題。`);
        }
      } catch (e) {
        get().showToast('執行失敗:' + ((e as Error).message || e));
        set({ stages: patchStage(get().stages, id, 'review') });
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
  reanalyze: () => {
    set({ activeStage: 2, stages: patchStage(get().stages, 2, 'running') });
    get().runStage(2);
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
    set({
      features: (s.features || []).map((f) => ({ id: f.id || '', name: f.name || '', desc: f.description || '', priority: f.priority || 'P1' })),
      models: (s.dataModels || []).map((t) => ({ name: t.table || '', fields: (t.fields || []).map((f) => ({ name: f.name || '', type: f.type || 'string', cons: (f.constraints || []).map(normCons).filter(Boolean), fk: f.fk || '', enumVals: f.enumValues || '' })) })),
      apis: (s.apiContracts || []).map((a) => ({ method: a.method || 'GET', path: a.path || '', req: JSON.stringify(a.request || {}), resp: Object.keys(a.response || {}).join('/'), auth: a.auth || '—' })),
      stacks: (s.techStack?.options || []).map((o) => ({ id: o.id, label: o.label || o.id, frontend: o.frontend || '', backend: o.backend || '', db: o.db || '', auth: o.auth || '' })),
      stackSel: s.techStack?.selected || 'fullstack-js',
      stackExtra: s.techStack?.extraRequirement || '',
      deploys: (s.deployment?.options || []).map((d) => ({ id: d.id, label: d.label || d.id, desc: d.desc || '' })),
      deploySel: s.deployment?.target || 'local',
      deployEnv: (s.deployment?.envVars || []).join('\n'),
      deployCi: !!s.deployment?.ciCd,
    });
  },

  // 重建 spec.json 形狀(供 saveSpec / assessComplexity)
  collectSpec: () => {
    const st = get();
    const CONS_FULL: Record<string, string> = { pk: 'pk', nn: 'not null', uq: 'unique', def: 'default' };
    return {
      features: st.features.map((f) => ({ id: f.id, name: f.name, description: f.desc, priority: f.priority })),
      dataModels: st.models.map((m) => ({ table: m.name, fields: m.fields.map((f) => ({ name: f.name, type: f.type, constraints: f.cons.map((c) => CONS_FULL[c] || c), fk: f.fk, enumValues: f.enumVals })) })),
      apiContracts: st.apis.map((a) => ({ method: a.method, path: a.path, auth: a.auth === '—' ? 'none' : a.auth })),
      techStack: { selected: st.stackSel, extraRequirement: st.stackExtra, options: st.stacks.map((x) => ({ id: x.id, label: x.label, frontend: x.frontend, backend: x.backend, db: x.db, auth: x.auth })), customStack: st.stackCustom },
      deployment: { target: st.deploySel, options: st.deploys.map((d) => ({ id: d.id, label: d.label, desc: d.desc })), envVars: st.deployEnv.split('\n').map((x) => x.trim()).filter(Boolean), ciCd: st.deployCi },
    };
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
