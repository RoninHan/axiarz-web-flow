import { usePipeline } from '../../store';

export default function TestStage() {
  const { testReal, contractTest } = usePipeline();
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
      {contractTest && (
        <div className="contract-results">
          <h3>HTTP 契約測試 {contractTest.auth?.tokenCaptured ? '· 已完成登入編排' : ''}{(contractTest.attempts || 1) > 1 ? ` · ${contractTest.attempts} 次嘗試` : ''}{contractTest.flaky ? ` · ${contractTest.flaky} 項 Flaky` : ''}</h3>
          {contractTest.sandbox?.enabled && <div className="muted">容器代理：{contractTest.sandbox.runtime} · {contractTest.sandbox.image}</div>}
          {contractTest.sandbox?.warning && <div className="muted">沙箱提示：{contractTest.sandbox.warning}</div>}
          {contractTest.history && contractTest.history.length > 1 && (
            <div className="muted">最近趨勢：{contractTest.history.slice(-5).map((item) => `${item.pass}/${item.pass + item.fail}${item.flaky ? ` · F${item.flaky}` : ''}`).join(' → ')}</div>
          )}
          {contractTest.results.map((result) => (
            <div className={`contract-row ${result.ok ? 'ok' : 'fail'}`} key={`${result.scenario}-${result.method}-${result.path}`}>
              <code>{result.method} {result.endpoint || result.path} <small>{result.scenario}{result.actor ? ` · ${result.actor}` : ''}{result.tenantId ? ` @ ${result.tenantId}` : ''}</small></code>
              <span>{result.status ?? 'ERR'} · {result.durationMs}ms</span>
              <span>{result.flaky ? '重試通過（Flaky）' : result.ok ? '通過' : result.issues.join('；')}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
