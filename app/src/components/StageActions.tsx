import { ArrowLeft, ArrowRight, RotateCcw } from 'lucide-react';
import { usePipeline } from '../store';

export default function StageActions() {
  const { activeStage, stages, contractIssues, specQuality, reviewReport, confirmStage, rerunStage, cancelStage, revertTo } = usePipeline();
  const s = stages.find((x) => x.id === activeStage);
  if (!s) return null;
  const canConfirm = s.status === 'review' && !((s.id === 2 && !specQuality?.gate.ok) || (s.id === 4 && contractIssues.length > 0) || (s.id === 6 && !reviewReport?.gate.ok));
  const canRerun = ['review', 'done', 'failed', 'interrupted'].includes(s.status);
  return (
    <div className="actions">
      <button className="btn stage-action" disabled={s.id === 1} onClick={() => revertTo(Math.max(1, s.id - 1))}><ArrowLeft aria-hidden="true" /> 返回</button>
      {s.status === 'running' && (
        <button className="btn danger" onClick={() => cancelStage(s.id)}>停止</button>
      )}
      <button className="btn stage-action" disabled={!canRerun} onClick={() => rerunStage(s.id)}><RotateCcw aria-hidden="true" /> 重跑</button>
      <button className="btn primary stage-action" disabled={!canConfirm} onClick={() => confirmStage(s.id)}>确认 <ArrowRight aria-hidden="true" /></button>
    </div>
  );
}
