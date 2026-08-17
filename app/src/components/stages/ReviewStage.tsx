import { usePipeline } from '../../store';

const SEV: Record<string, string> = { high: '高', mid: '中', low: '低' };

export default function ReviewStage() {
  const { realFindings, realStatic, fixFinding } = usePipeline();
  const findings = realFindings || [];
  return (
    <div className="body">
      <div className="review-header">
        {realStatic && (
          <span className="muted">
            靜態檢查:
            <b style={{ color: realStatic.ok ? 'var(--green)' : 'var(--red)' }}>{realStatic.ok ? '✓' : `${realStatic.errors.length} 個語法錯誤`}</b>
            (檢查 {realStatic.checked} 檔)·{' '}
          </span>
        )}
        <span className="muted">
          AI 邏輯審查:
          <b style={{ color: findings.length ? 'var(--amber)' : 'var(--green)' }}>{findings.length} 個問題</b>
        </span>
      </div>
      {findings.length === 0 ? (
        <div className="empty">未發現問題 ✓</div>
      ) : (
        findings.map((f, i) => (
          <div key={i} className="finding">
            <span className={`sev ${f.severity === 'high' ? 'crit' : f.severity === 'mid' ? 'mid' : 'low'}`}>
              {SEV[f.severity] || f.severity}
            </span>
            <div className="finding-body">
              <div className="loc mono">{f.file}{f.line ? ':' + f.line : ''}</div>
              <div className="desc">{f.desc}</div>
            </div>
            <button className="btn small" onClick={() => fixFinding(i)}>一鍵回修</button>
          </div>
        ))
      )}
    </div>
  );
}
