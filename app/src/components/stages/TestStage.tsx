import { usePipeline } from '../../store';

export default function TestStage() {
  const { testReal } = usePipeline();
  if (!testReal) {
    return (
      <div className="body">
        <div className="empty">尚無測試結果 — 請先生成並執行測試</div>
      </div>
    );
  }
  const ok = testReal.fail === 0;
  const total = testReal.pass + testReal.fail;
  const pct = total ? Math.round((testReal.pass / total) * 100) : 0;
  return (
    <div className="body">
      <div className="test-summary">
        <span className={`tag ${ok ? 'green' : 'amber'}`}>
          {testReal.pass} pass / {testReal.fail} fail{testReal.rounds > 1 ? `(自動修復 ${testReal.rounds - 1} 輪)` : ''}
        </span>
        <span className="muted">通過率 {pct}%</span>
      </div>
      <pre className="test-output">{String(testReal.output || '').replace(/</g, '&lt;').slice(-2500)}</pre>
    </div>
  );
}
