import { usePipeline } from '../store';

const MODE_LABEL: Record<string, string> = { auto: '自動', report: '報告' };

export default function PipelineBar() {
  const { stages, activeStage, selectStage, gatePlan } = usePipeline();
  return (
    <nav id="pipeline" className="pipeline">
      {stages.map((s, i) => {
        const mode = gatePlan[s.id];
        const modeTag =
          s.id >= 3 && s.status !== 'idle' && mode && mode !== 'gate' ? (
            <span className="stage-mode">{MODE_LABEL[mode]}</span>
          ) : null;
        return (
          <div key={s.id} className="stage-wrap">
            <div
              className={`stage ${s.id === activeStage ? 'active' : ''}`}
              data-status={s.status}
              onClick={() => selectStage(s.id)}
            >
              <div className="num">
                {s.status === 'running' ? '⟳' : s.status === 'done' ? '✓' : s.status === 'stale' ? '!' : s.id}
              </div>
              <div className="name">{s.name}</div>
              {modeTag}
            </div>
            {i < 5 && <span className="conn">▸</span>}
          </div>
        );
      })}
    </nav>
  );
}
