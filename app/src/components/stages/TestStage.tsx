import { useState } from 'react';
import { FlaskConical } from 'lucide-react';
import { usePipeline } from '../../store';
import { getTaskflow, tfCall } from '../../bridge';

export default function TestStage() {
  const { testReal, contractTest, browserTest, currentProject, showToast, runStage } = usePipeline();
  const [browserSession, setBrowserSession] = useState<string | null>(null);
  const [browserPaused, setBrowserPaused] = useState(false);
  const startVisibleBrowser = async () => {
    const tf = getTaskflow();
    if (!tf || !currentProject) return;
    try {
      const session = await tfCall(() => tf.startBrowserAgent(currentProject, undefined, false));
      setBrowserSession(session.sessionId);
      await tfCall(() => tf.runBrowserTool(session.sessionId, 'open', { url: '/' }));
    } catch (error) { showToast((error as Error).message); }
  };
  const control = async (action: 'pause' | 'resume' | 'step' | 'takeover') => {
    const tf = getTaskflow(); if (!tf || !browserSession) return;
    try { const state = await tfCall(() => tf.controlBrowserAgent(browserSession, action)); setBrowserPaused(state.paused); }
    catch (error) { showToast((error as Error).message); }
  };
  const stopBrowser = async () => {
    const tf = getTaskflow(); if (!tf || !browserSession) return;
    try { await tfCall(() => tf.stopBrowserAgent(browserSession)); setBrowserSession(null); setBrowserPaused(false); }
    catch (error) { showToast((error as Error).message); }
  };
  if (!testReal) {
    return (
      <div className="body test-empty-layout">
        <div className="test-empty-primary">
          <FlaskConical className="test-cube" aria-hidden="true" />
          <p>尚无测试结果 — 请先生成并执行测试</p>
          <button className="btn primary" onClick={() => runStage(5)}>生成测试</button>
        </div>
        <div className="test-empty-log"><span>//&nbsp; 测试执行日志将显示在这里</span></div>
      </div>
    );
  }
  const ok = testReal.ok === true && contractTest?.fail === 0 && (contractTest?.results?.length || 0) > 0 && browserTest?.ok === true;
  const total = testReal.pass + testReal.fail;
  const pct = total ? Math.round((testReal.pass / total) * 100) : 0;
  return (
    <div className="body">
      <div className="test-summary">
        <span className={`tag ${ok ? 'green' : 'amber'}`}>
          {testReal.pass} pass / {testReal.fail} fail{testReal.rounds > 1 ? `(自動修復 ${testReal.rounds - 1} 輪)` : ''}
        </span>
        <span className="muted">通過率 {pct}%</span>
        {testReal.adapter && <span className="tag green">{testReal.adapter.label} · {testReal.adapter.command}</span>}
      </div>
      {testReal.quality && <div className="muted">质量门禁：{testReal.quality.tests} 用例 · {testReal.quality.assertions} 断言 · {testReal.quality.files.length} 文件 · 退出码 {testReal.code}</div>}
      {!!testReal.issues?.length && <div className="contract-results"><h3>测试质量问题</h3>{testReal.issues.map((issue) => <div className="contract-row fail" key={issue}><span>{issue}</span></div>)}</div>}
      <div className="test-summary">
        {!browserSession ? <button className="btn" onClick={startVisibleBrowser}>显示浏览器</button> : <>
          <button className="btn" onClick={() => control(browserPaused ? 'resume' : 'pause')}>{browserPaused ? '继续' : '暂停'}</button>
          <button className="btn" onClick={() => control('step')}>单步</button>
          <button className="btn" onClick={() => control('takeover')}>接管浏览器</button>
          <button className="btn danger" onClick={stopBrowser}>关闭浏览器</button>
        </>}
        <span className="muted">自动门禁默认后台运行；显示浏览器后可暂停、单步或人工接管。</span>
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
      {browserTest && (
        <div className="contract-results">
          <h3>浏览器 E2E · {browserTest.pass} pass / {browserTest.fail} fail</h3>
          <div className="muted">P0 覆盖 {browserTest.quality.p0Covered}/{browserTest.quality.p0Total} · Console error {browserTest.consoleErrors} · HTTP 5xx {browserTest.serverErrors}</div>
          {browserTest.results.map((result) => (
            <div className={`contract-row ${result.ok ? 'ok' : 'fail'}`} key={result.id}>
              <code>{result.title} <small>{result.failure?.category || result.id}</small></code>
              <span>{result.durationMs}ms</span>
              <span>{result.ok ? '通过' : result.failure?.message}</span>
            </div>
          ))}
          {browserTest.artifacts?.root
            ? <div className="muted">证据：{browserTest.artifacts.root} · trace.zip · e2e.junit.xml · e2e.sarif</div>
            : <div className="muted">该结果来自旧版记录，未保存浏览器证据目录；重跑 AI Test 后会生成完整证据。</div>}
        </div>
      )}
    </div>
  );
}
