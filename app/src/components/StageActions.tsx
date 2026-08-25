import { usePipeline } from '../store';

export default function StageActions() {
  const { activeStage, stages, contractIssues, specQuality, reviewReport, confirmStage, rerunStage, cancelStage } = usePipeline();
  const s = stages.find((x) => x.id === activeStage);
  if (!s || s.id === 1) return null;
  return (
    <div className="actions">
      {s.status === 'running' && (
        <button className="btn danger" onClick={() => cancelStage(s.id)}>停止</button>
      )}
      {['review', 'done', 'failed', 'interrupted'].includes(s.status) && (
        <button className="btn" onClick={() => rerunStage(s.id)}>重跑</button>
      )}
      {s.status === 'review' && (
        <button className="btn primary" disabled={(s.id === 2 && !specQuality?.gate.ok) || (s.id === 4 && contractIssues.length > 0) || (s.id === 6 && !reviewReport?.gate.ok)} onClick={() => confirmStage(s.id)}>確認</button>
      )}
    </div>
  );
}
