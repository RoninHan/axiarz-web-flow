import { create } from 'zustand';
import { getTaskflow, tfCall } from './bridge';

export type StageStatus = 'idle' | 'running' | 'review' | 'done' | 'stale';
export type GateMode = 'gate' | 'auto' | 'report';

export interface Stage {
  id: number;
  name: string;
  status: StageStatus;
}

export interface ComplexityInfo {
  tier: string;
  score: number;
  reasons?: string[];
  gatePlan: Record<number, GateMode>;
  override?: boolean;
}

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
  stages: Stage[];
  activeStage: number;
  currentProject: string | null;
  projects: string[];
  reqText: string;
  gatePlan: Record<number, GateMode>;
  complexityInfo: ComplexityInfo | null;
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
}

export const usePipeline = create<PipelineStore>((set, get) => ({
  stages: STAGE_DEFS.map((s) => ({ ...s })),
  activeStage: 1,
  currentProject: null,
  projects: [],
  reqText: '',
  gatePlan: {},
  complexityInfo: null,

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
    });
  },

  // 確認階段:done + 推進下一階段(mock:300ms 後轉 review;真實 runStage 由 Phase 3+ 接)
  confirmStage: (id) => {
    const cur = get().stages.find((s) => s.id === id);
    if (!cur || cur.status !== 'review') return;
    set({ stages: patchStage(get().stages, id, 'done') });
    const next = get().stages.find((s) => s.id === id + 1);
    if (next) {
      set({ activeStage: id + 1, stages: patchStage(get().stages, id + 1, 'running') });
      setTimeout(() => {
        set({ stages: patchStage(get().stages, id + 1, 'review') });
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
}));

// 供 Phase 3+ 使用:桌面模式選資料夾
export async function pickProjectFolder(): Promise<string | null> {
  const tf = getTaskflow();
  if (tf) {
    const r = await tfCall(() => tf.openProject());
    return r ? r.dir : null;
  }
  // mock 模式:輸入假路徑
  return window.prompt('輸入專案資料夾路徑(演示)', '~/dev/projects/demo-app');
}
