import { usePipeline } from '../store';

export default function PipelineBar() {
  const { stages, activeStage, selectStage } = usePipeline();
  return (
    <nav id="pipeline" className="pipeline" aria-label="开发流程阶段">
      {stages.map((s, i) => {
        return (
          <div key={s.id} className="stage-wrap">
            <button
              type="button"
              className={`stage ${s.id === activeStage ? 'active' : ''}`}
              data-status={s.status}
              onClick={() => selectStage(s.id)}
              aria-current={s.id === activeStage ? 'step' : undefined}
              aria-label={`${s.name}，状态 ${statusLabel(s.status)}`}
            >
              <div className="num">
                {s.status === 'running' ? '⟳' : s.status === 'done' ? '✓' : s.status === 'failed' ? '×' : s.status === 'stale' || s.status === 'interrupted' ? '!' : s.id}
              </div>
              <div className="name">{s.name}</div>
            </button>
            {i < 5 && <span className="conn" aria-hidden="true">▸</span>}
          </div>
        );
      })}
    </nav>
  );
}

function statusLabel(status: string) { return ({ idle: '未开始', running: '处理中', review: '待确认', done: '已完成', failed: '失败', stale: '需更新', interrupted: '已中断' } as Record<string, string>)[status] || status; }
