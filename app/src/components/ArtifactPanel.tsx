import { usePipeline } from '../store';

// Phase 2 佔位:各階段產物面板於 Phase 3 逐個遷入
export default function ArtifactPanel() {
  const { activeStage, stages } = usePipeline();
  const s = stages.find((x) => x.id === activeStage);
  return (
    <section id="artifact" className="artifact">
      <div className="card">
        <div className="head">{s?.name}</div>
        <div className="body">
          <div className="empty">
            此階段產物面板尚未遷移(Phase 3)
            <br />
            <span style={{ fontSize: 11, color: 'var(--muted)' }}>確認上一階段後自動開始</span>
          </div>
        </div>
      </div>
    </section>
  );
}
