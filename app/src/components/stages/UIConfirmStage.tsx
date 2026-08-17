import { usePipeline } from '../../store';

// Phase 0:只展示真實生成頁面；元素級微調在完成安全、可回驗的編輯鏈路前暫時下線。
export default function UIConfirmStage() {
  const { uiPreviewUrl } = usePipeline();
  return (
    <div className="body">
      <div className="preview-mock">
        <div className="preview-top">
          <span className="url">{uiPreviewUrl || 'mock://ui-preview'}</span>
          <span className="tag green">{uiPreviewUrl ? '本機' : '演示'}</span>
        </div>
        {uiPreviewUrl && uiPreviewUrl !== 'mock://ui-preview' ? (
          <iframe
            className="generated-preview"
            src={uiPreviewUrl}
            title="生成 UI 預覽"
            sandbox="allow-forms allow-scripts"
          />
        ) : (
          <div className="empty">演示模式不生成真實頁面；桌面模式將在此載入本機生成結果。</div>
        )}
      </div>
      <div className="hint muted">当前仅确认真实渲染结果；修改请通过右侧指令提交后重跑 AI Coding。</div>
    </div>
  );
}
