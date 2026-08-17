import { usePipeline } from '../store';

export default function PipelineBar() {
  const { stages, activeStage, selectStage } = usePipeline();
  return (
    <nav id="pipeline" className="pipeline">
      {stages.map((s, i) => {
        return (
          <div key={s.id} className="stage-wrap">
            <div
              className={`stage ${s.id === activeStage ? 'active' : ''}`}
              data-status={s.status}
              onClick={() => selectStage(s.id)}
            >
              <div className="num">
                {s.status === 'running' ? '⟳' : s.status === 'done' ? '✓' : s.status === 'failed' ? '×' : s.status === 'stale' || s.status === 'interrupted' ? '!' : s.id}
              </div>
              <div className="name">{s.name}</div>
            </div>
            {i < 5 && <span className="conn">▸</span>}
          </div>
        );
      })}
    </nav>
  );
}
