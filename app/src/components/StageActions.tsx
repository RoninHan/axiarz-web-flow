import { usePipeline } from '../store';

export default function StageActions() {
  const { activeStage, stages, confirmStage, rerunStage, revertTo } = usePipeline();
  const s = stages.find((x) => x.id === activeStage);
  if (!s || s.id === 1) return null;
  const upstream = stages.some((x) => x.id < s.id && (x.status === 'done' || x.status === 'review'));
  return (
    <div className="actions">
      {(s.status === 'review' || s.status === 'done') && (
        <button className="btn" onClick={() => rerunStage(s.id)}>重跑</button>
      )}
      {upstream && (
        <button className="btn danger" onClick={() => revertTo(Math.max(1, s.id - 1))}>退回</button>
      )}
      {s.status === 'review' && (
        <button className="btn primary" onClick={() => confirmStage(s.id)}>確認</button>
      )}
    </div>
  );
}
