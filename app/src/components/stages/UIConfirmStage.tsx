import { usePipeline } from '../../store';

// Phase 3 簡化版:mock 預覽 + 微調面板;webview(桌面)於後續接上
export default function UIConfirmStage() {
  const { uiPreviewUrl, uiElem, setUiElem, uiTweaks, applyTweak, resetTweak } = usePipeline();
  return (
    <div className="body">
      <div className="preview-mock">
        <div className="preview-top">
          <span className="url">{uiPreviewUrl || 'mock://ui-preview'}</span>
          <span className="tag green">{uiPreviewUrl ? '本機' : '演示'}</span>
        </div>
        <div className="mock-app">
          <div className="mock-nav">儀表板 | 專案 | 任務 | 成員</div>
          <div className="mock-board">
            <div className="mock-col">
              <h4>待辦 (2)</h4>
              <div className="mock-card" onClick={() => setUiElem({ sel: '#mock-t1', text: '登入頁 API 串接' })}>登入頁 API 串接</div>
              <div className="mock-card" onClick={() => setUiElem({ sel: '#mock-t2', text: '權限 middleware 測試' })}>權限 middleware 測試</div>
            </div>
            <div className="mock-col">
              <h4>進行中 (1)</h4>
              <div className="mock-card" onClick={() => setUiElem({ sel: '#mock-t3', text: '任務看板拖拽' })}>任務看板拖拽</div>
            </div>
            <div className="mock-col">
              <h4>完成 (1)</h4>
              <div className="mock-card" onClick={() => setUiElem({ sel: '#mock-t4', text: 'Prisma schema 初版' })}>Prisma schema 初版</div>
            </div>
          </div>
        </div>
      </div>
      <div className="hint muted">點擊卡片元素 → 下方微調文字(演示)</div>
      {uiElem && (
        <div className="ui-edit">
          <div className="ui-elem-info">{uiElem.sel} · 「{uiElem.text}」</div>
          <div className="ui-fields">
            <input placeholder="新文字" defaultValue={uiElem.text} id="ui-text-input" />
          </div>
          <div className="ui-actions">
            <button
              className="btn"
              onClick={() => {
                const el = document.getElementById('ui-text-input') as HTMLInputElement | null;
                const text = el?.value.trim() || uiElem.text;
                applyTweak({ sel: uiElem.sel, text, oldText: uiElem.text });
              }}
            >
              套用
            </button>
            <button className="btn" onClick={resetTweak}>還原</button>
          </div>
        </div>
      )}
      {uiTweaks.length > 0 && (
        <div className="tweak-list">
          <div className="muted" style={{ fontSize: 11 }}>微調清單({uiTweaks.length})</div>
          {uiTweaks.map((t) => (
            <div key={t.sel} className="tweak-item">{t.sel}:「{t.oldText}」→「{t.text}」</div>
          ))}
        </div>
      )}
    </div>
  );
}
